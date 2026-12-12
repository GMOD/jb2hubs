import assert from 'node:assert'
import { test } from 'node:test'

import { LANES_SOURCE } from '../../pangenome-lanes/src/lanesMessages.ts'
import { lanesMessageFrom } from '../../pangenome-lanes/src/lanesMessages.ts'
import { LANES_DEADLINE_MS, lanesFrameStep } from './pangenomeLanesFrame.ts'

import type { LanesFrameState } from './pangenomeLanesFrame.ts'

const reading: LanesFrameState = { phase: 'reading' }

test('the frame shows once the page says it is ready, at the height it posts', () => {
  const ready = lanesFrameStep(reading, { type: 'ready', height: 312 })
  assert.deepEqual(ready, { phase: 'ready', height: 312 })
  assert.deepEqual(lanesFrameStep(ready, { type: 'height', height: 340 }), {
    phase: 'ready',
    height: 340,
  })
})

test('a page still reading at the deadline gives way to the link, and a ready one stays', () => {
  assert.deepEqual(lanesFrameStep(reading, { type: 'deadline' }), {
    phase: 'failed',
    why: `The lanes did not draw in ${LANES_DEADLINE_MS / 1000} s.`,
  })
  const ready: LanesFrameState = { phase: 'ready', height: 300 }
  assert.equal(lanesFrameStep(ready, { type: 'deadline' }), ready)
})

test('an error fails the frame for good, even after it was ready', () => {
  const failed = lanesFrameStep(
    { phase: 'ready', height: 300 },
    { type: 'error', message: 'HTTP 404 fetching walks' },
  )
  assert.deepEqual(failed, {
    phase: 'failed',
    why: 'The lanes did not draw: HTTP 404 fetching walks',
  })
  assert.equal(lanesFrameStep(failed, { type: 'ready', height: 300 }), failed)
})

test('the parent reads only its own frame, from its own origin', () => {
  const frame = {}
  const data = { source: LANES_SOURCE, type: 'ready', height: 300 }
  const origin = 'https://genomes.jbrowse.org'
  assert.deepEqual(
    lanesMessageFrom({ origin, source: frame, data }, origin, frame),
    {
      type: 'ready',
      height: 300,
    },
  )
  assert.equal(
    lanesMessageFrom(
      { origin: 'https://evil.example', source: frame, data },
      origin,
      frame,
    ),
    undefined,
  )
  assert.equal(
    lanesMessageFrom({ origin, source: {}, data }, origin, frame),
    undefined,
  )
  assert.equal(
    lanesMessageFrom({ origin, source: null, data }, origin, null),
    undefined,
  )
})
