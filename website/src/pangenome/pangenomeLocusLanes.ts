// A locus's own lanes: rows a build picked and aligned to each other, opened
// in place of the walk lanes where the window's own rows are withheld (AMY1)
// or do not say how many copies of a gene a haplotype has (dog AMY2B). Each
// row draws only its stretch of its contig, at the reference's scale, through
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
  // what the row is called on the page, where its name says too little
  label?: string
}

// A picture drawn beforehand, shown above the lanes
export interface LocusFigure {
  src: string
  width: number
  height: number
  alt: string
  // what each line is, in the figure's own colours
  key: { color: string; name: string; text: string }[]
  // the genes it marks: `outline` round the DNA that holds one, or a `line`
  // beside it
  genes?: { color: string; mark: 'outline' | 'line'; name: string }[]
  // how to read it, a paragraph each, under the key
  notes: string[]
}

export interface LocusLanes {
  // the lanes track in the graph config, reading the rows' alignments
  trackId: string
  rows: readonly LocusRow[]
  // the lanes' heading
  title: string
  // The graph of the locus. With one, the lanes stand for the locus
  // (`lanesAlone`)
  figure?: LocusFigure
  // The lanes stand for the locus with no figure (`lanesAlone`): SMN's graph is
  // a bare thread, so there is none to draw or to open
  alone?: boolean
  // how to read the lanes and what they leave out, a paragraph each,
  // printed above them where they show as they open
  about: readonly string[]
  // Every row is joined to the reference rather than to the row beside it, and
  // this many of them stack over the reference's. The track has to set
  // `rows.field: 'refName'` (buildHprcFcgrLanes.py)
  above?: number
  // The page's heading names the stretch the reference's row draws in place of
  // the locus's window, which is narrower
  headed?: boolean
  // px each row is given, where the display's own pitch (lanePitch) is too
  // tight for what the rows draw; carried to the lanes page in its query and
  // to the launch's display height
  rowHeight?: number
  // px of width from which the rows' names clear the genes they print beside;
  // a narrower page prints each name above its row. Unset where the display
  // prints them above at every width
  inlineFrom?: number
}

// Whether the page opens the lanes and never the walks' graph, in JBrowse
// either, and does not say its changes are unlisted
export const lanesAlone = (lanes?: LocusLanes) =>
  lanes !== undefined && (lanes.figure !== undefined || lanes.alone === true)

// A row's `rows.spans` value: a 1-based locstring, `[rev]` for a row drawn
// reversed. Bare digits, as `locOf` writes a window.
export const rowSpan = (row: LocusRow) =>
  `${row.contig}:${row.start + 1}-${row.end}${row.direction === '-' ? '[rev]' : ''}`

// The stretch the reference's row draws
export function referenceStretch({ rows }: LocusLanes) {
  const [reference] = rows
  if (!reference) {
    throw new Error('a locus lanes entry needs its reference row')
  }
  const { contig, start, end } = reference
  return { chrom: contig, start, end }
}

// The name a row's span goes by. Joined to the reference, a row is one contig
// of its genome, which the display writes so
const spanName = ({ name, contig }: LocusRow, joinedToReference: boolean) =>
  joinedToReference ? `{${name}}${contig}` : name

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
// order, each labelled by its label or else its name, and every row fixed to its
// span.
// The reference's row is the view's own, so it is never kept, and sorted only
// where rows stack over it (`above`); its span is keyed by the page's assembly
// name (`referenceAssembly`).
export function locusLanesRows(
  { rows, above }: LocusLanes,
  referenceAssembly: string,
) {
  const [reference, ...haplotypes] = rows
  if (!reference) {
    throw new Error('a locus lanes entry needs its reference row')
  }
  const names = haplotypes.map(r => r.name)
  return {
    kept: names,
    sort:
      above === undefined
        ? names
        : names.toSpliced(above, 0, referenceAssembly),
    spans: Object.fromEntries<string>([
      [referenceAssembly, rowSpan(reference)],
      ...haplotypes.map((r): [string, string] => [
        spanName(r, above !== undefined),
        rowSpan(r),
      ]),
    ]),
    labels: Object.fromEntries([
      ...(reference.label
        ? [[referenceAssembly, reference.label] as const]
        : []),
      ...haplotypes.map(r => [r.name, r.label ?? r.name] as const),
    ]),
  }
}
