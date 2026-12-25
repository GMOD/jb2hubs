import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { test } from 'node:test'
import * as zlib from 'node:zlib'

import { bucketHubLookup, listBucketHubs } from './listBucketHubs.ts'

const contents = (files: [string, number][]) =>
  files
    .map(
      ([key, size]) =>
        `<Contents><Key>${key}</Key><Size>${size}</Size></Contents>`,
    )
    .join('')
const answer = (body: string, status = 200) =>
  Promise.resolve(
    new Response(`<ListBucketResult>${body}</ListBucketResult>`, { status }),
  )

test('lists every page of every folder, and no empty file', async () => {
  const files = await listBucketHubs(url => {
    const q = new URL(url).searchParams
    const prefix = q.get('prefix')
    if (q.has('delimiter')) {
      return answer(
        `<Prefix>${prefix}</Prefix>` +
          (prefix === 'hubs/GCA/'
            ? '<CommonPrefixes><Prefix>hubs/GCA/000/</Prefix></CommonPrefixes>'
            : ''),
      )
    }
    if (prefix?.startsWith('hubs/VGP/')) {
      return answer(contents([['hubs/VGP/way.bb', 7]]))
    }
    return q.get('continuation-token') === 'a+b='
      ? answer(contents([['hubs/GCA/000/b&amp;c.bb', 5]]))
      : answer(
          `${contents([
            ['hubs/GCA/000/a.2bit', 9],
            ['hubs/GCA/000/empty.vcf.gz', 0],
            ['hubs/GCA/000/UShER_2024/tree.pb.gz', 8],
          ])}<NextContinuationToken>a+b=</NextContinuationToken>`,
        )
  })
  assert.deepEqual(files.toSorted(), [
    'GCA/000/a.2bit',
    'GCA/000/b&c.bb',
    'VGP/way.bb',
  ])
})

test('a page that never answers fails the listing', async () => {
  await assert.rejects(
    listBucketHubs(() => answer('', 503), 0),
    /HTTP 503/,
  )
  await assert.rejects(
    listBucketHubs(
      () => Promise.resolve(new Response('<ListBucketResult>')),
      0,
    ),
  )
})

test('a file is in the bucket when it is listed, with the index its name implies', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bucketHubs-'))
  const list = path.join(dir, 'list.gz')
  fs.writeFileSync(
    list,
    zlib.gzipSync('GCA/x.2bit\nGCA/a.vcf.gz\nGCA/a.vcf.gz.tbi\nGCA/b.vcf.gz'),
  )
  const isInBucket = bucketHubLookup(list)
  const at = (file: string) => `https://hgdownload.soe.ucsc.edu/${file}`
  assert.equal(isInBucket(at('hubs/GCA/x.2bit')), true)
  assert.equal(isInBucket(at('/hubs/GCA/x.2bit')), true)
  assert.equal(isInBucket(at('hubs/GCA/a.vcf.gz')), true)
  assert.equal(isInBucket(at('hubs/GCA/b.vcf.gz')), false)
  assert.equal(isInBucket(at('hubs/GCA/y.2bit')), false)
  fs.rmSync(dir, { recursive: true })
})
