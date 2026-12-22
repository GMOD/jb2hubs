// A window of a graph cut out of its haplotype walk file (`gfa-to-tabix
// --walks`), as the tables of the GFA Bandage draws: the reference over the
// window, every haplotype's walk through it, and the nodes and links they
// visit. @gmod/gfa-tabix's contained getGraphForRange keeps each walk within the
// window, so a copy-number locus draws the window rather than every detour.
// Where the file abridged a walk, a placeholder node stands in for each of its
// runs off the reference, unless `expand` names its haplotype.

import {
  RegionTooLargeError,
  WALK_BUDGETS,
  WalkFile,
  panSNHaplotype,
} from '@gmod/gfa-tabix'
import { isLoadedBackbone } from '@jbrowse/bandage-core/anchoredNodes'
import { pathWalk } from '@jbrowse/bandage-core/pathAnchoring'
import { PathVisits } from '@jbrowse/bandage-core/pathVisits'

import { PageFile } from './pangenomeTabix.ts'

import type { ParsedRegion } from './pangenomeRegion.ts'
import type { GraphTables } from '@gmod/gfa-tabix'
import type { Graph } from '@jbrowse/bandage-core/types'

// bp of the reference's path kept past each end, the context panbandage cuts
const CONTEXT_BP = 1000

// The most nodes the page lays out. LPA's KIV-2 window, the largest an example
// draws, holds 22,357.
const NODE_LIMIT = 30_000

// The most placeholders a cut keeps: one stands in for each run off the
// reference of each abridged walk, and `nodeLimit` does not count them. The
// fold merges nearly all of them, so HLA's per-row cuts draw with 363,766,
// while its whole 90 kb window holds 1,189,936 and is refused.
const PLACEHOLDER_LIMIT = 500_000

const files = new Map<string, WalkFile>()

