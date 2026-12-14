// How many haplotypes a dataset's forms source names, and how they group into
// samples, read from its header: a walk file names each `sample#haplotype`,
// a sidecar each assembly once.

import { EXCLUDED_SAMPLES } from './pangenomeSvStates.ts'
import { haplotypesOf } from './pangenomeSvStatesFile.ts'
import { tabixFile } from './pangenomeTabix.ts'
import { walkFile } from './pangenomeWalkCut.ts'

import type { PangenomeDataset } from './pangenomeDataset.ts'

export interface HaplotypeCounts {
  haplotypes: number
  // [haplotypes a sample has, samples with that many], most haplotypes first
  samples: readonly (readonly [number, number])[]
  excluded: readonly string[]
}

const sampleOf = (name: string) => name.split('#')[0] ?? name

export function haplotypeCounts(names: string[]): HaplotypeCounts {
  const kept = names.filter(n => !EXCLUDED_SAMPLES.includes(sampleOf(n)))
  const perSample = Map.groupBy(kept, sampleOf)
  const bySize = Map.groupBy(perSample.values(), h => h.length)
  return {
    haplotypes: kept.length,
    samples: [...bySize]
      .map(([size, samples]) => [size, samples.length] as const)
      .toSorted((a, b) => b[0] - a[0]),
    excluded: [
      ...new Set(names.map(sampleOf).filter(s => EXCLUDED_SAMPLES.includes(s))),
    ],
  }
}

export const readHaplotypeNames = async (dataset: PangenomeDataset) =>
  dataset.walksUrl === undefined
    ? haplotypesOf(await tabixFile(dataset.svStatesUrl, 'tbi').getHeader())
    : (await walkFile(dataset.walksUrl).getHeader()).haplotypes

export const readHaplotypeCounts = async (dataset: PangenomeDataset) =>
  haplotypeCounts(await readHaplotypeNames(dataset))
