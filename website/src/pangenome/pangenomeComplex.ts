import type { HaplotypeDepartures } from '@gmod/gfa-tabix'

interface Span {
  start: number
  end: number
}

// The page shows a window's rows and graph only where it can place nearly
// every haplotype aligned there and its folded graph reads at a glance; else
// it says it cannot summarize the window and shows neither
export const UNPLACED_SHARE = 0.1
export const READABLE_NODES = 25

export const COMPLEX_REGION =
  'This region is too complex for this page to summarize.'

// Whether a tenth or more of the read's haplotypes are aligned in the window
// but have no row: no call or not read whole
export function tooManyUnplaced(
  haplotypes: readonly HaplotypeDepartures[],
  unplaced: readonly string[],
  window: Span,
) {
  const left = new Set(unplaced)
  const present = haplotypes.filter(
    h =>
      left.has(h.haplotype) &&
      h.covered.some(([a, b]) => a < window.end && b > window.start),
  )
  return present.length >= haplotypes.length * UNPLACED_SHARE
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
