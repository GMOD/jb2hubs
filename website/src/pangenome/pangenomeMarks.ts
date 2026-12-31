// What a structural form carries at one informative site, in gfa-tabix's
// vocabulary whether the walks or a callset's sidecar read it. The page's own
// words for each kind are pangenomePanels.ts's.

import type { Mark } from '@gmod/gfa-tabix'

// A change. `site` indexes the result's `informativeSites`, and `start`/`end`
// are the reference bases the page places it over: a duplication's copied
// stretch, else its site. A walk mark is exact and has a `state`, which tells
// apart same-sized changes at different places in one site; a sidecar's knows
// its size change and not its route, so its `altLength` is the site's length
// plus that change, and one it calls net says only that.
export interface ChangeMark extends Omit<Mark, 'kind'> {
  kind: Mark['kind'] | 'net'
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
  spot?: { start: number; end: number }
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
  parts: readonly OwnPart[]
}

interface OwnPart {
  start: number
  end: number
  refLength: number
  altLength: number
}

// A site where the form says nothing about structure: no call. `start`/`end` are
// where it is drawn, over every such stretch alike to it, and `own`, for a walk
// row, is what its own haplotypes have no call over. `gapped` are those of them
// whose walk stops there, at a gap in the assembly or where it doesn't cover the
// reference: what lies between its two sides nobody knows. The rest walk on, past
// what the list of moved copies says not to trust
export interface StateMark {
  kind: 'uncalled'
  site: number
  start: number
  end: number
  own?: { start: number; end: number }
  gapped?: readonly string[]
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
  // a change is named by both sides unless one is 0 bp, so an insertion leaves
  // out none of the reference and a deletion keeps none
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

const leastToMost = (values: readonly number[]): readonly [number, number] => [
  values.reduce((a, b) => Math.min(a, b), Infinity),
  values.reduce((a, b) => Math.max(a, b), -Infinity),
]

// The least and most of each side over the haplotypes that make the change, an
// inversion's being the stretch it turns
export const spreadOf = (
  owners: readonly Owner[],
  kind: ChangeMark['kind'],
) => ({
  refLength: leastToMost(
    owners.map(o => (kind === 'inversion' ? o.end - o.start : o.refLength)),
  ),
  altLength: leastToMost(owners.map(o => o.altLength)),
})

// The bases a change gains or loses.
export const sizeOf = (m: FormMark) =>
  !isChange(m) || m.kind === 'inversion' ? 0 : Math.abs(m.delta)

export const gains = (m: FormMark) => isChange(m) && m.delta > 0

// A form's size changes, largest first, with each loss negative
export const formDeltas = (marks: FormMark[]) =>
  marks
    .flatMap(m => (isChange(m) && m.kind !== 'inversion' ? [m.delta] : []))
    .toSorted((a, b) => Math.abs(b) - Math.abs(a))

// A change over a site far wider than its size change could lie anywhere in
// it, so it is never alike with another and gives no graph its place: SMN's
// 1.6 Mb site has routes 240 kb shorter, while SMN1 itself is lost on 1–2% of
// haplotypes.
const DIFFUSE_MIN_SPAN = 10_000

export const diffuse = (m: FormMark) =>
  (m.kind === 'net' || m.kind === 'replacement') &&
  m.end - m.start > Math.max(2 * sizeOf(m), DIFFUSE_MIN_SPAN)

// Where a mark is drawn, in bases. A replacement covers the bases it replaces,
// the whole site. A deletion is its own length centred in its site, which for
// a pure deletion is the site. An insertion is a point.
export function drawnSpan(m: FormMark): [number, number] {
  const mid = (m.start + m.end) / 2
  const half = Math.min(sizeOf(m), m.end - m.start) / 2
  return m.kind === 'deletion'
    ? [mid - half, mid + half]
    : m.kind === 'insertion'
      ? [mid, mid]
      : [m.start, m.end]
}