const idxUrlOf = (url: string) => url.replace(/(?=$|[?#])/, '.idx')

export function walkFile(url: string) {
  let file = files.get(url)
  if (!file) {
    file = new WalkFile({
      walksFilehandle: new PageFile(url),
      idxFilehandle: new PageFile(idxUrlOf(url)),
    })
    files.set(url, file)
  }
  return file
}

// `haplotypes`, where given, are the only walks cut beside the reference's
export async function cutWalks(
  walks: WalkFile,
  { chrom, start, end }: ParsedRegion,
  expand: string[] = [],
  haplotypes?: string[],
  signal?: AbortSignal,
  nodeLimit = NODE_LIMIT,
) {
  const { tables } = await walks.getGraphForRange(chrom, start, end, {
    context: CONTEXT_BP,
    byteBudget: WALK_BUDGETS.byteBudget,
    nodeLimit,
    placeholderLimit: PLACEHOLDER_LIMIT,
    contained: true,
    unabridged: expand.length > 0 ? { only: expand } : 'none',
    haplotypes,
    signal,
  })
  return tables
}

// The window's walks as runs off the reference, which fold without a step or
// a placeholder for each of them: HLA class II's and KIR's windows, which the
// cut refuses, read in about a second and fold to 66 and 43 nodes, the nodes,
// links and threads their cuts fold to with no limits.
export const runsOfWindow = (
  walks: WalkFile,
  { chrom, start, end }: ParsedRegion,
  haplotypes?: string[],
) =>
  walks.getRunsForRange(chrom, start, end, {
    context: CONTEXT_BP,
    byteBudget: WALK_BUDGETS.byteBudget,
    contained: true,
    haplotypes,
  })

// The window cut, or, where the cut's limits refuse it, read as runs
export const readWindow = (
  walks: WalkFile,
  region: ParsedRegion,
  expand: string[] = [],
  haplotypes?: string[],
  nodeLimit = NODE_LIMIT,
) =>
  cutWalks(walks, region, expand, haplotypes, undefined, nodeLimit).then(
    tables => ({ tables, runs: undefined }),
    async (e: unknown) => {
      if (e instanceof RegionTooLargeError) {
        return {
          tables: undefined,
          runs: await runsOfWindow(walks, region, haplotypes),
        }
      }
      throw e
    },
  )

// A walk's departure from the reference between two of its pieces: its own bp
// between them and where it leaves and rejoins the reference
export interface CutDeparture {
  name: string
  ownBp: number
  leavePos: number
  rejoinPos: number
}

// A run piece's end that a departure leaves or rejoins at, by gfa-tabix's
// END_KINDS: `beyond` and `elsewhere`
const DEPARTING_END = new Set([0, 1])

// The departures a window's read holds: the cut's departure records, or, read
// as runs, those of the walks with no piece here and, for each piece, the
// departure that rejoins it at its first stretch and the one that leaves it at
// its last
export function cutDepartures({
  tables,
  runs,
}: Awaited<ReturnType<typeof readWindow>>): CutDeparture[] {
  const listed = tables?.departures ?? runs.departing
  const records = listed.names.map((name, k) => ({
    name,
    ownBp: listed.ownBp[k]!,
    leavePos: listed.leavePos[k]!,
    rejoinPos: listed.rejoinPos[k]!,
  }))
  if (!runs) {
    return records
  }
  const { walks, stretches } = runs
  // where a walk enters a stretch, and where it leaves it
  const enters = (i: number) =>
    stretches.starts[i]! + (stretches.against[i] ? stretches.bp[i]! : 0)
  const leaves = (i: number) =>
    stretches.starts[i]! + (stretches.against[i] ? 0 : stretches.bp[i]!)
  return records.concat(
    walks.names.flatMap((name, p) => {
      const first = walks.offsets[p]!
      const last = walks.offsets[p + 1]! - 1
      return last < first
        ? []
        : [
            ...(DEPARTING_END.has(walks.before.kinds[p]!)
              ? [
                  {
                    name,
                    ownBp: walks.before.ownBp[p]!,
                    leavePos: walks.before.pos[p]!,
                    rejoinPos: enters(first),
                  },
                ]
              : []),
            ...(DEPARTING_END.has(walks.after.kinds[p]!)
              ? [
                  {
                    name,
                    ownBp: walks.after.ownBp[p]!,
                    leavePos: leaves(last),
                    rejoinPos: walks.after.pos[p]!,
                  },
                ]
              : []),
          ]
    }),
  )
}

const haplotypeOf = (name: string) => panSNHaplotype(name) ?? name

interface FoldedPath {
  name: string
  members?: string[]
  count?: number
}

// Each thread of a folded graph split by the rows to light: a path per
// thread and row whose haplotypes take it, holding that row's walks on it and
// counting its haplotypes, and one for the rest of the thread. A row then
// lights its own haplotypes on every route they take, each lane counting
// those on it, and no others: HBA's deletion row of 30 lights a lane of 29
// and one of 1. Each lane follows the thread's walk, which reads its strands.
// The links name the paths that take them.
export function splitByRows<
  P extends FoldedPath,
  E extends { pathIds?: string[] },
>(
  paths: readonly P[],
  edges: readonly E[],
  rows: readonly { members: readonly string[] }[],
) {
  const rowOf = new Map(
    rows.flatMap((row, i) => row.members.map(h => [h, i] as const)),
  )
  const parted = paths.map(path => {
    const byRow = new Map<number, string[]>()
    for (const walk of path.count === undefined
      ? []
      : (path.members ?? [path.name])) {
      const row = rowOf.get(haplotypeOf(walk)) ?? -1
      const held = byRow.get(row)
      if (held) {
        held.push(walk)
      } else {
        byRow.set(row, [walk])
      }
    }
    const parts = [...byRow].map(([row, walks]) => {
      const haplotypes = [...new Set(walks.map(haplotypeOf))]
      return {
        row,
        haplotypes,
        path: {
          ...path,
          name: row < 0 ? `${path.name} · other` : `${path.name} · ${row}`,
          members: walks,
          count: haplotypes.length,
          walk: path.name,
        },
      }
    })
    return { path, parts: parts.some(p => p.row >= 0) ? parts : [] }
  })
  const namesOf = new Map(
    parted.map(({ path, parts }) => [
      path.name,
      parts.length > 0 ? parts.map(p => p.path.name) : [path.name],
    ]),
  )
  return {
    paths: parted.flatMap(({ path, parts }) =>
      parts.length > 0 ? parts.map(p => p.path) : [path],
    ),
    edges: edges.map(edge =>
      edge.pathIds
        ? {
            ...edge,
            pathIds: edge.pathIds.flatMap(name => namesOf.get(name) ?? [name]),
          }
        : edge,
    ),
    lanes: parted.flatMap(({ parts }) =>
      parts.flatMap(({ row, haplotypes, path }) =>
        row >= 0 ? [{ row, name: path.name, haplotypes }] : [],
      ),
    ),
  }
}

// A walk piece whose first and last reference steps both read the reference
// backwards lies the other way round on its contig, as GSTT1's "37 kb
// replaced by 6 bp" haplotype does, and bandage-core would mark its whole
// length as read backwards. Each such piece is turned round, its steps
// reversed and each strand flipped, so it reads the reference's way and an
// inversion inside it reads backwards over the inverted stretch alone. Only
// the order of the piece's own steps and visits and their strands change:
// every path, member, count, link and visit is kept. A piece whose two ends
// disagree is left as it is.
export function turnedContigs<
  G extends Pick<Graph, 'nodes' | 'paths' | 'pathVisits'>,
>(graph: G): G {
  const visits = graph.pathVisits
  if (!visits || !graph.paths) {
    return graph
  }
  const byId = new Map(graph.nodes.map(node => [node.id, node]))
  // each step's visit, replayed in the order bandage-core reads them
  const next = visits.replay()
  const visitsOf = graph.paths.map(path => {
    const walk = visits.pathIndex(pathWalk(visits, path))
    return path.nodeIds.map(id => {
      const node = byId.get(id)
      return node ? next(visits.slot(node.name), walk) : -1
    })
  })
  const reversed = visits.reversed.slice()
  const start = visits.start.slice()
  const paths = graph.paths.map((path, r) => {
    const at = visitsOf[r]!
    const against = path.nodeIds.flatMap((id, i) => {
      const node = byId.get(id)
      return isLoadedBackbone(node) && at[i]! >= 0
        ? [(visits.reversed[at[i]!] === 1) !== (node.stable.strand === '-')]
        : []
    })
    if (!against[0] || !against.at(-1) || at.some(visit => visit < 0)) {
      return path
    }
    // the piece's visits to each node, in the order it steps them, are
    // handed out the other way round, each read the other way
    const byNode = new Map<string, number[]>()
    path.nodeIds.forEach((id, i) => {
      const held = byNode.get(id)
      if (held) {
        held.push(at[i]!)
      } else {
        byNode.set(id, [at[i]!])
      }
    })
    for (const held of byNode.values()) {
      held.forEach((visit, k) => {
        const from = held[held.length - 1 - k]!
        reversed[visit] = 1 - visits.reversed[from]!
        start[visit] = visits.start[from]!
      })
    }
    return { ...path, nodeIds: path.nodeIds.toReversed() }
  })
  return paths.every((path, r) => path === graph.paths![r])
    ? graph
    : {
        ...graph,
        paths,
        pathVisits: new PathVisits({
          segments: visits.segments,
          offsets: visits.offsets,
          path: visits.path,
          start,
          reversed,
          paths: visits.paths,
          samples: visits.samples,
        }),
      }
}

export interface AbridgedWalk {
  haplotype: string
  steps: number
  bp: number
}

// Each haplotype the cut left abridged, with the steps the walk file abridged
// across its walks and departures, and the bp of the placeholders standing for
// its runs off the reference, each counted once though a walk and its
// departure both step on it
export function abridgedWalks({
  nodes,
  walks,
  departures,
}: GraphTables): AbridgedWalk[] {
  const steps = new Map<string, number>()
  const placeholders = new Map<string, Set<number>>()
  const add = (name: string, held: Int32Array, count = 0) => {
    const haplotype = panSNHaplotype(name) ?? name
    if (count > 0) {
      steps.set(haplotype, (steps.get(haplotype) ?? 0) + count)
    }
    for (const i of held) {
      if (nodes.placeholders?.[i]) {
        placeholders.set(
          haplotype,
          (placeholders.get(haplotype) ?? new Set<number>()).add(i),
        )
      }
    }
  }
  walks.names.forEach((name, p) => {
    add(
      name,
      walks.steps.subarray(walks.offsets[p], walks.offsets[p + 1]),
      walks.abridgedSteps?.[p],
    )
  })
  departures.names.forEach((name, k) => {
    add(
      name,
      departures.steps.subarray(
        departures.offsets[k],
        departures.offsets[k + 1],
      ),
      departures.abridgedSteps?.[k],
    )
  })
  return Array.from(steps, ([haplotype, count]) => {
    let bp = 0
    for (const i of placeholders.get(haplotype) ?? []) {
      bp += nodes.lengths[i] ?? 0
    }
    return { haplotype, steps: count, bp }
  })
}
