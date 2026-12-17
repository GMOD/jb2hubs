// What the AMY1 view must show and what its host files must hold, read only
// from the committed data: `pangenome-config/amy1/ribbons-snapshot.tsv` (the
// ribbon build's rows.tsv, row for row, and each ribbon's PAF fields),
// `pangenome-config/amy1/amy1-ribbons.paf.sha256` (the PAF's bytes, CIGARs
// included, which the snapshot does not keep) and
// `pangenome-config/amy1/snapshot.tsv` (each haplotype's copies; GRCh38's are
// GRCH38_COPIES, which the ribbon build checks by blastn). No count here is
// typed, and nothing is read from a served file.
// `scripts/checkPangenomeLaunches.mjs --amy1` holds the drawn view and the
// served files to it.

import { createHash } from 'node:crypto'

import { AMY1_RIBBONS_FILE, parseRowsTsv } from './pangenomeAmy1Page.ts'
import {
  GRCH38_COPIES,
  GRCH38_NAME,
  GRCH38_PANSN,
} from './pangenomeAmy1Ribbons.ts'

import type { LocusRow } from '../pangenomeLocusLanes.ts'

export interface ExpectedCopy {
  start: number
  end: number
  family: string
  strand: '+' | '-'
  flag: string
}

export interface ExpectedRow extends LocusRow {
  // the row's sequence name in the PAF: PanSN, GRCh38's as GRCh38#0#<contig>
  pafName: string
  copies: ExpectedCopy[]
}

export interface ExpectedRibbon {
  // the snapshot's fields: the PAF's first nine and its rk tag
  fields: string
  q: string
  qs: number
  qe: number
  strand: '+' | '-'
  t: string
  ts: number
  te: number
}

export interface Amy1Expected {
  rows: ExpectedRow[]
  ribbons: ExpectedRibbon[]
  // each pair of rows next to each other in rows.tsv's order, upper first,
  // with the ribbons whose query is the upper row and target the lower
  adjacent: {
    upper: ExpectedRow
    lower: ExpectedRow
    ribbons: ExpectedRibbon[]
  }[]
}

// The PAF's sha256, in sha256sum's form under the served name, as the ribbon
// build writes it beside ribbons.paf and holds it to the committed copy beside
// ribbons-snapshot.tsv; `sha256sum -c` in a directory holding the served file
// reads it
export const AMY1_PAF_SHA256_FILE = `${AMY1_RIBBONS_FILE}.sha256`
export const sha256Of = (bytes: Uint8Array | string) =>
  createHash('sha256').update(bytes).digest('hex')
export const pafSha256Line = (paf: Uint8Array | string) =>
  `${sha256Of(paf)}  ${AMY1_RIBBONS_FILE}\n`
export function pafSha256(line: string) {
  const m = /^([0-9a-f]{64}) {2}(\S+)\n$/.exec(line)
  if (m?.[2] !== AMY1_RIBBONS_FILE) {
    throw new Error(
      `${AMY1_PAF_SHA256_FILE} does not read as one sha256sum line for ${AMY1_RIBBONS_FILE}: ${JSON.stringify(line.slice(0, 100))}`,
    )
  }
  return m[1]!
}

const ROWS_TSV_HEADER =
  'order\tname\tcontig\tstart\tend\tdirection\tgenes\thaplotypes_with_genes'

// A PAF line as the snapshot keeps it (`snapshotLines`): its first nine
// fields and its rk tag
export function pafRibbonFields(line: string) {
  const f = line.split('\t')
  return [...f.slice(0, 9), f[12] ?? ''].join('\t')
}

function ribbonOf(fields: string): ExpectedRibbon {
  const [q, , qs, qe, strand, t, , ts, te] = fields.split('\t')
  if (!q || !t || (strand !== '+' && strand !== '-')) {
    throw new Error(`a ribbon does not read: ${fields}`)
  }
  return {
    fields,
    q,
    qs: Number(qs),
    qe: Number(qe),
    strand,
    t,
    ts: Number(ts),
    te: Number(te),
  }
}

export function amy1Expected(
  ribbonsSnapshot: string,
  copySnapshot: string,
): Amy1Expected {
  const lines = ribbonsSnapshot.trimEnd().split('\n')
  const rows = parseRowsTsv(
    [
      ROWS_TSV_HEADER,
      ...lines
        .filter(l => l.startsWith('row\t'))
        .map(l => l.slice('row\t'.length)),
    ].join('\n'),
  )
  const ribbons = lines
    .filter(l => l.startsWith('ribbon\t'))
    .map(l => ribbonOf(l.slice('ribbon\t'.length)))
  if (ribbons.length === 0) {
    throw new Error(
      'the ribbon snapshot holds no ribbon; refusing an empty answer',
    )
  }
  const copiesOf = new Map<string, ExpectedCopy[]>()
  for (const l of copySnapshot.trimEnd().split('\n').slice(1)) {
    const [h, kind, , start, end, family, strand, flag] = l.split('\t')
    if (kind === 'copy') {
      if (!h || !family || !flag || (strand !== '+' && strand !== '-')) {
        throw new Error(`a copy does not read: ${l}`)
      }
      copiesOf.set(h, [
        ...(copiesOf.get(h) ?? []),
        { start: Number(start), end: Number(end), family, strand, flag },
      ])
    }
  }
  const expected = rows.map((r): ExpectedRow => {
    const grch38 = r.name === GRCH38_NAME
    const copies = grch38
      ? GRCH38_COPIES.map(c => ({ ...c, flag: c.flag ?? 'whole' }))
      : (copiesOf.get(r.name) ?? [])
    if (copies.length === 0) {
      throw new Error(`no copies for ${r.name}; refusing an empty answer`)
    }
    return {
      ...r,
      pafName: `${grch38 ? GRCH38_PANSN : r.name}#${r.contig}`,
      copies: copies.toSorted((a, b) => a.start - b.start),
    }
  })
  return {
    rows: expected,
    ribbons,
    adjacent: expected.slice(1).map((lower, i) => {
      const upper = expected[i]!
      return {
        upper,
        lower,
        ribbons: ribbons.filter(
          r => r.q === upper.pafName && r.t === lower.pafName,
        ),
      }
    }),
  }
}

// A row's copy BED as the ribbon build writes it (<work>/beds) and the page
// build sorts it before bgzip: BED6, then `whole` or `cut`
export const copiesBedText = (row: ExpectedRow) =>
  row.copies
    .map(
      c =>
        `${row.contig}\t${c.start}\t${c.end}\t${c.family}\t0\t${c.strand}\t${c.flag}\n`,
    )
    .join('')
