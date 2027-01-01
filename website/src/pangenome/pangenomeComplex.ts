import { panSNHaplotype } from '@gmod/gfa-tabix'

import { EXCLUDED_SAMPLES } from './pangenomeSvStates.ts'

import type { MatrixRows } from './pangenomeLinks.ts'
import type { HaplotypeDepartures } from '@gmod/gfa-tabix'

interface Span {
  start: number
  end: number
}

// The page lists a window's changes as rows only where it can place nearly
// every haplotype aligned there in a row it shows. Else it shows no rows and
// says so, with the graph where it reads with no row to light it
export const UNPLACED_SHARE = 0.1
// The most nodes a folded graph reads at with no rows beside it. Beside rows
// the worker's own limit holds: KIR's window folds to 43 and reads, each row
// lighting its route
export const READABLE_NODES = 25

// The most nodes a folded window may hold
const FOLDED_NODE_LIMIT = 100
// The most threads one may draw, each a route some haplotype takes. Nodes do not
// tell a tangle: HLA class II's 82 read, and AMY1's 45 to 69 are a knot of 103
// threads. Of 16 HPRC windows with copies or haplotypes of their own, those that
// read have 38 or fewer (LPA), and the next after AMY1 is NBPF with 275
// (bandage-core 45, 2027-01-01)
const FOLDED_THREAD_LIMIT = 70

// Why a folded graph is too tangled to read, if it is
export function tangle({
  nodes,
  paths = [],
}: {
  nodes: readonly unknown[]
  paths?: readonly unknown[]
}) {
  const left = "Even with differences under 1 kb left out, this window's graph"
  return nodes.length > FOLDED_NODE_LIMIT
    ? `${left} has ${nodes.length} nodes, too tangled to read; the page draws at most ${FOLDED_NODE_LIMIT}.`
    : paths.length > FOLDED_THREAD_LIMIT
      ? `${left} has ${paths.length} routes, too tangled to read; the page draws at most ${FOLDED_THREAD_LIMIT}.`
      : undefined
}

export const SYNTENY_LINK = 'Multiway synteny'
export const NOT_LISTED = 'Changes here are not listed.'
export const GRAPH_SHOWN_NOTE = `${NOT_LISTED} The graph shows the paths haplotypes take here.`
export const NOT_DRAWN = 'The graph is not drawn here.'
// In the place of a graph that would be one straight line (`straightLine`),
// before the caption that it would have. It says nothing is there, so it is
// only true where every haplotype the dataset compares is aligned in the
// window; where some are not, `SOME_UNKNOWN` takes its place. Typed NPHP1 said
// these words over a window only 122 of 462 haplotypes are aligned in
export const NOTHING_TO_PLOT = 'Nothing to plot here.'
// The same place, where some of the compared haplotypes are unknown in the
// window: what is unknown, and what the one line of the drawing means. It
// counts nothing, since the page states no counts of haplotypes
export const SOME_UNKNOWN =
  'Some haplotypes are unknown here, and the rest take one route.'
// In place of the JBrowse button where a window has no launch, over a
// `graphCollapsed` locus of a dataset whose callset takes the bubbles launch's
// place (regionLaunches), and no rows
export const NOTHING_DRAWS = 'Nothing draws legibly at this window.'
// In the same place over a `wrongCopy` or `wrongGraph` locus
export const WRONG_COPY =
  'This graph mixes up near-identical gene copies here, so it is not shown.'

// What a page without rows says in place of the JBrowse button where its window
// has no launch
export const nothingShown = ({
  wrongCopy,
  wrongGraph,
}: {
  wrongCopy?: boolean
  wrongGraph?: boolean
}) => (wrongCopy || wrongGraph ? WRONG_COPY : NOTHING_DRAWS)

// The reference a haplotype's walks cover, less what lies across a gap: a run
// of N in its assembly or in the reference, or contig the graph left out. The
// walk's line stops at one, as where a contig ends. A gap with no reference
// between its sides takes 1 bp
export const walkedSpans = ({
  covered,
  departures,
}: Pick<HaplotypeDepartures, 'covered' | 'departures'>) =>
  departures
    .filter(d => d.gap)
    .reduce(
      (spans, { refStart, refEnd }) =>
        spans.flatMap(([a, b]) =>
          [
            [a, Math.min(b, refStart)] as [number, number],
            [Math.max(a, refEnd, refStart + 1), b] as [number, number],
          ].filter(([start, end]) => start < end),
        ),
      covered,
    )

export const alignedIn = (
  haplotypes: readonly HaplotypeDepartures[],
  window: Span,
) =>
  haplotypes
    .filter(h =>
      walkedSpans(h).some(([a, b]) => a < window.end && b > window.start),
    )
    .map(h => h.haplotype)

// Whether a haplotype has no call over `floorBp` or more in the window, of the
// reference or of its own. It may then have a change there that nobody knows of
export const hasNoCall = (
  { departures }: Pick<HaplotypeDepartures, 'departures'>,
  window: Span,
  floorBp: number,
) =>
  departures.some(
    d =>
      d.gap === true &&
      d.refStart <= window.end &&
      d.refEnd >= window.start &&
      Math.max(d.refEnd - d.refStart, d.altLength) >= floorBp,
  )

