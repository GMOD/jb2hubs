import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, it, mock } from 'node:test'

import {
  HgdownloadNotAnswering,
  hgdownloadFetch,
  hgdownloadRefuses,
  resetHgdownloadAnswers,
  setHgdownloadBackoffFile,
  setHgdownloadIntervalMs,
  waitForHgdownloadSlot,
} from './hgdownloadPace.ts'
import { myfetchtextWithRetry } from './util.ts'

async function startTimes(urls: string[]) {
  const started: number[] = []
  await Promise.all(
    urls.map(async url => {
      await waitForHgdownloadSlot(url)
      started.push(Date.now())
    }),
  )
  return started.toSorted((a, b) => a - b)
}

const realFetch = globalThis.fetch

afterEach(() => {
  setHgdownloadBackoffFile(undefined)
  setHgdownloadIntervalMs(1000)
  resetHgdownloadAnswers()
  globalThis.fetch = realFetch
  mock.restoreAll()
})

function stubFetch(reply: (url: string) => Promise<Response>) {
  const calls: string[] = []
  globalThis.fetch = (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : input.toString()
    calls.push(url)
    return reply(url)
  }
  return calls
}

const refused = () => Promise.reject(new TypeError('fetch failed'))
const primary = 'https://hgdownload.soe.ucsc.edu/hubs/a/hub.txt'
const mirror = 'https://hgdownload2.soe.ucsc.edu/hubs/a/hub.txt'

async function refuseTenTimes() {
  for (let i = 0; i < 10; i++) {
    await assert.rejects(hgdownloadFetch(primary, {}))
  }
}

describe('waitForHgdownloadSlot', () => {
  it('spaces requests across the hgdownload family', async () => {
    setHgdownloadIntervalMs(40)
    const begin = Date.now()
    const started = await startTimes([
      'https://hgdownload.soe.ucsc.edu/hubs/a/hub.txt',
      'https://hgdownload2.soe.ucsc.edu/hubs/a/hub.txt',
      'https://hgdownload.gi.ucsc.edu/gbdb/hg38/x.bb',
    ])
    assert.ok(started.at(-1)! - begin >= 2 * 40)
  })

  it('lets every other host through at once', async () => {
    setHgdownloadIntervalMs(1000)
    const begin = Date.now()
    await startTimes([
      'https://jbrowse.org/ucsc/hg38/config.json',
      'https://api.genome.ucsc.edu/list/ucscGenomes',
      'https://ftp.ncbi.nlm.nih.gov/x',
    ])
    assert.ok(Date.now() - begin < 100)
  })
})

