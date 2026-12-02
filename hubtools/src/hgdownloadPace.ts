// One request to the hgdownload family per interval across a process, whatever
// its callers' concurrency: hgdownload stops answering a host after a burst
// (agent-docs/reference/TRACK_URL_CHECKS.md). After UNANSWERED_LIMIT requests
// in a row to one host go unanswered the process asks that host nothing more,
// so a run while it refuses us costs ten requests rather than three per expired
// url, and hgdownload2 can still answer for a refusing hgdownload.
const HGDOWNLOAD_URL = /^https?:\/\/hgdownload[\w.-]*\.ucsc\.edu\//

const UNANSWERED_LIMIT = 10
const RETRY_AFTER_MS = 5 * 60 * 1000

let intervalMs = 250
let nextSlotAt = 0

// A request counts as unanswered from the moment it is sent until its answer
// arrives, so requests stalled in flight count toward the limit too.
const hosts = new Map<string, { unanswered: number; lastSentAt: number }>()

export class HgdownloadNotAnswering extends Error {
  constructor(url: string) {
    super(
      `${new URL(url).hostname} left ${UNANSWERED_LIMIT} requests in a row unanswered, so this run does not ask it for ${url}`,
    )
    this.name = 'HgdownloadNotAnswering'
  }
}

// Whether asking again would only get the same answer: 408 and 429 are the
// 4xx that mean "ask again", and a 5xx is no answer at all.
export function isDefinitiveStatus(status: number) {
  return status < 500 && status !== 408 && status !== 429
}

export function setHgdownloadIntervalMs(ms: number) {
  intervalMs = ms
  nextSlotAt = 0
}

export function resetHgdownloadAnswers() {
  hosts.clear()
}

/**
 * Whether `url` is on an hgdownload host this run has stopped asking: one that
 * left UNANSWERED_LIMIT requests in a row unanswered, until RETRY_AFTER_MS
 * since its last request lets one more through to see whether it is back.
 */
export function hgdownloadRefuses(url: string) {
  const host = HGDOWNLOAD_URL.test(url)
    ? hosts.get(new URL(url).hostname)
    : undefined
  return (
    !!host &&
    host.unanswered >= UNANSWERED_LIMIT &&
    Date.now() - host.lastSentAt < RETRY_AFTER_MS
  )
}

async function waitForSlot() {
  const now = Date.now()
  const at = Math.max(now, nextSlotAt)
  nextSlotAt = at + intervalMs
  if (at > now) {
    await new Promise(resolve => setTimeout(resolve, at - now))
  }
}

/**
 * Waits for the next request slot and counts the request as sent; throws
 * instead when the host has stopped being asked, before or during the wait.
 */
export async function waitForHgdownloadSlot(url: string) {
  if (HGDOWNLOAD_URL.test(url)) {
    if (hgdownloadRefuses(url)) {
      throw new HgdownloadNotAnswering(url)
    }
    await waitForSlot()
    if (hgdownloadRefuses(url)) {
      throw new HgdownloadNotAnswering(url)
    }
    recordSent(url)
  }
}

function recordSent(url: string) {
  const name = new URL(url).hostname
  const host = hosts.get(name) ?? { unanswered: 0, lastSentAt: 0 }
  host.unanswered++
  host.lastSentAt = Date.now()
  hosts.set(name, host)
  if (host.unanswered === UNANSWERED_LIMIT) {
    console.error(
      `${name} left ${UNANSWERED_LIMIT} requests in a row unanswered; asking it nothing more this run but one request every ${RETRY_AFTER_MS / 60000} minutes, and every url on it keeps its last answer`,
    )
  }
}

function recordAnswered(url: string) {
  const host = hosts.get(new URL(url).hostname)
  if (host) {
    host.unanswered = 0
  }
}

/** fetch, paced and counted against the hgdownload family's answers */
export async function hgdownloadFetch(url: string, init: RequestInit) {
  await waitForHgdownloadSlot(url)
  const response = await fetch(url, init)
  if (response.ok || isDefinitiveStatus(response.status)) {
    recordAnswered(url)
  }
  return response
}
