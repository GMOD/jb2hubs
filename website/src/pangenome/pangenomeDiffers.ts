// How many of the haplotypes read over a window differ from the reference at
// each base of it, and by what: the strip a page shows where it has no rows. It
// has no groups, no size floor and no fewest haplotypes, so it leaves nobody out:
// a haplotype differs at a base where its path has something else there, or
// nothing.

import { STRUCTURAL_BP } from '@gmod/gfa-tabix'

import type { Departure } from '@gmod/gfa-tabix'

interface Span {
  start: number
  end: number
}

// What a haplotype has at a base in place of the reference's, each over those
// before it where two of its own lie on one base, so a base counts a haplotype
// once
export const DIFFERS = [
  'small',
  'inversion',
  'skips',
  'adds',
  'unknown',
] as const
export type Differs = (typeof DIFFERS)[number]
export type DiffersCounts = Partial<Record<Differs, number>>

export interface Difference extends Span {
  kind: Differs
}

// Changes of a haplotype nearer than 50 bp, which are one as the rows read them
export interface OwnRun {
  parts: Pick<Departure, 'refStart' | 'refEnd' | 'altLength'>[]
  refStart: number
  refEnd: number
  delta: number
  invertedBp: number
}

const total = (values: number[]) => values.reduce((a, b) => a + b, 0)

// What a run of a haplotype's changes comes to, over all the bases it has
// something else at: it skips or adds by the bases it leaves the haplotype fewer
// or more of in all, since a graph splits a repeat's change into small pieces, and
// since a path can replace a stretch by more of the same. At LPA three in four
// have up to 100 kb in place of up to 30 kb of the gene's repeats, and drawn as
// skipped they read as a loss. A stretch of 50 bp or more replaced by about as long
// a one is unknown, since a path has no bases to compare: 19 haplotypes have 2,672
// bp of their own in place of 2,672 at chr2:88,807,587, which are GRCh38's but for
// three bases. Added sequence stands between two bases and takes the one after it
export function differencesOf({
  parts,
  refStart,
  refEnd,
  delta,
  invertedBp,
}: OwnRun): Difference[] {
  const skipped = parts.map(d => d.refEnd - d.refStart)
  const added = parts.map(d => d.altLength)
  const large =
    delta <= -STRUCTURAL_BP
      ? 'skips'
      : delta >= STRUCTURAL_BP
        ? 'adds'
        : undefined
  const replaced = Math.min(total(skipped), total(added)) >= STRUCTURAL_BP
  return !large && invertedBp >= STRUCTURAL_BP
    ? [{ start: refStart, end: refEnd, kind: 'inversion' }]
    : parts.map((d, i) => ({
        start: d.refStart,
        end: Math.max(d.refEnd, d.refStart + 1),
        kind:
          large ??
          (replaced && Math.max(skipped[i]!, added[i]!) >= STRUCTURAL_BP
            ? 'unknown'
            : 'small'),
      }))
}

// A named place of the reference (pangenomeKnownAlleles.ts): an allele with
// `altLength` bases there instead, or a repeat with `copies` of a unit there
export interface NamedPlace extends Span {
  id: string
  altLength?: number
  // haplotypes whose assembly has the allele where their own reads don't
  notIn?: string[]
  repeat?: { unitBp: number; copies: number }
}

export interface NamedCount extends Span {
  id: string
  // those with the allele, or with another number of copies than the reference
  haplotypes: number
  // the fewest and most copies of a repeat
  copies?: readonly [number, number]
}

export interface DiffersStrip {
  // how many haplotypes are read here
  haplotypes: number
  // the stretches over which the same numbers of them differ, in order
  at: (Span & { counts: DiffersCounts })[]
  // the named places that at least one of them has something else at
  named: NamedCount[]
}

export function differsAt(differences: Difference[][], window: Span) {
  const width = window.end - window.start
  const counts = DIFFERS.map(() => new Uint16Array(width))
  const own = new Uint8Array(width)
  for (const differs of differences) {
    const spans = differs
      .map(d => ({
        from: Math.max(0, d.start - window.start),
        to: Math.min(width, d.end - window.start),
        code: 1 + DIFFERS.indexOf(d.kind),
      }))
      .filter(s => s.from < s.to)
      .toSorted((a, b) => a.code - b.code)
    for (const { from, to, code } of spans) {
      own.fill(code, from, to)
    }
    for (const { from, to } of spans) {
      for (let i = from; i < to; i++) {
        const code = own[i]!
        if (code > 0) {
          counts[code - 1]![i]!++
          own[i] = 0
        }
      }
    }
  }
  const at: DiffersStrip['at'] = []
  let end: number
  for (let i = 0; i < width; i = end) {
    end = i + 1
    while (end < width && counts.every(c => c[end] === c[i])) {
      end++
    }
    const here = DIFFERS.flatMap((kind, k) =>
      counts[k]![i]! > 0 ? [[kind, counts[k]![i]!] as const] : [],
    )
    if (here.length > 0) {
      at.push({
        start: window.start + i,
        end: window.start + end,
        counts: Object.fromEntries(here),
      })
    }
  }
  return at
}

export interface ReadHaplotype {
  haplotype: string
  departures: Departure[]
  covered: [number, number][]
}

const touches = (d: Departure, { start, end }: Span) =>
  d.refStart <= end && d.refEnd >= start

// The copies of a repeat on a haplotype that its path reads whole there, by the
// bases it has more or fewer than the reference. Undefined where that is no
// whole number of copies
function copiesOn(
  { departures, covered }: ReadHaplotype,
  place: Span,
  { unitBp, copies }: { unitBp: number; copies: number },
) {
  const here = departures.filter(d => touches(d, place))
  const more =
    total(here.map(d => d.altLength - (d.refEnd - d.refStart))) / unitBp
  return covered.some(([a, b]) => a <= place.start && b >= place.end) &&
    here.every(d => !d.gap) &&
    Number.isInteger(more)
    ? copies + more
    : undefined
}

const hasAllele = (
  { haplotype, departures }: ReadHaplotype,
  { start, end, altLength, notIn }: NamedPlace,
) =>
  !notIn?.includes(haplotype) &&
  departures.some(
    d =>
      !d.gap &&
      d.refStart === start &&
      d.refEnd === end &&
      d.altLength === altLength,
  )

// What the haplotypes have at each named place in the window, and none of a
// place where they all have the reference's: nobody in the panel has CFTR F508del
export const namedCounts = (
  haplotypes: ReadHaplotype[],
  places: readonly NamedPlace[],
  window: Span,
): NamedCount[] =>
  places
    .filter(p => p.start >= window.start && p.end <= window.end)
    .map(p => {
      const { id, start, end, repeat } = p
      const copies = repeat
        ? haplotypes.flatMap(h => copiesOn(h, p, repeat) ?? [])
        : undefined
      return {
        id,
        start,
        end,
        haplotypes:
          copies && repeat
            ? copies.filter(n => n !== repeat.copies).length
            : haplotypes.filter(h => hasAllele(h, p)).length,
        ...(copies
          ? {
              copies: [
                copies.reduce((a, b) => Math.min(a, b), Infinity),
                copies.reduce((a, b) => Math.max(a, b), -Infinity),
              ] as const,
            }
          : {}),
      }
    })
    .filter(n => n.haplotypes > 0)
