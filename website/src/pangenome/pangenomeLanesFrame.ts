import { DRAWING_DEADLINE_MS } from './pangenomeDeadlines.ts'

import type { LanesMessage } from '../../pangenome-lanes/src/lanesMessages.ts'

export type LanesFrameState =
  | { phase: 'reading'; height?: number }
  // `looks`: the kinds of change drawn, where the rows are read against the
  // reference's line
  | { phase: 'ready'; height: number; looks?: readonly string[] }
  | { phase: 'failed'; why: string }

export const LANES_DEADLINE_MS = DRAWING_DEADLINE_MS

// The lanes page read the config fresh and found no lanes track of the name
// asked for (`ConfigLacksLanes`), so a reload would only read it again.
export const LANES_ABSENT = "The site's data has no lanes for this window."

export const lanesFrameStep = (
  state: LanesFrameState,
  event: LanesMessage | { type: 'deadline' },
): LanesFrameState =>
  state.phase === 'failed'
    ? state
    : event.type === 'error'
      ? { phase: 'failed', why: `The lanes did not draw: ${event.message}` }
      : event.type === 'lacks-lanes'
        ? { phase: 'failed', why: LANES_ABSENT }
        : event.type === 'deadline'
          ? state.phase === 'reading'
            ? {
                phase: 'failed',
                why: `The lanes did not draw in ${LANES_DEADLINE_MS / 1000} s.`,
              }
            : state
          : event.type === 'ready'
            ? {
                phase: 'ready',
                height: event.height,
                ...(event.looks ? { looks: event.looks } : {}),
              }
            : event.type === 'looks'
              ? state.phase === 'ready'
                ? { ...state, looks: event.looks }
                : state
              : { ...state, height: event.height }

// The fold's captions describe the bands and genes the frame draws, so a
// frame that failed and drew nothing leaves them out.
export const lanesCaptionsShown = (phase: LanesFrameState['phase']) =>
  phase !== 'failed'
