// What the page asks the graph's layout worker, what the worker answers, and
// the client the page keeps.

import { workerClient } from './pangenomeWorkerClient.ts'

import type { MatrixRows } from './pangenomeLinks.ts'
import type { ParsedRegion, WindowGene } from './pangenomeRegion.ts'
import type { AbridgedWalk } from './pangenomeWalkCut.ts'
import type { PangenomeWorker } from './pangenomeWorkerClient.ts'

// The window folded, every difference under this many bp merged into the
// reference, and the haplotypes that then take one route drawn as one thread.
// Unfolded, CFH / CFHR's window is 7,416 nodes and a comb of SNP bubbles;
// folded it is 12.
export const FOLD_BELOW_BP = 1000

// How the page lays the folded window out: bandage-core's stress or FMMM
// force layout
export const GRAPH_LAYOUTS = [
  {
    value: 'stress',
    label: 'Stress',
    about: 'Force-directed, the reference held straight',
  },
  {
    value: 'fmmm',
    label: 'FMMM',
    about: "Force-directed, Bandage's own layout, settled freely",
  },
] as const

export type GraphLayout = (typeof GRAPH_LAYOUTS)[number]['value']

export const graphLayoutOf = (value: string): GraphLayout =>
  GRAPH_LAYOUTS.find(l => l.value === value)?.value ?? 'stress'

// The window folded, each lit row's haplotypes in its row's colour
export interface GraphRequest {
  walksUrl: string
  region: ParsedRegion
  layout: GraphLayout
  // the window's genes, outlined and named on the reference they lie on
  genes: WindowGene[]
  // the row whose walk is read in full where the file abridged it
  haplotype?: string
  // every haplotype of the read, in a row of the map or not, the only walks
  // cut beside the reference's
  haplotypes: string[]
  // those the map's rows are of, drawn alone where the window is too large or
  // too tangled to draw with every haplotype
  placed: string[]
  // the rows to light, the reference's first, each by the haplotype that
  // stands for it, in the colour of its place
  lit: { haplotype: string; members: string[] }[]
  // abridged haplotypes to read in full, beside `haplotype`
  expand: string[]
}

// the drawing's SVG, the differences under how many bp it leaves out (0 where
// it is unfolded), the walks it draws abridged, the haplotypes in its cut,
// each lit row by the haplotype that stands for it: the CSS colour its lanes
// are drawn in and the haplotypes they hold, whether a node carries more than
// one thread, the bands its key counts as drawn paler past their shortest
// lengths, and, where it draws the rows' haplotypes alone, how many it draws
// and how many of the read it leaves out
export interface Drawn {
  image: string
  foldedBelowBp: number
  region: ParsedRegion
  abridged: AbridgedWalk[]
  held: string[]
  lit: { haplotype: string; swatch: string; haplotypes: string[] }[]
  threadsShare: boolean
  paleBands?: { haplotypes: number; leastBp: number }
  rowsOnly?: { drawn: number; others: number }
}

// Haplotypes counted as the map counts the read's: with a call here, not
// read whole, else with no call
export function readGroupsOf(
  haplotypes: readonly string[],
  called: readonly string[],
  notReadWhole: readonly string[],
) {
  const calledSet = new Set(called)
  const notWhole = new Set(notReadWhole)
  const inCalled = haplotypes.filter(h => calledSet.has(h)).length
  const inNotWhole = haplotypes.filter(
    h => !calledSet.has(h) && notWhole.has(h),
  ).length
  return {
    called: inCalled,
    notReadWhole: inNotWhole,
    noCall: haplotypes.length - inCalled - inNotWhole,
  }
}

export const graphHaplotypes = ({ order, omitted }: MatrixRows) => ({
  haplotypes: order.concat(omitted),
  placed: order,
})

export const drawEveryOrPlaced = <T>(
  draw: (haplotypes: string[], rowsOnly?: Drawn['rowsOnly']) => Promise<T>,
  { haplotypes, placed }: Pick<GraphRequest, 'haplotypes' | 'placed'>,
) =>
  draw(haplotypes).catch((e: unknown) => {
    if (
      e instanceof Error &&
      'regionTooLarge' in e &&
      placed.length < haplotypes.length
    ) {
      return draw(placed, {
        drawn: placed.length,
        others: haplotypes.length - placed.length,
      })
    } else {
      throw e
    }
  })

export function threadsShareANode(
  paths: readonly { count?: number; nodeIds: readonly string[] }[],
) {
  const threads = new Map<string, number>()
  for (const { count, nodeIds } of paths) {
    for (const id of count === undefined ? [] : new Set(nodeIds)) {
      threads.set(id, (threads.get(id) ?? 0) + 1)
    }
  }
  return [...threads.values()].some(n => n > 1)
}

// The haplotypes of the bands drawn paler past their shortest group of
// lengths, and the least bp any of them carries there
export function paleBands(
  nodes: readonly {
    siteGroups?: readonly { minLength: number }[]
    walkedBy?: readonly string[]
  }[],
) {
  const pale = nodes.flatMap(({ siteGroups = [], walkedBy = [] }) => {
    const [shortest] = siteGroups
    return shortest && siteGroups.length > 1 ? [{ shortest, walkedBy }] : []
  })
  return pale.length > 0
    ? {
        haplotypes: new Set(pale.flatMap(n => n.walkedBy)).size,
        leastBp: pale.reduce(
          (least, n) => Math.min(least, n.shortest.minLength),
          Infinity,
        ),
      }
    : undefined
}

export const windowKey = (
  walksUrl: string,
  { chrom, start, end }: ParsedRegion,
) => `${walksUrl} ${chrom}:${start}-${end}`

// The worker's cut of a window serves the next row's highlight, and a request
// for another window replaces it.
export const layoutClient = (
  spawn: () => PangenomeWorker<GraphRequest, Drawn>,
) =>
  workerClient(spawn, {
    name: 'graph layout',
    windowOf: ({ walksUrl, region }) => windowKey(walksUrl, region),
  })
