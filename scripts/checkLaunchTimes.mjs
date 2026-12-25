#!/usr/bin/env node
/* global window, document -- page.evaluate() bodies run in the browser, not here */
//
// Opens the JBrowse launches the site links to and times what a visitor who
// clicked one waits for. checkPangenomeLoadTimes.mjs times the site's own
// pages and opens no JBrowse.
//
// - first: until one track has drawn
// - drawn: until every track has, or only the graph on HPRC, whose callsets
//   are read off other people's servers
// - again: `drawn` for the same link reopened in the same profile
//
// Each is the median of --runs, every run a new profile, one launch at a time.
// The browser gets 4 cores and reaches everything through a proxy that adds
// --rtt ms to a round trip, which is what a request too many costs a visitor
// and what ada, 10 ms from the CDN, would hide. The proxy refuses the
// analytics hosts, so a check is no visit, and UCSC's file hosts, whose stalls
// are not this site's load time.
//
// Usage:
//   pnpm check-launch-times
//   pnpm check-launch-times --launches dog,hg38 --runs 5
//   pnpm check-launch-times --host latest --out <dir>   # results and screenshots

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import { parseArgs } from 'node:util'

import { launch } from 'puppeteer-core'

import { findChrome } from './findChrome.mjs'

const { values } = parseArgs({
  options: {
    launches: { type: 'string' },
    runs: { type: 'string', default: '3' },
    rtt: { type: 'string', default: '80' },
    host: { type: 'string', default: 'main' },
    timeout: { type: 'string', default: '30' },
    out: { type: 'string' },
  },
})
const RUNS = Number(values.runs)
const TIMEOUT_MS = Number(values.timeout) * 1000
const POLL_MS = 40
// how long everything must stay drawn before it counts
const QUIET_MS = 800

const { PANGENOME_DATASETS } =
  await import('../website/src/pangenome/pangenomeDataset.ts')
const { graphRegionUrl } =
  await import('../website/src/pangenome/pangenomeLinks.ts')
const { jbrowseUrl, ucscConfigPath } =
  await import('../website/src/config/jbrowse.ts')

function locusUrl(datasetId, locusId) {
  const dataset = PANGENOME_DATASETS.find(d => d.id === datasetId)
  const locus = dataset?.loci.find(l => l.id === locusId)
  if (!locus) {
    throw new Error(`no locus ${datasetId}/${locusId}`)
  }
  return graphRegionUrl(dataset, locus)
}

// Seconds. Half again the medians measured on ada on 21 December 2026.
const LAUNCHES = [
  {
    id: 'dog',
    url: locusUrl('dog', 'fgf4-cfa18'),
    budget: { first: 2.6, drawn: 3.5, again: 2 },
  },
  {
    id: 'hprc',
    url: locusUrl('hprc', 'cfhr'),
    graphOnly: true,
    budget: { first: 2.7, drawn: 4.8, again: 3.9 },
  },
  {
    id: 'hg38',
    url: jbrowseUrl(ucscConfigPath('hg38')),
    budget: { first: 2.9, drawn: 2.9, again: 2 },
  },
]
const wanted = values.launches?.split(',')
const unknown = wanted?.filter(id => !LAUNCHES.some(l => l.id === id)) ?? []
if (unknown.length > 0) {
  throw new Error(`no launch is named ${unknown.join(', ')}`)
}
const launches = LAUNCHES.filter(l => !wanted || wanted.includes(l.id))

// Chrome inherits it, and navigator.hardwareConcurrency with it
if (process.platform === 'linux') {
  spawnSync('taskset', ['-cp', '0-3', String(process.pid)])
}
if (values.out) {
  fs.mkdirSync(values.out, { recursive: true })
}

const sleep = ms => new Promise(r => setTimeout(r, ms))

const REFUSED =
  /(^|\.)(google-analytics\.com|googletagmanager\.com|ucsc\.edu|genome-browser\.s3\.amazonaws\.com)$/
const refused = host => REFUSED.test(host) || host === 'analytics.jbrowse.org'

// Node fires timers of one length in the order they were set, so bytes keep
// their order
function delayed(from, to, ms) {
  from.on('data', chunk => {
    setTimeout(() => {
      if (to.writable) {
        to.write(chunk)
      }
    }, ms)
  })
  from.on('close', () => {
    setTimeout(() => {
      to.destroy()
    }, ms + 5)
  })
  from.on('error', () => {
    to.destroy()
  })
}

async function startProxy(oneWay) {
  const server = http.createServer((_req, res) => {
    res.writeHead(502).end()
  })
  server.on('connect', (req, client) => {
    const [host, port] = req.url.split(':')
    if (refused(host)) {
      client.destroy()
      return
    }
    const upstream = net.connect(Number(port), host, () => {
      setTimeout(() => {
        client.write('HTTP/1.1 200 OK\r\n\r\n')
      }, oneWay * 2)
      delayed(upstream, client, oneWay)
      delayed(client, upstream, oneWay)
    })
    upstream.on('error', () => {
      client.destroy()
    })
    client.on('error', () => {
      upstream.destroy()
    })
  })
  await new Promise(resolve => {
    server.listen(0, '127.0.0.1', resolve)
  })
  return server
}

