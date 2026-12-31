import assert from 'node:assert'
import { test } from 'node:test'

import {
  LANES_SOURCE,
  coloursEnvelope,
  coloursFrom,
  lanesEnvelope,
  lanesMessageOf,
} from './lanesMessages.ts'

import type { LanesMessage } from './lanesMessages.ts'

test('a posted message reads back as itself', () => {
  const messages: LanesMessage[] = [
    { type: 'ready', height: 280 },
    { type: 'height', height: 0 },
    { type: 'looks', looks: ['deletion', 'blank'] },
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
    { source: LANES_SOURCE, type: 'looks', looks: 'deletion' },
    { source: LANES_SOURCE, type: 'done', height: 1 },
  ]) {
    assert.equal(lanesMessageOf(data), undefined)
  }
})

test("the rows' colours are read from the page that frames them alone", () => {
  const page = {}
  const colours = { 'HG00099#1': 'rgb(221, 125, 50)' }
  const data = coloursEnvelope(JSON.stringify(colours))
  const from = (event: { origin: string; source: unknown; data: unknown }) =>
    coloursFrom(event, 'https://x', page)
  assert.deepEqual(from({ origin: 'https://x', source: page, data }), colours)
  assert.equal(from({ origin: 'https://y', source: page, data }), undefined)
  assert.equal(from({ origin: 'https://x', source: {}, data }), undefined)
  assert.equal(
    from({ origin: 'https://x', source: page, data: { colours } }),
    undefined,
  )
})
