import { isNumber, isRecord, isString, isStringArray } from 'hubtools/guards'

export const LANES_SOURCE = 'pangenome-lanes'

export type LanesMessage =
  // `looks`: the kinds of change drawn, for the key under the rows, where each
  // row is read against the reference's line
  | { type: 'ready'; height: number; looks?: string[] }
  | { type: 'height'; height: number }
  | { type: 'error'; message: string }
  | { type: 'lacks-lanes' }

const isHeight = (v: unknown) => isNumber(v) && Number.isFinite(v) && v >= 0

export function lanesMessageOf(data: unknown): LanesMessage | undefined {
  return isRecord(data) && data.source === LANES_SOURCE
    ? (data.type === 'ready' || data.type === 'height') && isHeight(data.height)
      ? data.type === 'ready' && isStringArray(data.looks)
        ? { type: 'ready', height: Number(data.height), looks: data.looks }
        : { type: data.type, height: Number(data.height) }
      : data.type === 'error' && isString(data.message)
        ? { type: 'error', message: data.message }
        : data.type === 'lacks-lanes'
          ? { type: 'lacks-lanes' }
          : undefined
    : undefined
}

export const lanesMessageFrom = (
  event: { origin: string; source: unknown; data: unknown },
  origin: string,
  frame: unknown,
) =>
  event.origin === origin && event.source === frame && frame !== null
    ? lanesMessageOf(event.data)
    : undefined

export const lanesEnvelope = (message: LanesMessage) => ({
  source: LANES_SOURCE,
  ...message,
})

export const messageOf = (e: unknown) =>
  e instanceof Error ? e.message : typeof e === 'string' ? e : JSON.stringify(e)
