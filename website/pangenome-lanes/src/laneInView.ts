// The display lines each lane up with the one above it, which can push an end of
// a lane past the page's edge: of a haplotype that adds 20 kb beside PRSS2, PRSS2
// itself. A reader takes a gene that is off the page for one the haplotype
// lacks, so the page slides each lane back until all that it draws is in view.

import {
  isArrayOf,
  isBoolean,
  isNumber,
  isOptional,
  isShape,
} from 'hubtools/guards'

import type { Piece } from './laneBlanks.ts'
import type { Guard } from 'hubtools/guards'

// What the display's `rowFrames` holds of a lane: the stretch of its contig on
// screen (`min` to `max`), the one it matches the window over (`fitMin` to
// `fitMax`), whether it reads leftward, and the holes it opens where it skips
// some of the reference, which `min` and `max` count and the match does not. With
// `to` its assembly has a gap in `at` to `to`, and those bases take no room
export interface LaneFrame {
  min: number
  max: number
  fitMin: number
  fitMax: number
  flipped: boolean
  openings?: readonly { at: number; bp: number; to?: number }[]
}

export const isLaneFrame: Guard<LaneFrame> = isShape({
  min: isNumber,
  max: isNumber,
  fitMin: isNumber,
  fitMax: isNumber,
  flipped: isBoolean,
  openings: isOptional(
    isArrayOf(
      isShape({ at: isNumber, bp: isNumber, to: isOptional(isNumber) }),
    ),
  ),
})

const withHoles = (
  openings: LaneFrame['openings'] = [],
  bp: number,
  from: boolean,
) =>
  openings
    .filter(o => o.at < bp || (from && o.at === bp))
    .reduce(
      (n, { at, bp: hole, to = at }) => n + hole - (Math.min(bp, to) - at),
      bp,
    )

/** px from the left of a page `width` px wide at which a lane's match starts and
 * ends, off the page where it does */
export function matchPx(
  { min, max, fitMin, fitMax, flipped, openings }: LaneFrame,
  width: number,
): readonly [number, number] {
  const px = (bp: number) => {
    const along = ((bp - min) * width) / (max - min)
    return flipped ? width - along : along
  }
  const from = px(withHoles(openings, fitMin, true))
  const to = px(withHoles(openings, fitMax, false))
  return flipped ? [to, from] : [from, to]
}

/** how many times the bases that the page shows of the reference a lane is given,
 * for all of its match to be on the page. 1 or more, so that a lane is never
 * drawn larger than the reference */
export const scaleToFit = (
  { fitMin, fitMax }: Pick<LaneFrame, 'fitMin' | 'fitMax'>,
  openings: LaneFrame['openings'],
  shownBp: number,
) =>
  Math.max(
    1,
    (withHoles(openings, fitMax, false) - withHoles(openings, fitMin, true)) /
      shownBp,
  )

/** px to slide a lane rightward for all of its match to be on a page `width` px
 * wide, or the middle of it where the page is too narrow */
export function pxIntoView(
  { min, max, fitMin, fitMax, flipped, openings }: LaneFrame,
  width: number,
) {
  const from = withHoles(openings, fitMin, true)
  const to = withHoles(openings, fitMax, false)
  const span = max - min
  const wanted =
    to - from > span
      ? (from + to - span) / 2
      : Math.min(Math.max(min, to - span), from)
  const px = ((min - wanted) * width) / span
  return flipped ? -px : px
}

/** px to slide a lane rightward for it to be as far from its place on the
 * reference at one end as at the other, and then for all of it to be in view.
 * The display lines a lane up at one end, so that the triangle of what it skips
 * leaned to the other. `window` is what the page shows of the reference */
export function pxBalanced(
  frame: LaneFrame,
  width: number,
  pieces: readonly Piece[],
  window: { start: number; end: number },
) {
  const matched = pieces.filter(
    p =>
      p.laneStart < frame.fitMax &&
      p.laneEnd > frame.fitMin &&
      p.anchorStart < window.end &&
      p.anchorEnd > window.start,
  )
  if (matched.length === 0) {
    return pxIntoView(frame, width)
  }
  const referencePx = (bp: number) =>
    ((bp - window.start) * width) / (window.end - window.start)
  const [from, to] = matchPx(frame, width)
  const lowest = matched.reduce((n, p) => Math.min(n, p.anchorStart), Infinity)
  const highest = matched.reduce((n, p) => Math.max(n, p.anchorEnd), -Infinity)
  const px =
    (referencePx(Math.max(window.start, lowest)) -
      from +
      referencePx(Math.min(window.end, highest)) -
      to) /
    2
  const bp = ((frame.flipped ? -px : px) * (frame.max - frame.min)) / width
  const slid = { ...frame, min: frame.min - bp, max: frame.max - bp }
  return px + pxIntoView(slid, width)
}

/** Where the name of a gene goes that is `width` px wide and stands at `left`,
 * over a lane that is drawn from `from` to `to`: in from an end that it would be
 * cut at, and none for a gene that is all past an end. `gene` is the gene's px */
export function nameLeft(
  { left, width }: { left: number; width: number },
  gene: readonly [number, number],
  [from, to]: readonly [number, number],
) {
  return Math.max(...gene) <= from || Math.min(...gene) >= to
    ? undefined
    : Math.max(from, Math.min(left, to - width))
}
