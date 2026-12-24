#!/usr/bin/env node
//
// checkHostedFiles.mjs
//
// website/pangenome-config/hosted-files.tsv records how every hosted graph
// file the pangenome configs read was built: source, builder, command, and
// the hosted bytes' size and sha256. This holds the record to the bucket and
// to the configs, so it cannot drift from either:
//
//   recorded  every walksUri, and every uri naming a .fold10000, .graph.bed.gz,
//             .bubbles.bed.gz or .events.gz file, has a row (a config names a walk file
//             or a tier by its prefix, so a row whose url starts with it counts)
//   tiers     every coarse tier a config reads, these and the ones
//             jbrowse-components hosts, has a row, and all but E. coli's two
//             were folded by one gfa-to-tabix version, so no page keeps a tier
//             with faults the others are rid of
//   whole     a track here that reads a tier as its graph names it as its
//             `coarse` too, at every zoom. Without that the plugin takes it for a full graph,
//             refuses a window over 5 Mb, and counts what is hidden, which a
//             tier keeps no record of
//   size      each row's url answers with the recorded byte count
//   sha256    with --sha256, the hosted bytes hash to the recorded value
//             (downloads every file, several GB)
//
// A file rebuilt or uploaded by hand without its row changing fails here.

import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'

const dir = path.join(import.meta.dirname, '../website/pangenome-config')
const fullHash = process.argv.includes('--sha256')

const [header, ...lines] = readFileSync(
  path.join(dir, 'hosted-files.tsv'),
  'utf8',
)
  .trimEnd()
  .split('\n')
const cols = header.split('\t')
const rows = lines.map(line => {
  const cells = line.split('\t')
  return Object.fromEntries(cols.map((c, i) => [c, cells[i]]))
})

const failures = new Set()

const graphFile = /\.(fold\d+|graph\.bed\.gz|bubbles\.bed\.gz|events\.gz)/
for (const file of readdirSync(dir).filter(f => /^[a-z].*\.json$/.test(f))) {
  const text = readFileSync(path.join(dir, file), 'utf8')
  for (const [, key, url] of text.matchAll(/"(uri|walksUri)": *"([^"]+)"/g)) {
    if (key === 'walksUri' || graphFile.test(url)) {
      if (!rows.some(r => r.hosted_url.startsWith(url))) {
        failures.add(`${file}: ${url} has no row in hosted-files.tsv`)
      }
    }
  }
}

// The configs jbrowse-components serves that read a coarse tier. Left out are
// the JBrowse 2 v5 paper's, hprc_cnv.json and paper_hprc.json, which pin the
// plugin and the tier the paper's figures were drawn with
const demos = 'https://jbrowse.org/demos'
const fixtures = 'https://jbrowse.org/code/jb2/main/test_data/graphgenomeview'
const elsewhere = [
  `${demos}/hprc/config.json`,
  `${demos}/arabidopsis_pangenome/config.json`,
  `${demos}/ecoli_pangenome/config.json`,
  `${fixtures}/hprc.json`,
  ...['cattle', 'celegans', 'rice'].map(
    name => `${fixtures}/pangenome_${name}.json`,
  ),
]
const configs = [
  ...readdirSync(dir)
    .filter(f => /^[a-z].*\.json$/.test(f))
    .map(file => [file, readFileSync(path.join(dir, file), 'utf8')]),
  ...(await Promise.all(
    elsewhere.map(async url => {
      const res = await fetch(url)
      if (!res.ok) {
        failures.add(`${url}: ${res.status}`)
      }
      return [url, res.ok ? await res.text() : '']
    }),
  )),
]
// Two tiers folded at sizes of their own by the E. coli tutorials' builds, which
// the one-version rule leaves out. No record names the version of either
const ownBuilds = new Set([
  `${demos}/ecoli_pangenome/ecoli_pggb.fold50`,
  `${demos}/ecoli_pangenome/cactus/ecoli_cactus.fold1000`,
])
console.warn(
  'known stale: ecoli_pggb.fold50 was uploaded before gfa-to-tabix 6.4.0, whose fold keeps large changes made of small alleles',
)
const readBy = new Map()
for (const [file, text] of configs) {
  for (const [, uri, below] of text.matchAll(/"uri": *"([^"]+\.fold(\d+))"/g)) {
    const tier = file.startsWith('https:') ? new URL(uri, file).href : uri
    const row = rows.find(r => r.hosted_url === `${tier}.graph.bed.gz`)
    const version = /gfa-to-tabix (\d+\.\d+\.\d+)/.exec(row?.builder)?.[1]
    if (row && ownBuilds.has(tier)) {
      continue
    }
    if (version) {
      readBy.set(version, [...(readBy.get(version) ?? []), `${file}: ${tier}`])
    } else {
      failures.add(`${file}: ${tier} has no row naming its builder's version`)
    }
  }
}
const newest = [...readBy.keys()]
  .toSorted((a, b) => a.localeCompare(b, 'en', { numeric: true }))
  .at(-1)
for (const [version, reads] of readBy) {
  if (version !== newest) {
    for (const read of reads) {
      failures.add(`${read} was folded by ${version}, others by ${newest}`)
    }
  }
}

for (const file of readdirSync(dir).filter(f => /^[a-z].*\.json$/.test(f))) {
  const { tracks } = JSON.parse(readFileSync(path.join(dir, file), 'utf8'))
  for (const { trackId, adapter } of tracks) {
    if (
      /\.fold\d+$/.test(adapter?.uri) &&
      (adapter.coarse?.uri !== adapter.uri || adapter.coarse.aboveBpPerPx !== 0)
    ) {
      failures.add(
        `${file}: ${trackId} does not name its tier as its coarse at every zoom`,
      )
    }
  }
}

async function sha256(url) {
  const res = await fetch(url)
  const hash = createHash('sha256')
  for await (const chunk of res.body) {
    hash.update(chunk)
  }
  return hash.digest('hex')
}

for (const row of rows) {
  const res = await fetch(row.hosted_url, { method: 'HEAD' })
  const bytes = res.headers.get('content-length')
  if (!res.ok) {
    failures.add(`${row.hosted_url}: ${res.status}`)
  } else if (bytes !== row.bytes) {
    failures.add(
      `${row.hosted_url}: ${bytes} bytes hosted, ${row.bytes} recorded`,
    )
  } else if (fullHash) {
    const got = await sha256(row.hosted_url)
    if (got !== row.sha256) {
      failures.add(`${row.hosted_url}: sha256 ${got}, recorded ${row.sha256}`)
    }
  }
}

for (const f of failures) {
  console.error(f)
}
console.log(`${rows.length} rows, ${failures.size} failures`)
process.exit(failures.size ? 1 : 0)
