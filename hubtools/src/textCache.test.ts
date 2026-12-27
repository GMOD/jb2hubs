import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, it, mock } from 'node:test'

import { isNumber, isShape, isString } from './guards.ts'
import {
  HgdownloadNotAnswering,
  hgdownloadFetch,
  resetHgdownloadAnswers,
  setHgdownloadIntervalMs,
} from './hgdownloadPace.ts'
import { fetchIncludes } from './hubIncludes.ts'
import {
  fetchTextCached,
  fetchTextEntry,
  setTextCacheDir,
  setTextCacheReadOnly,
} from './textCache.ts'
import { HttpError, jitteredTtlMs } from './util.ts'

const realFetch = globalThis.fetch
const url = 'https://hgdownload.soe.ucsc.edu/hubs/a/hub.txt'
const mirror = 'https://hgdownload2.soe.ucsc.edu/hubs/a/hub.txt'
const DAY_MS = 24 * 60 * 60 * 1000
const MIN_TTL_MS = 7 * DAY_MS

let dir = ''

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'textCache-'))
  setTextCacheDir(dir)
  setHgdownloadIntervalMs(0)
  mock.method(console, 'error', () => {})
  mock.method(console, 'warn', () => {})
})

afterEach(() => {
  setTextCacheDir(undefined)
  setTextCacheReadOnly(false)
  setHgdownloadIntervalMs(1000)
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
const answer = (text: string) => () => Promise.resolve(new Response(text))

const isStoredText = isShape({
  url: isString,
  fetchedAt: isNumber,
  text: isString,
})

function storedFiles() {
  return fs.existsSync(dir) ? fs.readdirSync(dir) : []
}

function stored(of: string) {
  return storedFiles().flatMap(name => {
    const file = path.join(dir, name)
    const entry: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
    return isStoredText(entry) && entry.url === of ? [{ ...entry, file }] : []
  })[0]
}

// Stores `text` for `of` through the cache itself, then backdates it.
async function seed(of: string, text: string, fetchedAt: number) {
  stubFetch(answer(text))
  assert.equal(await fetchTextCached(of, 1), text)
  const entry = stored(of)
  assert.ok(entry)
  fs.writeFileSync(entry.file, JSON.stringify({ url: of, fetchedAt, text }))
}

const daysAgo = (days: number) => Date.now() - days * DAY_MS

// The first hub in a numbered series whose urls' TTLs pass `wanted`.
function hubWhere(wanted: (hubTtl: number, includeTtl: number) => boolean) {
  const base = Array.from(
    { length: 1000 },
    (_, i) => `https://hgdownload.soe.ucsc.edu/hubs/h${i}/`,
  ).find(b =>
    wanted(
      jitteredTtlMs(`${b}hub.txt`, MIN_TTL_MS),
      jitteredTtlMs(`${b}trackDb1.txt`, MIN_TTL_MS),
    ),
  )
  assert.ok(base)
  return { hub: `${base}hub.txt`, include: `${base}trackDb1.txt` }
}

describe('fetchTextCached', () => {
  it('answers from a copy younger than its TTL without a request', async () => {
    await seed(url, 'hub old', daysAgo(6))
    const calls = stubFetch(answer('hub new'))
    assert.equal(await fetchTextCached(url, 1), 'hub old')
    assert.deepEqual(calls, [])
  })

  it('refetches a copy older than its TTL, then answers from the new one', async () => {
    await seed(url, 'hub old', daysAgo(11))
    const calls = stubFetch(answer('hub new'))
    assert.equal(await fetchTextCached(url, 1), 'hub new')
    assert.equal(stored(url)?.text, 'hub new')
    assert.equal(await fetchTextCached(url, 1), 'hub new')
    assert.deepEqual(calls, [url])
  })

  it('gives each url its own TTL between 7 and 10.5 days', async () => {
    const { hub: longer } = hubWhere(hubTtl => hubTtl > 9 * DAY_MS)
    const { hub: shorter } = hubWhere(hubTtl => hubTtl < 9 * DAY_MS)
    await seed(longer, 'longer old', daysAgo(9))
    await seed(shorter, 'shorter old', daysAgo(9))
    const calls = stubFetch(answer('new'))
    assert.equal(await fetchTextCached(longer, 1), 'longer old')
    assert.equal(await fetchTextCached(shorter, 1), 'new')
    assert.deepEqual(calls, [shorter])
  })

  it('creates the cache directory on the first run', async () => {
    dir = path.join(dir, 'first', 'run')
    setTextCacheDir(dir)
    stubFetch(answer('hub new'))
    assert.equal(await fetchTextCached(url, 1), 'hub new')
    assert.equal(stored(url)?.text, 'hub new')
  })

  it('refetches a copy that does not parse', async () => {
    await seed(url, 'hub old', daysAgo(1))
    const entry = stored(url)
    assert.ok(entry)
    fs.writeFileSync(entry.file, '{"url": "cut off')
    const calls = stubFetch(answer('hub new'))
    assert.equal(await fetchTextCached(url, 1), 'hub new')
    assert.equal(await fetchTextCached(url, 1), 'hub new')
    assert.deepEqual(calls, [url])
  })

  it('builds from a stale copy when no host answers', async () => {
    await seed(url, 'hub old', daysAgo(11))
    const calls = stubFetch(refused)
    assert.equal(await fetchTextCached(url, 1), 'hub old')
    assert.deepEqual(calls, [url, mirror])
    assert.equal(storedFiles().length, 1)
  })

  it('builds from a stale copy when the run has stopped asking both hosts', async () => {
    await seed(url, 'hub old', daysAgo(11))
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
    await seed(url, 'hub old', daysAgo(11))
    stubFetch(status(404))
    await assert.rejects(
      fetchTextCached(url, 1),
      (e: unknown) => e instanceof HttpError && e.status === 404,
    )
    assert.deepEqual(storedFiles(), [])
  })

  it('serves the stale copy when the connection drops mid-body', async () => {
    await seed(url, 'hub old', daysAgo(11))
    // what undici raises for a socket closed before the body ends
    stubFetch(() =>
      Promise.resolve(
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('hub n'))
              controller.error(new TypeError('terminated'))
            },
          }),
        ),
      ),
    )
    assert.equal(await fetchTextCached(url, 1), 'hub old')
    assert.equal(storedFiles().length, 1)
  })

  it('throws a 403 rather than serve the stale copy', async () => {
    await seed(url, 'hub old', daysAgo(11))
    stubFetch(status(403))
    await assert.rejects(
      fetchTextCached(url, 1),
      (e: unknown) => e instanceof HttpError && e.status === 403,
    )
    assert.equal(storedFiles().length, 1)
  })

  it('keeps nothing the mirror served after the primary said 404', async () => {
    await seed(url, 'hub old', daysAgo(11))
    stubFetch(asked =>
      asked === mirror
        ? Promise.resolve(new Response('mirror copy'))
        : status(404)(),
    )
    assert.equal(await fetchTextCached(url, 1), 'mirror copy')
    assert.deepEqual(storedFiles(), [])
    stubFetch(status(404))
    await assert.rejects(
      fetchTextCached(url, 1),
      (e: unknown) => e instanceof HttpError && e.status === 404,
    )
  })

  it('answers a read-only build from a stale copy without a request', async () => {
    await seed(url, 'hub old', daysAgo(365))
    const entry = stored(url)
    assert.ok(entry)
    const before = fs.readFileSync(entry.file, 'utf8')
    setTextCacheReadOnly(true)
    const calls = stubFetch(status(404))
    assert.equal(await fetchTextCached(url, 1), 'hub old')
    assert.deepEqual(calls, [])
    assert.equal(fs.readFileSync(entry.file, 'utf8'), before)
  })

  it('fetches for a read-only build without storing the answer', async () => {
    setTextCacheReadOnly(true)
    const calls = stubFetch(answer('hub new'))
    assert.equal(await fetchTextCached(url, 1), 'hub new')
    assert.deepEqual(calls, [url])
    assert.deepEqual(storedFiles(), [])
  })
})

