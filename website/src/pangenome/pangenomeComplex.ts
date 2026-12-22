import { panSNHaplotype } from '@gmod/gfa-tabix'

import { EXCLUDED_SAMPLES } from './pangenomeSvStates.ts'

import type { MatrixRows } from './pangenomeLinks.ts'
import type { CutDeparture } from './pangenomeWalkCut.ts'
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

export const SYNTENY_LINK = 'Multiway synteny'
export const NOT_LISTED = 'Changes here are not listed.'
export const GRAPH_SHOWN_NOTE = `${NOT_LISTED} The graph shows the paths haplotypes take here.`
export const NOT_DRAWN = 'The graph is not drawn here.'
// In place of the JBrowse button where a window has no launch: over a
// `graphCollapsed` locus of a dataset whose callset takes the bubbles launch's
// place (regionLaunches)
export const NOTHING_DRAWS = 'Nothing draws legibly at this window.'

export const alignedIn = (
  haplotypes: readonly HaplotypeDepartures[],
  window: Span,
) =>
  haplotypes
    .filter(h => h.covered.some(([a, b]) => a < window.end && b > window.start))
    .map(h => h.haplotype)

// The haplotypes the page compares: none of the reference's or an excluded
// sample's, as checkPangenomeGraphs reads them
export function compared(haplotypes: readonly string[], reference: string) {
  const left = new Set([reference].concat(EXCLUDED_SAMPLES))
  return haplotypes.filter(
    h => !left.has((panSNHaplotype(h) ?? h).split('#')[0] ?? h),
  )
}

// A window whose changes are not listed picks its graph's opening haplotype
// and its lanes by name from the compared haplotypes with a call, read whole,
// never by its rows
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
// drawn all leave a haplotype out. A window with no rows
// to show passes its forms, so only no call or not read whole leaves one out.
// A window with none aligned, as where the walk file lacks the sequence, is
// not judged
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

interface PaintedGraph {
  nodes: readonly {
    id: string
    length: number
    stable?: { start: number }
  }[]
  edges: readonly {
    from: string
    to: string
    fromStrand?: '+' | '-'
    toStrand?: '+' | '-'
    pathIds?: string[]
  }[]
  paths?: readonly {
    name: string
    nodeIds: readonly string[]
    members?: string[]
    count?: number
  }[]
  referencePath?: string
}

// Whether a haplotype in a drawn graph has a change of `bp` or more that the
// graph draws no branch for: a departure of `bp` or more of its own or of
// the reference's, leaving or rejoining the reference in the window, with no
// link off the reference's route on its threads within `bp` of its two ends,
// strand included, and no arrow at either end of one of its threads there.
// Such a change draws as the reference's line: HG00099#2's 12 kb deletion
// at chr10:46.83 Mb, running past the window's end, stopped its thread with
// no arch and no arrow, and ten haplotypes' 30-54 kb replacements at
// chr15:20.31 Mb, their sequence missing from the graph, drew as the line
export function changeWithoutBranch(
  departures: readonly CutDeparture[],
  { nodes, edges, paths = [], referencePath }: PaintedGraph,
  arrows: readonly { node: string; side: 'start' | 'end' }[],
  window: Span,
  bp: number,
) {
  const reference = paths.find(
    p =>
      p.name === referencePath ||
      (referencePath !== undefined && p.members?.includes(referencePath)),
  )?.name
  const onReference = new Map(
    nodes.flatMap(n =>
      n.stable
        ? [[n.id, { start: n.stable.start, end: n.stable.start + n.length }]]
        : [],
    ),
  )
  const haplotypesOf = new Map(
    paths.map(p => [
      p.name,
      p.count === undefined
        ? []
        : (p.members ?? [p.name]).map(w => panSNHaplotype(w) ?? w),
    ]),
  )
  // the reference spans each haplotype's threads mark a change over: each
  // link off the reference's route from where it leaves its from node to
  // where it enters its to node, and each arrow at its place
  const marked = new Map<string, Span[]>()
  const mark = (threads: readonly string[], at: number[]) => {
    if (at.length > 0) {
      const span = {
        start: at.reduce((a, b) => Math.min(a, b)),
        end: at.reduce((a, b) => Math.max(a, b)),
      }
      for (const h of threads.flatMap(t => haplotypesOf.get(t) ?? [])) {
        marked.set(h, (marked.get(h) ?? []).concat(span))
      }
    }
  }
  const sideOf = (id: string, side: 'start' | 'end') => {
    const at = onReference.get(id)
    return at === undefined ? [] : [side === 'start' ? at.start : at.end]
  }
  const linkEnds = (l: PaintedGraph['edges'][number]) => [
    ...sideOf(l.from, l.fromStrand === '-' ? 'start' : 'end'),
    ...sideOf(l.to, l.toStrand === '-' ? 'end' : 'start'),
  ]
  for (const l of edges) {
    if (reference !== undefined && !l.pathIds?.includes(reference)) {
      mark(l.pathIds ?? [], linkEnds(l))
    }
  }
  for (const { node, side } of arrows) {
    const at = onReference.has(node)
      ? sideOf(node, side)
      : edges.filter(l => l.from === node || l.to === node).flatMap(linkEnds)
    mark(
      paths
        .filter(p => p.nodeIds[0] === node || p.nodeIds.at(-1) === node)
        .map(p => p.name),
      at,
    )
  }
  const held = new Set([...haplotypesOf.values()].flat())
  const inside = (pos: number) => pos >= window.start && pos <= window.end
  return departures.some(d => {
    const h = panSNHaplotype(d.name) ?? d.name
    const start = Math.min(d.leavePos, d.rejoinPos)
    const end = Math.max(d.leavePos, d.rejoinPos)
    return (
      held.has(h) &&
      (d.ownBp >= bp || end - start >= bp) &&
      (inside(d.leavePos) || inside(d.rejoinPos)) &&
      !(marked.get(h) ?? []).some(s => s.start <= end + bp && s.end >= start - bp)
    )
  })
}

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
  nodes,
  branches,
  unbranched = false,
  leavesOutMany = false,
  error,
  pending,
}: {
  unplaced: boolean
  nodes?: number
  branches?: boolean
  // a change the drawing gives no branch (changeWithoutBranch)
  unbranched?: boolean
  leavesOutMany?: boolean
  error?: unknown
  pending: boolean
}) {
  const graph =
    !graphRefused(error) &&
    !unbranched &&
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
