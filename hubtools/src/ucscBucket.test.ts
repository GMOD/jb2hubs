import assert from 'node:assert/strict'
import { test } from 'node:test'

import { readFromUcscBucket, upstreamUrl } from './ucscBucket.ts'

const up = 'https://hgdownload.soe.ucsc.edu'
const bucket = 'https://genome-browser.s3.amazonaws.com'

const config = () => ({
  assemblies: [
    {
      sequence: {
        adapter: { uri: `${up}/goldenPath/x/bigZips/x.2bit`, chromSizes: 'x' },
      },
    },
  ],
  tracks: [
    {
      adapter: {
        uri: `${up}/gbdb/x/a+1.bw`,
        index: { location: { uri: `${up}/gbdb/x/new.bb` } },
        subadapters: [{ uri: 'https://jbrowse.org/y.bw' }],
      },
      metadata: { page: `${up}/gbdb/x/a+1.bw` },
    },
  ],
})

test('moves the files the bucket has and leaves the rest', async () => {
  const c = config()
  const missing = await readFromUcscBucket(c, url =>
    Promise.resolve(
      new Response(null, { status: url.includes('new.bb') ? 404 : 200 }),
    ),
  )
  assert.deepEqual(missing, [`${up}/gbdb/x/new.bb`])
  assert.equal(upstreamUrl(c.tracks[0]!.adapter.uri), `${up}/gbdb/x/a+1.bw`)
  assert.equal(
    c.assemblies[0]!.sequence.adapter.uri,
    `${bucket}/goldenPath/x/bigZips/x.2bit`,
  )
  const [track] = c.tracks
  assert.equal(track!.adapter.uri, `${bucket}/gbdb/x/a%2B1.bw`)
  assert.equal(track!.adapter.index.location.uri, `${up}/gbdb/x/new.bb`)
  assert.equal(track!.adapter.subadapters[0]!.uri, 'https://jbrowse.org/y.bw')
  assert.equal(track!.metadata.page, `${up}/gbdb/x/a+1.bw`)
})

test('a file stays where it is while the bucket lacks its index', async () => {
  const c = {
    tracks: ['a.bam', 'b.bam'].map(name => ({
      adapter: { type: 'BamAdapter', uri: `${up}/gbdb/x/${name}` },
    })),
  }
  const missing = await readFromUcscBucket(c, url =>
    Promise.resolve(
      new Response(null, { status: url.endsWith('b.bam.bai') ? 404 : 200 }),
    ),
  )
  assert.deepEqual(missing, [`${up}/gbdb/x/b.bam`])
  assert.deepEqual(
    c.tracks.map(t => t.adapter.uri),
    [`${bucket}/gbdb/x/a.bam`, `${up}/gbdb/x/b.bam`],
  )
})

test('a bucket that does not answer fails the build rather than moving it back', async () => {
  const c = config()
  await assert.rejects(
    readFromUcscBucket(
      c,
      () => Promise.resolve(new Response(null, { status: 503 })),
      0,
    ),
  )
  assert.deepEqual(c, config())
})

test('a refused or empty file stays where it was', async () => {
  for (const answer of [
    { status: 403 },
    { status: 200, headers: { 'content-length': '0' } },
  ]) {
    const c = config()
    const missing = await readFromUcscBucket(c, () =>
      Promise.resolve(new Response(null, answer)),
    )
    assert.equal(missing.length, 3)
    assert.deepEqual(c, config())
  }
})
