// How the build scripts pack a callset into the sidecar's rows, which
// `pangenomeSvStates.ts` reads: each record's genotypes as ranked states.

import {
  EXCLUDED_SAMPLES,
  INVERTED_STATE,
  MISSING_STATE,
  REFERENCE_STATE,
  STRUCTURAL_BP,
} from '../pangenomeSvStates.ts'

import type { Shown } from './pangenomeOwnLengths.ts'

// The callset's sample columns the sidecar packs
export const comparedColumns = (samples: string[]) =>
  samples.flatMap((s, i) => (EXCLUDED_SAMPLES.includes(s) ? [] : [i]))

// A row's states, ranked by carriers and named in this order
const NAMES = '123456789abcdefghijklmnopqrstuwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'
// What an allele does to the reference's structure: nothing, an inversion, or
// its size change to two significant figures, so one repeat unit reads as one
// state wherever the aligner put its boundaries (1,716 bp and 1,740 bp are both
// `-1700`) while one unit and two stay apart. Rounding to a share of the value
// itself rather than to a fixed width is what keeps that true across four
// orders of magnitude, from a 50 bp indel to an 84 kb deletion.
export function stateKey(delta: number, inverted: boolean) {
  const size = Math.abs(delta)
  if (size < STRUCTURAL_BP) {
    return inverted ? INVERTED_STATE : REFERENCE_STATE
  }
  const unit = 10 ** (Math.floor(Math.log10(size)) - 1)
  return `${delta > 0 ? '+' : '-'}${Math.round(size / unit) * unit}`
}

// The allele each haplotype carries, undefined where it has no call. `calls` is
// one GT per sample, in the order its haplotypes are named, and each sample
// has `ploidy` haplotypes: HPRC's samples have two, and a haploid call (chrX)
// gives its own and a missing one; cattle's assemblies have one each.
function calledAlleles(calls: string[], ploidy = 2) {
  return calls.flatMap(gt =>
    gt
      .replaceAll('/', '|')
      .split('|')
      .concat(Array<string>(ploidy).fill('.'))
      .slice(0, ploidy)
      .map(p => (p === '.' || p === '' ? undefined : Number(p))),
  )
}

// One state key per haplotype, as a row: the size changes named by rank.
function packStates(called: string[]) {
  const carriers = new Map<string, number>()
  for (const state of called) {
    if (
      state !== REFERENCE_STATE &&
      state !== MISSING_STATE &&
      state !== INVERTED_STATE
    ) {
      carriers.set(state, (carriers.get(state) ?? 0) + 1)
    }
  }
  const ranked = [...carriers].toSorted(
    (a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1),
  )
  if (ranked.length > NAMES.length) {
    throw new Error(
      `a record has ${ranked.length} size states, past the ${NAMES.length} the sidecar names`,
    )
  }
  const symbols = new Map(ranked.map(([key], i) => [key, NAMES[i]!]))
  const states = ranked.map(([key]) => `${symbols.get(key)}:${key}`)
  if (called.includes(INVERTED_STATE)) {
    states.push(`${INVERTED_STATE}:inv`)
  }
  return {
    states: states.join(',') || '.',
    genotypes: called
      .map(state =>
        state === REFERENCE_STATE ||
        state === MISSING_STATE ||
        state === INVERTED_STATE
          ? state
          : symbols.get(state)!,
      )
      .join(''),
  }
}

// One record's genotypes as states. `alleleLengths` has each allele's, the first
// one's too, and `refLength` the reference's own. `inverted` is a flag on every
// ALT of the record (vcfwave's INV) or one per allele (`invertedAlleles`,
// `backwardWalks`). `shown`, one per haplotype, is what its own sequence shows
// of its call (`pangenomeOwnLengths`).
export function packRecord({
  refLength,
  alleleLengths,
  inverted,
  calls,
  ploidy,
  shown,
}: {
  refLength: number
  alleleLengths: number[]
  inverted: boolean | boolean[]
  calls: string[]
  ploidy?: number
  shown?: readonly Shown[]
}) {
  const turned = (allele: number) =>
    typeof inverted === 'boolean' ? inverted && allele > 0 : inverted[allele]!
  const delta = (allele: number) => alleleLengths[allele]! - refLength
  return packStates(
    calledAlleles(calls, ploidy).map((allele, i) => {
      const own = shown?.[i] ?? '='
      if (allele === undefined || own === '.') {
        return MISSING_STATE
      }
      if (own === '=') {
        return stateKey(delta(allele), turned(allele))
      }
      // The turn is the route's, and the haplotype has not the route's sequence
      return turned(allele) && Math.abs(own) < STRUCTURAL_BP
        ? MISSING_STATE
        : stateKey(own, false)
    }),
  )
}

// A file of what each haplotype's own sequence shows of its calls, by the
// record's sequence and id: chrom, start and id, then one answer each
export const ownKey = (chrom: string, id: string) => `${chrom}\t${id}`

export const parseShown = (fields: readonly string[]): Shown[] =>
  fields.map(field => {
    const n = Number(field)
    if (field === '=' || field === '.') {
      return field
    }
    if (field === '' || !Number.isInteger(n)) {
      throw new Error(`"${field}" is no answer of generatePangenomeOwnLengths`)
    }
    return n
  })

// Which alleles of a `vg deconstruct` record step through a node against the
// reference's orientation, from its AT field (`>1>2>4,>1<3>4`), whose first is
// the reference's: minigraph writes an inversion as a bubble whose allele walks
// the segment backwards, and no INFO flag says so.
export function invertedAlleles(traversals: string) {
  const alleles = traversals.split(',')
  const against = alleles[0]!.startsWith('<') ? '>' : '<'
  return alleles.map((at, i) => i > 0 && at.includes(against))
}

// Which alleles of a minigraph record step a segment backwards. The first is
// how the reference's own assembly was called, which may itself: the
// reference's path runs forward through every segment of an rGFA
export const backwardWalks = (walks: string) =>
  walks.split(',').map(walk => walk.includes('<'))
