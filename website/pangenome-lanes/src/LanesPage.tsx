import { Component, useEffect, useState } from 'react'

import { EmbedProvider, TrackStack } from '@jbrowse/display-ui/embed'
import ComparativeAdaptersPlugin from '@jbrowse/plugin-comparative-adapters'
import LinearComparativeViewPlugin from '@jbrowse/plugin-linear-comparative-view'
import {
  createViewStateAsync,
  loadPlugins,
  useCreateViewState,
} from '@jbrowse/react-linear-genome-view2'
import { isNumber, isShape, isString } from 'hubtools/guards'
import { compareStructural, reaction } from 'mobx'

import { longestBlank } from './laneBlanks.ts'
import { isLaneFrame, matchPx, pxBalanced, pxIntoView } from './laneInView.ts'
import {
  ConfigLacksLanes,
  bareNamesCss,
  fetchConfig,
  lanesConfig,
} from './lanesConfig.ts'
import { coloursFrom, lanesEnvelope, messageOf } from './lanesMessages.ts'
import { referenceRowsPlugin } from './referenceRows.ts'

import type { Piece } from './laneBlanks.ts'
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
  document.documentElement.classList.toggle(
    'reference-named',
    query.reference !== undefined,
  )
  if (query.inlineFrom) {
    const style = document.createElement('style')
    const paint = (colours: LanesQuery['colours']) => {
      style.textContent = bareNamesCss(
        config.assemblies,
        config.labels,
        colours,
      )
    }
    paint(query.colours)
    document.head.append(style)
    // a click on the page's map lights another row in the graph
    window.addEventListener('message', event => {
      const colours = coloursFrom(event, window.location.origin, window.parent)
      if (colours) {
        paint(colours)
      }
    })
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
      // a locus's own lanes, which have no reference named, are drawn as they were
      ...(query.reference === undefined ? [] : [referenceRowsPlugin(query)]),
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

// Slides each lane that is read against the reference to the middle of its place
// there, and any other that has an end off the page back into view
// (laneInView.ts), which the display allows once its lanes are frozen. A lane
// read against the reference is frozen where it is too, or a zoom or a new width
// would scale it anew. Whether any moved
function placeLanes(state: ViewModel, query: LanesQuery) {
  const display: unknown = state.session.view.tracks[0]?.displays[0]
  const frames = fieldOf(display, 'rowFrames')
  const width = Number(fieldOf(display, 'canvasWidthPx'))
  const freeze = fieldOf(display, 'setLanesFrozen')
  const nudge = fieldOf(display, 'nudgeLane')
  const window = windowOf(query.loc)
  const pieces = new Map(
    readAgainstReference(state) && query.reference !== undefined
      ? listOf(fieldOf(fieldOf(display, 'laneStack'), 'lanes')).map(lane => [
          fieldOf(lane, 'assemblyName'),
          piecesOf(lane, undefined),
        ])
      : [],
  )
  const moves =
    frames instanceof Map
      ? [...frames].flatMap(([lane, frame]: [unknown, unknown]) => {
          const own = pieces.get(lane)
          const px = !isLaneFrame(frame)
            ? 0
            : own
              ? pxBalanced(frame, width, own, window)
              : pxIntoView(frame, width)
          return Math.abs(px) >= 1 ? [{ lane, px }] : []
        })
      : []
  if (
    (moves.length > 0 || pieces.size > 0) &&
    typeof freeze === 'function' &&
    typeof nudge === 'function'
  ) {
    Reflect.apply(freeze, display, [true])
    for (const { lane, px } of moves) {
      Reflect.apply(nudge, display, [lane, px])
    }
  }
  return moves.length > 0
}

interface LaneEnd {
  left: number
  width: number
  top: number
  height: number
}

// The room each lane has past the stretch that it matches the window over, with
// its line, its genes and their names. A haplotype that skips some of the window
// has its neighbours' genes there, which no other lane shows: MIF stood on three
// of GSTT1's lanes and not on the reference's, as if they had gained it
function laneEnds(state: ViewModel): LaneEnd[] {
  const display: unknown = state.session.view.tracks[0]?.displays[0]
  const frames = fieldOf(display, 'rowFrames')
  const order = fieldOf(display, 'laneOrder')
  const stack = fieldOf(display, 'laneStack')
  const lanes = fieldOf(stack, 'lanes')
  const width = Number(fieldOf(display, 'canvasWidthPx'))
  const drawn =
    Number(fieldOf(stack, 'glyphHeight')) +
    Number(fieldOf(display, 'geneLabelPx'))
  const band = Number(fieldOf(stack, 'bandHeight'))
  return frames instanceof Map && Array.isArray(order) && Array.isArray(lanes)
    ? order.flatMap((lane: unknown, row) => {
        const frame: unknown = frames.get(lane)
        // a whole px, or a gene under it shows along its edge
        const top = Math.floor(Number(fieldOf(lanes[row], 'glyphTop')))
        // short of the reference's line, which is drawn under every lane
        const line = Number(fieldOf(lanes[row], 'bandTop')) + band
        const height = Math.min(drawn, line - 1 - top)
        const [from, to] = isLaneFrame(frame)
          ? matchPx(frame, width)
          : [0, width]
        return [
          { left: 0, width: from },
          { left: to, width: width - to },
        ]
          .filter(end => end.width >= 1 && top + height > 0)
          .map(end => ({ ...end, top, height }))
      })
    : []
}

// `spanned`: each row is a stretch that the page fixed, drawn whole
function useLaneEnds(state: ViewModel | undefined, spanned: boolean) {
  const [ends, setEnds] = useState<LaneEnd[]>([])
  useEffect(
    () =>
      state && !spanned
        ? reaction(() => laneEnds(state), setEnds, {
            equals: compareStructural,
            fireImmediately: true,
          })
        : undefined,
    [state, spanned],
  )
  return ends
}

const listOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

const NO_OPS = new Uint32Array()

// What an alignment has inside it, which the display holds by its record's id
function opsIn(opsOf: unknown, record: unknown) {
  const id = fieldOf(record, 'id')
  const ops: unknown =
    opsOf instanceof Map && typeof id === 'function'
      ? opsOf.get(Reflect.apply(id, record, []))
      : undefined
  return ops instanceof Uint32Array ? ops : NO_OPS
}

// The stretches of a lane aligned to the reference, on the contig it draws
function piecesOf(lane: unknown, opsOf: unknown): Piece[] {
  const placements = fieldOf(lane, 'placements')
  return placements instanceof Map
    ? [...placements.values()].flatMap((placed: unknown) => {
        const anchor = fieldOf(fieldOf(placed, 'group'), 'anchor')
        const turns = listOf(fieldOf(placed, 'orientations'))
        const records = listOf(fieldOf(placed, 'features'))
        return listOf(fieldOf(placed, 'intervals')).map((at, i) => ({
          anchorStart: Number(fieldOf(anchor, 'start')),
          anchorEnd: Number(fieldOf(anchor, 'end')),
          laneStart: Number(fieldOf(at, 'start')),
          laneEnd: Number(fieldOf(at, 'end')),
          reversed: turns[i] === -1,
          ops: opsIn(opsOf, records[i]),
        }))
      })
    : []
}

// The bases a window holds, 0-based, of a location written from 1
function windowOf(loc: string) {
  const at = loc.lastIndexOf(':')
  const [from, to] = loc
    .slice(at + 1)
    .split('-')
    .map(Number)
  return { start: (from ?? 1) - 1, end: to ?? Infinity }
}

const readAgainstReference = (state: ViewModel) =>
  fieldOf(state.session.view.tracks[0]?.displays[0], 'rowsVsAnchor') === true

// A blank in a row's band that a reader sees and looks for in the key
const BLANK_PX = 6

// The key's look for what the bands leave blank: a stretch with no band over it
// and no change
const BLANK = 'blank'
const INVERSION = 'inversion'

// The key's look for each entry of the display's own key
const LOOKS: Readonly<Record<string, string>> = {
  'indel:D': 'deletion',
  'indel:N': 'deletion',
  'indel:I': 'insertion',
  inverted: INVERSION,
}

// Whether a row runs both ways along the reference. One whose contig was
// assembled on the other strand is blue from end to end and has no inversion:
// the display's badge says that it is reversed
function hasInversion(state: ViewModel) {
  const display: unknown = state.session.view.tracks[0]?.displays[0]
  return listOf(fieldOf(fieldOf(display, 'laneStack'), 'lanes')).some(
    lane =>
      new Set(piecesOf(lane, undefined).map(piece => piece.reversed)).size > 1,
  )
}

const NOWHERE = { start: 0, end: 0 }

const isIndel = isShape({
  lane: isString,
  anchor: isShape({ start: isNumber, end: isNumber }),
  mate: isShape({ start: isNumber, end: isNumber }),
})

// Whether a row shows a blank that is wide enough to ask about
function hasBlank(state: ViewModel, query: LanesQuery) {
  const display: unknown = state.session.view.tracks[0]?.displays[0]
  const width = Number(fieldOf(display, 'canvasWidthPx'))
  const shownBp = Number(fieldOf(display, 'visibleBpSpan'))
  const painted = listOf(fieldOf(display, 'paintedIndels')).filter(isIndel)
  const [, ...lanes] = listOf(fieldOf(fieldOf(display, 'laneStack'), 'lanes'))
  return lanes.some(lane => {
    const name = fieldOf(lane, 'assemblyName')
    const frame = fieldOf(lane, 'frame')
    if (!isLaneFrame(frame)) {
      return false
    }
    const left = longestBlank(
      piecesOf(lane, fieldOf(display, 'featureOps')),
      [
        ...painted
          .filter(indel => indel.lane === name)
          .map(({ anchor, mate }) => ({ reference: anchor, lane: mate })),
        // the bases at a gap in the lane's assembly take no room
        ...(frame.openings ?? []).map(({ at, to = at }) => ({
          reference: NOWHERE,
          lane: { start: at, end: to },
        })),
      ],
      {
        reference: windowOf(query.loc),
        lane: { start: frame.fitMin, end: frame.fitMax },
      },
    )
    // each at its own scale
    return (
      Math.max(
        (left.reference * width) / shownBp,
        (left.lane * width) / (frame.max - frame.min),
      ) >= BLANK_PX
    )
  })
}

// What the rows show, as the page's key calls it. Nothing where the display
// joins each row to the one above
function looksDrawn(state: ViewModel, query: LanesQuery): string[] {
  const display: unknown = state.session.view.tracks[0]?.displays[0]
  if (!readAgainstReference(state)) {
    return []
  }
  const entries = listOf(fieldOf(display, 'colorScales'))
    .filter(scale => fieldOf(scale, 'id') === 'ribbons')
    .flatMap(scale => listOf(fieldOf(scale, 'entries')))
  const looks = entries
    .flatMap(entry => LOOKS[String(fieldOf(entry, 'value'))] ?? [])
    .filter(look => look !== INVERSION || hasInversion(state))
  return [...new Set([...looks, ...(hasBlank(state, query) ? [BLANK] : [])])]
}

// A row's hover says its changes, which its name does not, and then what the
// display's own does, how many bases a pixel of it is: rows differ in that. The
// display writes its own when it first draws a row and whenever that changes
function useRowHovers(state: ViewModel | undefined, query: LanesQuery) {
  useEffect(() => {
    const manager = state?.session.assemblyManager
    const say = () => {
      for (const { haplotype, about } of query.lanes) {
        const name = manager?.get(haplotype)?.name ?? haplotype
        const label = document.querySelector(
          `[data-testid="multiway-lane-label-${CSS.escape(name)}"]`,
        )
        const own = label?.getAttribute('title') ?? ''
        if (label && about !== undefined && !own.startsWith(about)) {
          label.setAttribute('title', own ? `${about}\n${own}` : about)
        }
      }
    }
    const observer = new MutationObserver(say)
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['title'],
    })
    say()
    return () => {
      observer.disconnect()
    }
  }, [state, query])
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
function useLanesMessages(
  state: ViewModel | undefined,
  spanned: boolean,
  query: LanesQuery,
) {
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
          if (!slid && placeLanes(state, query)) {
            slid = true
            settle()
          } else {
            ready = true
            height = pageHeight()
            postToParent({
              type: 'ready',
              height,
              ...(readAgainstReference(state)
                ? { looks: looksDrawn(state, query) }
                : {}),
            })
            // a zoom or a new width can bring out a blank
            stops.push(
              reaction(
                () => looksDrawn(state, query),
                looks => {
                  postToParent({ type: 'looks', looks })
                },
                { equals: compareStructural },
              ),
            )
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
  }, [state, spanned, query])
}

function Lanes({ query }: { query: LanesQuery }) {
  const state = useCreateViewState(() => buildLanes(query))
  const spanned = query.spans !== undefined
  useNamesWhereTheyFit(state, query)
  useLanesMessages(state, spanned, query)
  const ends = useLaneEnds(state, spanned)
  useRowHovers(state, query)
  return state ? (
    <EmbedProvider session={state.session}>
      <div className="lanes">
        <TrackStack view={state.session.view} />
        {ends.map(end => (
          <div
            key={`${end.top} ${end.left}`}
            className="lane-end"
            style={end}
          />
        ))}
      </div>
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
