import { createHash } from 'crypto'
import fs from 'fs'
import path from 'path'

import { isNumber, isShape, isString } from './guards.ts'
import {
  isGone,
  isUnanswered,
  jitteredTtlMs,
  myfetchtextWithRetryAndSource,
} from './util.ts'
import { writeAtomic } from './writeIfChanged.ts'

// Upstream text a build reads (hub.txt, trackDb includes, autoindex listings,
// chrom.sizes), kept between runs so a run asks hgdownload only for copies
// older than their TTL, and rebuilds from the last copy when it gets no answer
// (agent-docs/reference/TRACK_URL_CHECKS.md).
const MIN_TTL_MS = 7 * 24 * 60 * 60 * 1000

const isStoredText = isShape({
  url: isString,
  fetchedAt: isNumber,
  text: isString,
})

interface StoredText {
  url: string
  fetchedAt: number
  text: string
}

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

// A copy that does not parse is refetched rather than failing every run.
function readStored(file: string) {
  try {
    const parsed: unknown = fs.existsSync(file)
      ? JSON.parse(fs.readFileSync(file, 'utf8'))
      : undefined
    return isStoredText(parsed) ? parsed : undefined
  } catch (error) {
    if (!(error instanceof SyntaxError)) {
      throw error
    }
    console.error(`Refetching the unreadable copy ${file}`)
    return undefined
  }
}

async function refetch(
  file: string,
  url: string,
  standIn: StoredText | undefined,
  attempts?: number,
) {
  try {
    const { text, primaryDeclined } = await myfetchtextWithRetryAndSource(
      url,
      attempts,
    )
    const entry = { url, fetchedAt: Date.now(), text }
    if (primaryDeclined) {
      fs.rmSync(file, { force: true })
    } else if (!readOnly) {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      writeAtomic(file, JSON.stringify(entry))
    }
    return entry
  } catch (error) {
    if (standIn === undefined || !isUnanswered(error)) {
      if (isGone(error)) {
        fs.rmSync(file, { force: true })
      }
      throw error
    }
    const since = new Date(standIn.fetchedAt).toISOString()
    console.error(`No answer for ${url}, building from its copy of ${since}`)
    return standIn
  }
}

async function fetchThroughCache(
  dir: string,
  url: string,
  attempts: number | undefined,
  fetchedSince: number | undefined,
) {
  const digest = createHash('sha256').update(url).digest('hex')
  const file = path.join(dir, `${digest}.json`)
  const stored = readStored(file)
  const current =
    stored !== undefined &&
    (readOnly ||
      (fetchedSince === undefined
        ? Date.now() - stored.fetchedAt < jitteredTtlMs(url, MIN_TTL_MS)
        : stored.fetchedAt >= fetchedSince))
  return current
    ? stored
    : refetch(
        file,
        url,
        fetchedSince === undefined ? stored : undefined,
        attempts,
      )
}

/**
 * myfetchtextWithRetry through the text cache, once setTextCacheDir has named
 * one, with the time the text was fetched. A copy is current while younger
 * than its TTL, or with `fetchedSince`, while fetched no earlier than that: a
 * hub's includes pass their hub.txt's time, so they are refetched with it and
 * never spliced into a hub.txt of another day. A copy older than `fetchedSince`
 * does not stand in for an unanswered fetch. A 404 or 410 deletes the stored
 * copy, every definitive answer throws as it would uncached, and text only the
 * mirror served after the primary declined is returned but not kept.
 */
export async function fetchTextEntry(
  url: string,
  { attempts, fetchedSince }: { attempts?: number; fetchedSince?: number } = {},
) {
  return cacheDir === undefined
    ? {
        text: (await myfetchtextWithRetryAndSource(url, attempts)).text,
        fetchedAt: Date.now(),
      }
    : fetchThroughCache(cacheDir, url, attempts, fetchedSince)
}

export async function fetchTextCached(url: string, attempts?: number) {
  const { text } = await fetchTextEntry(url, { attempts })
  return text
}
