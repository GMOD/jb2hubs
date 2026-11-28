// What the page asks the graph's layout worker, what the worker answers, and
// the client the page keeps.

import { workerClient } from './pangenomeWorkerClient.ts'

import type { PangenomeLocus } from './pangenomeLoci.ts'
import type { ParsedRegion, WindowGene } from './pangenomeRegion.ts'
import type { AbridgedWalk } from './pangenomeWalkCut.ts'
import type { PangenomeWorker } from './pangenomeWorkerClient.ts'

// The window folded, every difference under this many bp merged into the
// reference, and the haplotypes that then take one route drawn as one thread.
// Unfolded, CFH / CFHR's window is 7,416 nodes and a comb of SNP bubbles;
// folded it is 12.
export const FOLD_BELOW_BP = 1000

// The haplotypes a walk-rows page draws, the same at every locus so no page
// picks its own: four samples of four populations (HG002 Ashkenazi, HG00733
// Puerto Rican, HG02080 Kinh Vietnamese, NA19240 Yoruba), both haplotypes of
// each. HG002 is male, so chrX draws its one.
export const WALK_ROWS_PANEL = [
  'HG002#1',
  'HG002#2',
  'HG00733#1',
  'HG00733#2',
  'HG02080#1',
  'HG02080#2',
  'NA19240#1',
  'NA19240#2',
]

interface Drawing {
  walksUrl: string
  region: ParsedRegion
  // the window's genes, outlined and named on the reference they lie on
  genes: WindowGene[]
}

// The window folded, each lit row's haplotypes in its row's colour
export interface GraphRequest extends Drawing {
  kind: 'graph'
  // the row whose walk is read in full where the file abridged it
  haplotype?: string
  // the haplotypes the map's rows are of, the only walks cut beside the
  // reference's
  haplotypes: string[]
  // the rows to light, the reference's first, each by the haplotype that
  // stands for it, in the colour of its place
  lit: { haplotype: string; members: string[] }[]
  // abridged haplotypes to read in full, beside `haplotype`
  expand: string[]
}

// The walks of `panel`, each read in full, as rows under the reference's
export interface WalkRowsRequest extends Drawing {
  kind: 'walkRows'
  panel: string[]
}

export type DrawingRequest = GraphRequest | WalkRowsRequest

// the drawing's SVG, the walks it draws abridged, the haplotypes in its cut,
// and each lit row by the haplotype that stands for it: the CSS colour its
// lanes are drawn in and the haplotypes they hold
export interface Drawn {
  image: string
  region: ParsedRegion
  abridged: AbridgedWalk[]
  held: string[]
  lit: { haplotype: string; swatch: string; haplotypes: string[] }[]
}

// Whether a window lies over a locus drawn as walk rows
export const drawsWalkRows = (
  loci: readonly Pick<PangenomeLocus, 'chrom' | 'start' | 'end' | 'walkRows'>[],
  region: ParsedRegion,
) =>
  loci.some(
    l =>
      l.walkRows &&
      l.chrom === region.chrom &&
      l.start < region.end &&
      region.start < l.end,
  )

export const windowKey = (
  walksUrl: string,
  { chrom, start, end }: ParsedRegion,
) => `${walksUrl} ${chrom}:${start}-${end}`

// The worker's cut of a window serves the next row's highlight, and a request
// for another window replaces it.
export const layoutClient = (
  spawn: () => PangenomeWorker<DrawingRequest, Drawn>,
) =>
  workerClient(spawn, {
    name: 'graph layout',
    windowOf: ({ walksUrl, region }) => windowKey(walksUrl, region),
  })
