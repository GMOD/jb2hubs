// What a structural form carries at one informative site, in gfa-tabix's
// vocabulary whether the walks or a callset's sidecar read it, so changeName
// names a change from either without a conversion between them.

import type { Mark } from '@gmod/gfa-tabix'

// A change. `site` indexes the result's `informativeSites`, and `start`/`end`
// are the reference bases the page places it over: a duplication's copied
// stretch, else its site. A walk mark is exact and has a `state`, which tells
// apart same-sized changes at different places in one site; a sidecar's knows
// its size change and not its route, so its `altLength` is the site's length
// plus that change, and one it calls net says only that.
// A shift is the page's own kind since graph-walks 9 names none: a deletion
// and a gain of about its size nearby, the reference's length with a stretch
// placed elsewhere, `shiftedBp` the deletion's size.
export interface ChangeMark extends Omit<Mark, 'kind'> {
  kind: Mark['kind'] | 'net' | 'shift'
  shiftedBp?: number
  // the least and most of each side over the haplotypes that carry it, where
  // their own walks give them
  spread?: {
    refLength: readonly [number, number]
    altLength: readonly [number, number]
  }
  site: number
  start: number
  end: number
  state?: string
  // walk rows: each haplotype's own change the mark stands for
  owners?: readonly Owner[]
}

// A haplotype's own change a walk row's mark stands for
export interface Owner {
  haplotype: string
  start: number
  end: number
  refLength: number
  altLength: number
  delta: number
  past: boolean
  pair?: Pair
}

// A deletion and an insertion one haplotype's walk makes, written as one change
export interface Pair {
  deletion: { start: number; end: number }
  insertion: number
}

// An owner's own changes as its walk makes them: a pair's deletion and
// insertion apart
export const ownParts = (o: Owner) =>
  o.pair
    ? [
        {
          haplotype: o.haplotype,
          start: o.pair.deletion.start,
          end: o.pair.deletion.end,
          refLength: o.refLength,
          altLength: 0,
          delta: -o.refLength,
          past: o.past,
        },
        {
          haplotype: o.haplotype,
          start: o.pair.insertion,
          end: o.pair.insertion,
          refLength: 0,
          altLength: o.altLength,
          delta: o.altLength,
          past: o.past,
        },
      ]
    : [o]

// A site where the form says nothing about structure: no call, a state too rare
// to tell a form apart, or another route through a snarl that calls it.
export interface StateMark {
  kind: 'uncalled' | 'rarer' | 'bypassed'
  site: number
  start: number
  end: number
}

export type FormMark = ChangeMark | StateMark

// A change a sidecar states by its size alone
export const sizedChange = (
  kind: ChangeMark['kind'],
  { site, start, end }: Pick<ChangeMark, 'site' | 'start' | 'end'>,
  delta: number,
) => ({
  site,
  start,
  end,
  kind,
  refStart: start,
  refEnd: end,
  // graph-walks 9 tags a change by both sides unless one is 0, so an
  // insertion leaves out none of the reference and a deletion keeps none
  refLength:
    kind === 'insertion' ? 0 : kind === 'deletion' ? -delta : end - start,
  altLength:
    kind === 'insertion'
      ? delta
      : kind === 'deletion'
        ? 0
        : Math.max(0, end - start + delta),
  delta,
})

export const isChange = (m: FormMark) => 'delta' in m

// The bases a change gains or loses, or a shifted pair moves.
export const sizeOf = (m: FormMark) =>
  !isChange(m) || m.kind === 'inversion'
    ? 0
    : m.kind === 'shift'
      ? (m.shiftedBp ?? Math.abs(m.delta))
      : Math.abs(m.delta)

export const gains = (m: FormMark) => isChange(m) && m.delta > 0

// A form's size changes, largest first, with each loss negative
export const formDeltas = (marks: FormMark[]) =>
  marks
    .flatMap(m =>
      isChange(m) && m.kind !== 'shift' && m.kind !== 'inversion'
        ? [m.delta]
        : [],
    )
    .toSorted((a, b) => Math.abs(b) - Math.abs(a))

// A replacement says only how much shorter or longer a route through its site
// is where it is net, or far wider than its size change: SMN's restored 1.6 Mb
// parent has routes 240 kb shorter, while SMN1 itself is lost on 1–2% of
// haplotypes, and LPA's restored KIV-2 parent reads +78 kb beside the 11 kb
// child row that the same haplotypes also carry.
const DIFFUSE_MIN_SPAN = 10_000

export const diffuse = (m: FormMark) =>
  m.kind === 'net' ||
  (m.kind === 'replacement' &&
    m.end - m.start > Math.max(2 * sizeOf(m), DIFFUSE_MIN_SPAN))

// Where a mark is drawn, in bases. A replacement covers the bases it replaces,
// the whole site. A deletion is its own length centred in its site, which for
// a pure deletion is the site. An insertion or a rare change is a point.
export function drawnSpan(m: FormMark): [number, number] {
  const mid = (m.start + m.end) / 2
  const half = Math.min(sizeOf(m), m.end - m.start) / 2
  return m.kind === 'deletion'
    ? [mid - half, mid + half]
    : m.kind === 'insertion' || m.kind === 'rarer'
      ? [mid, mid]
      : [m.start, m.end]
}
