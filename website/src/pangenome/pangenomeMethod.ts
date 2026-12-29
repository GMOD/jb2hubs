// The Method fold's lines: how the graph was built and how the page reads it,
// each derived from the dataset, saying only what the rest of the page does
// not.

import { listsMovedCopies } from './pangenomeMovedCopies.ts'
import { minCarriersFor } from './pangenomeSvStates.ts'

import type { PangenomeDataset } from './pangenomeDataset.ts'
import type { HaplotypeCounts } from './pangenomeHaplotypeCounts.ts'
import type { PangenomeLocus } from './pangenomeLoci.ts'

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

// Cattle's sidecar has vg deconstruct's calls as they are. The other two's were
// held to the assemblies' own sequence (build/pangenomeOwnLengths.ts)
const formsSaid = ({ svStatesCalls }: PangenomeDataset) =>
  svStatesCalls === undefined
    ? "Read from each haplotype's walk through the graph"
    : svStatesCalls === 'minigraph --call'
      ? "The graph records no paths, so each assembly was mapped back onto it with minigraph --call, and each call was checked against the assembly's own sequence"
      : "Read from vg deconstruct's calls of each assembly's path through the graph"

function noCallSaid(dataset: PangenomeDataset) {
  const { label } = dataset.reference
  return dataset.svStatesCalls === undefined
    ? `its walk covers that stretch of ${label} twice or not at all, or crosses a gap in the assembly, a gap in ${label} or a part of the assembly that the graph left out${listsMovedCopies(dataset) ? ', or skips a stretch that the assembly has near by' : ''}`
    : dataset.svStatesCalls === 'minigraph --call'
      ? `it does not align well across that site, there is a gap in the assembly or in ${label} there, or another change lies too close to tell the two apart`
      : 'it does not align across that site'
}

const termsSaid = (dataset: PangenomeDataset) =>
  `A haplotype is one ${dataset.walksUrl === undefined ? 'assembly' : 'assembled copy of a genome'}; unknown means ${noCallSaid(dataset)}`

const misreadSaid = ({ gene, misread = [], misjoined = [] }: PangenomeLocus) =>
  `at ${gene}, ${misread.length - misjoined.length} haplotypes the graph draws wrongly${misjoined.length > 0 ? ` and ${misjoined.length} whose assembly is misjoined there` : ''}`

const leftOutSaid = ({ build, haplotypeCounts, loci }: PangenomeDataset) => {
  const misread = loci.filter(l => l.misread && !l.unlisted)
  return [
    ...haplotypeCounts.excluded.map(sample => `${sample}, a second reference`),
    ...(build.leftOut === undefined ? [] : [build.leftOut]),
    ...misread.map(misreadSaid),
  ]
}

// What the strip of a page without rows counts, and which word it has for a
// stretch replaced by another (differencesOf)
const withoutRowsSaid = ({ reference }: PangenomeDataset) =>
  `How many haplotypes differ from ${reference.label} at each base; one with other sequence in place of a stretch skips if that is shorter, adds if it is longer, and is unknown if it is about as long, since a walk has lengths and no bases`

export function methodLines(dataset: PangenomeDataset) {
  const { build, reference } = dataset
  const accession =
    build.referenceAccession ??
    (isAccession(reference.assembly) ? reference.assembly : undefined)
  const leftOut = leftOutSaid(dataset)
  const minCarriers = minCarriersFor(dataset.haplotypeCounts.haplotypes)
  const { laneGenes } = dataset.graphBrowser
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
    ...(dataset.walksUrl === undefined
      ? []
      : [{ term: 'Without rows', text: withoutRowsSaid(dataset) }]),
    ...(laneGenes ? [{ term: 'Lanes', text: laneGenes.drawn }] : []),
    { term: 'Terms', text: termsSaid(dataset) },
  ]
}
