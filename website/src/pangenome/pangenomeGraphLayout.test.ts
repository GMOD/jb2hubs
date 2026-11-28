import assert from 'node:assert'
import { test } from 'node:test'

import { drawsWalkRows } from './pangenomeGraphLayout.ts'

const lpa = { chrom: 'chr6', start: 160_525_000, end: 160_655_000 }

test('a window over a locus drawn as walk rows is drawn as walk rows, and one beside it is not', () => {
  const loci = [{ ...lpa, walkRows: true as const }]
  assert.ok(drawsWalkRows(loci, lpa))
  assert.ok(
    drawsWalkRows(loci, { chrom: 'chr6', start: 160_600_000, end: 160_700_000 }),
  )
  assert.ok(!drawsWalkRows(loci, { chrom: 'chr6', start: 1000, end: 2000 }))
  assert.ok(!drawsWalkRows(loci, { ...lpa, chrom: 'chr7' }))
  assert.ok(!drawsWalkRows([lpa], lpa))
})
