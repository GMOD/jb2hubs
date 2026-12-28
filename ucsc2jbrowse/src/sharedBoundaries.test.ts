import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  SharedBoundaries,
  mergeEdges,
  namedOrgans,
} from './sharedBoundaries.ts'

const at = (...positions: number[]) => new Map([['chr1', new Set(positions)]])
const table = (lines: string) =>
  lines
    .split('\n')
    .filter(line => line !== '')
    .map(line => line.split('\t'))
    .toSorted((a, b) => Number(a[1]) - Number(b[1]))
const sizeOf = () => 100_000_000
const summary = (shared: SharedBoundaries) => table(shared.summaryLines(sizeOf))
const shares = (shared: SharedBoundaries) => table(shared.shareLines(sizeOf))

// 10 heart samples and 20 others, each with the edges `edgesOf` gives it
function family(edgesOf: (organ: string, i: number) => number[]) {
  const groups = [
    { name: 'Heart', count: 10 },
    { name: 'Eye', count: 5 },
    { name: 'Other', count: 15 },
  ]
  const plan = { samples: 30, groups }
  const spec = { label: 'summary', height: 100 }
  const shared = new SharedBoundaries(plan, namedOrgans(plan, spec))
  for (const [g, { name, count }] of groups.entries()) {
    for (let i = 0; i < count; i++) {
      // an edge of its own, so that every sample has calls on the chromosome
      const own = 50_000_000 + g * 5_000_000 + i * 100_000
      shared.add(`${name}${i}`, name, at(own, ...edgesOf(name, i)))
    }
  }
  return shared
}

describe('mergeEdges', () => {
  it('makes one boundary of the edges a bin or less apart', () => {
    const merged = mergeEdges(
      new Map([
        ['a', [1_000_000]],
        ['b', [1_010_000]],
        ['c', [1_025_000, 3_000_000]],
      ]),
    )
    assert.deepEqual(
      merged.map(b => [b.at, b.samples.size]),
      [
        [1_010_000, 3],
        [3_000_000, 1],
      ],
    )
  })

  it('counts a sample once, however many of its edges merge', () => {
    const [boundary] = mergeEdges(new Map([['a', [1_000_000, 1_020_000]]]))
    assert.equal(boundary?.samples.size, 1)
  })

  it('gives an edge between two boundaries to the one more samples have', () => {
    const merged = mergeEdges(
      new Map([
        ['a', [1_000_000]],
        ['b', [1_025_000]],
        ['c', [1_050_000]],
        ['d', [1_050_000]],
      ]),
    )
    assert.deepEqual(
      merged.map(b => [...b.samples].toSorted()),
      [['b', 'c', 'd'], ['a']],
    )
  })
})

describe('the summary', () => {
  it('tells what most samples have from what some do, and drops the rest', () => {
    const boundaries = summary(
      family((_, i) => [
        ...(i < 9 ? [1_000_000] : []),
        ...(i < 3 ? [2_000_000] : []),
        ...(i < 1 ? [3_000_000] : []),
      ]),
    )
    assert.deepEqual(
      boundaries.map(r => r.slice(1)),
      [
        ['990000', '1010000', '23 of 30 samples', '76.7', 'some', ''],
        ['1990000', '2010000', '9 of 30 samples', '30', 'some', ''],
      ],
    )
    assert.equal(summary(family(() => [1_000_000]))[0]?.[5], 'most')
  })

  it('says which way an organ differs from the others', () => {
    const boundaries = summary(
      family(organ => (organ === 'Heart' ? [1_000_000] : [2_000_000])),
    )
    assert.deepEqual(
      boundaries.map(r => [r[3], r[5], r[6]]),
      [
        [
          '10 of 30 samples. Heart: 10 of 10. Other samples: 0 of 20',
          'organ',
          'more in heart',
        ],
        [
          '20 of 30 samples. Heart: 0 of 10. Other samples: 20 of 20',
          'organ',
          'less in heart',
        ],
      ],
    )
  })

  it('names no organ of under 7 samples', () => {
    assert.deepEqual(
      summary(family(organ => (organ === 'Eye' ? [1_000_000] : []))),
      [],
    )
  })
})

describe('the percents by organ', () => {
  it('repeat the organ that differs in its own column', () => {
    const rows = shares(
      family((organ, i) => [
        ...(organ === 'Heart' ? [1_000_000] : []),
        ...(i < 5 ? [2_000_000] : []),
      ]),
    )
    assert.deepEqual(
      rows.slice(0, 2).map(r => r.slice(1)),
      [
        ['990000', '1010000', '33.3', '100', '0', '0', '100'],
        ['1990000', '2010000', '50', '50', '100', '33.3', ''],
      ],
    )
  })

  it('are of the samples with calls on the chromosome', () => {
    const plan = {
      samples: 42,
      groups: [
        { name: 'Prostate', count: 10 },
        { name: 'Breast', count: 27 },
        { name: 'Skin', count: 5 },
      ],
    }
    const shared = new SharedBoundaries(plan, namedOrgans(plan, undefined))
    const add = (organ: string, i: number, p: number) => {
      shared.add(`${organ}${i}`, organ, new Map([['chrY', new Set([p])]]))
    }
    for (let i = 0; i < 6; i++) {
      add('Prostate', i, i < 3 ? 100_000 : 900_000)
    }
    add('Breast', 0, 100_000)
    for (let i = 0; i < 4; i++) {
      add('Skin', i, i < 1 ? 100_000 : 900_000)
    }
    // Prostate is 3 of the 6 called, not of 10; Breast's one of 27 says
    // nothing; Skin has under five called, but most of its samples
    assert.deepEqual(shares(shared)[0]?.slice(3), ['45.5', '50', '', '25'])
  })
})
