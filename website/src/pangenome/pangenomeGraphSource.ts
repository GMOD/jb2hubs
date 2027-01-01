// What the page's graph is drawn from: the walk file the rows are read from, or,
// where a sidecar gives the rows, the walks beside it, whose haplotypes have a
// suffix that the sidecar's names lack ("AKR_J#1" for "AKR_J").

import type { PangenomeDataset } from './pangenomeDataset.ts'
import type { Drawn, GraphRequest } from './pangenomeGraphLayout.ts'

export interface GraphSource {
  walksUrl: string
  eventsUrl: string
  // what the walks put after a row's name
  haplotype: string
}

export const graphSourceOf = (
  dataset: PangenomeDataset,
): GraphSource | undefined =>
  dataset.walksUrl === undefined
    ? dataset.graphWalks
    : {
        walksUrl: dataset.walksUrl,
        eventsUrl: dataset.eventsUrl,
        haplotype: '',
      }

// A request in the walks' names, of the rows' names
export function inWalkNames(
  { haplotype: suffix }: GraphSource,
  request: GraphRequest,
): GraphRequest {
  const named = (h: string) => `${h}${suffix}`
  return suffix === ''
    ? request
    : {
        ...request,
        haplotype:
          request.haplotype === undefined
            ? undefined
            : named(request.haplotype),
        haplotypes: request.haplotypes.map(named),
        placed: request.placed.map(named),
        expand: request.expand.map(named),
        lit: request.lit.map(r => ({
          ...r,
          haplotype: named(r.haplotype),
          members: r.members.map(named),
        })),
      }
}

// A drawing in the rows' names, of the walks'
export function inRowNames(
  { haplotype: suffix }: GraphSource,
  drawn: Drawn,
): Drawn {
  const named = (h: string) =>
    h.endsWith(suffix) ? h.slice(0, h.length - suffix.length) : h
  return suffix === ''
    ? drawn
    : {
        ...drawn,
        held: drawn.held.map(named),
        abridged: drawn.abridged.map(w => ({
          ...w,
          haplotype: named(w.haplotype),
        })),
        lit: drawn.lit.map(r => ({
          ...r,
          haplotype: named(r.haplotype),
          haplotypes: r.haplotypes.map(named),
        })),
      }
}
