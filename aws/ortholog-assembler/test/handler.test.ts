import assert from 'node:assert/strict'
import { beforeEach, describe, it } from 'node:test'

import {
  DEFAULT_FLANK_BP,
  DEFAULT_MAX_ANCHORS,
  GeneNotFoundError,
} from '../../../website/src/components/neighborhood.ts'
import { respond } from '../src/index.ts'

const request = { queryStringParameters: { gene: 'BRCA1', ref: '9606' } }

// The cache as a map, and what the handler asked for, in order
let calls: string[]
let cache: Map<string, { body: string; fresh: boolean }>

const io = () => ({
  readCache: (key: string) => Promise.resolve(cache.get(key)),
  writeCache: (key: string, body: string) => {
    calls.push('write')
    cache.set(key, { body, fresh: true })
    return Promise.resolve()
  },
  assemble: ({ gene }: { gene: string }) => {
    calls.push('assemble')
    return Promise.resolve(`new ${gene}`)
  },
  rebuildLater: () => {
    calls.push('later')
    return Promise.resolve()
  },
})

// `respond` as API Gateway sees it
async function get(event: Parameters<typeof respond>[0], with_ = io()) {
  const answer = await respond(event, with_)
  assert.ok(typeof answer === 'object')
  return {
    status: answer.statusCode,
    body: answer.body,
    cache: answer.headers?.['X-Assembler-Cache'],
    keep: answer.headers?.['Cache-Control'],
  }
}

// Puts an answer in the cache under the key the handler reads
async function cached(fresh: boolean) {
  await respond(request, io())
  for (const entry of cache.values()) {
    entry.body = 'old BRCA1'
    entry.fresh = fresh
  }
  calls = []
}

beforeEach(() => {
  calls = []
  cache = new Map()
})

describe('respond', () => {
  it('assembles and keeps a gene it has not seen', async () => {
    const { status, body, cache: from } = await get(request)
    assert.deepEqual([status, body, from], [200, 'new BRCA1', 'MISS'])
    assert.deepEqual(calls, ['assemble', 'write'])
  })

  it('answers a fresh one from the cache alone', async () => {
    await cached(true)
    const { body, cache: from, keep } = await get(request)
    assert.deepEqual([body, from], ['old BRCA1', 'HIT'])
    assert.equal(keep, 'public, max-age=86400')
    assert.deepEqual(calls, [])
  })

  it('answers with an old one at once, and has it rebuilt', async () => {
    await cached(false)
    const { body, cache: from, keep } = await get(request)
    assert.deepEqual([body, from], ['old BRCA1', 'STALE'])
    assert.equal(keep, 'public, max-age=60')
    assert.deepEqual(calls, ['later'])
  })

  it('still answers where the rebuild cannot start', async () => {
    await cached(false)
    const { status, body } = await get(request, {
      ...io(),
      rebuildLater: () => Promise.reject(new Error('throttled')),
    })
    assert.deepEqual([status, body], [200, 'old BRCA1'])
  })

  it('rebuilds on its own call, under the key a request reads', async () => {
    await cached(false)
    const rebuild = {
      gene: 'BRCA1',
      ref: 9606,
      flankBp: DEFAULT_FLANK_BP,
      maxAnchors: DEFAULT_MAX_ANCHORS,
    }
    assert.equal(await respond({ rebuild }, io()), undefined)
    assert.deepEqual(calls, ['assemble', 'write'])
    assert.equal((await get(request)).body, 'new BRCA1')
  })

  it('keeps the old answer when a rebuild fails, for Lambda to try again', async () => {
    await cached(false)
    const down = {
      ...io(),
      assemble: () => Promise.reject(new Error('NCBI is down')),
    }
    const rebuild = {
      gene: 'BRCA1',
      ref: 9606,
      flankBp: DEFAULT_FLANK_BP,
      maxAnchors: DEFAULT_MAX_ANCHORS,
    }
    await assert.rejects(respond({ rebuild }, down), /NCBI is down/)
    assert.equal((await get(request)).body, 'old BRCA1')
  })

  it('takes no rebuild from a query', async () => {
    await get({
      queryStringParameters: { ...request.queryStringParameters, rebuild: 'x' },
    })
    assert.deepEqual(calls, ['assemble', 'write'])
  })

  it('says which failure it was', async () => {
    const failing = (error: Error) => ({
      ...io(),
      assemble: () => Promise.reject(error),
    })
    const unknown = new GeneNotFoundError('no gene found for "BRCA1"')
    assert.equal((await get(request, failing(unknown))).status, 404)
    assert.equal((await get(request, failing(new Error('x')))).status, 502)
    assert.equal((await get({ queryStringParameters: {} })).status, 400)
  })
})
