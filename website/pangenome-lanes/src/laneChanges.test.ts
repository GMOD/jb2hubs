import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { CHANGE_FILLS, laneSides } from './laneChanges.ts'

import type { Piece } from './laneChanges.ts'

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

test('each change is the colour the map under the rows gives it', () => {
  const css = readFileSync(
    new URL('../../src/styles/pangenome.css', import.meta.url),
    'utf8',
  )
  for (const [look, fill] of Object.entries(CHANGE_FILLS)) {
    const [, rule] =
      new RegExp(
        `\\n\\.ui-mark\\.${look.replaceAll(' ', '\\.')} \\{([^}]*)\\}`,
      ).exec(css) ?? []
    assert.ok(rule?.includes(`background: ${fill};`), look)
  }
})
