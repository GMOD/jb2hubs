import { WALK_FORMS_DEADLINE_MS } from './pangenomeDeadlines.ts'

import type { LanesMessage } from '../../pangenome-lanes/src/lanesMessages.ts'

export type LanesFrameState =
  | { phase: 'reading'; height?: number }
  | { phase: 'ready'; height: number }
  | { phase: 'failed'; why: string }

export const LANES_DEADLINE_MS = WALK_FORMS_DEADLINE_MS

export const LANES_BEHIND =
  'The lanes need a newer copy of the page data. Reload the page.'

export const lanesFrameStep = (
  state: LanesFrameState,
  event: LanesMessage | { type: 'deadline' },
): LanesFrameState =>
  state.phase === 'failed'
    ? state
    : event.type === 'error'
      ? { phase: 'failed', why: `The lanes did not draw: ${event.message}` }
      : event.type === 'behind'
        ? { phase: 'failed', why: LANES_BEHIND }
        : event.type === 'deadline'
        ? state.phase === 'reading'
          ? {
              phase: 'failed',
              why: `The lanes did not draw in ${LANES_DEADLINE_MS / 1000} s.`,
            }
          : state
        : event.type === 'ready'
          ? { phase: 'ready', height: event.height }
          : { ...state, height: event.height }
