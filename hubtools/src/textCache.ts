import { createHash } from 'crypto'
import fs from 'fs'
import path from 'path'

import { checked, isNumber, isShape, isString } from './guards.ts'
import { isGone, isUnanswered, myfetchtextWithRetry } from './util.ts'
import { writeAtomic } from './writeIfChanged.ts'

// Upstream text a build reads (hub.txt, trackDb includes, autoindex listings,
// chrom.sizes), kept between runs so a run asks hgdownload only for copies
// older than their TTL, and rebuilds from the last copy when it gets no answer
// (agent-docs/reference/TRACK_URL_CHECKS.md).
const MIN_TTL_MS = 7 * 24 * 60 * 60 * 1000

// 7 to 10.5 days, fixed by the url's hash, so the copies one run stored do not
// all expire in one later run.
function ttlMs(digest: string) {
  return (
    MIN_TTL_MS * (1 + (Number.parseInt(digest.slice(0, 8), 16) % 1000) / 2000)
  )
}

const isStoredText = isShape({
  url: isString,
  fetchedAt: isNumber,
  text: isString,
})

// Off until a build names a directory: every other caller fetches as before.
let cacheDir: string | undefined

export function setTextCacheDir(dir: string | undefined) {
  cacheDir = dir
}

// A scratch build answers from the stored copies whatever their age, fetches
// only what none is stored for, and writes and deletes nothing.
let readOnly = false

export function setTextCacheReadOnly(value: boolean) {
  readOnly = value
}

type StoredText = { url: string; fetchedAt: number; text: string }

async function refetch(
  file: string,
  url: string,
  stored: StoredText | undefined,
  attempts?: number,
) {
  try {
    const text = await myfetchtextWithRetry(url, attempts)
    if (!readOnly) {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      writeAtomic(file, JSON.stringify({ url, fetchedAt: Date.now(), text }))
    }
    return text
  } catch (error) {
    if (stored === undefined || !isUnanswered(error)) {
      if (isGone(error) && !readOnly) {
        fs.rmSync(file, { force: true })
      }
      throw error
    }
    console.error(
      `No answer for ${url}, building from the copy fetched ${new Date(stored.fetchedAt).toISOString()}`,
    )
    return stored.text
  }
}

async function fetchThroughCache(dir: string, url: string, attempts?: number) {
  const digest = createHash('sha256').update(url).digest('hex')
  const file = path.join(dir, `${digest}.json`)
  const stored = fs.existsSync(file)
    ? checked(JSON.parse(fs.readFileSync(file, 'utf8')), isStoredText, file)
    : undefined
  const current =
    stored !== undefined &&
    (readOnly || Date.now() - stored.fetchedAt < ttlMs(digest))
  return current ? stored.text : refetch(file, url, stored, attempts)
}

/**
 * myfetchtextWithRetry through the text cache, once setTextCacheDir has named
 * one. A 404 or 410 deletes the stored copy, and every definitive answer
 * throws as it would uncached.
 */
export async function fetchTextCached(url: string, attempts?: number) {
  return cacheDir === undefined
    ? myfetchtextWithRetry(url, attempts)
    : fetchThroughCache(cacheDir, url, attempts)
}
