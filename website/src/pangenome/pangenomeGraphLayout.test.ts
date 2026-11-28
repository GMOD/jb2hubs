import assert from 'node:assert'
import { test } from 'node:test'

import { graphRegions } from './pangenomeGraphLayout.ts'

const lpa = { chrom: 'chr6', start: 160_525_000, end: 160_655_000 }
const change = { chrom: 'chr6', start: 160_631_146, end: 160_645_918 }

// LPA's whole window folds to 50 nodes and 85 links once CHM13 is left out,
// under every size limit, and opened on that tangle with nothing lit
test("a window over a locus drawn per row is drawn over a row's change alone", () => {
  assert.deepEqual(graphRegions([{ ...lpa, graphPerRow: true }], lpa, change), [
    change,
  ])
  assert.deepEqual(
    graphRegions([{ ...lpa, graphPerRow: true }], lpa, undefined),
    [],
  )
  assert.deepEqual(graphRegions([lpa], lpa, change), [lpa, change])
  assert.deepEqual(
    graphRegions(
      [{ ...lpa, graphPerRow: true }],
      { chrom: 'chr6', start: 1000, end: 2000 },
      undefined,
    ),
    [{ chrom: 'chr6', start: 1000, end: 2000 }],
  )
})
