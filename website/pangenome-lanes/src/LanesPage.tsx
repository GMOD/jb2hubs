import { Component, useEffect, useState } from 'react'

import { EmbedProvider, TrackStack } from '@jbrowse/display-ui/embed'
import ComparativeAdaptersPlugin from '@jbrowse/plugin-comparative-adapters'
import LinearComparativeViewPlugin from '@jbrowse/plugin-linear-comparative-view'
import {
  createViewStateAsync,
  loadPlugins,
  useCreateViewState,
} from '@jbrowse/react-linear-genome-view2'
import { isNumber, isShape } from 'hubtools/guards'
import { compareStructural, reaction } from 'mobx'
import { createPortal } from 'react-dom'

import {
  CHANGE_EDGES,
  CHANGE_FILLS,
  INVERSION,
  INVERSION_EDGE,
  UNKNOWN,
  laneSides,
  leftBare,
} from './laneChanges.ts'
import { isLaneFrame, matchPx, pxBalanced, pxIntoView } from './laneInView.ts'
import {
  ConfigLacksLanes,
  bareNamesCss,
  fetchConfig,
  lanesConfig,
} from './lanesConfig.ts'
import { coloursFrom, lanesEnvelope, messageOf } from './lanesMessages.ts'
import { referenceRowsPlugin } from './referenceRows.ts'

