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

import { ConfigLacksLanes, fetchConfig, lanesConfig } from './lanesConfig.ts'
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
function lanesConfigOrSay(json: unknown, query: LanesQuery) {
  try {
    return lanesConfig(json, query)
  } catch (e) {
    if (e instanceof ConfigLacksLanes) {
      postToParent({ type: 'lacks-lanes' })
    }
    throw e
  }
}

async function buildLanes(query: LanesQuery) {
  const json = await fetchConfig(query.config)
  const config = lanesConfigOrSay(json, query)
  document.documentElement.classList.toggle(
    'names-over-genes',
    config.namesOverGenes,
  )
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

function useLanesMessages(state: ViewModel | undefined) {
  useEffect(() => {
    const stops: (() => void)[] = []
    if (state) {
      Reflect.set(window, 'JBrowseRootModel', state)
      let ready = false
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
      stops.push(
        reaction(
          () => lanesStatus(state),
          status => {
            clearTimeout(settling)
            if (status === 'ready' && !ready) {
              settling = setTimeout(() => {
                ready = true
                height = pageHeight()
                postToParent({ type: 'ready', height })
              }, SETTLE_MS)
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
  }, [state])
}

function Lanes({ query }: { query: LanesQuery }) {
  const state = useCreateViewState(() => buildLanes(query))
  useLanesMessages(state)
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
