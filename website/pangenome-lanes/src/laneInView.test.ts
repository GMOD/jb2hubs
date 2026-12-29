import assert from 'node:assert'
import { test } from 'node:test'

import { matchPx, pxIntoView } from './laneInView.ts'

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
