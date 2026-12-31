import assert from 'node:assert'
import { test } from 'node:test'

import { LIT_SCHEMES, LIT_SWATCHES } from './pangenomeGraphLayout.ts'

// LIT_SWATCHES is written out so that the page and the gene rows can know the
// graph's colours without loading the drawing engine, and so that the gene
// rows need not wait for a drawing. It has to be what the engine would give,
// or a row would be one colour above the map and another below it.
test('the written-out swatches are the ones bandage-core gives for those schemes', async () => {
  const { encodingSwatchCss } =
    await import('@jbrowse/bandage-core/walkEncoding')
  assert.deepEqual(
    LIT_SCHEMES.map(scheme => encodingSwatchCss({ field: 'walk', scheme })),
    [...LIT_SWATCHES],
  )
})
