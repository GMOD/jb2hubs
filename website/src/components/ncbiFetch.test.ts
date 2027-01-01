import assert from 'node:assert'
import { mock, test } from 'node:test'

import { fetchOrthologReports } from './ncbiFetch.ts'

// Capture the url fetchOrthologReports builds without going near NCBI. The
// throttle serialises through a module-level chain and sleeps between calls, so
// these run one at a time and cost the minimum gap.
async function urlFor(geneId: string, taxa?: number[]) {
  let seen = ''
  const original = globalThis.fetch
  mock.method(globalThis, 'fetch', (url: string) => {
    seen = url
    return Promise.resolve(new Response('{}', { status: 200 }))
  })
  try {
    await fetchOrthologReports(geneId, taxa)
  } finally {
    globalThis.fetch = original
  }
  return seen
}

test('an unscoped ortholog request carries no taxon filter', async () => {
  const url = await urlFor('672')
  assert.match(url, /\/gene\/id\/672\/orthologs\?returned_content=COMPLETE$/)
})

// The endpoint UNIONS repeated taxon_filter params, which is the only reason one
// request can ask for three sibling reptile clades at once.
test('each scope taxon becomes its own taxon_filter param', async () => {
  const url = await urlFor('672', [8504, 8459, 1294634])
  assert.match(
    url,
    /orthologs\?returned_content=COMPLETE&taxon_filter=8504&taxon_filter=8459&taxon_filter=1294634$/,
  )
})

test('an empty scope is the same request as no scope', async () => {
  assert.equal(await urlFor('672', []), await urlFor('672'))
})

// A replaced gene query aborts its lookup, and whatever of it is still waiting
// in the throttle's line has to give its turn up rather than spend it.
test('a request aborted while queued never reaches NCBI', async () => {
  const asked: string[] = []
  const original = globalThis.fetch
  mock.method(globalThis, 'fetch', (url: string) => {
    asked.push(/gene\/id\/(\d+)/.exec(url)?.[1] ?? url)
    return Promise.resolve(new Response('{}', { status: 200 }))
  })
  const controller = new AbortController()
  try {
    const first = fetchOrthologReports('1')
    const second = fetchOrthologReports('2', [], controller.signal)
    const third = fetchOrthologReports('3')
    controller.abort()
    await first
    await assert.rejects(second, { name: 'AbortError' })
    await third
  } finally {
    globalThis.fetch = original
  }
  assert.deepEqual(asked, ['1', '3'])
})

test('an attempt past its deadline is asked again', async () => {
  let calls = 0
  const original = globalThis.fetch
  mock.method(globalThis, 'fetch', () => {
    calls += 1
    return calls === 1
      ? Promise.reject(new DOMException('stalled', 'TimeoutError'))
      : Promise.resolve(new Response('{}', { status: 200 }))
  })
  try {
    await fetchOrthologReports('4')
  } finally {
    globalThis.fetch = original
  }
  assert.equal(calls, 2)
})

// E-utilities' 429 has no CORS header, so a browser rejects with a TypeError
// and the status is never seen. Until 2026-12-31 that failed the page at once.
test('a refusal the browser cannot read is asked again', async () => {
  let calls = 0
  const original = globalThis.fetch
  mock.method(globalThis, 'fetch', () => {
    calls += 1
    return calls === 1
      ? Promise.reject(new TypeError('Failed to fetch'))
      : Promise.resolve(new Response('{}', { status: 200 }))
  })
  try {
    await fetchOrthologReports('6')
  } finally {
    globalThis.fetch = original
  }
  assert.equal(calls, 2)
})

test("the caller's own abort is not retried", async () => {
  let calls = 0
  const original = globalThis.fetch
  mock.method(globalThis, 'fetch', () => {
    calls += 1
    return Promise.reject(new DOMException('replaced', 'AbortError'))
  })
  try {
    await assert.rejects(fetchOrthologReports('5'), { name: 'AbortError' })
  } finally {
    globalThis.fetch = original
  }
  assert.equal(calls, 1)
})
