import assert from 'node:assert'
import { test } from 'node:test'

import { LANES_SOURCE, lanesEnvelope, lanesMessageOf } from './lanesMessages.ts'

import type { LanesMessage } from './lanesMessages.ts'

test('a posted message reads back as itself', () => {
  const messages: LanesMessage[] = [
    { type: 'ready', height: 280 },
    { type: 'height', height: 0 },
    { type: 'error', message: 'no lanes' },
    { type: 'lacks-lanes' },
  ]
  for (const message of messages) {
    assert.deepEqual(lanesMessageOf(lanesEnvelope(message)), message)
  }
})

test('a message from anything else, or of the wrong shape, reads as nothing', () => {
  for (const data of [
    undefined,
    'ready',
    { type: 'ready', height: 280 },
    { source: 'react-devtools', type: 'ready', height: 280 },
    { source: LANES_SOURCE, type: 'ready' },
    { source: LANES_SOURCE, type: 'height', height: -1 },
    { source: LANES_SOURCE, type: 'height', height: Number.NaN },
    { source: LANES_SOURCE, type: 'error' },
    { source: LANES_SOURCE, type: 'done', height: 1 },
  ]) {
    assert.equal(lanesMessageOf(data), undefined)
  }
})
