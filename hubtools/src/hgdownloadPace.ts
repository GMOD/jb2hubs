import fs from 'node:fs'
import path from 'node:path'

// One request to the hgdownload family per interval across a process, whatever
// its callers' concurrency: hgdownload stops answering a host after a burst
// (agent-docs/reference/TRACK_URL_CHECKS.md). After UNANSWERED_LIMIT requests
// in a row to one host go unanswered the process asks that host nothing more,
// so a run while it refuses us costs ten requests rather than three per expired
// url, and hgdownload2 can still answer for a refusing hgdownload.
//
// A refusal outlives the process that met it: hgdownload refuses a host for
// hours. Reaching the limit touches HGDOWNLOAD_BACKOFF_FILE (lib/common.sh
// names it, and the shell pipelines read and write it too), and a process
// that starts with the mark present treats every hgdownload host as already
// past the limit: nothing until an hour after the mark, then one request every
// five minutes, whose answer removes the mark.
const HGDOWNLOAD_URL = /^https?:\/\/hgdownload[\w.-]*\.ucsc\.edu\//

const UNANSWERED_LIMIT = 10
const RETRY_AFTER_MS = 5 * 60 * 1000
const RESTING_MS = 60 * 60 * 1000

// 2026-12-23: at four a second hgdownload stopped answering ada twice, each time
// after about fifty requests in 10 to 13 s. check-track-urls sends 300 at one a
// second and has not met that.
let intervalMs = 1000
let nextSlotAt = 0

// A request counts as unanswered from the moment it is sent until its answer
// arrives, so requests stalled in flight count toward the limit too. Being in
// flight is not a refusal, though: at the limit, callers wait for the requests
// in flight to settle before they are turned away.
interface HostState {
  unanswered: number
  lastSentAt: number
  inFlight: number
  waiting: (() => void)[]
}

const hosts = new Map<string, HostState>()

let backoffFile = process.env.HGDOWNLOAD_BACKOFF_FILE
let markedAt: number | undefined
let markRead = false

function readMark() {
  if (!markRead) {
    markRead = true
    markedAt = backoffFile
      ? fs.statSync(backoffFile, { throwIfNoEntry: false })?.mtimeMs
      : undefined
  }
  return markedAt
}

function hostState(name: string): HostState | undefined {
  const at = readMark()
  return (
    hosts.get(name) ??
    (at === undefined
      ? undefined
      : {
          unanswered: UNANSWERED_LIMIT,
          lastSentAt: at + RESTING_MS - RETRY_AFTER_MS,
          inFlight: 0,
          waiting: [],
        })
  )
}

function touchMark() {
  if (backoffFile) {
    fs.mkdirSync(path.dirname(backoffFile), { recursive: true })
    fs.writeFileSync(backoffFile, '')
    const now = new Date()
    fs.utimesSync(backoffFile, now, now)
    markedAt = now.getTime()
    markRead = true
  }
}

function clearMark() {
  if (backoffFile && readMark() !== undefined) {
    fs.rmSync(backoffFile, { force: true })
    markedAt = undefined
  }
}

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
  markRead = false
}

export function setHgdownloadBackoffFile(file: string | undefined) {
  backoffFile = file
  markRead = false
}

export function isHgdownloadUrl(url: string) {
  return HGDOWNLOAD_URL.test(url)
}

// The state of `url`'s host while it may be sent nothing more
function hostAtLimit(url: string) {
  const host = HGDOWNLOAD_URL.test(url)
    ? hostState(new URL(url).hostname)
    : undefined
  return host &&
    host.unanswered >= UNANSWERED_LIMIT &&
    Date.now() - host.lastSentAt < RETRY_AFTER_MS
    ? host
    : undefined
}

/**
 * Whether `url` is on an hgdownload host this run has stopped asking: one that
 * left UNANSWERED_LIMIT requests in a row unanswered, none of them still in
 * flight, until RETRY_AFTER_MS since its last request lets one more through to
 * see whether it is back.
 */
export function hgdownloadRefuses(url: string) {
  return hostAtLimit(url)?.inFlight === 0
}

// A timer can fire a millisecond before Date.now() reaches its slot, so the
// wait repeats until it has.
async function waitForSlot() {
  const at = Math.max(Date.now(), nextSlotAt)
  nextSlotAt = at + intervalMs
  while (Date.now() < at) {
    await new Promise(resolve => setTimeout(resolve, at - Date.now()))
  }
}

// `onTurn` runs in the same tick as the last look at the limit: with an await
// between them, every waiting caller passes before the first is counted.
async function takeTurn(url: string, onTurn?: () => void) {
  if (HGDOWNLOAD_URL.test(url)) {
    // a caller released by an answer takes a new slot, so waiters do not burst
    do {
      await waitForVerdict(url)
      await waitForSlot()
    } while (hostAtLimit(url))
    onTurn?.()
  }
}

/**
 * Waits for the next request slot; throws instead when the host has stopped
 * being asked, before or during the wait.
 */
export async function waitForHgdownloadTurn(url: string) {
  await takeTurn(url)
}

/** waitForHgdownloadTurn, counting the request as sent. */
export async function waitForHgdownloadSlot(url: string) {
  await takeTurn(url, () => {
    recordSent(url)
  })
}

async function waitForVerdict(url: string) {
  let host = hostAtLimit(url)
  while (host) {
    const { inFlight, waiting } = host
    if (inFlight === 0) {
      throw new HgdownloadNotAnswering(url)
    }
    await new Promise<void>(resolve => {
      waiting.push(resolve)
    })
    host = hostAtLimit(url)
  }
}

function recordSent(url: string) {
  const name = new URL(url).hostname
  const host = hostState(name) ?? {
    unanswered: 0,
    lastSentAt: 0,
    inFlight: 0,
    waiting: [],
  }
  host.unanswered++
  host.inFlight++
  host.lastSentAt = Date.now()
  hosts.set(name, host)
  if (host.unanswered >= UNANSWERED_LIMIT) {
    touchMark()
  }
  if (host.unanswered === UNANSWERED_LIMIT) {
    console.error(
      `${name} left ${UNANSWERED_LIMIT} requests in a row unanswered; asking it nothing more this run but one request every ${RETRY_AFTER_MS / 60000} minutes, and every url on it keeps its last answer`,
    )
  }
}

function recordAnswered(url: string) {
  const host = hosts.get(new URL(url).hostname)
  // no state means another host, whose answer says nothing about hgdownload
  if (host) {
    host.unanswered = 0
    clearMark()
  }
}

function recordSettled(url: string) {
  const host = hosts.get(new URL(url).hostname)
  if (host) {
    host.inFlight--
    for (const resolve of host.waiting.splice(0)) {
      resolve()
    }
  }
}

/**
 * fetch, paced and counted against the hgdownload family's answers. The
 * timeout runs from the send, not from the wait for a slot.
 */
export async function hgdownloadFetch(
  url: string,
  { method, timeoutMs }: { method?: string; timeoutMs?: number },
) {
  await waitForHgdownloadSlot(url)
  try {
    const response = await fetch(url, {
      method,
      signal:
        timeoutMs === undefined ? undefined : AbortSignal.timeout(timeoutMs),
    })
    if (response.ok || isDefinitiveStatus(response.status)) {
      recordAnswered(url)
    }
    return response
  } finally {
    recordSettled(url)
  }
}
