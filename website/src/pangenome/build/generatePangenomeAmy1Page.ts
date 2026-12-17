// Wire the AMY1 ribbon build's output into the page and the graph config:
//   src/pangenome/pangenomeAmy1Rows.ts   the rows, from <work>/rows.tsv
//   pangenome-config/hprc-grch38.json    the ribbons track and one copy track
//                                        per row (`pangenomeAmy1Page.ts`)
//   <host>/amy1-ribbons.paf              the ribbons, as built
//   <host>/<assembly>.amy1.bed.gz(.tbi)  each row's copies, bgzipped, indexed
// The host files are not committed. To publish them, copy them into
// pangenome-config/hprc-grch38/, where upload.sh sends each to
// s3://jbrowse.org/pangenome/hprc-grch38/<name>, beside the config that names
// them relatively. It reads <work> as generatePangenomeAmy1Ribbons.ts writes
// it, and needs no network; bgzip and tabix must be on PATH.
//   node src/pangenome/build/generatePangenomeAmy1Page.ts --work <dir>
//     --host <dir>
import { execFileSync } from 'child_process'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { parseArgs } from 'util'

import { formatJson } from 'hubtools'
import {
  checked,
  isArrayOf,
  isOptional,
  isRecordOf,
  isShape,
  isString,
  isStringArray,
} from 'hubtools/guards'

import { HPRC_GRAPH_BROWSER } from '../pangenomeDataset.ts'
import {
  AMY1_RIBBONS_FILE,
  amy1Tracks,
  assemblyOfRow,
  copiesFile,
  parseRowsTsv,
  rowsModule,
  withAmy1Tracks,
} from './pangenomeAmy1Page.ts'

import type { LocusRow } from '../pangenomeLocusLanes.ts'

const here = path.dirname(fileURLToPath(import.meta.url))
const CONFIG = path.join(here, '../../../pangenome-config/hprc-grch38.json')
const ROWS_MODULE = path.join(here, '../pangenomeAmy1Rows.ts')

const isConfig = isShape({
  assemblies: isArrayOf(
    isShape({ name: isString, aliases: isOptional(isStringArray) }),
  ),
  tracks: isArrayOf(
    isShape({
      trackId: isString,
      adapter: isOptional(
        isShape({ assemblyNameToPanSN: isOptional(isRecordOf(isString)) }),
      ),
    }),
  ),
})

// The ribbon build names a row's BED by its PanSN name with `.` for `#`
const bedOf = (work: string, row: LocusRow) =>
  path.join(work, 'beds', `${row.name.replace('#', '.')}.amy1.bed`)

function checkBed(text: string, row: LocusRow, file: string) {
  const lines = text.trimEnd().split('\n')
  for (const line of lines) {
    const [contig, start, end, , , strand, copy] = line.split('\t')
    if (
      contig !== row.contig ||
      Number(start) < row.start ||
      Number(end) > row.end ||
      (strand !== '+' && strand !== '-') ||
      (copy !== 'whole' && copy !== 'cut')
    ) {
      throw new Error(`${file}: a copy off ${row.name}'s span: ${line}`)
    }
  }
  if (lines.length === 0) {
    throw new Error(`${file} has no copies`)
  }
}

function main() {
  const { values } = parseArgs({
    options: { work: { type: 'string' }, host: { type: 'string' } },
  })
  const { work, host } = values
  if (!work || !host) {
    throw new Error('usage: --work <ribbon build dir> --host <out dir>')
  }
  const rows = parseRowsTsv(
    fs.readFileSync(path.join(work, 'rows.tsv'), 'utf8'),
  )
  const config = checked(
    JSON.parse(fs.readFileSync(CONFIG, 'utf8')),
    isConfig,
    CONFIG,
  )
  const laneTrackId = HPRC_GRAPH_BROWSER.haplotypeLanesTrackId ?? ''
  const anchor = config.assemblies[0]!.name
  const anchorPanSn = config.tracks.find(t => t.trackId === laneTrackId)
    ?.adapter?.assemblyNameToPanSN?.[anchor]
  if (!anchorPanSn) {
    throw new Error(
      `${CONFIG}'s ${laneTrackId} maps no PanSN name to ${anchor}`,
    )
  }
  const names = new Set(config.assemblies.map(a => a.name))
  for (const r of rows.slice(1)) {
    if (!names.has(assemblyOfRow(r, anchor))) {
      throw new Error(`${CONFIG} has no assembly for ${r.name}`)
    }
  }

  // every ribbon joins two rows, on their contigs, inside their spans
  const paf = fs.readFileSync(path.join(work, 'ribbons.paf'), 'utf8')
  const byPanSn = new Map(
    rows.map(r => [
      r.order === 0 ? `${anchorPanSn}#${r.contig}` : `${r.name}#${r.contig}`,
      r,
    ]),
  )
  for (const line of paf.trimEnd().split('\n')) {
    const f = line.split('\t')
    for (const [name, start, end] of [
      [f[0], f[2], f[3]],
      [f[5], f[7], f[8]],
    ]) {
      const row = byPanSn.get(name ?? '')
      if (!row || Number(start) < row.start || Number(end) > row.end) {
        throw new Error(`ribbons.paf: ${name}:${start}-${end} is off every row`)
      }
    }
  }

  fs.mkdirSync(host, { recursive: true })
  fs.writeFileSync(path.join(host, AMY1_RIBBONS_FILE), paf)
  for (const row of rows) {
    const file = bedOf(work, row)
    const text = fs.readFileSync(file, 'utf8')
    checkBed(text, row, file)
    const sorted = text
      .trimEnd()
      .split('\n')
      .toSorted((a, b) => Number(a.split('\t')[1]) - Number(b.split('\t')[1]))
      .join('\n')
    const out = path.join(host, copiesFile(assemblyOfRow(row, anchor)))
    fs.writeFileSync(
      out,
      execFileSync('bgzip', ['-c'], { input: `${sorted}\n` }),
    )
    execFileSync('tabix', ['-f', '-p', 'bed', out])
  }

  fs.writeFileSync(ROWS_MODULE, rowsModule(rows))
  const raw = checked(
    JSON.parse(fs.readFileSync(CONFIG, 'utf8')),
    isShape({ tracks: isArrayOf(isShape({ trackId: isString })) }),
    CONFIG,
  )
  fs.writeFileSync(
    CONFIG,
    formatJson({
      ...raw,
      tracks: withAmy1Tracks(
        raw.tracks,
        amy1Tracks(rows, anchor, anchorPanSn),
        laneTrackId,
      ),
    }),
  )
  console.log(
    `Wrote ${rows.length} rows to ${ROWS_MODULE}, their tracks to ${CONFIG} and ${rows.length * 2 + 1} files to ${host}`,
  )
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main()
}
