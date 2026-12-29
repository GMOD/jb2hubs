import { Component, useEffect } from 'react'

import { EmbedProvider, TrackStack } from '@jbrowse/display-ui/embed'
import ComparativeAdaptersPlugin from '@jbrowse/plugin-comparative-adapters'
import LinearComparativeViewPlugin from '@jbrowse/plugin-linear-comparative-view'
import {
  createViewStateAsync,
  loadPlugins,
  useCreateViewState,
} from '@jbrowse/react-linear-genome-view2'
import { reaction } from 'mobx'

import { isLaneFrame, pxIntoView } from './laneInView.ts'
import {
  ConfigLacksLanes,
  bareNamesCss,
  fetchConfig,
  lanesConfig,
} from './lanesConfig.ts'
import { lanesEnvelope, messageOf } from './lanesMessages.ts'

import type { LanesMessage } from './lanesMessages.ts'
import type { LanesQuery } from './lanesQuery.ts'
import type { ViewModel } from '@jbrowse/react-linear-genome-view2'
import type { ReactNode } from 'react'

export const postToParent = (message: LanesMessage) => {
  window.parent.postMessage(lanesEnvelope(message), window.location.origin)
}

const pageHeight = () =>
  Math.ceil(document.documentElement.getBoundingClientRect().height)

// The parent keeps the first failure it hears, so the plain line it shows for
// a config without the lanes stands when the boundary posts the error after it.
function lanesConfigOrSay(
  json: unknown,
  query: LanesQuery,
  namesAbove: boolean,
) {
  try {
    return lanesConfig(json, query, namesAbove)
  } catch (e) {
    if (e instanceof ConfigLacksLanes) {
      postToParent({ type: 'lacks-lanes' })
    }
    throw e
  }
}

// Whether the page is too narrow for the rows' names to clear the genes they
// print beside
const tooNarrow = ({ inlineFrom = 0 }: LanesQuery) =>
  window.matchMedia(`(width < ${inlineFrom}px)`)

const markNamesAbove = (above: boolean) => {
  document.documentElement.classList.toggle('names-above', above)
}

// Moves the names as the width crosses the line, as when a phone is turned
function useNamesWhereTheyFit(state: ViewModel | undefined, query: LanesQuery) {
  useEffect(() => {
    const narrow = tooNarrow(query)
    const place = () => {
      const display: unknown = state?.session.view.tracks[0]?.displays[0]
      const setInline = fieldOf(display, 'setInlineLaneNames')
      if (typeof setInline === 'function') {
        Reflect.apply(setInline, display, [!narrow.matches])
        markNamesAbove(narrow.matches)
      }
    }
    if (query.inlineFrom) {
      narrow.addEventListener('change', place)
    }
    return () => {
      narrow.removeEventListener('change', place)
    }
  }, [state, query])
}

async function buildLanes(query: LanesQuery) {
  const json = await fetchConfig(query.config)
  const above = tooNarrow(query).matches
  const config = lanesConfigOrSay(json, query, above)
  document.documentElement.classList.toggle(
    'names-over-genes',
    config.namesOverGenes,
  )
  if (query.inlineFrom) {
    const style = document.createElement('style')
    style.textContent = bareNamesCss(config.assemblies, config.labels)
    document.head.append(style)
    markNamesAbove(above)
  }
  const plugins = await loadPlugins(config.plugins, {
    fetchESM: url => import(/* @vite-ignore */ url),
  })
  // The AMY1 ribbons track is a SyntenyTrack over a PAFAdapter; the
  // comparative-adapters plugin registers both, the comparative view neither.
  return createViewStateAsync({
    plugins: [
      ComparativeAdaptersPlugin,
      LinearComparativeViewPlugin,
      ...plugins,
    ],
    assemblies: config.assemblies,
    tracks: config.tracks,
    view: { loc: query.loc, tracks: [query.trackId] },
  })
}

function fieldOf(display: unknown, key: string) {
  const value: unknown =
    typeof display === 'object' && display !== null
      ? Reflect.get(display, key)
      : undefined
  return value
}

