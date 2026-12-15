import type { HaplotypeDepartures } from '@gmod/gfa-tabix'

interface Span {
  start: number
  end: number
}

// The page shows a window's rows and graph only where it can place nearly
// every haplotype aligned there in a row it shows and its folded graph reads
// at a glance; else it says it cannot summarize the window and shows neither
export const UNPLACED_SHARE = 0.1
export const READABLE_NODES = 25

export const COMPLEX_REGION =
  'This region is too complex for this page to summarize.'

export const alignedIn = (
  haplotypes: readonly HaplotypeDepartures[],
  window: Span,
) =>
  haplotypes
    .filter(h => h.covered.some(([a, b]) => a < window.end && b > window.start))
    .map(h => h.haplotype)

// Whether a tenth or more of the haplotypes aligned in the window are in none
// of `rows`: the rows the page shows, where no call, not read whole, set apart
// from the reference row, an inversion's form, a form under minCarriers and
// the rows past those drawn all leave a haplotype out. A window with no rows
// to show passes its forms, so only no call or not read whole leaves one out
export function tooManyUnplaced(
  aligned: readonly string[] | undefined,
  rows: readonly { members: readonly string[] }[],
) {
  const inRows = new Set(rows.flatMap(r => r.members))
  return aligned
    ? aligned.filter(h => !inRows.has(h)).length >=
        aligned.length * UNPLACED_SHARE
    : false
}

// Whether the graph refused the window, or folded it to more nodes than read
export const graphTooComplex = ({
  nodes,
  error,
}: {
  nodes?: number
  error?: unknown
}) =>
  (error instanceof Error && 'regionTooLarge' in error) ||
  (nodes ?? 0) > READABLE_NODES