describe('a hub and its includes', () => {
  async function readHub(hub: string) {
    const root = await fetchTextEntry(hub, { attempts: 1 })
    return fetchIncludes(root.text, hub, { fetchedSince: root.fetchedAt })
  }

  it('keeps an include current while its hub.txt is, past its own TTL', async () => {
    const { hub, include } = hubWhere(
      (hubTtl, includeTtl) =>
        hubTtl > 9.5 * DAY_MS && includeTtl < 8.5 * DAY_MS,
    )
    const hubAt = daysAgo(9)
    await seed(hub, 'include trackDb1.txt', hubAt)
    await seed(include, 'track a', hubAt + 1)
    // upstream has since renamed trackDb1.txt to trackDb2.txt
    const calls = stubFetch(asked =>
      asked.endsWith('hub.txt')
        ? answer('include trackDb2.txt')()
        : asked.endsWith('trackDb2.txt')
          ? answer('track b')()
          : status(404)(),
    )
    assert.deepEqual(await readHub(hub), { 'trackDb1.txt': 'track a' })
    assert.deepEqual(calls, [])
  })

  it('refetches an include with its hub.txt, inside the include TTL', async () => {
    const { hub, include } = hubWhere(() => true)
    await seed(hub, 'include trackDb1.txt', daysAgo(11))
    await seed(include, 'track a', daysAgo(1))
    const calls = stubFetch(asked =>
      asked.endsWith('hub.txt')
        ? answer('include trackDb1.txt')()
        : answer('track a2')(),
    )
    assert.deepEqual(await readHub(hub), { 'trackDb1.txt': 'track a2' })
    assert.deepEqual(calls, [hub, include])
  })

  it('does not splice an older include into a refetched hub.txt', async () => {
    const { hub, include } = hubWhere(() => true)
    await seed(hub, 'include trackDb1.txt', daysAgo(11))
    await seed(include, 'track a', daysAgo(1))
    stubFetch(answer('include trackDb1.txt'))
    const root = await fetchTextEntry(hub, { attempts: 1 })
    stubFetch(refused)
    for (const host of [
      include,
      include.replace('hgdownload.', 'hgdownload2.'),
    ]) {
      for (let i = 0; i < 10; i++) {
        await assert.rejects(hgdownloadFetch(host, {}))
      }
    }
    await assert.rejects(
      fetchIncludes(root.text, hub, { fetchedSince: root.fetchedAt }),
      HgdownloadNotAnswering,
    )
  })
})