// Slides each lane that has an end off the page back into view (laneInView.ts),
// which the display allows once its lanes are frozen. Whether any moved
function slideLanesIntoView(state: ViewModel) {
  const display: unknown = state.session.view.tracks[0]?.displays[0]
  const frames = fieldOf(display, 'rowFrames')
  const width = Number(fieldOf(display, 'canvasWidthPx'))
  const freeze = fieldOf(display, 'setLanesFrozen')
  const nudge = fieldOf(display, 'nudgeLane')
  const moves =
    frames instanceof Map
      ? [...frames].flatMap(([lane, frame]: [unknown, unknown]) => {
          const px = isLaneFrame(frame) ? pxIntoView(frame, width) : 0
          return Math.abs(px) >= 1 ? [{ lane, px }] : []
        })
      : []
  if (
    moves.length > 0 &&
    typeof freeze === 'function' &&
    typeof nudge === 'function'
  ) {
    Reflect.apply(freeze, display, [true])
    for (const { lane, px } of moves) {
      Reflect.apply(nudge, display, [lane, px])
    }
    return true
  }
  return false
}

const FAILED_PHASES = new Set(['error', 'renderError', 'tooLarge', 'canceled'])
const SETTLE_MS = 300

function lanesStatus(state: ViewModel) {
  const { view } = state.session
  const display: unknown = view.tracks[0]?.displays[0]
  const phase = fieldOf(display, 'displayPhase')
  const error = fieldOf(display, 'error')
  return view.status.type === 'error'
    ? messageOf(view.status.error)
    : error
      ? messageOf(error)
      : typeof phase === 'string' && FAILED_PHASES.has(phase)
        ? `the lanes display stopped: ${phase}`
        : view.status.type === 'ready' &&
            phase === 'ready' &&
            fieldOf(display, 'anchorRecordsLoaded') === true &&
            fieldOf(display, 'svgReady') === true
          ? 'ready'
          : 'pending'
}

// `spanned`: each row is fixed to a stretch of its contig, and none is slid
function useLanesMessages(state: ViewModel | undefined, spanned: boolean) {
  useEffect(() => {
    const stops: (() => void)[] = []
    if (state) {
      Reflect.set(window, 'JBrowseRootModel', state)
      let ready = false
      let slid = spanned
      let settling: ReturnType<typeof setTimeout> | undefined
      let height = 0
      const observer = new ResizeObserver(() => {
        const now = pageHeight()
        if (ready && now !== height) {
          height = now
          postToParent({ type: 'height', height })
        }
      })
      observer.observe(document.documentElement)
      stops.push(() => {
        observer.disconnect()
        clearTimeout(settling)
      })
      const settle = () => {
        settling = setTimeout(() => {
          if (!slid && slideLanesIntoView(state)) {
            slid = true
            settle()
          } else {
            ready = true
            height = pageHeight()
            postToParent({ type: 'ready', height })
          }
        }, SETTLE_MS)
      }
      stops.push(
        reaction(
          () => lanesStatus(state),
          status => {
            clearTimeout(settling)
            if (status === 'ready' && !ready) {
              settle()
            } else if (status !== 'ready' && status !== 'pending') {
              postToParent({ type: 'error', message: status })
            }
          },
          { fireImmediately: true },
        ),
      )
    }
    return () => {
      for (const stop of stops) {
        stop()
      }
    }
  }, [state, spanned])
}

function Lanes({ query }: { query: LanesQuery }) {
  const state = useCreateViewState(() => buildLanes(query))
  useNamesWhereTheyFit(state, query)
  useLanesMessages(state, query.spans !== undefined)
  return state ? (
    <EmbedProvider session={state.session}>
      <TrackStack view={state.session.view} />
    </EmbedProvider>
  ) : null
}

export class LanesBoundary extends Component<
  { children: ReactNode },
  { message?: string }
> {
  state: { message?: string } = {}

  static getDerivedStateFromError(e: unknown) {
    return { message: messageOf(e) }
  }

  componentDidCatch(e: unknown) {
    postToParent({
      type: 'error',
      message: messageOf(e),
    })
  }

  render() {
    return this.state.message ? (
      <p className="lanes-error">{this.state.message}</p>
    ) : (
      this.props.children
    )
  }
}

export default function LanesPage({ query }: { query: LanesQuery }) {
  return (
    <LanesBoundary>
      <Lanes query={query} />
    </LanesBoundary>
  )
}
