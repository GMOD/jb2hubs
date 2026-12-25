import { FETCH_TIMEOUT_MS, HttpError, isUnanswered } from './util.ts'

// UCSC keeps a copy of its download server in a public Amazon bucket, under the
// same paths and refreshed monthly (https://registry.opendata.aws/ucsc-genome-browser/).
// A published config reads its files there: hgdownload stops answering a host
// for hours after a burst, and one page of tracks is a burst.
//
// A file UCSC added since the last refresh is not in the bucket yet, so each is
// asked for and keeps its hgdownload url until it is. The bucket takes thousands
// of HEADs in seconds and none of them reach UCSC's own server.
const UPSTREAM = /^https?:\/\/hgdownload\.soe\.ucsc\.edu\/+/
const BUCKET = 'https://genome-browser.s3.amazonaws.com/'

const CONCURRENCY = 16
const ATTEMPTS = 3

// S3 reads a bare + in a path as a space
const bucketUrl = (url: string) =>
  url.replace(UPSTREAM, BUCKET).replaceAll('+', '%2B')

type Fetch = (url: string, init: RequestInit) => Promise<Response>

async function inBucket(url: string, fetchFile: Fetch) {
  let unanswered: unknown
  for (let i = 0; i < ATTEMPTS; i++) {
    try {
      const { ok, status } = await fetchFile(url, {
        method: 'HEAD',
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      })
      if (ok || status === 404) {
        return ok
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
  if (typeof node === 'object' && node !== null) {
    for (const [key, value] of Object.entries(node)) {
      if (typeof value === 'string' && UPSTREAM.test(value)) {
        slots.push({ node: node as Record<string, unknown>, key, url: value })
      } else {
        fileSlots(value, slots)
      }
    }
  }
  return slots
}

/**
 * Points a config's hgdownload files at UCSC's bucket, in place. Only what
 * JBrowse fetches: a track's `metadata` keeps the links a person opens.
 */
export async function readFromUcscBucket(
  config: {
    assemblies: object[]
    tracks: { adapter?: unknown }[]
  },
  fetchFile: Fetch = fetch,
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
        moved.set(url, (await inBucket(there, fetchFile)) ? there : undefined)
      }
    }),
  )
  for (const { node, key, url } of slots) {
    node[key] = moved.get(url) ?? url
  }
  const waiting = [...moved].filter(([, there]) => !there).map(([url]) => url)
  return { moved: moved.size - waiting.length, waiting }
}