describe('the unanswered-request limit', () => {
  it('asks a host nothing more after ten unanswered requests in a row', async () => {
    setHgdownloadIntervalMs(0)
    const calls = stubFetch(refused)
    await refuseTenTimes()
    await assert.rejects(hgdownloadFetch(primary, {}), HgdownloadNotAnswering)
    assert.equal(calls.length, 10)
    assert.equal(hgdownloadRefuses(primary), true)
    assert.equal(hgdownloadRefuses(mirror), false, 'the mirror is still asked')
    assert.equal(hgdownloadRefuses('https://jbrowse.org/ucsc/x'), false)
  })

  it('counts a 5xx as unanswered', async () => {
    setHgdownloadIntervalMs(0)
    stubFetch(() => Promise.resolve(new Response(null, { status: 503 })))
    for (let i = 0; i < 10; i++) {
      assert.equal((await hgdownloadFetch(primary, {})).status, 503)
    }
    assert.equal(hgdownloadRefuses(primary), true)
  })

  it('counts an answer, a 404 included, as the host answering', async () => {
    setHgdownloadIntervalMs(0)
    let n = 0
    stubFetch(() =>
      ++n === 9
        ? Promise.resolve(new Response(null, { status: 404 }))
        : refused(),
    )
    for (let i = 1; i <= 15; i++) {
      if (i === 9) {
        assert.equal((await hgdownloadFetch(primary, {})).status, 404)
      } else {
        await assert.rejects(hgdownloadFetch(primary, {}), TypeError)
      }
    }
    assert.equal(hgdownloadRefuses(primary), false)
  })

  it('sends ten requests however many callers wait, and counts those in flight', async () => {
    for (const interval of [0, 5]) {
      resetHgdownloadAnswers()
      setHgdownloadIntervalMs(interval)
      const calls = stubFetch(
        () =>
          new Promise((_, reject) =>
            setTimeout(() => {
              reject(new TypeError('fetch failed'))
            }, 50),
          ),
      )
      const results = await Promise.allSettled(
        Array.from({ length: 50 }, (_, i) =>
          hgdownloadFetch(`${primary}?${i}`, {}),
        ),
      )
      assert.equal(calls.length, 10, `interval ${interval}`)
      assert.equal(
        results.filter(
          r =>
            r.status === 'rejected' &&
            r.reason instanceof HgdownloadNotAnswering,
        ).length,
        40,
      )
    }
  })

  it('holds callers at the limit until the requests in flight settle', async () => {
    setHgdownloadIntervalMs(0)
    const calls = stubFetch(
      () =>
        new Promise(resolve =>
          setTimeout(() => {
            resolve(new Response('ok'))
          }, 50),
        ),
    )
    const answers = await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        hgdownloadFetch(`${primary}?${i}`, {}),
      ),
    )
    assert.ok(answers.every(r => r.ok))
    assert.equal(calls.length, 30)
  })

  it('gives callers released by an answer a slot each, not a burst', async () => {
    setHgdownloadIntervalMs(20)
    const sent: number[] = []
    stubFetch(() => {
      sent.push(Date.now())
      return new Promise(resolve =>
        setTimeout(() => {
          resolve(new Response('ok'))
        }, 300),
      )
    })
    await Promise.all(
      Array.from({ length: 14 }, (_, i) =>
        hgdownloadFetch(`${primary}?${i}`, {}),
      ),
    )
    // over three slots, since one late timer shortens the gap after it; the four
    // callers past the limit are what would go out together
    const spans = sent.slice(3).map((at, i) => at - sent[i]!)
    assert.ok(Math.min(...spans) >= 40, spans.join(' '))
  })

  it('starts the timeout at the send, not while waiting for a slot', async () => {
    setHgdownloadIntervalMs(80)
    globalThis.fetch = (_, init) =>
      init?.signal?.aborted
        ? Promise.reject(new TypeError('timed out before it was sent'))
        : Promise.resolve(new Response('ok'))
    const answers = await Promise.all(
      [1, 2, 3].map(i => hgdownloadFetch(`${primary}?${i}`, { timeoutMs: 50 })),
    )
    assert.ok(answers.every(r => r.ok))
  })

  it('lets one request through every five minutes to see whether the host is back', async () => {
    setHgdownloadIntervalMs(0)
    const calls = stubFetch(refused)
    await refuseTenTimes()
    const start = Date.now()
    let now = start + 4 * 60 * 1000
    mock.method(Date, 'now', () => now)
    assert.equal(hgdownloadRefuses(primary), true)
    now = start + 6 * 60 * 1000
    assert.equal(hgdownloadRefuses(primary), false)
    stubFetch(() => Promise.resolve(new Response('back')))
    assert.equal(await (await hgdownloadFetch(primary, {})).text(), 'back')
    assert.equal(hgdownloadRefuses(primary), false)
    assert.equal(calls.length, 10)
    mock.restoreAll()
  })

  it('reads a hub from the mirror once the primary stopped answering', async () => {
    setHgdownloadIntervalMs(0)
    const calls = stubFetch(url =>
      url === mirror ? Promise.resolve(new Response('hub a')) : refused(),
    )
    await refuseTenTimes()
    assert.equal(await myfetchtextWithRetry(primary), 'hub a')
    assert.deepEqual(calls.slice(10), [mirror])
  })

  it('stops retrying a hub once the primary refuses, after one try of the mirror', async () => {
    setHgdownloadIntervalMs(0)
    const calls = stubFetch(refused)
    await refuseTenTimes()
    const begin = Date.now()
    await assert.rejects(myfetchtextWithRetry(primary))
    assert.deepEqual(calls.slice(10), [mirror])
    assert.ok(Date.now() - begin < 1000, 'no backoff before giving up')
  })
})

