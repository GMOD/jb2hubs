import {
  HgdownloadNotAnswering,
  hgdownloadFetch,
  hgdownloadRefuses,
} from './hgdownloadPace.ts'
import { UCSC_BUCKET } from './ucscBucket.ts'
import { isUnanswered } from './util.ts'

const PRIMARY = 'hgdownload.soe.ucsc.edu'
export const MIRROR = 'hgdownload2.soe.ucsc.edu'

const GONE = new Set([404, 410])

const canMirror = (url: string) => url.includes(PRIMARY)

export type Verdict = 'ok' | 'gone' | 'primary-only' | 'transient' | 'not-asked'

interface Answer {
  status: number
  ok: boolean
  error?: string
}

export interface ProbeResult extends Answer {
  verdict: Verdict
  mirrorStatus?: number
}

export interface StateEntry {
  verdict: string
  status: number
  at: number
}

const conclusive = (answer: Answer | undefined) =>
  !!answer && (answer.ok || GONE.has(answer.status))

const unaskedAnswer = (url: string) => ({
  status: 0,
  ok: false,
  error: `not asked: ${new URL(url).hostname} stopped answering`,
})

export function createProber({
  rps,
  timeoutMs,
}: {
  rps: number
  timeoutMs: number
}) {
  let nextSlot = Date.now()
  async function throttle() {
    const wait = Math.max(0, nextSlot - Date.now())
    nextSlot = Math.max(nextSlot, Date.now()) + 1000 / rps
    if (wait > 0) {
      await new Promise(resolve => setTimeout(resolve, wait))
    }
  }

  async function ask(url: string): Promise<Answer | undefined> {
    await throttle()
    try {
      const res = await hgdownloadFetch(url, { method: 'HEAD', timeoutMs })
      // The bucket answers 403 for a file made private, which is gone for us. The
      // same from hgdownload is a refusal that passes.
      const status =
        res.status === 403 && url.startsWith(UCSC_BUCKET) ? 410 : res.status
      return { status, ok: res.ok }
    } catch (e) {
      if (!isUnanswered(e)) {
        throw e
      }
      return e instanceof HgdownloadNotAnswering
        ? undefined
        : {
            status: 0,
            ok: false,
            error: e instanceof Error ? e.message : String(e),
          }
    }
  }

  const head = async (url: string) =>
    hgdownloadRefuses(url) ? undefined : ask(url)

  // A 404 is believed on the first answer; anything else gets a second chance,
  // then the mirror. A host that stopped answering is skipped, not counted.
  async function probe(url: string): Promise<ProbeResult> {
    const first = await head(url)
    const primary =
      first && !conclusive(first) ? ((await head(url)) ?? first) : first
    const mirror =
      conclusive(primary) || !canMirror(url)
        ? undefined
        : await head(url.replace(PRIMARY, MIRROR))
    const verdict: Verdict =
      primary && conclusive(primary)
        ? primary.ok
          ? 'ok'
          : 'gone'
        : mirror?.ok
          ? 'primary-only'
          : mirror && GONE.has(mirror.status)
            ? 'gone'
            : primary || mirror
              ? 'transient'
              : 'not-asked'
    return {
      ...(primary ?? unaskedAnswer(url)),
      verdict,
      ...(mirror ? { mirrorStatus: mirror.status } : {}),
    }
  }

  return { probe }
}

export async function probeAll(
  urls: string[],
  probe: (url: string) => Promise<ProbeResult>,
  concurrency: number,
  progress: (line: string) => void,
) {
  const results = new Map<string, ProbeResult>()
  const pending = urls.values()
  let asked = 0
  async function worker() {
    for (const url of pending) {
      const result = await probe(url)
      results.set(url, result)
      asked += result.verdict === 'not-asked' ? 0 : 1
      if (results.size % 100 === 0 || results.size === urls.length) {
        progress(
          `  probed ${asked}/${urls.length}` +
            (results.size > asked
              ? `, ${results.size - asked} not asked: their host stopped answering`
              : ''),
        )
      }
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, urls.length) }, worker),
  )
  return results
}

// An unasked url, or a url last seen gone that got no answer, keeps its last
// verdict and timestamp: neither may read as fixed, nor as newly checked.
const keepsLastAnswer = (result: ProbeResult, last: StateEntry | undefined) =>
  result.verdict === 'not-asked' ||
  (result.verdict === 'transient' && last?.verdict === 'gone')

export function tally(
  results: Map<string, ProbeResult>,
  last: Record<string, StateEntry>,
) {
  const entries = [...results].map(([url, result]) => ({ url, ...result }))
  const kept = entries.filter(entry => keepsLastAnswer(entry, last[entry.url]))
  return {
    probed: entries.filter(entry => entry.verdict !== 'not-asked').length,
    notAsked: entries.filter(entry => entry.verdict === 'not-asked').length,
    gone: entries.filter(entry => entry.verdict === 'gone'),
    primaryOnly: entries.filter(entry => entry.verdict === 'primary-only'),
    transient: entries.filter(
      entry => entry.verdict === 'transient' && !kept.includes(entry),
    ),
    unconfirmedGone: kept.filter(entry => last[entry.url]?.verdict === 'gone'),
  }
}

export function recordAnswers(
  state: Record<string, StateEntry>,
  results: Map<string, ProbeResult>,
  at: number,
) {
  for (const [url, result] of results) {
    if (!keepsLastAnswer(result, state[url])) {
      state[url] = { verdict: result.verdict, status: result.status, at }
    }
  }
}

export function conclusion({
  offline,
  fatal,
  deferred,
  budget,
  probed,
  notAsked,
  unconfirmedGone,
  primaryOnly,
  transient,
}: {
  offline: boolean
  fatal: number
  deferred: number
  budget: number
  probed: number
  notAsked: number
  unconfirmedGone: number
  primaryOnly: number
  transient: number
}) {
  const unchecked = [
    deferred > 0 ? `${deferred} deferred by --budget ${budget}` : '',
    notAsked > 0
      ? `${notAsked} not asked because their host stopped answering`
      : '',
  ].filter(Boolean)
  const code = fatal > 0 ? 1 : unconfirmedGone > 0 ? 2 : 0
  const partial =
    !offline && unchecked.length > 0
      ? [
          `${deferred + notAsked} url(s) were NOT checked this run ` +
            `(${unchecked.join('; ')}). This is a partial pass: ` +
            `"no findings" means none among the ${probed} probed.`,
        ]
      : []
  const verdict =
    code !== 0
      ? []
      : offline
        ? [
            `Every relative ref resolves on disk, and no config names a url the ` +
              `build's cache records as gone. Upstream urls are not fetched by design ` +
              `-- that is the daily track-url canary's job.`,
          ]
        : [
            `No broken references among the ${probed} probed` +
              (primaryOnly > 0
                ? `, though ${primaryOnly} needed the mirror to prove it`
                : '') +
              (transient > 0 ? ` (${transient} inconclusive)` : '') +
              '.',
          ]
  const error =
    code === 1
      ? [
          `${fatal} reference(s) are broken. Each one is a track that cannot open ` +
            `in production; a config naming a 404 is invisible to every other gate.`,
        ]
      : code === 2
        ? [
            `${unconfirmedGone} reference(s) last seen gone got no answer this ` +
              `run, so it cannot say whether they resolve again.`,
          ]
        : []
  return { code, log: [...partial, ...verdict], error }
}
