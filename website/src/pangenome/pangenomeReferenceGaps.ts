// The runs of N in the reference of each walk file, by the reference's name
// in the file and the sequence. How long the reference is across one is not
// known, GRCh38's being 50 kb wherever nobody measured it, so a haplotype has
// no call where it leaves one out: all 462 read "50 kb replaced by 1 kb" at
// chr2:97.44-97.49 Mb.

import { panSNContig } from '@gmod/gfa-tabix'

import { walkReference } from './pangenomeBucket.ts'
import { REFERENCE_GAPS } from './pangenomeReferenceGaps.generated.ts'

import type { WalkFile } from '@gmod/gfa-tabix'

const isListed = (name: string): name is keyof typeof REFERENCE_GAPS =>
  Object.hasOwn(REFERENCE_GAPS, name)

// "0-10000 207666-257666" as its spans
export const spansOf = (runs = '') =>
  runs
    .split(' ')
    .filter(run => run !== '')
    .map((run): [number, number] => {
      const [start, end] = run.split('-')
      return [Number(start), Number(end)]
    })

export const listsGapsOf = (walksUrl: string) =>
  isListed(walkReference(walksUrl))

// None for a reference with no list, which no dataset may be on
// (pangenomePipeline.ts). `chrom` is a sequence's own name or its PanSN one
export function referenceGapsOf(reference: string, chrom: string) {
  const runs: Readonly<Record<string, string>> = isListed(reference)
    ? REFERENCE_GAPS[reference]
    : {}
  return spansOf(runs[panSNContig(chrom)])
}

// The reads of a walk file that state changes take these
export async function referenceGapsIn(
  walks: Pick<WalkFile, 'getHeader'>,
  chrom: string,
  signal?: AbortSignal,
) {
  const { references } = await walks.getHeader({ signal })
  return referenceGapsOf(references[0] ?? '', chrom)
}
