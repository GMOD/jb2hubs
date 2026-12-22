// The Method fold's lines: how the graph was built and how the page reads it,
// each derived from the dataset, saying only what the rest of the page does
// not.

import { minCarriersFor } from './pangenomeSvStates.ts'

import type { PangenomeDataset } from './pangenomeDataset.ts'
import type { HaplotypeCounts } from './pangenomeHaplotypeCounts.ts'

const NUMBER_WORDS = ['no', 'one', 'two', 'three', 'four']

const inWords = (n: number) => NUMBER_WORDS[n] ?? String(n)

const isAccession = (assembly: string) => /^GC[AF]_\d+\.\d+$/.test(assembly)

function haplotypesSaid(
  { haplotypes, samples }: HaplotypeCounts,
  unit: 'sample' | 'assembly',
) {
  const [only] = samples
  return only && samples.length === 1
    ? `${haplotypes} haplotypes, ${inWords(only[0])} per ${unit}`
    : `${haplotypes} haplotypes: ${samples
        .map(
          ([size, n], i) =>
            `${inWords(size)} from each of ${n}${i === 0 ? ` ${unit === 'sample' ? 'samples' : 'assemblies'}` : ''}`,
        )
        .join(', ')}`
}

const formsSaid = (dataset: PangenomeDataset) =>
  dataset.svStatesCalls === undefined
    ? "Read from each haplotype's walk through the graph"
    : dataset.svStatesCalls === 'minigraph --call'
      ? 'The graph records no paths, so each assembly was mapped back onto it with minigraph --call'
      : "Read from vg deconstruct's calls of each assembly's path through the graph"

const termsSaid = (dataset: PangenomeDataset) =>
  dataset.walksUrl === undefined
    ? 'A haplotype is one assembly; no call means it does not align across that site'
    : `A haplotype is one assembled copy of a genome; no call means its walk does not cover that stretch of ${dataset.reference.label}`

const leftOutSaid = ({ build, haplotypeCounts, loci }: PangenomeDataset) => {
  const misread = loci.filter(l => l.misread && !l.unlisted)
  return [
    ...haplotypeCounts.excluded.map(sample => `${sample}, a second reference`),
    ...(build.leftOut === undefined ? [] : [build.leftOut]),
    ...misread.map(
      l =>
        `at ${l.gene}, ${l.misread?.length} haplotypes the graph draws wrongly`,
    ),
  ]
}

export function methodLines(dataset: PangenomeDataset) {
  const { build, reference } = dataset
  const accession =
    build.referenceAccession ??
    (isAccession(reference.assembly) ? reference.assembly : undefined)
  const leftOut = leftOutSaid(dataset)
  const minCarriers = minCarriersFor(dataset.haplotypeCounts.haplotypes)
  return [
    {
      term: 'Graph',
      text: `${[build.tool, build.version].filter(Boolean).join(' ')}, built by ${build.builtBy}`,
    },
    {
      term: 'Reference',
      text:
        accession === undefined
          ? reference.label
          : `${reference.label}, ${accession}`,
    },
    {
      term: 'Panel',
      text: `${dataset.panelDescription}; ${haplotypesSaid(
        dataset.haplotypeCounts,
        dataset.walksUrl === undefined ? 'assembly' : 'sample',
      )}`,
    },
    { term: 'Forms', text: formsSaid(dataset) },
    ...(leftOut.length > 0
      ? [{ term: 'Left out', text: leftOut.join('; ') }]
      : []),
    ...(minCarriers > 1
      ? [
          {
            term: 'Rows',
            text: `A form fewer than ${minCarriers} haplotypes share has no row of its own`,
          },
        ]
      : []),
    { term: 'Terms', text: termsSaid(dataset) },
  ]
}
