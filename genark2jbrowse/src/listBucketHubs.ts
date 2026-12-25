// Every GenArk file in UCSC's public Amazon bucket that holds any bytes, one
// path below hubs/ a line, gzipped to the file named. buildConfigsBatch.ts points
// a config at the bucket only for what is listed here (hubtools/src/ucscBucket.ts).
//
// A listing and not a HEAD per file: the configs name 750,000, and a page of a
// listing covers 1,000. The bucket's own genArkFileList.txt.gz is hgdownload's
// manifest, so it neither says what the bucket holds nor shows an empty file.
//
// Fails, leaving the last list in place, when a page does not answer or the list
// comes back much shorter than the last one, which would send configs back to
// hgdownload.
import * as fs from 'fs'
import { fileURLToPath } from 'url'
import * as zlib from 'zlib'

import {
  UCSC_BUCKET,
  mapWithConcurrency,
  upstreamPath,
  writeAtomic,
} from 'hubtools'

// the hubs, a folder of accessions at a time, and the one other place their
// configs name files in
const HUB_ROOTS = ['hubs/GCA/', 'hubs/GCF/']
const SHARED_FOLDERS = ['hubs/VGP/vgp577way/bbi/']

const CONCURRENCY = 24
const ATTEMPTS = 4
// A tenth of the bucket's files are UCSC's archives of virus trees (UShER_*),
// which no config names and which it could clear out at once. They are left out
// of the list, so that this measures what the configs need.
const SHORTEST = 0.95

type Fetch = (
  url: string,
) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>

const defaultFetch: Fetch = url =>
  fetch(url, { signal: AbortSignal.timeout(60_000) })

function values(xml: string, tag: string) {
  return [...xml.matchAll(new RegExp(`<${tag}>([^<]*)</${tag}>`, 'g'))].map(m =>
    m[1]!.replaceAll('&amp;', '&'),
  )
}

async function page(
  params: Record<string, string>,
  fetchPage: Fetch,
  retryDelayMs: number,
) {
  const url = `${UCSC_BUCKET}?${new URLSearchParams({ 'list-type': '2', ...params })}`
  let failure: unknown
  for (let i = 0; i < ATTEMPTS; i++) {
    await new Promise(resolve => setTimeout(resolve, retryDelayMs * i))
    try {
      const res = await fetchPage(url)
      const xml = await res.text()
      if (res.ok && xml.includes('</ListBucketResult>')) {
        return xml
      }
      failure = new Error(`HTTP ${res.status} for ${url}`)
    } catch (e) {
      failure = e
    }
  }
  throw failure
}

async function* pages(
  params: Record<string, string>,
  fetchPage: Fetch,
  retryDelayMs: number,
) {
  let token: string | undefined
  do {
    const xml = await page(
      { ...params, ...(token ? { 'continuation-token': token } : {}) },
      fetchPage,
      retryDelayMs,
    )
    yield xml
    token = values(xml, 'NextContinuationToken')[0]
  } while (token)
}

export async function listBucketHubs(
  fetchPage: Fetch = defaultFetch,
  // Only the tests pass this, to spend their failures in no time.
  retryDelayMs = 1000,
) {
  const folders = [...SHARED_FOLDERS]
  for (const prefix of HUB_ROOTS) {
    for await (const xml of pages(
      { prefix, delimiter: '/' },
      fetchPage,
      retryDelayMs,
    )) {
      folders.push(...values(xml, 'Prefix').filter(p => p !== prefix))
    }
  }
  const files: string[] = []
  await mapWithConcurrency(folders, CONCURRENCY, async prefix => {
    for await (const xml of pages({ prefix }, fetchPage, retryDelayMs)) {
      const sizes = values(xml, 'Size')
      values(xml, 'Key').forEach((key, i) => {
        if (Number(sizes[i]) > 0 && !key.includes('/UShER_')) {
          files.push(key.slice('hubs/'.length))
        }
      })
    }
  })
  return files
}

function readList(listPath: string) {
  return new Set(
    zlib.gunzipSync(fs.readFileSync(listPath)).toString().split('\n'),
  )
}

// JBrowse derives these from a bare file name, so a file is no use without one
const IMPLIED_INDEX: [string, string][] = [
  ['.bam', '.bai'],
  ['.vcf.gz', '.tbi'],
]

/** Whether the bucket has an hgdownload url's file, by the list on disk. */
export function bucketHubLookup(listPath: string) {
  const files = readList(listPath)
  return (url: string) => {
    const file = upstreamPath(url).replace(/^hubs\//, '')
    return (
      files.has(file) &&
      IMPLIED_INDEX.every(
        ([ending, index]) => !file.endsWith(ending) || files.has(file + index),
      )
    )
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = process.argv[2]
  if (!out) {
    console.error('usage: listBucketHubs.ts <out.txt.gz>')
    process.exit(1)
  }
  const files = await listBucketHubs()
  const before = fs.existsSync(out) ? readList(out).size : 0
  if (files.length === 0 || files.length < before * SHORTEST) {
    console.error(
      `UCSC's bucket lists ${files.length} GenArk files, where the last list has ${before}; keeping that one. If they are gone for good, delete ${out} and run this again.`,
    )
    process.exit(1)
  }
  writeAtomic(out, zlib.gzipSync(files.join('\n')))
  console.error(`UCSC's bucket holds ${files.length} GenArk files`)
}
