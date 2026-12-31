import assert from 'node:assert'
import { test } from 'node:test'

import { drawsAsTick, legendItems, markLook } from './pangenomeMapLooks.ts'
import { drawnSpan, sizedChange } from './pangenomeMarks.ts'

const region = { chrom: 'chr6', start: 70_050_000, end: 70_200_000 }
const net = (start: number, end: number, delta: number) =>
  sizedChange('net', { site: 0, start, end }, delta)

test('a mark is drawn over its site, a skip its own length, added sequence at a point', () => {
  assert.deepEqual(drawnSpan(net(100, 20_722, 17_000)), [100, 20_722])
  assert.deepEqual(
    drawnSpan(sizedChange('deletion', { site: 0, start: 0, end: 1000 }, -400)),
    [300, 700],
  )
  assert.deepEqual(
    drawnSpan(sizedChange('insertion', { site: 0, start: 50, end: 50 }, 300)),
    [50, 50],
  )
})

// KIT on an 800 px track: the long allele's +6.9 kb at a 1 bp site, and the
// repeats' 20.6 kb site 17 kb longer or 21 kb shorter
test('a block under 4 px draws as a tick, whichever way it goes', () => {
  const gain = net(70_052_678, 70_052_679, 6900)
  const loss = net(70_052_678, 70_052_679, -60)
  const wide = net(70_099_507, 70_120_129, 17_000)
  assert.ok(drawsAsTick(gain, region, 800))
  assert.ok(drawsAsTick(loss, region, 800))
  assert.ok(!drawsAsTick(wide, region, 800))
  assert.ok(drawsAsTick(wide, region, 20))
  assert.equal(markLook(gain, true), 'replacement gain point')
  assert.equal(markLook(loss, true), 'replacement loss point')
  assert.equal(markLook(wide), 'replacement gain')
  const skip = sizedChange(
    'deletion',
    { site: 0, start: 70_060_000, end: 70_060_100 },
    -100,
  )
  assert.ok(drawsAsTick(skip, region, 800))
  assert.equal(markLook(skip, true), 'deletion point')
  assert.equal(markLook(skip), 'deletion')
  assert.ok(
    !drawsAsTick(
      sizedChange(
        'insertion',
        { site: 0, start: 70_060_000, end: 70_060_000 },
        300,
      ),
      region,
      800,
    ),
  )
})

test('the key says what a path does, skips or adds, and never deletion or insertion', () => {
  assert.deepEqual(
    legendItems(
      new Set([
        'deletion',
        'insertion',
        'duplication',
        'inversion',
        'replacement loss',
        'replacement loss point',
        'replacement gain',
        'replacement gain point',
        'replacement even',
        'uncalled',
        'blank',
      ]),
    ).map(l => l.says),
    [
      'skips, or shorter here',
      'adds, or longer here',
      'duplicated stretch',
      'inversion',
      'about the same length here, sequence not compared',
      'unknown',
      'no alignment shown',
    ],
  )
})

test('the key gives each colour once, with what it means among the marks drawn', () => {
  assert.deepEqual(
    legendItems(
      new Set([
        'replacement gain point',
        'replacement gain',
        'replacement loss point',
        'insertion',
      ]),
    ),
    [
      { says: 'shorter here', look: 'deletion' },
      { says: 'adds, or longer here', look: 'insertion' },
    ],
  )
  assert.deepEqual(legendItems(new Set(['deletion'])), [
    { says: 'skips', look: 'deletion' },
  ])
})
