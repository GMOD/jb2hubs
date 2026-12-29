// Where the strip of a page without rows draws (PangenomeDiffers.tsx): how tall
// each kind of change stands at each pixel, and the names beside their own bars.
// All in px, heights from the baseline up.

import { DIFFERS } from './pangenomeDiffers.ts'
import { scale } from './pangenomeMapLayout.ts'

import type {
  Differs,
  DiffersCounts,
  DiffersStrip,
  NamedCount,
} from './pangenomeDiffers.ts'
import type { KnownAllele } from './pangenomeKnownAlleles.ts'
import type { ParsedRegion } from './pangenomeRegion.ts'

// Tall enough for three names above each other, and for a rare one's bar
export const STRIP_PX = 100
// A change of 50 bp or more, and a named one, is seen however few have it
const LEAST_PX = 2
const LEAST_WIDE_PX = 3

export interface Bar {
  x: number
  width: number
  from: number
  to: number
}

const LARGE = ['inversion', 'skips', 'adds'] as const

const largeIn = (c: DiffersCounts) =>
  LARGE.reduce((n, kind) => n + (c[kind] ?? 0), 0)

// The pixels of a track that a stretch of bases touches, `least` or more about
// its middle where the track has them. A page is laid out at no width for a
// moment, and a track is a pixel wide then
function pixels(
  region: ParsedRegion,
  trackPx: number,
  { start, end }: { start: number; end: number },
  least = 1,
) {
  const x = scale(region)
  // a base that ends on a pixel's edge is not in the next one
  const from = Math.min(trackPx - 1, Math.floor(x(start) * trackPx + 1e-6))
  const to = Math.max(from + 1, Math.ceil(x(end) * trackPx - 1e-6))
  const spare = Math.max(0, least - (to - from))
  const left = Math.max(0, from - Math.floor(spare / 2))
  const right = Math.min(trackPx, left + (to - from) + spare)
  return { from: Math.max(0, right - (to - from) - spare), to: right }
}

// Neighbours of one height are one bar
function pushed(bars: Bar[], next: Bar) {
  const last = bars.at(-1)
  if (
    last &&
    last.x + last.width === next.x &&
    last.from === next.from &&
    last.to === next.to
  ) {
    last.width += next.width
  } else if (next.to > next.from) {
    bars.push(next)
  }
}

// At each pixel, of the bases it holds: the changes of 50 bp or more at the base
// where most haplotypes make one, on top of each other, grey over them as far up
// as the most that differ at one base, and from the top down the most that are
// unknown at one
export function barsOf(
  { haplotypes, at }: DiffersStrip,
  region: ParsedRegion,
  trackPx: number,
): Record<Differs, Bar[]> {
  const most = new Float64Array(trackPx)
  const unknown = new Float64Array(trackPx)
  const large: DiffersCounts[] = Array.from({ length: trackPx }, () => ({}))
  for (const { start, end, counts } of at) {
    const n = largeIn(counts)
    const differ = n + (counts.small ?? 0)
    const { from, to } = pixels(region, trackPx, { start, end })
    for (let i = from; i < to; i++) {
      most[i] = Math.max(most[i]!, differ)
      unknown[i] = Math.max(unknown[i]!, counts.unknown ?? 0)
    }
    if (n > 0) {
      const wide = pixels(region, trackPx, { start, end }, LEAST_WIDE_PX)
      for (let i = wide.from; i < wide.to; i++) {
        if (n > largeIn(large[i]!)) {
          large[i] = counts
        }
      }
    }
  }
  const tall = (n: number) => Math.round((10 * STRIP_PX * n) / haplotypes) / 10
  const bars: Record<Differs, Bar[]> = {
    small: [],
    inversion: [],
    skips: [],
    adds: [],
    unknown: [],
  }
  for (let x = 0; x < trackPx; x++) {
    pushed(bars.unknown, {
      x,
      width: 1,
      from: STRIP_PX - tall(unknown[x]!),
      to: STRIP_PX,
    })
    const all = largeIn(large[x]!)
    const up = all > 0 ? Math.max(1, LEAST_PX / tall(all)) : 1
    pushed(bars.small, {
      x,
      width: 1,
      from: up * tall(all),
      to: tall(most[x]!),
    })
    let under = 0
    for (const kind of LARGE) {
      const n = large[x]![kind] ?? 0
      pushed(bars[kind], {
        x,
        width: 1,
        from: up * tall(under),
        to: up * tall(under + n),
      })
      under += n
    }
  }
  return bars
}

// The kinds to be seen on a strip, for its key: one haplotype unknown of 462 is
// a fifth of a pixel, and BRCA1's key had "unknown" with no such mark over it
export const kindsSeen = (bars: Record<Differs, Bar[]>) =>
  DIFFERS.filter(kind => bars[kind].some(b => b.to - b.from >= 1))

