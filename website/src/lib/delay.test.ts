import assert from 'node:assert/strict'
import { test } from 'node:test'

import { delay, untilAborted, within } from './delay.ts'
import { isTimeout } from './fetchJson.ts'

test('within: an answer inside the wait is the answer', async () => {
  assert.equal(
    await within(Promise.resolve('lineages'), 50, 'NCBI'),
    'lineages',
  )
})

test('within: a late answer is a TimeoutError, not an answer to cache', async () => {
  const late = delay(40).then(() => 'lineages')
  await assert.rejects(within(late, 5, 'NCBI taxonomy'), (e: unknown) => {
    assert.ok(isTimeout(e))
    assert.equal(e.message, 'NCBI taxonomy gave no answer in 0.005 s')
    return true
  })
  await late
})

test('within: a failure inside the wait is that failure', async () => {
  await assert.rejects(
    within(Promise.reject(new RangeError('bug')), 50, 'NCBI'),
    RangeError,
  )
})

test('untilAborted: a signal that has already fired rejects at once, and the work never starts', async () => {
  let started = false
  const ended = untilAborted(() => {
    started = true
    return new Promise<string>(() => {})
  }, AbortSignal.abort()).then(
    () => 'resolved',
    (e: unknown) => (e instanceof Error ? e.name : String(e)),
  )
  assert.equal(
    await Promise.race([ended, delay(50).then(() => 'still waiting')]),
    'AbortError',
  )
  assert.equal(started, false)
})

test('untilAborted: the answer, or the abort if it comes first', async () => {
  const { signal } = new AbortController()
  assert.equal(
    await untilAborted(() => Promise.resolve('tp53'), signal),
    'tp53',
  )
  const controller = new AbortController()
  const waiting = untilAborted(
    () => new Promise<string>(() => {}),
    controller.signal,
  )
  controller.abort()
  await assert.rejects(waiting, { name: 'AbortError' })
})
