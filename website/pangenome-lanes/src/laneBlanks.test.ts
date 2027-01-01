import assert from 'node:assert'
import { test } from 'node:test'

import { longestBlank } from './laneBlanks.ts'

import type { Piece } from './laneBlanks.ts'

const M = 0
const I = 1
const D = 2
const ops = (...words: [length: number, code: number][]) =>
  Uint32Array.from(words, ([length, code]) => (length << 4) | code)

const piece = (
  [anchorStart, anchorEnd]: [number, number],
  [laneStart, laneEnd]: [number, number],
  inside = ops([anchorEnd - anchorStart, M]),
  reversed = false,
): Piece => ({
  anchorStart,
  anchorEnd,
  laneStart,
  laneEnd,
  ops: inside,
  reversed,
})

const NONE = { reference: 0, lane: 0 }

test('a row leaves blank what is neither aligned nor drawn as a change', () => {
  const shown = {
    reference: { start: 0, end: 300 },
    lane: { start: 0, end: 1000 },
  }
  const either = [piece([0, 100], [0, 100]), piece([200, 300], [900, 1000])]
  assert.deepEqual(longestBlank(either, [], shown), {
    reference: 100,
    lane: 800,
  })
  const drawn = {
    reference: { start: 100, end: 200 },
    lane: { start: 100, end: 900 },
  }
  assert.deepEqual(longestBlank(either, [drawn], shown), NONE)
  // the 800 inside one alignment, whichever way round the lane is
  for (const reversed of [false, true]) {
    const one = {
      ...piece([0, 200], [0, 1000]),
      reversed,
      ops: ops([150, M], [800, I], [50, M]),
    }
    const at = { ...shown, reference: { start: 0, end: 200 } }
    assert.deepEqual(longestBlank([one], [], at), { ...NONE, lane: 800 })
    const lane = reversed ? { start: 50, end: 850 } : { start: 150, end: 950 }
    const added = { reference: { start: 150, end: 150 }, lane }
    assert.deepEqual(longestBlank([one], [added], at), NONE)
  }
  // and what is skipped, on the reference
  const skips = {
    ...piece([0, 300], [0, 200]),
    ops: ops([100, M], [100, D], [100, M]),
  }
  assert.deepEqual(
    longestBlank([skips], [], { ...shown, lane: { start: 0, end: 200 } }),
    { ...NONE, reference: 100 },
  )
  // past an end of what the lane matches there is no more of it
  assert.deepEqual(
    longestBlank([piece([0, 300], [0, 300])], [], {
      ...shown,
      lane: { start: 0, end: 300 },
    }),
    NONE,
  )
})

test('a run with its small changes folded in is one aligned stretch', () => {
  const RUN = 9
  // 100 bases, then 300 of the reference to 200 of the lane, 500 added, 100
  const words = ops([100, M], [300, RUN], [200, RUN], [500, I], [100, M])
  const shown = {
    reference: { start: 0, end: 500 },
    lane: { start: 0, end: 900 },
  }
  for (const reversed of [false, true]) {
    const folded = { ...piece([0, 500], [0, 900], words), reversed }
    assert.deepEqual(longestBlank([folded], [], shown), { ...NONE, lane: 500 })
  }
})
