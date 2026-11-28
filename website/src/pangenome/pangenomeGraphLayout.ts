// What the page asks the focused-row graph's layout worker, what the worker
// answers, and the client the page keeps.

import { workerClient } from './pangenomeWorkerClient.ts'

import type { PangenomeLocus } from './pangenomeLoci.ts'
import type { ParsedRegion, WindowGene } from './pangenomeRegion.ts'
import type { AbridgedWalk } from './pangenomeWalkCut.ts'
import type { PangenomeWorker } from './pangenomeWorkerClient.ts'

export interface GraphRequest {
  walksUrl: string
  // The windows to draw, widest first: the first whose cut the page can draw
  // is the one drawn.
  regions: ParsedRegion[]
  // the row whose walk is read in full where the file abridged it
  haplotype?: string
  // the haplotypes the map's shares are of, the only walks cut beside the
  // reference's
  haplotypes: string[]
  // the rows to light, the reference's first, each by the haplotype that
  // stands for it, in the colour of its place
  lit: { haplotype: string; members: string[] }[]
  // abridged haplotypes to read in full, beside `haplotype`
  expand: string[]
  // the window's genes, outlined and named on the reference they lie on
  genes: WindowGene[]
}

// the graph's SVG, which of the regions it is of, the walks it draws
// abridged, and each lit row by the haplotype that stands for it: the CSS
// colour its lanes are drawn in and the haplotypes they hold
export interface Drawn {
  image: string
  region: ParsedRegion
  abridged: AbridgedWalk[]
  lit: { haplotype: string; swatch: string; haplotypes: string[] }[]
}

// The windows a row's graph may be drawn over, widest first: the whole
// window, then the row's own change, or that change alone where the window
// lies over a locus drawn per row
export const graphRegions = (
  loci: readonly Pick<
    PangenomeLocus,
    'chrom' | 'start' | 'end' | 'graphPerRow'
  >[],
  region: ParsedRegion,
  change: ParsedRegion | undefined,
) =>
  loci.some(
    l =>
      l.graphPerRow &&
      l.chrom === region.chrom &&
      l.start < region.end &&
      region.start < l.end,
  )
    ? change
      ? [change]
      : []
    : [region, ...(change ? [change] : [])]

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
    windowOf: ({ walksUrl, regions }) =>
      regions[0] ? windowKey(walksUrl, regions[0]) : walksUrl,
  })