// The top of the strip's scale. Of the 462 human haplotypes 122 are aligned at
// NPHP1, and "all 122" read as if nobody were missing
export const countedText = (counted: number, panel: number) =>
  `all ${counted.toLocaleString('en-US')}${counted < panel ? ' aligned here' : ''}`

// How many bases a bar stands for, since it is as tall as the one of them that
// most haplotypes change: at ESR1 685, where over half the bars are a quarter of
// the strip or taller and one base in 150 is. Nothing where each base has a
// pixel of its own
export function barHint({ start, end }: ParsedRegion, trackPx: number) {
  const bases = Number(((end - start) / trackPx).toPrecision(2))
  return bases >= 2
    ? `Each bar is the most changed of about ${bases.toLocaleString('en-US')} bases`
    : undefined
}

const plural = (n: number, noun: string) =>
  `${n.toLocaleString('en-US')} ${noun}${n === 1 ? '' : 's'}`

// An allele's name and how many haplotypes have it, as a lane's name says it. A
// repeat's says how few and how many copies there are: "CAG repeat · 420
// haplotypes" would read as if they had Huntington's disease
export const nameText = (label: string, { haplotypes, copies }: NamedCount) =>
  `${label} · ${
    copies
      ? `${copies[0]} to ${copies[1]} copies`
      : plural(haplotypes, 'haplotype')
  }`

export interface NamedBar {
  id: string
  text: string
  bar: Bar
  // the name's own box: about where its left end is, and where its right end is
  // where it stands left of its bar, how far its foot is over the baseline, and
  // where that is over the bar, the foot of the line that joins the two
  left: number
  right?: number
  bottom: number
  stemFrom?: number
}

const LINE_PX = 15
// over the marks that one haplotype leaves along the baseline
const FOOT_PX = 5
const LETTER_PX = 6.3
const GAP_PX = 4

interface Box {
  left: number
  right: number
  bottom: number
  top: number
}

const hits = (a: Box, b: Box) =>
  a.left < b.right && b.left < a.right && a.bottom < b.top && b.bottom < a.top

// Each name beside its bar's top, on the right, else on the left, else over the
// bar, as on a phone, else a line higher, where it covers no other name, and no
// other named bar is under it or between it and its own
export function namedBars(
  { haplotypes, named }: DiffersStrip,
  alleles: readonly Pick<KnownAllele, 'id' | 'small'>[],
  region: ParsedRegion,
  trackPx: number,
): NamedBar[] {
  const bars = named
    .flatMap(n => {
      const label = alleles.find(a => a.id === n.id)?.small?.label
      const { from, to } = pixels(region, trackPx, n, LEAST_WIDE_PX)
      return label === undefined
        ? []
        : [
            {
              id: n.id,
              text: nameText(label, n),
              bar: {
                x: from,
                width: to - from,
                from: 0,
                to: Math.max(LEAST_PX, (STRIP_PX * n.haplotypes) / haplotypes),
              },
            },
          ]
    })
    .toSorted((a, b) => a.bar.x - b.bar.x)
  const names: Box[] = []
  return bars.map(b => {
    const { bar, text } = b
    const wide = text.length * LETTER_PX
    const foot = Math.max(FOOT_PX, bar.to - LINE_PX)
    const inside = (left: number) => Math.max(0, Math.min(trackPx - wide, left))
    const others = bars
      .filter(o => o !== b)
      .map(({ bar: o }): Box => ({
        left: o.x,
        right: o.x + o.width,
        bottom: 0,
        top: o.to,
      }))
    const boxes = Array.from(
      { length: 1 + Math.floor((STRIP_PX - LINE_PX - foot) / LINE_PX) },
      (_, line) => foot + line * LINE_PX,
    ).flatMap(bottom =>
      [
        { left: bar.x + bar.width + GAP_PX, from: bar.x + bar.width },
        { left: bar.x - GAP_PX - wide, to: bar.x, before: true },
        ...(bottom >= bar.to
          ? [{ left: inside(bar.x + bar.width / 2 - wide / 2) }]
          : []),
      ].map(({ left, from = left, to = left + wide, before = false }) => ({
        before,
        left,
        right: left + wide,
        bottom,
        top: bottom + LINE_PX,
        // with the gap between the bar and the name
        reach: { left: from, right: to, bottom, top: bottom + LINE_PX },
      })),
    )
    const free = boxes.find(
      box =>
        box.left >= 0 &&
        box.right <= trackPx &&
        !names.some(n => hits(n, box)) &&
        // ε2's bar is 1 px past ε4's, and ε4's name stood beyond it
        !others.some(o => hits(o, box.reach)),
    )
    const last = boxes.at(-1)!
    const box = free ?? { ...last, before: false, left: inside(last.left) }
    names.push(box)
    return {
      ...b,
      left: box.left,
      ...(box.before ? { right: box.right } : {}),
      bottom: box.bottom,
      ...(box.bottom > Math.max(FOOT_PX, bar.to) ? { stemFrom: bar.to } : {}),
    }
  })
}