import type { LaneChange, Piece } from './laneChanges.ts'
import type { LanesMessage } from './lanesMessages.ts'
import type { LanesQuery } from './lanesQuery.ts'
import type { ViewModel } from '@jbrowse/react-linear-genome-view2'
import type { Guard } from 'hubtools/guards'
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
// (laneInView.ts), which the display allows once its lanes are frozen. Whether
// any moved
function slideLanes(state: ViewModel, query: LanesQuery) {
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
          piecesOf(lane, undefined).pieces,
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
        const top = Number(fieldOf(lanes[row], 'glyphTop'))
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

interface ChangeShape {
  key: string
  look: string
  points: string
}

const isSpan = (v: unknown): v is [number, number] =>
  Array.isArray(v) && v.length === 2 && v.every(n => Number.isFinite(n))

const listOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

// The px a stretch of a lane takes, its start's first whichever way it reads
function pxOf(lane: unknown, refName: string, start: number, end: number) {
  const spanOf = fieldOf(lane, 'spanOf')
  const px: unknown =
    typeof spanOf === 'function'
      ? Reflect.apply(spanOf, lane, [refName, start, end])
      : undefined
  return isSpan(px) ? px : undefined
}

// The px of the reference's bases a change is over, a point where it adds alone
function pxOver(reference: unknown, chrom: string, { start, end }: LaneChange) {
  if (end > start) {
    return pxOf(reference, chrom, start, end)
  }
  const [at] = pxOf(reference, chrom, start, start + 1) ?? []
  return at === undefined ? undefined : ([at, at] as const)
}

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
function piecesOf(
  lane: unknown,
  opsOf: unknown,
): { refName: string; pieces: Piece[] } {
  const drawn = fieldOf(fieldOf(lane, 'frame'), 'refName')
  const refName = typeof drawn === 'string' ? drawn : ''
  const placements = fieldOf(lane, 'placements')
  const pieces =
    placements instanceof Map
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
  return { refName, pieces }
}

interface Placement {
  scale: number
  offset: number
}

const isPlacement: Guard<Placement> = isShape({
  scale: isNumber,
  offset: isNumber,
})

const asLaidOut = { scale: 1, offset: 0 }

const placed = ({ scale, offset }: Placement, x: number) => scale * x + offset

// The bases a window holds, 0-based, of a location written from 1
function windowOf(loc: string) {
  const at = loc.lastIndexOf(':')
  const [from, to] = loc
    .slice(at + 1)
    .split('-')
    .map(Number)
  return {
    chrom: loc.slice(0, at),
    start: (from ?? 1) - 1,
    end: to ?? Infinity,
  }
}

const readAgainstReference = (state: ViewModel) =>
  fieldOf(state.session.view.tracks[0]?.displays[0], 'rowsVsAnchor') === true

interface DrawnChanges {
  shapes: ChangeShape[]
  // the outline of each band that crosses, by its corners
  crossings: string[]
  // the kinds of change drawn, for the key
  looks: string[]
  // the changes that the row's alignment does not have as the page has them
  undrawn: string[]
  // the px down of each row's foot, where the page says what it is compared with
  feet: number[]
}

const NOTHING_DRAWN: DrawnChanges = {
  shapes: [],
  crossings: [],
  looks: [],
  undrawn: [],
  feet: [],
}

// Each change a lane's row has, from the reference's line above the lane to the
// lane. A side with no bases is a point, or the whole hole the display opens
// there: where a haplotype skips 10 kb or more, what follows stays under its
// own place on the reference. Nothing where the display joins each row to the
// one above, which has no such line
function drawnChanges(state: ViewModel, query: LanesQuery): DrawnChanges {
  const display: unknown = state.session.view.tracks[0]?.displays[0]
  if (!readAgainstReference(state)) {
    return NOTHING_DRAWN
  }
  const stack = fieldOf(display, 'laneStack')
  const lanes = listOf(fieldOf(stack, 'lanes'))
  const [reference] = lanes
  const window = windowOf(query.loc)
  // where a pan has moved all the rows, and a drag one of them, since the
  // display laid them out
  const view = fieldOf(display, 'viewMap')
  const panned = isPlacement(view) ? view : asLaidOut
  const slides = fieldOf(display, 'laneMaps')
  // the display goes by an assembly's own name, the page by the graph's
  const { assemblyManager } = state.session
  const changes = new Map(
    Object.entries(query.changes ?? {}).map(([lane, made]) => [
      assemblyManager.get(lane)?.name ?? lane,
      made,
    ]),
  )
  const rows = lanes.map((lane, row): DrawnChanges => {
    const name = String(fieldOf(lane, 'assemblyName'))
    const made = changes.get(name) ?? []
    const above = lanes[row - 1]
    if (above === undefined) {
      return NOTHING_DRAWN
    }
    const top =
      row === 1
        ? Number(fieldOf(above, 'glyphTop')) +
          Number(fieldOf(stack, 'glyphHeight'))
        : Number(fieldOf(above, 'bandTop')) +
          Number(fieldOf(stack, 'bandHeight'))
    const foot = Number(fieldOf(lane, 'layerTop'))
    if (made.length === 0) {
      return { ...NOTHING_DRAWN, feet: [foot] }
    }
    const { refName, pieces } = piecesOf(lane, fieldOf(display, 'featureOps'))
    const slide: unknown = slides instanceof Map ? slides.get(row) : undefined
    const slid = isPlacement(slide) ? slide : asLaidOut
    const keyOf = ({ look, start, end, own }: LaneChange) =>
      `${name}=${look}:${start}-${end}:${own ?? ''}`
    const sided = made
      .filter(c => c.look !== INVERSION)
      .map(change => ({ change, sides: laneSides(pieces, change, window) }))
    const undrawn = sided
      .filter(({ change, sides }) => change.look !== UNKNOWN && !sides)
      .map(({ change }) => keyOf(change))
    const bare = leftBare(
      sided.map(s => s.change).filter(c => c.look !== UNKNOWN),
      change => sided.some(s => s.change === change && s.sides !== undefined),
    )
    const shapes = sided.flatMap(({ change, sides }) => {
      const over = pxOver(reference, window.chrom, change)
      if (!sides || !over || (bare && change.look !== UNKNOWN)) {
        return []
      }
      // a lane base's px as the end of what is before it and as the start of
      // what is after it are a hole apart
      const low = Math.min(sides.from, sides.to)
      const high = Math.max(sides.from, sides.to)
      const before = pxOf(lane, refName, low - 1, low)?.[1]
      const after = pxOf(lane, refName, high, high + 1)?.[0]
      const left = before ?? after
      const right = after ?? before
      if (left === undefined || right === undefined) {
        return []
      }
      const heads = over.map(x => placed(panned, x))
      const feet = [left, right].map(x => placed(panned, placed(slid, x)))
      return [
        {
          key: keyOf(change),
          look: change.look,
          points: [
            [Math.min(...heads), top],
            [Math.max(...heads), top],
            [Math.max(...feet), foot],
            [Math.min(...feet), foot],
          ]
            .map(([x, y]) => `${x},${y}`)
            .join(' '),
        },
      ]
    })
    const turned = pieces.filter(
      p =>
        p.reversed &&
        made.some(
          c =>
            c.look === INVERSION &&
            p.anchorStart < c.end &&
            c.start < p.anchorEnd,
        ),
    )
    const crossings = turned.flatMap(p => {
      const over = pxOf(reference, window.chrom, p.anchorStart, p.anchorEnd)
      const own = pxOf(lane, refName, p.laneStart, p.laneEnd)
      if (!over || !own) {
        return []
      }
      const [a, b] = over.map(x => placed(panned, x))
      const [c, d] = own.map(x => placed(panned, placed(slid, x)))
      return [`${a},${top} ${b},${top} ${c},${foot} ${d},${foot}`]
    })
    return {
      shapes,
      crossings,
      looks: [
        ...shapes.map(s => s.look),
        ...(turned.length > 0 ? [INVERSION] : []),
      ],
      undrawn,
      feet: [foot],
    }
  })
  return {
    shapes: rows.flatMap(r => r.shapes),
    crossings: rows.flatMap(r => r.crossings),
    looks: [...new Set(rows.flatMap(r => r.looks))],
    undrawn: rows.flatMap(r => r.undrawn),
    feet: rows.flatMap(r => r.feet),
  }
}

function useDrawnChanges(state: ViewModel | undefined, query: LanesQuery) {
  const [drawn, setDrawn] = useState(NOTHING_DRAWN)
  useEffect(
    () =>
      state && query.changes
        ? reaction(() => drawnChanges(state, query), setDrawn, {
            equals: compareStructural,
            fireImmediately: true,
          })
        : undefined,
    [state, query],
  )
  return drawn
}

// Beside the display's own canvas, so its names can be over them. What is left
// out is on the element for `check-pangenome-graphs`. Each row says what it is
// compared with: from the key alone a reader could not tell whether that was the
// reference or the row above
function ChangeShapes({
  shapes,
  crossings,
  undrawn,
  feet,
  reference = '',
}: DrawnChanges & { reference?: string }) {
  const canvas = document.querySelector(
    '[data-testid="multiway-synteny-display"] canvas',
  )
  return shapes.length + undrawn.length + feet.length > 0 &&
    canvas?.parentElement
    ? createPortal(
        <svg
          className="lane-changes"
          data-undrawn={undrawn.join(' ')}
          aria-hidden="true"
        >
          {shapes.map(({ key, look, points }) => (
            <polygon
              key={key}
              data-change={key}
              fill={CHANGE_FILLS[look] ?? 'none'}
              stroke={CHANGE_EDGES[look]?.color}
              strokeWidth={CHANGE_EDGES[look]?.px}
              strokeLinejoin="round"
              // under the fill, which it would hide on a narrow one
              paintOrder="stroke"
              points={points}
            />
          ))}
          {crossings.map(points => (
            <polygon
              key={points}
              fill="none"
              stroke={INVERSION_EDGE}
              points={points}
            />
          ))}
          {feet.map(foot => (
            <text
              key={foot}
              x="100%"
              dx={-4}
              y={foot - 5}
            >
              vs {reference.replace(/^Reference: /, '')}
            </text>
          ))}
        </svg>,
        canvas.parentElement,
      )
    : null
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
          if (!slid && slideLanes(state, query)) {
            slid = true
            settle()
          } else {
            ready = true
            height = pageHeight()
            postToParent({
              type: 'ready',
              height,
              ...(readAgainstReference(state)
                ? { looks: drawnChanges(state, query).looks }
                : {}),
            })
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
  const drawn = useDrawnChanges(state, query)
  useRowHovers(state, query)
  return state ? (
    <EmbedProvider session={state.session}>
      <div className="lanes">
        <TrackStack view={state.session.view} />
        <ChangeShapes
          {...drawn}
          reference={query.reference}
        />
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
