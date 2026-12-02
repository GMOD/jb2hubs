import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, it, mock } from 'node:test'

import {
  HgdownloadNotAnswering,
  hgdownloadFetch,
  resetHgdownloadAnswers,
  setHgdownloadIntervalMs,
} from './hgdownloadPace.ts'
import {
  fetchTextCached,
  setTextCacheDir,
  setTextCacheReadOnly,
} from './textCache.ts'
import { HttpError } from './util.ts'

const realFetch = globalThis.fetch
const url = 'https://hgdownload.soe.ucsc.edu/hubs/a/hub.txt'
const mirror = 'https://hgdownload2.soe.ucsc.edu/hubs/a/hub.txt'
const DAY_MS = 24 * 60 * 60 * 1000

let dir = ''

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'textCache-'))
  setTextCacheDir(dir)
  setHgdownloadIntervalMs(0)
  mock.method(console, 'error', () => {})
})

afterEach(() => {
  setTextCacheDir(undefined)
  setTextCacheReadOnly(false)
  setHgdownloadIntervalMs(250)
  resetHgdownloadAnswers()
  globalThis.fetch = realFetch
  mock.restoreAll()
  fs.rmSync(dir, { recursive: true, force: true })
})

function stubFetch(reply: (url: string) => Promise<Response>) {
  const calls: string[] = []
  globalThis.fetch = (input: RequestInfo | URL) => {
    const asked = input instanceof Request ? input.url : input.toString()
    calls.push(asked)
    return reply(asked)
  }
  return calls
}

const refused = () => Promise.reject(new TypeError('fetch failed'))
const status = (code: number) => () =>
  Promise.resolve(new Response('', { status: code }))

function storedFiles() {
  return fs.existsSync(dir) ? fs.readdirSync(dir) : []
}

function storedEntry() {
  const [file] = storedFiles()
  assert.ok(file, 'a stored copy')
  const entry: unknown = JSON.parse(
    fs.readFileSync(path.join(dir, file), 'utf8'),
  )
  return { file: path.join(dir, file), entry }
}

// Stores `text` for `url` through the cache itself, then backdates it.
async function seed(text: string, ageMs: number) {
  stubFetch(() => Promise.resolve(new Response(text)))
  assert.equal(await fetchTextCached(url, 1), text)
  const { file } = storedEntry()
  fs.writeFileSync(
    file,
    JSON.stringify({ url, fetchedAt: Date.now() - ageMs, text }),
  )
}

describe('fetchTextCached', () => {
  it('answers from a copy younger than its TTL without a request', async () => {
    await seed('hub old', 6 * DAY_MS)
    const calls = stubFetch(() => Promise.resolve(new Response('hub new')))
    assert.equal(await fetchTextCached(url, 1), 'hub old')
    assert.deepEqual(calls, [])
  })

  it('refetches a copy older than its TTL and stores the answer', async () => {
    await seed('hub old', 11 * DAY_MS)
    const calls = stubFetch(() => Promise.resolve(new Response('hub new')))
    assert.equal(await fetchTextCached(url, 1), 'hub new')
    assert.deepEqual(calls, [url])
    const { entry } = storedEntry()
    assert.ok(entry && typeof entry === 'object' && 'text' in entry)
    assert.equal(entry.text, 'hub new')
  })

  it('builds from a stale copy when no host answers', async () => {
    await seed('hub old', 11 * DAY_MS)
    const calls = stubFetch(refused)
    assert.equal(await fetchTextCached(url, 1), 'hub old')
    assert.deepEqual(calls, [url, mirror])
    assert.equal(storedFiles().length, 1)
  })

  it('builds from a stale copy when the run has stopped asking both hosts', async () => {
    await seed('hub old', 11 * DAY_MS)
    stubFetch(refused)
    for (const host of [url, mirror]) {
      for (let i = 0; i < 10; i++) {
        await assert.rejects(hgdownloadFetch(host, {}))
      }
    }
    await assert.rejects(hgdownloadFetch(mirror, {}), HgdownloadNotAnswering)
    const calls = stubFetch(refused)
    assert.equal(await fetchTextCached(url, 1), 'hub old')
    assert.deepEqual(calls, [])
  })

  it('throws an unanswered fetch it has no copy of', async () => {
    stubFetch(refused)
    await assert.rejects(fetchTextCached(url, 1), TypeError)
  })

  it('throws a 404 and deletes the stored copy', async () => {
    await seed('hub old', 11 * DAY_MS)
    stubFetch(status(404))
    await assert.rejects(
      fetchTextCached(url, 1),
      (e: unknown) => e instanceof HttpError && e.status === 404,
    )
    assert.deepEqual(storedFiles(), [])
  })

  it('throws a 403 rather than serve the stale copy', async () => {
    await seed('hub old', 11 * DAY_MS)
    stubFetch(status(403))
    await assert.rejects(
      fetchTextCached(url, 1),
      (e: unknown) => e instanceof HttpError && e.status === 403,
    )
    assert.equal(storedFiles().length, 1)
  })

  it('answers a read-only build from a stale copy without a request', async () => {
    await seed('hub old', 365 * DAY_MS)
    const before = fs.readFileSync(storedEntry().file, 'utf8')
    setTextCacheReadOnly(true)
    const calls = stubFetch(status(404))
    assert.equal(await fetchTextCached(url, 1), 'hub old')
    assert.deepEqual(calls, [])
    assert.equal(fs.readFileSync(storedEntry().file, 'utf8'), before)
  })

  it('fetches for a read-only build without storing the answer', async () => {
    setTextCacheReadOnly(true)
    const calls = stubFetch(() => Promise.resolve(new Response('hub new')))
    assert.equal(await fetchTextCached(url, 1), 'hub new')
    assert.deepEqual(calls, [url])
    assert.deepEqual(storedFiles(), [])
  })
})
