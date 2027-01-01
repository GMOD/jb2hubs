import assert from 'node:assert'
import { test } from 'node:test'

import {
  matchPx,
  nameLeft,
  pxBalanced,
  pxIntoView,
  scaleToFit,
} from './laneInView.ts'

// PRSS1 / PRSS2, 40 kb on a page 960 px wide: a haplotype that adds 20 kb is
// drawn at 1.5 times the reference's scale, and lined up 7 kb to the left
const prss = {
  min: 93_000,
  max: 153_000,
  fitMin: 100_000,
  fitMax: 160_000,
  flipped: false,
}

test('a lane with an end past the edge slides back until all of it is in view', () => {
  assert.equal(pxIntoView(prss, 960), -112)
  const off = { ...prss, min: 104_000, max: 164_000 }
  assert.equal(pxIntoView(off, 960), 64)
})

test('a lane all in view stays where it lines up', () => {
  assert.equal(pxIntoView({ ...prss, min: 95_000, max: 165_000 }, 960), 0)
})

test('a lane that reads leftward slides the other way', () => {
  assert.equal(pxIntoView({ ...prss, flipped: true }, 960), 112)
})

// GSTT1 in a window of 180 kb: a haplotype that skips 37 kb of it matches 143 kb,
// and the room left at each end is its neighbours'
test('a lane ends where its match does, on either strand and with its holes', () => {
  const short = {
    min: 0,
    max: 180_000,
    fitMin: 18_000,
    fitMax: 162_000,
    flipped: false,
  }
  assert.deepEqual(matchPx(short, 1000), [100, 900])
  assert.deepEqual(matchPx({ ...short, fitMin: 45_000 }, 1000), [250, 900])
  assert.deepEqual(
    matchPx({ ...short, fitMin: 45_000, flipped: true }, 1000),
    [100, 750],
  )
  // a hole of 18 kb where it skips part of the reference
  assert.deepEqual(
    matchPx({ ...short, openings: [{ at: 90_000, bp: 18_000 }] }, 1000),
    [100, 1000],
  )
})

test('a hole that a lane opens takes room on the page', () => {
  const holed = {
    ...prss,
    min: 100_000,
    max: 160_000,
    fitMax: 150_000,
    openings: [{ at: 120_000, bp: 20_000 }],
  }
  // 50 kb of the haplotype and a hole of 20 kb: 70 kb in a frame of 60, centred
  assert.equal(pxIntoView(holed, 960), -80)
  assert.equal(
    pxIntoView(
      { ...holed, fitMax: 140_000, openings: [{ at: 120_000, bp: 20_000 }] },
      960,
    ),
    0,
  )
})

// A gap in the assembly at 120-130 kb of the contig, where the reference runs on
// for 4 kb: those 10 kb take no room, and the hole is 4 kb wide
test('the bases at a gap in the assembly take no room', () => {
  const gapped = {
    min: 100_000,
    max: 200_000,
    fitMin: 110_000,
    fitMax: 160_000,
    flipped: false,
    openings: [{ at: 120_000, bp: 4000, to: 130_000 }],
  }
  assert.deepEqual(matchPx(gapped, 1000), [100, 540])
  assert.equal(scaleToFit(gapped, gapped.openings, 44_000), 1)
  // an end within those bases is at the far side of the hole
  assert.deepEqual(matchPx({ ...gapped, fitMax: 125_000 }, 1000), [100, 240])
})

const piece = (
  [anchorStart, anchorEnd]: [number, number],
  [laneStart, laneEnd]: [number, number],
) => ({
  anchorStart,
  anchorEnd,
  laneStart,
  laneEnd,
  reversed: false,
  ops: [],
})

// CYP2D6*5 in a window of 28 kb: 12 kb skipped, so 16 kb of the haplotype, lined
// up at its left end. Its pieces run on past the window
const star5 = {
  min: 50_000,
  max: 78_000,
  fitMin: 50_000,
  fitMax: 66_000,
  flipped: false,
}
const star5Pieces = [
  piece([90_000, 109_000], [40_000, 59_000]),
  piece([121_000, 140_000], [59_000, 78_000]),
]
const shown = { start: 100_000, end: 128_000 }

test('a lane that skips is as far off the reference at one end as at the other', () => {
  const px = pxBalanced(star5, 1000, star5Pieces, shown)
  assert.ok(Math.abs(px - (6000 * 1000) / 28_000) < 1e-6, String(px))
})

test('a lane that reads leftward slides to the same place', () => {
  const flipped = { ...star5, flipped: true }
  const [from, to] = matchPx(flipped, 1000)
  const px = pxBalanced(flipped, 1000, star5Pieces, shown)
  assert.ok(Math.abs(from + px - (1000 - (to + px))) < 1e-6, String(px))
})

test('a lane that lacks an end of the window is not slid to its middle', () => {
  const half = { ...star5, max: 78_000, fitMax: 59_000 }
  const [from] = [star5Pieces[0]!]
  assert.ok(Math.abs(pxBalanced(half, 1000, [from], shown)) < 1e-6)
})

test('a lane with no piece in the window only comes into view', () => {
  assert.equal(pxBalanced(prss, 960, [], shown), pxIntoView(prss, 960))
})

// KIR2DL2, which the start of its lane is in the middle of, read "L2"
test("a gene's name starts where its lane does, if the lane starts inside it", () => {
  const name = { left: 170, width: 38 }
  assert.equal(nameLeft(name, [150, 260], [186, 900]), 186)
  assert.equal(nameLeft(name, [150, 180], [186, 900]), undefined)
  assert.equal(nameLeft({ left: 880, width: 38 }, [880, 960], [186, 900]), 862)
  assert.equal(nameLeft({ left: 300, width: 38 }, [300, 400], [186, 900]), 300)
})

// TPSAB1: the haplotype matches 42 kb of the window's 26, and the display's own
// scale, 1.5 times the reference's, held 39
test('a lane is drawn at the scale that all of its match just fits in', () => {
  const tpsab1 = { fitMin: 1_430_780, fitMax: 1_472_780 }
  const windowBp = 26_165
  const scale = scaleToFit(tpsab1, [], windowBp)
  assert.equal(scale * windowBp, 42_000)
  const [from, to] = matchPx(
    {
      ...tpsab1,
      min: 1_430_780,
      max: 1_430_780 + scale * windowBp,
      flipped: false,
    },
    956,
  )
  assert.ok(Math.abs(from) < 1e-6 && Math.abs(to - 956) < 1e-6)
  // with the hole of a gap in its assembly
  assert.equal(
    scaleToFit(tpsab1, [{ at: 1_450_000, bp: 10_330 }], windowBp),
    52_330 / windowBp,
  )
})

test('a lane shorter than the window is drawn at the scale of the reference', () => {
  assert.equal(scaleToFit({ fitMin: 0, fitMax: 15_000 }, [], 26_165), 1)
})
