import assert from 'node:assert'
import { test } from 'node:test'

import { referenceRuns } from './build/generatePangenomeReferenceGaps.ts'
import { walkReference } from './pangenomeBucket.ts'
import { listsGapsOf, referenceGapsOf } from './pangenomeReferenceGaps.ts'

test("a sequence's runs of N are found by its own name and by its PanSN one", () => {
  const gaps = referenceGapsOf('GRCh38', 'chr2')
  assert.ok(gaps.some(([a, b]) => a === 97_439_618 && b === 97_489_618))
  assert.deepEqual(referenceGapsOf('GRCh38', 'GRCh38#0#chr2'), gaps)
  assert.ok(gaps.every(([a, b], i) => a < b && a >= (gaps[i - 1]?.[1] ?? 0)))
})

test('a reference with no N lists none, and one with no list is told apart', () => {
  assert.deepEqual(referenceGapsOf('Nipponbare', 'chr1'), [])
  const walks = (reference: string) =>
    `https://x/a.gapmarks.${reference}.walks.gz`
  assert.equal(walkReference(walks('dm6')), 'dm6')
  assert.equal(listsGapsOf(walks('Nipponbare')), true)
  assert.equal(listsGapsOf(walks('toString')), false)
  assert.equal(listsGapsOf(walks('mm39')), false)
})

test("a list's rows are taken for the reference and its sequences, in order", () => {
  const list = [
    'R#0#chr2\t50\t60',
    'R#0#chr1\t300\t320',
    'R#0#chr1\t10\t20',
    'S#1#chr1\t5\t15',
    'R#0#chrUn_1\t0\t10',
    '',
  ].join('\n')
  assert.deepEqual(
    [...referenceRuns(list, 'R', ['chr1', 'chr2', 'chr3'])],
    [
      [
        'chr1',
        [
          [10, 20],
          [300, 320],
        ],
      ],
      ['chr2', [[50, 60]]],
    ],
  )
})