const SELECTORS = {
  displays: '[data-display-drawn]',
  drawn: '[data-display-drawn="true"]',
  graph: '[data-testid="linear-graph-display"][data-display-drawn="true"]',
  ready: '[data-app-phase="ready"]',
}

async function drawnNow(page) {
  try {
    const n = await page.evaluate(
      selectors => ({
        tracks: (window.JBrowseRootModel?.session?.views ?? []).reduce(
          (sum, v) => sum + (v.tracks?.length ?? 0),
          0,
        ),
        ...Object.fromEntries(
          Object.entries(selectors).map(([k, s]) => [
            k,
            document.querySelectorAll(s).length,
          ]),
        ),
      }),
      SELECTORS,
    )
    return {
      first: n.drawn > 0,
      graph: n.graph > 0,
      all:
        n.tracks > 0 &&
        n.displays >= n.tracks &&
        n.drawn === n.displays &&
        n.ready > 0,
    }
  } catch (e) {
    // a poll that lands mid-navigation has no page to read
    if (/context|navigat|detached/i.test(String(e))) {
      return undefined
    }
    throw e
  }
}

async function open(page, { url, graphOnly }) {
  await page.goto('about:blank')
  const started = Date.now()
  const elapsed = () => Date.now() - started
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: TIMEOUT_MS })
  let first
  let drawn
  while (elapsed() < TIMEOUT_MS) {
    const now = await drawnNow(page)
    const at = elapsed()
    if (now?.first) {
      first ??= at
    }
    if (graphOnly ? now?.graph : now?.all) {
      drawn ??= at
      if (at - drawn >= QUIET_MS) {
        break
      }
    } else {
      drawn = undefined
    }
    await sleep(POLL_MS)
  }
  return { first, drawn }
}

async function run(launchSpec, port, shot) {
  const browser = await launch({
    executablePath: findChrome(),
    args: ['--no-sandbox', `--proxy-server=127.0.0.1:${port}`],
    defaultViewport: { width: 1280, height: 900 },
  })
  try {
    const page = await browser.newPage()
    const cold = await open(page, launchSpec)
    if (shot) {
      await page.screenshot({ path: shot })
    }
    const warm = await open(page, launchSpec)
    return { first: cold.first, drawn: cold.drawn, again: warm.drawn }
  } finally {
    await browser.close()
  }
}

// undefined, a run that never drew, sorts last, so most runs must have drawn
const median = times =>
  times.toSorted((a, b) => (a ?? Infinity) - (b ?? Infinity))[
    Math.floor((times.length - 1) / 2)
  ]
const seconds = ms => (ms === undefined ? 'never' : (ms / 1000).toFixed(1))

const proxy = await startProxy(Number(values.rtt) / 2)
const { port } = proxy.address()
const runs = new Map(launches.map(l => [l.id, []]))
// Launches take turns, so a busy minute on the machine is shared out
for (let i = 0; i < RUNS; i++) {
  for (const l of launches) {
    const spec = {
      ...l,
      url: l.url.replace(/\/code\/jb2\/[^/]+/, `/code/jb2/${values.host}`),
    }
    const shot = values.out && i === 0 ? `${values.out}/${l.id}.png` : undefined
    runs.get(l.id).push(await run(spec, port, shot))
  }
}
proxy.closeAllConnections()
proxy.close()

let failed = 0
const results = launches.map(l => {
  const times = runs.get(l.id)
  const medians = Object.fromEntries(
    Object.keys(l.budget).map(k => [k, median(times.map(t => t[k]))]),
  )
  const over = Object.entries(l.budget).filter(
    ([k, budget]) => (medians[k] ?? Infinity) > budget * 1000,
  )
  failed += over.length > 0 ? 1 : 0
  console.log(
    `${over.length === 0 ? 'ok  ' : 'FAIL'} ${l.id}: ${Object.entries(medians)
      .map(
        ([k, ms]) =>
          `${k} ${seconds(ms)} s (${times.map(t => seconds(t[k])).join(', ')})`,
      )
      .join('; ')}`,
  )
  for (const [k, budget] of over) {
    console.log(`       ${k} is over its ${budget} s`)
  }
  return { id: l.id, url: l.url, medians, times }
})
if (values.out) {
  fs.writeFileSync(
    `${values.out}/results.json`,
    `${JSON.stringify(results, null, 2)}\n`,
  )
}
console.log(
  `\n${failed}/${launches.length} launches failed on jbrowse-web ${values.host} (${values.rtt} ms round trips, median of ${RUNS})`,
)
process.exit(failed > 0 ? 1 : 0)
