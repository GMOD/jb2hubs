#!/usr/bin/env node
/* global document -- page.evaluate() bodies run in the browser, not here */
//
// Opens every locus of a dataset's page, on the example list or off it, each
// in a browser with an empty cache, and times what a visitor waits for:
//
// - first: seconds until the answer shows anything of its own, a row, a note,
//   a graph or its ribbons
// - settled: seconds until no "Reading…" line is left and the page has
//   stopped changing what it shows. Lanes too far down the page to have loaded
//   say nothing, and are not waited for
//
// It fails a locus where
// - first or settled is over its budget (--first, --settled, in seconds)
// - the page ends with an error line, or with a "Reading…" line still up
// - a note that says something is not shown ("Changes here are not listed.",
//   "The graph is not drawn here.") comes later than --note seconds. A page
//   that will not show a thing must say so at once, not after a wait
// - the page ends with nothing drawn and no note or hint
//
// A locus is opened by its window, as its example asks for it, and one with
// lanes of its own by its name, which is how its page is reached. Some genes that
// no locus holds are opened by name too (GENES), up to the widest window that the
// page reads.
//
// AMY1 went live on 17 December 2026 reading its walks for 16 s before it
// printed "Changes here are not listed.", and no check timed a page.
//
// Usage:
//   pnpm check-pangenome-load-times https://genomes.jbrowse.org
//   pnpm check-pangenome-load-times http://localhost:4321 --loci amy1,cfhr
//   pnpm check-pangenome-load-times https://genomes.jbrowse.org --dataset dog --out <dir>
//
// With --out, results.json and a screenshot of every locus land in <dir>.

import fs from 'node:fs'
import { parseArgs } from 'node:util'

import { launch } from 'puppeteer-core'

import { findChrome } from './findChrome.mjs'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: 'string' },
    loci: { type: 'string' },
    dataset: { type: 'string', default: 'hprc' },
    first: { type: 'string', default: '10' },
    settled: { type: 'string', default: '30' },
    note: { type: 'string', default: '3' },
    timeout: { type: 'string', default: '60' },
  },
})
const [base] = positionals
if (!base) {
  throw new Error(
    'usage: check-pangenome-load-times <base url> [--dataset id] [--loci id,id] [--first s] [--settled s] [--note s] [--timeout s] [--out dir]',
  )
}
const SITE = base.replace(/\/+$/, '')
const FIRST_S = Number(values.first)
const SETTLED_S = Number(values.settled)
const NOTE_S = Number(values.note)
const TIMEOUT_S = Number(values.timeout)
// how long the page must show the same things before it counts as settled
const QUIET_MS = 2000
const POLL_MS = 100

if (values.out) {
  fs.mkdirSync(values.out, { recursive: true })
}

const { PANGENOME_DATASETS } = await import(
  new URL('../website/src/pangenome/pangenomeDataset.ts', import.meta.url).href
)
const dataset = PANGENOME_DATASETS.find(d => d.id === values.dataset)
if (!dataset) {
  throw new Error(`no dataset is named ${values.dataset}`)
}
// A short gene, one with rows, a graph and lanes over 213 kb, and one of 493 kb
const GENES = { hprc: ['APOE', 'EGFR', 'ESR1'] }
const wanted = values.loci?.split(',')
const loci = [
  ...dataset.loci,
  ...(GENES[dataset.id] ?? []).map(id => ({ id, name: id, unlisted: true })),
].filter(l => !wanted || wanted.includes(l.id))
if (loci.length === 0) {
  throw new Error(`no loci named ${values.loci}`)
}

const sleep = ms => new Promise(r => setTimeout(r, ms))

// What the answer shows now. The ribbons count once their frame is ready, the
// graph once its picture is in the page
const shown = page =>
  page.evaluate(() => {
    return {
      rows: document.querySelectorAll('.ui-lanes .ui-form-row').length,
      graph: document.querySelector('figure.ui-graph img') !== null,
      ribbons:
        document.querySelector('.ui-lanes-frame[data-phase="ready"]') !== null,
      note:
        document.querySelector('.ui-refused, .ui-no-graph')?.textContent ??
        undefined,
      // "Nothing to plot here.", known only once the graph is folded, while the
      // page says that it is cutting it: no note that has to come at once
      nothing: document.querySelector('.ui-nothing')?.textContent ?? undefined,
      hint:
        document.querySelector(
          '.ui-answer > .ui-hint, .ui-answer-head .ui-hint',
        )?.textContent ?? undefined,
      error:
        document.querySelector(
          '.ui-error, .ui-unread .ui-note, .ui-lanes-fold .ui-note',
        )?.textContent ?? undefined,
      reading:
        document.querySelector('.ui-reading, .ui-graph-pending') !== null,
    }
  })