// The haplotypes the page compares: none of the reference's or an excluded
// sample's, as checkPangenomeGraphs reads them
export function compared(haplotypes: readonly string[], reference: string) {
  const left = new Set([reference].concat(EXCLUDED_SAMPLES))
  return haplotypes.filter(
    h => !left.has((panSNHaplotype(h) ?? h).split('#')[0] ?? h),
  )
}

// A window with no row to open its graph on, as where its changes are not
// listed or no haplotype's differ from the reference's, picks the graph's
// opening haplotype, and where not listed its lanes, by name from the
// compared haplotypes with a call, read whole, never by its rows
export const refusedPicks = (
  {
    matrixRows,
    notReadWhole,
  }: { matrixRows: MatrixRows; notReadWhole: readonly string[] },
  reference: string,
) => {
  const cut = new Set(notReadWhole)
  return compared(matrixRows.order, reference)
    .filter(h => !cut.has(h))
    .toSorted()
}

// Whether a tenth or more of the haplotypes aligned in the window are in none
// of `rows`: the rows the page shows, where no call, not read whole, set apart
// from the reference row, a form under minCarriers and the rows past those
// drawn all leave a haplotype out. A window with no rows to show passes its forms
// less the haplotypes with a gap (`hasNoCall`): each lacks a call over a stretch
// of its own, which too few share for a row, and the page can't say they are
// alike. A window with none aligned, as where the walk file lacks the sequence,
// is not judged
export function tooManyUnplaced(
  aligned: readonly string[] | undefined,
  rows: readonly { members: readonly string[] }[],
) {
  return aligned && aligned.length > 0
    ? leavesOutATenth(
        aligned,
        rows.flatMap(r => r.members),
      )
    : false
}

const leavesOutATenth = (
  aligned: readonly string[],
  kept: readonly string[],
) => {
  const held = new Set(kept)
  return (
    aligned.filter(h => !held.has(h)).length >= aligned.length * UNPLACED_SHARE
  )
}

// Whether the graph's reader or worker refused the window
export const graphRefused = (error?: unknown) =>
  error instanceof Error && 'regionTooLarge' in error

// Whether a graph with no rows beside it folded to more nodes than read alone
export const tooManyNodesAlone = (nodes?: number) =>
  (nodes ?? 0) > READABLE_NODES

// Whether a folded graph offers a haplotype a choice: some node end holds
// more than one link, or a link returns to its own node. Else it is one path,
// or several unbranched pieces. A link leaves its from node's end (its start
// where read reversed) and enters its to node's start (its end where reversed)
export function showsAlternativePath(
  links: readonly {
    from: string
    to: string
    fromStrand?: '+' | '-'
    toStrand?: '+' | '-'
  }[],
) {
  const ends = links.flatMap(l => [
    `${l.from} ${l.fromStrand === '-' ? 'start' : 'end'}`,
    `${l.to} ${l.toStrand === '-' ? 'end' : 'start'}`,
  ])
  return links.some(l => l.from === l.to) || new Set(ends).size < ends.length
}

// Whether a page whose window was read has no rows, withholds none, and its
// graph came out as one straight line. The drawing says so itself: a second test,
// read off the walks, called 8 of 184 such pages wrong (2026-12-30)
export const straightLine = ({
  rows,
  unplaced,
  drawing,
}: {
  rows: boolean
  unplaced: boolean
  drawing?: { branches: boolean }
}) => !rows && !unplaced && drawing?.branches === false

// Whether a graph leaves out a tenth or more of the compared haplotypes
// aligned in the window, by the row test's share
export const graphLeavesOutMany = (
  aligned: readonly string[],
  drawn: readonly string[],
) => leavesOutATenth(aligned, drawn)

// What a window's answer shows: its rows unless too many haplotypes are in
// none, its graph unless the graph tests refuse it, and a note where either
// is withheld. A window whose rows are withheld says so as soon as its walks
// are read, while its graph is still being tried: LPA's window said nothing for
// the seconds its graph took to cut, then only that. The note about a graph
// waits for the drawing to settle
export function answerParts({
  unplaced,
  asked = true,
  nodes,
  branches,
  leavesOutMany = false,
  error,
  pending,
}: {
  unplaced: boolean
  // false where a window with rows has no launch, and so no graph
  asked?: boolean
  nodes?: number
  branches?: boolean
  leavesOutMany?: boolean
  error?: unknown
  pending: boolean
}) {
  const graph =
    asked &&
    !graphRefused(error) &&
    !(
      unplaced &&
      (tooManyNodesAlone(nodes) || branches === false || leavesOutMany)
    )
  const drawn = graph && nodes !== undefined && error === undefined
  return {
    rows: !unplaced,
    graph,
    note: unplaced
      ? drawn && !pending
        ? GRAPH_SHOWN_NOTE
        : NOT_LISTED
      : pending || graph
        ? undefined
        : NOT_DRAWN,
  }
}