describe('the mark a refusal leaves for later runs', () => {
  function markFile() {
    const file = path.join(
      fs.mkdtempSync(path.join(os.tmpdir(), 'hgdownload-mark-')),
      'state/hgdownload-refused',
    )
    setHgdownloadBackoffFile(file)
    return file
  }

  function markAgo(file: string, ms: number) {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, '')
    const at = new Date(Date.now() - ms)
    fs.utimesSync(file, at, at)
    resetHgdownloadAnswers()
  }

  it('is left once a host reaches the limit', async () => {
    setHgdownloadIntervalMs(0)
    const file = markFile()
    stubFetch(refused)
    for (let i = 0; i < 9; i++) {
      await assert.rejects(hgdownloadFetch(primary, {}))
    }
    assert.equal(fs.existsSync(file), false)
    await assert.rejects(hgdownloadFetch(primary, {}))
    assert.equal(fs.existsSync(file), true)
  })

  it('stops a later process asking any hgdownload host within the hour', async () => {
    setHgdownloadIntervalMs(0)
    const file = markFile()
    markAgo(file, 10 * 60 * 1000)
    const calls = stubFetch(refused)
    await assert.rejects(hgdownloadFetch(primary, {}), HgdownloadNotAnswering)
    await assert.rejects(hgdownloadFetch(mirror, {}), HgdownloadNotAnswering)
    assert.equal(calls.length, 0)
    assert.equal(hgdownloadRefuses('https://jbrowse.org/ucsc/x'), false)
  })

  it('lets one request through after the hour, and renews the mark when it goes unanswered', async () => {
    setHgdownloadIntervalMs(0)
    const file = markFile()
    markAgo(file, 2 * 60 * 60 * 1000)
    const calls = stubFetch(refused)
    await assert.rejects(hgdownloadFetch(primary, {}), TypeError)
    await assert.rejects(hgdownloadFetch(primary, {}), HgdownloadNotAnswering)
    assert.equal(calls.length, 1)
    assert.ok(Date.now() - fs.statSync(file).mtimeMs < 60_000)
  })

  it('holds callers while the one request after the hour is in flight', async () => {
    setHgdownloadIntervalMs(0)
    const file = markFile()
    markAgo(file, 2 * 60 * 60 * 1000)
    const calls = stubFetch(
      () =>
        new Promise(resolve =>
          setTimeout(() => {
            resolve(new Response('back'))
          }, 50),
        ),
    )
    const first = hgdownloadFetch(primary, {})
    await new Promise(resolve => setTimeout(resolve, 10))
    const second = hgdownloadFetch(`${primary}?2`, {})
    assert.equal(calls.length, 1)
    assert.equal((await first).ok, true)
    assert.equal((await second).ok, true)
    assert.equal(fs.existsSync(file), false)
  })

  it('outlasts an answer from any other host', async () => {
    const file = markFile()
    markAgo(file, 10 * 60 * 1000)
    const calls = stubFetch(() => Promise.resolve(new Response('ok')))
    await hgdownloadFetch('https://jbrowse.org/ucsc/x', {})
    assert.equal(fs.existsSync(file), true)
    await assert.rejects(hgdownloadFetch(primary, {}), HgdownloadNotAnswering)
    assert.equal(calls.length, 1)
  })

  it('is removed by an answer', async () => {
    setHgdownloadIntervalMs(0)
    const file = markFile()
    markAgo(file, 2 * 60 * 60 * 1000)
    stubFetch(() => Promise.resolve(new Response(null, { status: 404 })))
    assert.equal((await hgdownloadFetch(primary, {})).status, 404)
    assert.equal(fs.existsSync(file), false)
    assert.equal(hgdownloadRefuses(mirror), false)
  })
})
