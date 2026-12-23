import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it } from 'node:test'

import {
  resetHgdownloadAnswers,
  setHgdownloadIntervalMs,
} from './hgdownloadPace.ts'
import {
  type ProbeResult,
  type StateEntry,
  conclusion,
  createProber,
  probeAll,
  recordAnswers,
  tally,
} from './trackUrlProbe.ts'

const realFetch = globalThis.fetch

beforeEach(() => {
  setHgdownloadIntervalMs(0)
})

afterEach(() => {
  setHgdownloadIntervalMs(1000)
  resetHgdownloadAnswers()
  globalThis.fetch = realFetch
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
const answered = (status: number) => () =>
  Promise.resolve(new Response(null, { status }))
const primaryUrl = (i: number) =>
  `https://hgdownload.soe.ucsc.edu/gbdb/hg38/track${i}.bb`
const urls = (n: number) => Array.from({ length: n }, (_, i) => primaryUrl(i))
const isMirror = (url: string) => url.includes('hgdownload2.')

async function run(queue: string[], concurrency = 1, rps = Infinity) {
  const { probe } = createProber({ rps, timeoutMs: 1000 })
  const lines: string[] = []
  const results = await probeAll(queue, probe, concurrency, line => {
    lines.push(line)
  })
  return { results, lines }
}

const verdicts = (results: Map<string, ProbeResult>) =>
  [...results.values()].map(result => result.verdict)

const count = (list: string[], verdict: string) =>
  list.filter(v => v === verdict).length

describe('the canary asks a healthy host as it always has', () => {
  const cases: [
    string,
    ((url: string) => Promise<Response>)[],
    number,
    string,
  ][] = [
    ['a 200 is believed at once', [answered(200)], 1, 'ok'],
    ['a 404 is believed at once', [answered(404)], 1, 'gone'],
    ['a 503 is asked again', [answered(503), answered(404)], 2, 'gone'],
    [
      'two failures go to the mirror',
      [answered(503), answered(503), answered(200)],
      3,
      'primary-only',
    ],
  ]
  for (const [name, replies, requests, verdict] of cases) {
    it(name, async () => {
      let i = 0
      const calls = stubFetch(url => replies[i++]!(url))
      const { results } = await run([primaryUrl(0)])
      assert.equal(calls.length, requests)
      assert.deepEqual(verdicts(results), [verdict])
    })
  }

  it('never asks a mirror for a url off hgdownload', async () => {
    const calls = stubFetch(answered(503))
    const { results } = await run(['https://example.org/track.bb'])
    assert.equal(calls.length, 2)
    assert.deepEqual(verdicts(results), ['transient'])
  })
})

describe('the canary stops asking a host that stopped answering', () => {
  it('asks nothing more once primary and mirror each leave ten unanswered', async () => {
    const calls = stubFetch(refused)
    const { results } = await run(urls(30))
    assert.equal(calls.filter(url => !isMirror(url)).length, 10)
    assert.equal(calls.filter(isMirror).length, 10)
    const list = verdicts(results)
    assert.equal(count(list, 'transient'), 10)
    assert.equal(count(list, 'not-asked'), 20)
    assert.equal(count(list, 'gone'), 0)
  })

  it('still asks the mirror once the primary stopped answering', async () => {
    const calls = stubFetch(url =>
      isMirror(url) ? answered(200)() : refused(),
    )
    const { results } = await run(urls(12))
    assert.equal(calls.filter(url => !isMirror(url)).length, 10)
    assert.equal(calls.filter(isMirror).length, 12)
    assert.deepEqual(calls.slice(15), urls(12).slice(5).map(mirrorOf))
    assert.equal(count(verdicts(results), 'primary-only'), 12)
  })

  it('sends at most ten requests to a stalled host however many workers wait', async () => {
    const calls = stubFetch(
      () =>
        new Promise((_, reject) =>
          setTimeout(() => {
            reject(new TypeError('fetch failed'))
          }, 30),
        ),
    )
    const { results } = await run(urls(40), 8, 500)
    assert.equal(calls.filter(url => !isMirror(url)).length, 10)
    assert.equal(calls.filter(isMirror).length, 10)
    assert.equal(count(verdicts(results), 'not-asked') > 0, true)
  })

  it('counts only probed urls in progress', async () => {
    stubFetch(refused)
    const { lines } = await run(urls(30))
    assert.deepEqual(lines, [
      '  probed 10/30, 20 not asked: their host stopped answering',
    ])
  })
})

function mirrorOf(url: string) {
  return url.replace('hgdownload.soe', 'hgdownload2.soe')
}

describe('a url last seen gone that this run could not re-ask', () => {
  const before = Date.UTC(2026, 10, 1)
  const now = Date.UTC(2026, 11, 2)
  const gone = primaryUrl(0)
  const fresh = primaryUrl(1)

  const outcome = (verdict: ProbeResult['verdict']) => {
    const state: Record<string, StateEntry> = {
      [gone]: { verdict: 'gone', status: 404, at: before },
    }
    const results = new Map<string, ProbeResult>([
      [gone, { verdict, status: 0, ok: false }],
      [fresh, { verdict: 'not-asked', status: 0, ok: false }],
    ])
    const counts = tally(results, state)
    recordAnswers(state, results, now)
    return {
      state,
      counts,
      ending: conclusion({
        offline: false,
        fatal: counts.gone.length,
        deferred: 0,
        budget: 300,
        probed: counts.probed,
        notAsked: counts.notAsked,
        unconfirmedGone: counts.unconfirmedGone.length,
        primaryOnly: counts.primaryOnly.length,
        transient: counts.transient.length,
      }),
    }
  }

  for (const verdict of ['not-asked', 'transient'] as const) {
    it(`keeps its gone state when ${verdict}, and does not exit all clear`, () => {
      const { state, counts, ending } = outcome(verdict)
      assert.deepEqual(state[gone], {
        verdict: 'gone',
        status: 404,
        at: before,
      })
      assert.equal(state[fresh], undefined, 'not asked is not recorded')
      assert.deepEqual(
        counts.unconfirmedGone.map(entry => entry.url),
        [gone],
      )
      assert.equal(counts.gone.length, 0, 'not asked never reads as gone')
      assert.equal(counts.transient.length, 0)
      assert.equal(ending.code, 2)
      const [unasked, probed] = verdict === 'transient' ? [1, 1] : [2, 0]
      assert.deepEqual(ending.log, [
        `${unasked} url(s) were NOT checked this run (${unasked} not asked ` +
          `because their host stopped answering). This is a partial pass: ` +
          `"no findings" means none among the ${probed} probed.`,
      ])
    })
  }

  it('lets a re-ask that answers replace it', () => {
    const { state, ending } = outcome('ok')
    assert.deepEqual(state[gone], { verdict: 'ok', status: 0, at: now })
    assert.equal(ending.code, 0)
  })
})

describe('the summary', () => {
  it('counts only the urls probed, and names those the stop left unchecked', () => {
    const ending = conclusion({
      offline: false,
      fatal: 0,
      deferred: 4,
      budget: 300,
      probed: 3,
      notAsked: 5,
      unconfirmedGone: 0,
      primaryOnly: 1,
      transient: 0,
    })
    assert.equal(ending.code, 0)
    assert.deepEqual(ending.log, [
      '9 url(s) were NOT checked this run (4 deferred by --budget 300; 5 not ' +
        'asked because their host stopped answering). This is a partial ' +
        'pass: "no findings" means none among the 3 probed.',
      'No broken references among the 3 probed, though 1 needed the mirror to prove it.',
    ])
  })

  it('reports a confirmed finding over an unconfirmed one', () => {
    const ending = conclusion({
      offline: false,
      fatal: 1,
      deferred: 0,
      budget: 300,
      probed: 1,
      notAsked: 1,
      unconfirmedGone: 1,
      primaryOnly: 0,
      transient: 0,
    })
    assert.equal(ending.code, 1)
  })
})
