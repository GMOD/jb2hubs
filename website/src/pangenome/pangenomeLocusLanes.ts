// A locus's own lanes: rows a build picked and aligned to each other, opened
// in place of the walk lanes where the window's own rows are withheld (AMY1).
// Each row draws only its stretch of its contig, at GRCh38's scale, through
// the lanes display's `rows.spans`, so the rows compare in length by eye.

// One row as the ribbon build's rows.tsv writes it: 0-based half-open, the
// reference's row first, on the reference's own sequence name.
export interface LocusRow {
  order: number
  name: string
  contig: string
  start: number
  end: number
  direction: '+' | '-'
  genes: string
}

export interface LocusLanes {
  // the lanes track in the graph config, reading the rows' alignments
  trackId: string
  rows: readonly LocusRow[]
  // how to read the lanes and what they leave out, a paragraph each,
  // printed above them where they show as they open
  about: readonly string[]
  // px each row is given, where the display's own pitch (lanePitch) is too
  // tight for what the rows draw; carried to the lanes page in its query and
  // to the launch's display height
  rowHeight?: number
}

// A row's `rows.spans` value: a 1-based locstring, `[rev]` for a row drawn
// reversed. Bare digits, as `locOf` writes a window.
export const rowSpan = (row: LocusRow) =>
  `${row.contig}:${row.start + 1}-${row.end}${row.direction === '-' ? '[rev]' : ''}`

const WINDOW_STEP_BP = 10_000

// The window the lanes open on: from the reference row's start, as wide as
// the longest row rounded up to 10 kb, so no row runs past the right edge.
export function locusLanesWindow({ rows }: LocusLanes) {
  const [reference] = rows
  if (!reference) {
    throw new Error('a locus lanes entry needs its reference row')
  }
  const longest = Math.max(...rows.map(r => r.end - r.start))
  return {
    chrom: reference.contig,
    start: reference.start,
    end: reference.start + Math.ceil(longest / WINDOW_STEP_BP) * WINDOW_STEP_BP,
  }
}

// The display's rows: the haplotype rows kept and stacked in the build's
// order, each labelled by its name alone, and every row fixed to its span.
// The reference's row is the view's own, so it is neither kept nor sorted;
// its span is keyed by the page's assembly name (`referenceAssembly`).
export function locusLanesRows(
  { rows }: LocusLanes,
  referenceAssembly: string,
) {
  const [reference, ...haplotypes] = rows
  if (!reference) {
    throw new Error('a locus lanes entry needs its reference row')
  }
  const names = haplotypes.map(r => r.name)
  return {
    kept: names,
    sort: names,
    spans: Object.fromEntries<string>([
      [referenceAssembly, rowSpan(reference)],
      ...haplotypes.map((r): [string, string] => [r.name, rowSpan(r)]),
    ]),
    labels: Object.fromEntries(names.map(n => [n, n])),
  }
}