const drawn = s => [s.rows > 0, s.graph, s.ribbons].some(Boolean)
const anything = s =>
  drawn(s) || [s.note, s.nothing, s.hint, s.error].some(t => t !== undefined)

async function timeLocus(browser, locus) {
  const context = await browser.createBrowserContext()
  const page = await context.newPage()
  await page.setCacheEnabled(false)
  const text =
    locus.name ??
    (locus.lanes
      ? locus.gene
      : `${locus.chrom}:${locus.start + 1}-${locus.end}`)
  const url = `${SITE}/pangenomes/${dataset.id}/?region=${encodeURIComponent(text)}`
  const started = Date.now()
  const seconds = () => (Date.now() - started) / 1000
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  let first
  let noteAt
  let last = ''
  let changedAt = Date.now()
  let state = await shown(page)
  while (seconds() < TIMEOUT_S) {
    state = await shown(page)
    if (first === undefined && anything(state)) {
      first = seconds()
    }
    if (noteAt === undefined && state.note !== undefined) {
      noteAt = seconds()
    }
    const now = JSON.stringify(state)
    if (now !== last) {
      last = now
      changedAt = Date.now()
    }
    if (
      first !== undefined &&
      !state.reading &&
      Date.now() - changedAt >= QUIET_MS
    ) {
      break
    }
    await sleep(POLL_MS)
  }
  const settled = (changedAt - started) / 1000
  if (values.out) {
    await page.screenshot({ path: `${values.out}/${locus.id}.png` })
  }
  await context.close()
  const failures = [
    ...(first === undefined
      ? [`showed nothing in ${TIMEOUT_S} s`]
      : first > FIRST_S
        ? [`first thing shown at ${first.toFixed(1)} s, over ${FIRST_S} s`]
        : []),
    ...(state.reading
      ? [`still reading at ${TIMEOUT_S} s`]
      : settled > SETTLED_S
        ? [`settled at ${settled.toFixed(1)} s, over ${SETTLED_S} s`]
        : []),
    ...(state.error === undefined ? [] : [`ends with "${state.error}"`]),
    ...(noteAt !== undefined && noteAt > NOTE_S
      ? [
          `its note "${state.note}" came at ${noteAt.toFixed(1)} s, over ${NOTE_S} s`,
        ]
      : []),
    ...(!drawn(state) &&
    state.note === undefined &&
    state.nothing === undefined &&
    state.hint === undefined &&
    state.error === undefined
      ? ['ends with nothing drawn and no note']
      : []),
  ]
  return {
    id: locus.id,
    listed: !locus.unlisted,
    url,
    first,
    settled,
    noteAt,
    ...state,
    failures,
  }
}

const browser = await launch({
  executablePath: findChrome(),
  args: ['--no-sandbox'],
  defaultViewport: { width: 1280, height: 1000 },
})
const results = []
for (const locus of loci) {
  const r = await timeLocus(browser, locus)
  results.push(r)
  const ends =
    [
      r.rows > 0 ? `${r.rows} rows` : undefined,
      r.graph ? 'graph' : undefined,
      r.ribbons ? 'ribbons' : undefined,
      r.note === undefined ? undefined : 'note',
      r.nothing,
      r.hint === undefined ? undefined : 'hint',
    ]
      .filter(Boolean)
      .join(', ') || 'nothing'
  console.log(
    `${r.failures.length === 0 ? 'ok  ' : 'FAIL'} ${dataset.id}/${r.id}${r.listed ? '' : ' (unlisted)'}: first ${r.first?.toFixed(1) ?? '-'} s, settled ${r.settled.toFixed(1)} s, ends with ${ends}`,
  )
  for (const f of r.failures) {
    console.log(`       ${f}`)
  }
}
await browser.close()
if (values.out) {
  fs.writeFileSync(
    `${values.out}/results.json`,
    `${JSON.stringify(results, null, 2)}\n`,
  )
}
const failed = results.filter(r => r.failures.length > 0)
console.log(
  `\n${failed.length}/${results.length} loci failed on ${SITE} (first ${FIRST_S} s, settled ${SETTLED_S} s, note ${NOTE_S} s)`,
)
process.exit(failed.length > 0 ? 1 : 0)
