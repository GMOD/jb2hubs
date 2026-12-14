import assert from 'node:assert'
import { test } from 'node:test'

import { graphTooComplex, tooManyUnplaced } from './pangenomeComplex.ts'

import type { HaplotypeDepartures } from '@gmod/gfa-tabix'

const window = { start: 100, end: 200 }

const covering = (
  haplotype: string,
  covered: [number, number][],
): HaplotypeDepartures => ({ haplotype, covered, departures: [] })

const read = (aligned: number, absent: number) => [
  ...Array.from({ length: aligned }, (_, i) => covering(`A${i}#1`, [[0, 300]])),
  ...Array.from({ length: absent }, (_, i) =>
    covering(`B${i}#1`, [[300, 400]]),
  ),
]

test('a tenth of the haplotypes aligned here but unplaced is too many', () => {
  const haplotypes = read(100, 0)
  const unplaced = (n: number) => haplotypes.slice(0, n).map(h => h.haplotype)
  assert.strictEqual(tooManyUnplaced(haplotypes, unplaced(9), window), false)
  assert.strictEqual(tooManyUnplaced(haplotypes, unplaced(10), window), true)
})

test('haplotypes not aligned in the window do not count as unplaced here', () => {
  const haplotypes = read(80, 20)
  const absent = haplotypes.slice(80).map(h => h.haplotype)
  assert.strictEqual(tooManyUnplaced(haplotypes, absent, window), false)
})

test('a graph refused or folded to over 25 nodes is too complex', () => {
  const refused = Object.assign(new Error('too large'), {
    regionTooLarge: true,
  })
  assert.strictEqual(graphTooComplex({ error: refused }), true)
  assert.strictEqual(graphTooComplex({ error: new Error('timed out') }), false)
  assert.strictEqual(graphTooComplex({ nodes: 25 }), false)
  assert.strictEqual(graphTooComplex({ nodes: 26 }), true)
  assert.strictEqual(graphTooComplex({}), false)
})
