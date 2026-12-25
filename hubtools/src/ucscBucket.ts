import { isRecord } from './guards.ts'
import { isDefinitiveStatus } from './hgdownloadPace.ts'
import { FETCH_TIMEOUT_MS, HttpError, isUnanswered } from './util.ts'

// UCSC keeps a copy of its download server in a public Amazon bucket, under the
// same paths and refreshed monthly (https://registry.opendata.aws/ucsc-genome-browser/).
// A published config reads its files there: hgdownload stops answering a host
// for hours after a burst, and one page of tracks is a burst.
//
// A file UCSC added since the last refresh is not in the bucket yet, so each is
// asked for and keeps its hgdownload url until it is. None of these requests
// reach UCSC's own server.
const UPSTREAM = /^https?:\/\/hgdownload\.soe\.ucsc\.edu\/+/
export const UCSC_BUCKET = 'https://genome-browser.s3.amazonaws.com/'

const CONCURRENCY = 16
const ATTEMPTS = 3

// S3 reads a bare + in a path as a space
const bucketUrl = (url: string) =>
  url.replace(UPSTREAM, UCSC_BUCKET).replaceAll('+', '%2B')

/**
 * The hgdownload url a bucket url stands for, and any other url as it is. What
 * is known of a UCSC file is kept by that url, and the bucket serves some files
 * hgdownload withholds for their licence.
 */
export const upstreamUrl = (url: string) =>
  url.startsWith(UCSC_BUCKET)
    ? url
        .replace(UCSC_BUCKET, 'https://hgdownload.soe.ucsc.edu/')
        .replaceAll('%2B', '+')
    : url

type Fetch = (url: string, init: RequestInit) => Promise<Response>

async function inBucket(url: string, fetchFile: Fetch, retryDelayMs: number) {
  let unanswered: unknown
  for (let i = 0; i < ATTEMPTS; i++) {
    await new Promise(resolve => setTimeout(resolve, retryDelayMs * i))
    try {
      const { ok, status, headers } = await fetchFile(url, {
        method: 'HEAD',
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      })
      if (ok || isDefinitiveStatus(status)) {
        return ok && headers.get('content-length') !== '0'
      }
      unanswered = new HttpError(status, url)
    } catch (e) {
      if (!isUnanswered(e)) {
        throw e
      }
      unanswered = e
    }
  }
  // Not a "no": writing the hgdownload url here would move every config back
  // for one dropped connection.
  throw unanswered
}

type Slot = { node: Record<string, unknown>; key: string; url: string }

function fileSlots(node: unknown, slots: Slot[] = []) {
  if (isRecord(node)) {
    for (const [key, value] of Object.entries(node)) {
      if (typeof value === 'string' && UPSTREAM.test(value)) {
        slots.push({ node, key, url: value })
      } else {
        fileSlots(value, slots)
      }
    }
  }
  return slots
}

/**
 * Points a config's hgdownload files at UCSC's bucket, in place. Only what
 * JBrowse fetches: a track's `metadata` keeps the links a person opens. Returns
 * the files the bucket lacks.
 */
export async function readFromUcscBucket(
  config: {
    assemblies: object[]
    tracks: { adapter?: unknown }[]
  },
  fetchFile: Fetch = fetch,
  // Only the tests pass this, to spend their failures in no time.
  retryDelayMs = 1000,
) {
  const slots = [
    ...fileSlots(config.assemblies),
    ...config.tracks.flatMap(track => fileSlots(track.adapter)),
  ]
  const moved = new Map<string, string | undefined>()
  const queue = [...new Set(slots.map(s => s.url))]
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      for (let url = queue.pop(); url; url = queue.pop()) {
        const there = bucketUrl(url)
        moved.set(
          url,
          (await inBucket(there, fetchFile, retryDelayMs)) ? there : undefined,
        )
      }
    }),
  )
  for (const { node, key, url } of slots) {
    node[key] = moved.get(url) ?? url
  }
  return [...moved].filter(([, there]) => !there).map(([url]) => url)
}
