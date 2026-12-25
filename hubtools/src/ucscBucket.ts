import { isRecord } from './guards.ts'
import { isDefinitiveStatus } from './hgdownloadPace.ts'
import { FETCH_TIMEOUT_MS, HttpError, isUnanswered } from './util.ts'

// UCSC keeps a copy of its download server in a public Amazon bucket, under the
// same paths and refreshed monthly (https://registry.opendata.aws/ucsc-genome-browser/).
// A published config reads its files there: hgdownload stops answering a host
// for hours after a burst, and one page of tracks is a burst.
//
// A file UCSC added since the last refresh is not in the bucket yet, so each
// keeps its hgdownload url until it is: a UCSC assembly's files are asked for one
// by one, and GenArk's 750,000 looked up in a listing (listBucketHubs.ts). None
// of these requests reach UCSC's own server.
const UPSTREAM = /^https?:\/\/hgdownload\.soe\.ucsc\.edu\/+/
export const UCSC_BUCKET = 'https://genome-browser.s3.amazonaws.com/'

const CONCURRENCY = 16
const ATTEMPTS = 3

// S3 reads a bare + in a path as a space
const bucketUrl = (url: string) =>
  url.replace(UPSTREAM, UCSC_BUCKET).replaceAll('+', '%2B')

/** Where a file sits below UCSC's download root, which is its key in the bucket. */
export const upstreamPath = (url: string) => url.replace(UPSTREAM, '')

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

interface MovableConfig {
  assemblies?: unknown[]
  tracks?: unknown[]
}

// Only what JBrowse fetches: a track's `metadata` keeps the links a person opens
function configSlots({ assemblies = [], tracks = [] }: MovableConfig) {
  return [
    ...assemblies.flatMap(assembly => fileSlots(assembly)),
    ...tracks.flatMap(track =>
      isRecord(track) ? fileSlots(track.adapter) : [],
    ),
  ]
}

/**
 * Points a config's hgdownload files at UCSC's bucket, in place, where
 * `inBucket` says the bucket has them. Returns the ones it lacks.
 */
export function moveToUcscBucket(
  config: MovableConfig,
  inBucket: (url: string) => boolean,
) {
  const left = new Set<string>()
  for (const { node, key, url } of configSlots(config)) {
    if (inBucket(url)) {
      node[key] = bucketUrl(url)
    } else {
      left.add(url)
    }
  }
  return [...left]
}

/** {@link moveToUcscBucket}, asking the bucket for each file. */
export async function readFromUcscBucket(
  config: MovableConfig,
  fetchFile: Fetch = fetch,
  // Only the tests pass this, to spend their failures in no time.
  retryDelayMs = 1000,
) {
  const there = new Set<string>()
  const queue = [...new Set(configSlots(config).map(s => s.url))]
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      for (let url = queue.pop(); url; url = queue.pop()) {
        if (await inBucket(bucketUrl(url), fetchFile, retryDelayMs)) {
          there.add(url)
        }
      }
    }),
  )
  return moveToUcscBucket(config, url => there.has(url))
}
