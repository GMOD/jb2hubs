import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, it } from 'node:test'

import { addMitochondrion, prefetchMitoCodes } from './addMitochondrion.ts'
import { CACHE_TTL_MS, readMitoCache, writeMitoCache } from './mitoCodes.ts'

import type { JBrowseConfig, UcscGenome } from './types.ts'

// One assembly whose chrom.sizes is a file beside its config, so the step
// reads it from disk and never reaches the network.
async function run(
  chromSizes: string,
  taxId: number,
  codes: Record<string, number | null>,
  { metadata = true } = {},
) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jb2hubs-mito-'))
  fs.writeFileSync(path.join(dir, 'hg.chrom.sizes'), chromSizes)
  const config: JBrowseConfig = {
    tracks: [],
    assemblies: [
      {
        name: 'hg',
        sequence: {
          type: 'ReferenceSequenceTrack',
          trackId: 'hg-ref',
          ...(metadata && { metadata: { taxId } }),
          adapter: { chromSizes: 'hg.chrom.sizes' },
        },
      },
    ],
  }
  await addMitochondrion.run({
    assemblyName: 'hg',
    dir,
    dbDir: dir,
    genome: { taxId } as unknown as UcscGenome,
    tracksDb: undefined,
    mitoCache: { codes, fetchedAt: Date.now() },
    compareOnly: false,
    config,
  })
  return config.assemblies[0]!
}

describe('addMitochondrion', () => {
  it('marks the mito contig circular and gives it the taxon code', async () => {
    const assembly = await run('chr1\t100\nchrM\t16569\n', 9606, { 9606: 2 })
    assert.deepEqual(assembly.circularRefNames, ['chrM'])
    assert.deepEqual(assembly.geneticCodes, { chrM: 2 })
  })

  it('takes the taxon from the genome list when the config has no metadata', async () => {
    const assembly = await run(
      'chr1\t100\nchrM\t16569\n',
      9606,
      { 9606: 2 },
      {
        metadata: false,
      },
    )
    assert.deepEqual(assembly.geneticCodes, { chrM: 2 })
  })

  it('marks it circular when the taxon uses the standard code', async () => {
    const assembly = await run('chr1\t100\nchrMT\t16569\n', 4577, { 4577: 1 })
    assert.deepEqual(assembly.circularRefNames, ['chrMT'])
    assert.equal(assembly.geneticCodes, undefined)
  })

  it('leaves an assembly with no mito contig alone', async () => {
    const assembly = await run('chr1\t100\n', 9606, { 9606: 2 })
    assert.equal(assembly.circularRefNames, undefined)
    assert.equal(assembly.geneticCodes, undefined)
  })
})

describe('prefetchMitoCodes', () => {
  const realFetch = globalThis.fetch
  let file: string
  let asked: string[]

  beforeEach(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jb2hubs-mito-'))
    file = path.join(dir, 'cache.json')
    asked = []
  })
  afterEach(() => {
    globalThis.fetch = realFetch
  })

  // Answers each request with the next reply, and the last one from then on
  function stubFetch(...replies: (() => Response)[]) {
    globalThis.fetch = (_url, init) => {
      const { body } = init ?? {}
      asked.push(
        body instanceof URLSearchParams ? (body.get('id') ?? '') : 'no body',
      )
      const reply = replies[Math.min(asked.length, replies.length) - 1]!
      return Promise.resolve().then(reply)
    }
  }
  const record = (taxId: number, code?: number) =>
    `<Taxon><TaxId>${taxId}</TaxId>${code === undefined ? '' : `<MGCId>${code}</MGCId>`}</Taxon>`
  const xml = (text: string) => () => new Response(text)
  const status = (code: number) => () => new Response('', { status: code })
  const dropped = () => {
    throw new TypeError('terminated')
  }

  const longAgo = Date.now() - CACHE_TTL_MS - 1000
  const prefetch = (taxIds: number[], options = {}) =>
    prefetchMitoCodes(file, taxIds, { retryDelayMs: 0, ...options })

  it('asks only for the taxa it has no answer for', async () => {
    writeMitoCache(file, {
      fetchedAt: Date.now(),
      codes: { 9606: 2, 4932: null },
    })
    stubFetch(xml(record(7227, 5)))
    const { codes } = await prefetch([9606, 4932, 7227])
    assert.deepEqual(asked, ['7227'])
    assert.deepEqual(codes, { 9606: 2, 4932: null, 7227: 5 })
  })

  it('keeps expired answers, file and all, while NCBI refuses', async () => {
    writeMitoCache(file, { fetchedAt: longAgo, codes: { 9606: 2 } })
    stubFetch(status(429))
    const { codes } = await prefetch([9606])
    assert.deepEqual(codes, { 9606: 2 })
    assert.equal(asked.length, 3)
    assert.deepEqual(readMitoCache(file), {
      fetchedAt: longAgo,
      codes: { 9606: 2 },
    })
  })

  it('renews an expired cache once NCBI answers', async () => {
    writeMitoCache(file, { fetchedAt: longAgo, codes: { 9606: 2, 4932: 3 } })
    stubFetch(status(503), dropped, xml(record(9606, 2) + record(4932)))
    await prefetch([9606, 4932])
    const stored = readMitoCache(file)
    assert.deepEqual(stored.codes, { 9606: 2, 4932: null })
    assert.ok(stored.fetchedAt > longAgo)
  })

  it('stays expired when one of its requests goes unanswered', async () => {
    writeMitoCache(file, { fetchedAt: longAgo, codes: { 1: 1, 201: 4 } })
    stubFetch(xml(record(1, 2)), status(500))
    await prefetch(Array.from({ length: 201 }, (_, i) => i + 1))
    const stored = readMitoCache(file)
    assert.equal(stored.fetchedAt, longAgo)
    assert.deepEqual(stored.codes, { 1: 2, 201: 4 })
  })

  it('caches nothing from an error sent with a 200', async () => {
    stubFetch(xml('<eFetchResult><ERROR>try later</ERROR></eFetchResult>'))
    const { codes } = await prefetch([9606])
    assert.deepEqual(codes, {})
    assert.equal(fs.existsSync(file), false)
  })

  it('caches no null for a taxon the reply leaves out', async () => {
    stubFetch(xml(record(9606, 2)))
    assert.deepEqual((await prefetch([9606, 7227])).codes, { 9606: 2 })
  })

  it('answers a scratch build from an expired cache without asking', async () => {
    writeMitoCache(file, { fetchedAt: longAgo, codes: { 9606: 2 } })
    stubFetch(status(500))
    const { codes } = await prefetch([9606], { readOnly: true })
    assert.deepEqual(codes, { 9606: 2 })
    assert.deepEqual(asked, [])
  })
})
