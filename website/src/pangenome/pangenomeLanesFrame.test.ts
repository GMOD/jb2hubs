import assert from 'node:assert'
import { test } from 'node:test'

import { LANES_SOURCE } from '../../pangenome-lanes/src/lanesMessages.ts'
import {
  lanesMessageFrom,
  lanesMessageOf,
} from '../../pangenome-lanes/src/lanesMessages.ts'
import {
  LANES_ABSENT,
  LANES_DEADLINE_MS,
  lanesCaptionsShown,
  lanesFrameStep,
} from './pangenomeLanesFrame.ts'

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

test('the key follows what the rows draw once they are drawn', () => {
  const looks = { type: 'looks', looks: ['deletion', 'blank'] } as const
  assert.deepEqual(
    lanesFrameStep(
      { phase: 'ready', height: 300, looks: ['deletion'] },
      { ...looks, looks: [...looks.looks] },
    ),
    { phase: 'ready', height: 300, looks: ['deletion', 'blank'] },
  )
  assert.equal(
    lanesFrameStep(reading, { ...looks, looks: [...looks.looks] }),
    reading,
  )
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

test('a config without the lanes track gets a plain line that asks no reload, kept when the raw error follows', () => {
  const absent = lanesFrameStep(reading, { type: 'lacks-lanes' })
  assert.deepEqual(absent, { phase: 'failed', why: LANES_ABSENT })
  assert.doesNotMatch(LANES_ABSENT, /https?:|config|track|reload/i)
  assert.equal(
    lanesFrameStep(absent, {
      type: 'error',
      message:
        'https://jbrowse.org/pangenome/hprc-grch38/config.json has no MultiWaySyntenyDisplay on a track hprc_amy1_ribbons',
    }),
    absent,
  )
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

test('the key under the rows is of what the frame says it drew, and an older frame says nothing', () => {
  const said = (data: object) => {
    const message = lanesMessageOf({ source: LANES_SOURCE, ...data })
    return message && lanesFrameStep({ phase: 'reading' }, message)
  }
  const ready = said({ type: 'ready', height: 300, looks: ['deletion'] })
  assert.deepEqual(ready, { phase: 'ready', height: 300, looks: ['deletion'] })
  assert.deepEqual(lanesFrameStep(ready!, { type: 'height', height: 310 }), {
    phase: 'ready',
    height: 310,
    looks: ['deletion'],
  })
  for (const looks of [undefined, 'deletion', [1]]) {
    const old = said({ type: 'ready', height: 300, looks })
    assert.equal(old?.phase === 'ready' && old.looks, undefined)
  }
})

test('the fold drops its captions over a frame that failed', () => {
  const failed = lanesFrameStep({ phase: 'reading' }, { type: 'lacks-lanes' })
  assert.equal(lanesCaptionsShown(failed.phase), false)
  assert.equal(lanesCaptionsShown('reading'), true)
  assert.equal(lanesCaptionsShown('ready'), true)
})
