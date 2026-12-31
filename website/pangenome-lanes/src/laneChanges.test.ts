import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import {
  ALIGNED_FILL,
  CHANGE_FILLS,
  INVERSION,
  INVERSION_FILL,
  laneSides as sidesIn,
  leftBare,
  longestBlank,
} from './laneChanges.ts'

import type { LaneChange, Piece } from './laneChanges.ts'

const M = 0
const I = 1
const D = 2
const ops = (...words: [length: number, code: number][]) =>
  Uint32Array.from(words, ([length, code]) => (length << 4) | code)

const EVERYWHERE = { start: 0, end: 1e9 }
const laneSides = (
  pieces: readonly Piece[],
  change: LaneChange,
  window = EVERYWHERE,
) => sidesIn(pieces, change, window)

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

// HG00099#1 at CYP2D6*5: its two pieces abut, though the display draws them
// 12 kb apart
const DELETED = [
  piece([42_120_000, 42_123_717], [36_869_341, 36_873_058]),
  piece([42_135_869, 42_140_000], [36_873_058, 36_877_189]),
]
const STAR_5 = { look: 'deletion', start: 42_123_717, end: 42_135_869, own: 0 }

test('a haplotype that skips the reference has no base of its own there', () => {
  assert.deepEqual(laneSides(DELETED, STAR_5), {
    from: 36_873_058,
    to: 36_873_058,
  })
})

test('a haplotype that adds to it has all that it adds, either way round', () => {
  const added = { look: 'insertion', start: 500, end: 500, own: 300 }
  assert.deepEqual(
    laneSides(
      [piece([0, 1000], [0, 1300], ops([500, M], [300, I], [500, M]))],
      added,
    ),
    { from: 500, to: 800 },
  )
  assert.deepEqual(
    laneSides(
      [piece([0, 1000], [0, 1300], ops([500, M], [300, I], [500, M]), true)],
      added,
    ),
    { from: 800, to: 500 },
  )
})

test('a change inside one piece is read off what the alignment has there', () => {
  assert.deepEqual(
    laneSides(
      [piece([0, 1000], [0, 706], ops([400, M], [300, D], [6, I], [300, M]))],
      { look: 'replacement loss', start: 400, end: 700, own: 6 },
    ),
    { from: 400, to: 406 },
  )
})

test('nothing is drawn where the lane has other than what the walk says', () => {
  assert.equal(laneSides(DELETED, { ...STAR_5, own: 1 }), undefined)
  assert.equal(laneSides(DELETED.slice(0, 1), STAR_5), undefined)
  assert.equal(laneSides([], STAR_5), undefined)
})

test('beside a stretch turned round, a change ends at the near end of it', () => {
  // 40 bases added where the reference's 1000 to 2000 is turned round
  const pieces = [
    piece([0, 1000], [0, 1000]),
    piece([1000, 2000], [1040, 2040], ops([1000, M]), true),
    piece([2000, 3000], [2070, 3070]),
  ]
  assert.deepEqual(
    laneSides(pieces, { look: 'insertion', start: 1000, end: 1000, own: 40 }),
    { from: 1000, to: 1040 },
  )
  assert.deepEqual(
    laneSides(pieces, { look: 'insertion', start: 2000, end: 2000, own: 30 }),
    { from: 2040, to: 2070 },
  )
})

test('a change that runs past the window read is drawn from the side that is in it', () => {
  const window = { start: 5000, end: 9000 }
  const after = [piece([6000, 9000], [100, 3100])]
  const skip = { look: 'deletion', start: 1000, end: 6000, own: 0 }
  assert.deepEqual(laneSides(after, skip, window), { from: 100, to: 100 })
  assert.deepEqual(laneSides(after, { ...skip, own: 60 }, window), {
    from: 40,
    to: 100,
  })
  const before = [piece([5000, 8000], [100, 3100])]
  const past = { look: 'deletion', start: 8000, end: 12_000, own: 60 }
  assert.deepEqual(laneSides(before, past, window), { from: 3100, to: 3160 })
  // one inside the window with a side missing is not such a change
  assert.equal(laneSides(after, { ...skip, start: 5500 }, window), undefined)
})

test('what is unknown has no shape', () => {
  assert.equal(
    laneSides([piece([0, 100], [0, 100]), piece([200, 300], [900, 1000])], {
      look: 'uncalled',
      start: 100,
      end: 200,
    }),
    undefined,
  )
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

test('a row is bare where its largest change is not drawn, and keeps the rest where a smaller one is not', () => {
  const pup1 = { look: 'replacement gain', start: 0, end: 31, own: 88_917 }
  const other = {
    look: 'replacement gain',
    start: 50,
    end: 23_605,
    own: 36_714,
  }
  assert.equal(
    leftBare([other, pup1], c => c === other),
    true,
  )
  assert.equal(
    leftBare([other, pup1], c => c === pup1),
    false,
  )
  assert.equal(
    leftBare([], () => false),
    false,
  )
})

test('each change is the colour the map under the rows gives it', () => {
  const css = readFileSync(
    new URL('../../src/styles/pangenome.css', import.meta.url),
    'utf8',
  )
  const ruleOf = (look: string) =>
    new RegExp(
      `\\n\\.ui-mark\\.${look.replaceAll(' ', '\\.')} \\{([^}]*)\\}`,
    ).exec(css)?.[1]
  const fills = {
    ...CHANGE_FILLS,
    [INVERSION]: INVERSION_FILL,
    aligned: ALIGNED_FILL,
  }
  for (const [look, fill] of Object.entries(fills)) {
    assert.ok(ruleOf(look)?.includes(`background: ${fill};`), look)
  }
  assert.equal(CHANGE_FILLS['replacement loss'], CHANGE_FILLS.deletion)
  assert.equal(CHANGE_FILLS['replacement gain'], CHANGE_FILLS.insertion)
})
