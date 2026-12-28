import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { SharedBoundaries, mergeEdges } from './sharedBoundaries.ts'

const at = (...positions: number[]) => new Map([['chr1', new Set(positions)]])
const rows = (shared: SharedBoundaries) =>
  shared
    .lines(() => 100_000_000)
    .split('\n')
    .filter(line => line !== '')
    .map(line => line.split('\t'))
    .toSorted((a, b) => Number(a[1]) - Number(b[1]))

// 10 heart samples and 20 others, each with the edges `edgesOf` gives it
function family(edgesOf: (organ: string, i: number) => number[]) {
  const shared = new SharedBoundaries([
    { name: 'Heart', count: 10 },
    { name: 'Eye', count: 5 },
  ])
  for (const [organ, count] of [
    ['Heart', 10],
    ['Eye', 5],
    ['Other', 15],
  ] as const) {
    for (let i = 0; i < count; i++) {
      // an edge of its own, so that every sample has calls on the chromosome
      const own = 50_000_000 + organ.length * 5_000_000 + i * 100_000
      shared.add(`${organ}${i}`, organ, at(own, ...edgesOf(organ, i)))
    }
  }
  return rows(shared)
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

describe('SharedBoundaries', () => {
  it('tells what most samples have from what some do, and drops the rest', () => {
    const boundaries = family((_, i) => [
      ...(i < 9 ? [1_000_000] : []),
      ...(i < 3 ? [2_000_000] : []),
      ...(i < 1 ? [3_000_000] : []),
    ])
    assert.deepEqual(
      boundaries.map(r => r.slice(1)),
      [
        ['990000', '1010000', '23 of 30 samples', '76.7', 'some', ''],
        ['1990000', '2010000', '9 of 30 samples', '30', 'some', ''],
      ],
    )
    assert.equal(family(() => [1_000_000])[0]?.[5], 'most')
  })

  it('names the organ that has a boundary the others lack, or the reverse', () => {
    const boundaries = family(organ =>
      organ === 'Heart' ? [1_000_000] : [2_000_000],
    )
    assert.deepEqual(
      boundaries.map(r => [r[3], r[5], r[6]]),
      [
        [
          '10 of 30 samples. Heart: 10 of 10. Other samples: 0 of 20',
          'organ',
          'Heart',
        ],
        [
          '20 of 30 samples. Heart: 0 of 10. Other samples: 20 of 20',
          'organ',
          'less in Heart',
        ],
      ],
    )
  })

  it('names no organ of under 7 samples', () => {
    assert.deepEqual(
      family(organ => (organ === 'Eye' ? [1_000_000] : [])),
      [],
    )
  })

  it('counts only the samples with calls on the chromosome', () => {
    const shared = new SharedBoundaries([])
    shared.add('a', 'Blood', at(1_000_000))
    shared.add('b', 'Blood', new Map([['chr2', new Set([1_000_000])]]))
    assert.deepEqual(
      rows(shared).map(r => [r[0], r[3], r[4]]),
      [
        ['chr1', '1 of 1 samples', '100'],
        ['chr2', '1 of 1 samples', '100'],
      ],
    )
  })
})
