// A window's structural forms read off the graph's walk file (`gfa-to-tabix
// --walks`) by @gmod/gfa-tabix, as rows of the haplotypes whose own changes
// read alike, in the sidecar reader's result shape so the panel and map read
// either.

import {
  DepartureReadError,
  calledOver,
  MissingSequenceError,
  RegionTooLargeError,
  STRUCTURAL_BP,
  structuralForms,
} from '@gmod/gfa-tabix'

import {
  alignedIn,
  compared,
  hasNoCall,
  walkedSpans,
} from './pangenomeComplex.ts'
import { differencesOf, differsAt, namedCounts } from './pangenomeDiffers.ts'
import { FOLD_BELOW_BP } from './pangenomeGraphLayout.ts'
import { formDeltas, spreadOf } from './pangenomeMarks.ts'
import {
  MovedCopiesUnread,
  movedCopiesFile,
  movedCopiesReader,
} from './pangenomeMovedCopies.ts'
import { inversionName, sidedName, twoFigures } from './pangenomePanels.ts'
import { referenceGapsIn } from './pangenomeReferenceGaps.ts'
import { EXCLUDED_SAMPLES } from './pangenomeSvStates.ts'
import { CONTEXT_BP, walkFile } from './pangenomeWalkCut.ts'
import { MAX_DETAIL_WINDOW_BP, MAX_READ_BP, isWide } from './pangenomeWindow.ts'

import type { FormMark } from './pangenomeMarks.ts'
import type { MovedCopies } from './pangenomeMovedCopies.ts'
import type { ParsedRegion } from './pangenomeRegion.ts'
import type {
  LeftOut,
  StructuralForm,
  StructuralFormsResult,
} from './pangenomeSvStates.ts'
import type {
  StripRequest,
  WalkFormsRequest,
} from './pangenomeWalkFormsClient.ts'
import type {
  Departure,
  FormsForRangeOptions,
  FormsProgress,
  HaplotypeDepartures,
  WalkFile,
} from '@gmod/gfa-tabix'

export class WalkFormsTooLarge extends Error {
  readonly fitsBp?: number
  readonly zoomHelps: boolean
  constructor(
    reason: string,
    narrowing: { fitsBp?: number; zoomHelps: boolean },
  ) {
    super(reason)
    this.name = 'WalkFormsTooLarge'
    this.fitsBp = narrowing.fitsBp
    this.zoomHelps = narrowing.zoomHelps
  }
}

export type WalkFormsProgress =
  | { stage: 'reading'; phase?: FormsProgress['phase']; widenedBp?: number }
  | { stage: 'edges'; done: number; total: number }
  | { stage: 'placing' }

// A read past one of gfa-tabix's budgets: the window's steps or bytes, or
// its departure records' bytes, which narrowing the window does not lower
export function walkFormsError(e: unknown) {
  return e instanceof RegionTooLargeError
    ? new WalkFormsTooLarge(e.message, {
        fitsBp: e.fitsBp,
        zoomHelps: e.zoomHelps,
      })
    : e instanceof DepartureReadError
      ? new WalkFormsTooLarge(e.message, { zoomHelps: false })
      : e
}

interface Run {
  parts: Departure[]
  refStart: number
  refEnd: number
  delta: number
  invertedBp: number
  gap?: boolean
}

const isSmall = (d: Departure) =>
  d.refEnd - d.refStart < STRUCTURAL_BP && d.altLength < STRUCTURAL_BP

function joinRun(departures: Departure[]) {
  const runs: Run[] = []
  for (const d of departures) {
    const refLength = d.refEnd - d.refStart
    const last = runs.at(-1)
    if (
      last &&
      !last.gap &&
      !d.gap &&
      d.refStart - last.refEnd < STRUCTURAL_BP
    ) {
      last.parts.push(d)
      last.refEnd = Math.max(last.refEnd, d.refEnd)
      last.delta += d.altLength - refLength
      last.invertedBp += d.invertedBp
    } else {
      runs.push({
        parts: [d],
        refStart: d.refStart,
        refEnd: d.refEnd,
        delta: d.altLength - refLength,
        invertedBp: d.invertedBp,
        gap: d.gap,
      })
    }
  }
  return runs
}

const isStructural = (d: Departure) =>
  d.altLength !== d.refEnd - d.refStart ||
  d.invertedBp > 0 ||
  d.repeatedBp > 0 ||
  d.loaded === false

// A haplotype's departures as gfa-tabix's joinDepartures joins them (which
// its package does not export): each that changes the reference's length,
// turns it, walks it again or runs over contig the read did not load, joined
// to the run before it where it starts under 50 bp past that run's end, a
// departure under 50 bp on both sides only to another such, so a repeat's
// change split into small pieces adds up. One whose two sides cannot be
// compared (gfa-tabix's `gap`: across a run of N in the assembly or in the
// reference, or over contig the graph left out) is no change and joins none
// across it
function joinedRuns(departures: Departure[]) {
  const structural = departures.filter(isStructural)
  return joinRun(structural.filter(d => d.gap ?? isSmall(d)))
    .concat(joinRun(structural.filter(d => d.gap ?? !isSmall(d))))
    .filter(run => !run.gap)
    .toSorted((a, b) => a.refStart - b.refStart || a.refEnd - b.refEnd)
}

interface Span {
  start: number
  end: number
}

function walkedByMost(haplotypes: HaplotypeDepartures[], window: Span) {
  const steps = new Map<number, number>()
  for (const h of haplotypes) {
    let at = window.start
    for (const [a, b] of walkedSpans(h).toSorted((x, y) => x[0] - y[0])) {
      const [start, end] = [Math.max(a, at), Math.min(b, window.end)]
      if (start < end) {
        steps.set(start, (steps.get(start) ?? 0) + 1)
        steps.set(end, (steps.get(end) ?? 0) - 1)
      }
      at = Math.max(at, end)
    }
  }
  const most: Span[] = []
  let depth = 0
  const at = [...steps].toSorted((a, b) => a[0] - b[0])
  for (const [i, [pos, step]] of at.entries()) {
    depth += step
    const next = at[i + 1]?.[0]
    if (next !== undefined && 2 * depth > haplotypes.length) {
      most.push({ start: pos, end: next })
    }
  }
  return most
}

function holes(covered: [number, number][], window: Span) {
  const gaps: Span[] = []
  let at = window.start
  for (const [a, b] of covered.toSorted((x, y) => x[0] - y[0])) {
    if (a > at && at < window.end) {
      gaps.push({ start: at, end: Math.min(a, window.end) })
    }
    at = Math.max(at, b)
  }
  return at < window.end ? [...gaps, { start: at, end: window.end }] : gaps
}

const overlaps = (a: Span, b: Span) => a.start < b.end && b.start < a.end

function leftOutWhy(
  { departures, covered }: HaplotypeDepartures,
  floorBp: number,
  window: Span,
  walked: Span[],
): LeftOut['why'] | undefined {
  // the graph is cut and drawn CONTEXT_BP past each edge, so a change there
  // that the fold keeps, of FOLD_BELOW_BP or more, draws as one on its
  // thread: such a haplotype is in no row of the window, since the row with
  // no change would light that thread. A smaller one there is folded into
  // the reference and draws nothing: FGF4's 214 bp insertion 726 bp past its
  // window set apart 14 of 25 dogs, and so withheld the window's rows
  const drawn = {
    start: window.start - CONTEXT_BP,
    end: window.end + CONTEXT_BP,
  }
  const pastBp = (run: Run) =>
    touches(run, window) ? floorBp : Math.max(floorBp, FOLD_BELOW_BP)
  const touching = joinedRuns(departures).filter(run => touches(run, drawn))
  const within = (run: Run) =>
    run.refStart >= window.start && run.refEnd <= window.end
  return touching.some(
    run =>
      within(run) &&
      (Math.abs(run.delta) >= floorBp || run.invertedBp >= floorBp),
  )
    ? 'inside'
    : touching.some(run => {
          const sides = sidesOf(run.parts)
          return (
            !within(run) &&
            (sides.refLength >= pastBp(run) || sides.altLength >= pastBp(run))
          )
        })
      ? 'past'
      : holes(walkedSpans({ departures, covered }), window).some(h =>
            walked.some(w => overlaps(h, w)),
          )
        ? 'partly'
        : undefined
}

const isReference = (f: StructuralForm) => !f.other && f.marks.length === 0

export function referenceLeftOut(
  haplotypes: HaplotypeDepartures[],
  forms: StructuralForm[],
  floorBp: number,
  window: Span,
  placed: ReadonlySet<string>,
) {
  const reference = new Set(forms.filter(isReference).flatMap(f => f.members))
  const inRows = new Set(forms.flatMap(f => f.members))
  const walked = [placed, inRows].flatMap(among =>
    walkedByMost(
      haplotypes.filter(h => among.has(h.haplotype)),
      window,
    ),
  )
  return haplotypes.flatMap((h): LeftOut[] => {
    const why = reference.has(h.haplotype)
      ? leftOutWhy(h, floorBp, window, walked)
      : undefined
    return why ? [{ haplotype: h.haplotype, why }] : []
  })
}

const sidesOf = (parts: Departure[]) => ({
  refLength: parts.reduce((n, d) => n + d.refEnd - d.refStart, 0),
  altLength: parts.reduce((n, d) => n + d.altLength, 0),
})

// A row of a walk page is the haplotypes whose own changes in the window read
// alike, each written to two figures at the place it lies in

interface OwnChange {
  refStart: number
  refEnd: number
  refLength: number
  altLength: number
  inverted: boolean
  // the window's edges the change runs past
  before: boolean
  after: boolean
  parts: Departure[]
}

const isPoint = (r: { refStart: number; refEnd: number }) =>
  r.refStart === r.refEnd

// A run touches the window where it covers some of it, or is a point in it;
// a deletion that ends where the window starts does not
const touches = (r: { refStart: number; refEnd: number }, window: Span) =>
  isPoint(r)
    ? r.refStart >= window.start && r.refStart <= window.end
    : r.refEnd > window.start && r.refStart < window.end

const ownChange = (
  { refStart, refEnd, parts, delta, invertedBp }: Run,
  floorBp: number,
  window: Span,
) => ({
  refStart,
  refEnd,
  ...sidesOf(parts),
  inverted: Math.abs(delta) < floorBp && invertedBp >= floorBp,
  before: refStart < window.start,
  after: refEnd > window.end,
  parts,
})

// A departure of the reference's length is no part of a joined run, so it is
// a run of its own
const sameLengthRuns = (departures: Departure[]): Run[] =>
  departures
    .filter(d => !isStructural(d))
    .map(d => ({
      parts: [d],
      refStart: d.refStart,
      refEnd: d.refEnd,
      delta: 0,
      invertedBp: 0,
    }))

// A haplotype's changes at the floor: each run touching the window with a side
// at the floor, written from its summed sides, so a haplotype with none has no
// change of the floor or more and a run reads the same wherever the window
// cuts it, its edge words on what crosses
function ownChanges(runs: Run[], floorBp: number, window: Span) {
  return runs
    .filter(run => touches(run, window))
    .flatMap(run => {
      const sides = sidesOf(run.parts)
      return Math.max(sides.refLength, sides.altLength) < floorBp
        ? []
        : [ownChange(run, floorBp, window)]
    })
}

// A change running past the window is read whole where the haplotype's walk
// runs on 50 bp past its far end, so nothing unread could join it
const readWhole = (
  c: { refStart: number; refEnd: number; before: boolean; after: boolean },
  covered: [number, number][],
) =>
  (!c.before ||
    covered.some(
      ([a, b]) => a <= c.refStart - STRUCTURAL_BP && b >= c.refStart,
    )) &&
  (!c.after ||
    covered.some(([a, b]) => a <= c.refEnd && b >= c.refEnd + STRUCTURAL_BP))

const crosses = (run: Run, window: Span) =>
  touches(run, window) &&
  (run.refStart < window.start || run.refEnd > window.end)

// A run over contig the read did not load sums what it does there, which may
// be any number of changes, so no read of it is whole
const unloaded = (run: Run) => run.parts.some(d => d.loaded === false)

const readWholeIn = (run: Run, covered: [number, number][], window: Span) =>
  readWhole(
    {
      ...run,
      before: run.refStart < window.start,
      after: run.refEnd > window.end,
    },
    covered,
  )

// A run past an edge the window's read does not hold whole is read again over
// its whole extent and the join distance either side, where that is at most
// this long: half the widest window the page reads, so each edge's second
// read spans at most one such window. A run longer, as the window's read or
// the second read joins it, leaves its haplotype not read whole.
export const EDGE_READ_BP = MAX_DETAIL_WINDOW_BP / 2

export interface EdgeRead extends Span {
  haplotypes: HaplotypeDepartures[]
}

const reachOf = (run: Run) => ({
  start: Math.max(0, run.refStart - STRUCTURAL_BP),
  end: run.refEnd + STRUCTURAL_BP,
})

const bounded = (run: Run) => {
  const reach = reachOf(run)
  return reach.end - reach.start <= EDGE_READ_BP
}

const spanOver = (spans: Span[]) =>
  spans.length > 0
    ? [
        {
          start: spans.reduce((n, s) => Math.min(n, s.start), Infinity),
          end: spans.reduce((n, s) => Math.max(n, s.end), -Infinity),
        },
      ]
    : []

// The second reads a window's haplotypes need: one over the runs past its
// start not read whole, one over those past its end, one where they overlap
export function edgeReadSpans(haplotypes: HaplotypeDepartures[], window: Span) {
  const unread = haplotypes.flatMap(h =>
    joinedRuns(h.departures).filter(
      run =>
        crosses(run, window) &&
        !readWholeIn(run, h.covered, window) &&
        bounded(run),
    ),
  )
  const [before, after] = [
    spanOver(unread.filter(r => r.refStart < window.start).map(reachOf)),
    spanOver(unread.filter(r => r.refStart >= window.start).map(reachOf)),
  ]
  const [b] = before
  const [a] = after
  return b && a && a.start <= b.end
    ? [{ start: b.start, end: Math.max(a.end, b.end) }]
    : before.concat(after)
}

// A haplotype's runs with each past an edge that a second read holds whole in
// place of what the window's read holds of it, and whether every run past an
// edge is then read whole
function edgeRead(h: HaplotypeDepartures, window: Span, reads: EdgeRead[]) {
  const runs = joinedRuns(h.departures)
  const resolved = runs.map(run =>
    touches(run, window) && unloaded(run)
      ? { run, whole: false }
      : !crosses(run, window) || readWholeIn(run, h.covered, window)
        ? { run, whole: true }
        : wholeElsewhere(h.haplotype, run, window, reads),
  )
  const bySpan = new Map(
    resolved.map(({ run }) => [
      `${run.refStart}-${run.refEnd}:${run.delta}:${run.parts.length}`,
      run,
    ]),
  )
  return {
    runs: [...bySpan.values()],
    whole: resolved.every(r => r.whole),
  }
}

const sameDeparture = (a: Departure, b: Departure) =>
  a.refStart === b.refStart &&
  a.refEnd === b.refEnd &&
  a.altLength === b.altLength &&
  a.invertedBp === b.invertedBp &&
  a.repeatedBp === b.repeatedBp

// A second read's run is the window's run where it holds each of its
// departures: one of the other size class can span it without being it
const holds = (w: Run, run: Run) =>
  run.parts.every(d => w.parts.some(p => sameDeparture(p, d)))

function wholeElsewhere(
  haplotype: string,
  run: Run,
  window: Span,
  reads: EdgeRead[],
) {
  const reach = reachOf(run)
  const found = reads
    .filter(r => r.start <= reach.start && r.end >= reach.end)
    .flatMap(r => r.haplotypes.filter(h => h.haplotype === haplotype))
    .flatMap(h =>
      joinedRuns(h.departures)
        .filter(w => holds(w, run))
        .map(w => ({
          run: w,
          whole:
            bounded(w) && !unloaded(w) && readWholeIn(w, h.covered, window),
        })),
    )
    .find(w => w.whole)
  return found ?? { run, whole: false }
}

// Something of a haplotype's list: a change, or where none is given a stretch it
// has no call over
interface Item {
  site: number
  words: string
  spot: Span
  change?: OwnChange
  noCalls?: Span[]
}

const NO_CALL = 'unknown'

const edgeWords = (c: OwnChange) =>
  c.before && c.after
    ? ', starting before and ending after this window'
    : c.before
      ? ', starting before this window'
      : c.after
        ? ', ending after this window'
        : ''

const writtenWords = (c: OwnChange) =>
  `${
    c.inverted
      ? inversionName(c.refEnd - c.refStart, twoFigures)
      : sidedName(c.refLength, c.altLength, twoFigures)
  }${edgeWords(c)}`

const markKind = (c: OwnChange) =>
  c.inverted
    ? 'inversion'
    : c.refLength === 0
      ? 'insertion'
      : c.altLength === 0
        ? 'deletion'
        : 'replacement'

// A change's stretch within the window, a point taking 1 bp
const pointed = (c: { refStart: number; refEnd: number }, window: Span) => {
  const start = Math.min(Math.max(c.refStart, window.start), window.end - 1)
  return {
    start,
    end: Math.max(
      start + 1,
      Math.min(Math.max(c.refEnd, c.refStart + 1), window.end),
    ),
  }
}

// Breakpoints of one change jitter between assemblies: truvari bench matches
// calls whose starts and ends lie within its default refdist, 500 bp
const SAME_CHANGE_BP = 500

// Stretches alike by `key` lie at one spot, from the first's start to the last
// end, where every two of them start and end within `slack` of each other
function spotsOf<T>(
  stretches: { of: T; span: Span; key: string }[],
  slack: number,
) {
  const spots = new Map<T, Span>()
  const byKey = new Map<string, { spot: Span; leastEnd: number }[]>()
  for (const { of, span, key } of stretches.toSorted(
    (a, b) => a.span.start - b.span.start || a.span.end - b.span.end,
  )) {
    const alike = byKey.get(key) ?? []
    const held = alike.find(
      a =>
        span.start - a.spot.start <= slack &&
        span.end - a.leastEnd <= slack &&
        a.spot.end - span.end <= slack,
    )
    if (held) {
      held.leastEnd = Math.min(held.leastEnd, span.end)
      held.spot.end = Math.max(held.spot.end, span.end)
      spots.set(of, held.spot)
    } else {
      const spot = { ...span }
      byKey.set(key, [...alike, { spot, leastEnd: span.end }])
      spots.set(of, spot)
    }
  }
  return spots
}

// Stretches that overlap, or lie under `apart` bp from each other, are one
function placesOf(spans: Span[], apart = 0) {
  const places: Span[] = []
  for (const c of spans.toSorted((a, b) => a.start - b.start)) {
    const last = places.at(-1)
    if (last && c.start < last.end + apart) {
      last.end = Math.max(last.end, c.end)
    } else {
      places.push({ ...c })
    }
  }
  return places
}

// The stretches of the window, each with a side at the floor, that a haplotype
// has no call over: across a gap, or where its walk doesn't cover the reference
const noCallsIn = (
  { covered, departures }: Pick<HaplotypeDepartures, 'covered' | 'departures'>,
  floorBp: number,
  window: Span,
) =>
  departures
    .filter(
      d =>
        d.gap &&
        touches(d, window) &&
        Math.max(d.refEnd - d.refStart, d.altLength) >= floorBp,
    )
    .map(d => pointed(d, window))
    .concat(holes(covered, window).filter(h => h.end - h.start >= floorBp))

// What keeps a haplotype from a call over a place where gfa-tabix's `calledOver`
// gives it none: a gap that touches the place (`gaps` lists where its walks stop
// at one) and a stretch there that its walk doesn't cover, each whole; the point
// where one of its contigs ends and the next starts; and all that it walks twice
// inside the place, since nothing says which pass to compare. A piece that the
// list of moved copies names it for counts from the floor on (`noCallsIn`), as a
// change does: the list also takes in single bases that differ
const noCallsAt = (
  {
    covered,
    departures,
    passedTwice = [],
    gaps = [],
  }: Pick<
    HaplotypeDepartures,
    'covered' | 'departures' | 'passedTwice' | 'gaps'
  >,
  place: Span,
  window: Span,
) =>
  departures
    .filter(
      d =>
        d.loaded === false &&
        touches(d, place) &&
        gaps.some(at => at >= d.refStart && at <= d.refEnd),
    )
    .map(d => pointed(d, window))
    .concat(
      holes(covered, window).filter(h => overlaps(h, place)),
      covered
        .filter(
          ([at]) =>
            at > place.start &&
            at < place.end &&
            covered.some(([, end]) => end === at),
        )
        .map(([at]) => ({ start: at, end: at + 1 })),
      passedTwice
        .filter(([start, end]) => overlaps({ start, end }, place))
        .map(([start, end]) => ({
          start: Math.max(start, place.start),
          end: Math.min(end, place.end),
        })),
    )

// The stretches without a call as they are drawn: those that touch are one, and
// each takes in the haplotype's own changes that it overlaps. None of these is
// listed, so what was left bare of one would look as in the reference
function uncalledOver(stretches: Span[], changes: Span[]): Span[] {
  const drawn = placesOf(stretches, 1)
  const bare = changes.filter(c =>
    drawn.some(d => overlaps(d, c) && (c.start < d.start || c.end > d.end)),
  )
  return bare.length > 0 ? uncalledOver(drawn.concat(bare), changes) : drawn
}

const placeKey = (c: OwnChange) => `${c.refStart}-${c.refEnd}`

const commonest = (keys: string[]) => {
  const counts = new Map<string, number>()
  for (const k of keys) {
    counts.set(k, (counts.get(k) ?? 0) + 1)
  }
  return [...counts].reduce((a, b) => (b[1] > a[1] ? b : a))[0]
}

// Each placed haplotype's list: its own changes, each written as the page
// writes one, at the place it lies in, and "unknown" over each stretch it has no
// call over. Such a stretch has a side at the floor (`noCallsIn`), or keeps it
// from a call over a place that others change (`noCallsAt`). A form is the
// haplotypes whose lists are identical, where two stretches without a call are
// alike that start and end within the floor of each other. A haplotype with a
// change running past the window that is not read whole, or one over contig the
// read did not load, is in no form: it is not read whole here. A change is drawn
// where most of its haplotypes make it, its spread is the least and most of
// their own sides, and `owners` each one's own change
export function writtenForms(
  haplotypes: HaplotypeDepartures[],
  placed: ReadonlySet<string>,
  floorBp: number,
  window: Span,
  edgeReads: EdgeRead[] = [],
) {
  // every run past an edge, a change or under the floor, must be read whole,
  // in the window's read or a second one: more past the edge could join it
  const own = haplotypes
    .filter(h => placed.has(h.haplotype))
    .map(h => {
      const { runs, whole } = edgeRead(h, window, edgeReads)
      return {
        haplotype: h.haplotype,
        changes: ownChanges(
          runs.concat(sameLengthRuns(h.departures)),
          floorBp,
          window,
        ),
        covered: h.covered,
        departures: h.departures,
        passedTwice: h.passedTwice,
        gaps: h.gaps,
        whole,
      }
    })
  const read = own.filter(h => h.whole)
  const places = placesOf(
    read.flatMap(h => h.changes.map(c => pointed(c, window))),
  )
  const placeOf = (c: OwnChange) =>
    places.findIndex(p => overlaps(p, pointed(c, window)))
  const changeSpots = spotsOf(
    read.flatMap(h =>
      h.changes.map(c => ({
        of: c,
        span: { start: c.refStart, end: c.refEnd },
        key: `${placeOf(c)}:${writtenWords(c)}`,
      })),
    ),
    SAME_CHANGE_BP,
  )
  const uncalled = read.map(h =>
    uncalledOver(
      noCallsIn(h, floorBp, window).concat(
        places
          .filter(p => !calledOver(h, p.start, p.end, window))
          .flatMap(p => noCallsAt(h, p, window)),
      ),
      h.changes.map(c => pointed(c, window)),
    ),
  )
  const noCallSpots = spotsOf(
    uncalled.flat().map(u => ({ of: u, span: u, key: NO_CALL })),
    floorBp,
  )
  const sites = places.concat([...new Set(noCallSpots.values())])
  const lists = read.map((h, j) => {
    const noCalls = uncalled[j]!
    const items = h.changes
      .filter(c => !noCalls.some(u => overlaps(u, pointed(c, window))))
      .map((c): Item => ({
        site: placeOf(c),
        words: writtenWords(c),
        spot: changeSpots.get(c)!,
        change: c,
      }))
      .concat(
        [...new Set(noCalls.map(u => noCallSpots.get(u)!))].map(spot => ({
          site: sites.indexOf(spot),
          words: NO_CALL,
          spot,
          noCalls: noCalls.filter(u => noCallSpots.get(u) === spot),
        })),
      )
      .toSorted(
        (a, b) =>
          a.site - b.site ||
          a.words.localeCompare(b.words) ||
          a.spot.start - b.spot.start ||
          a.spot.end - b.spot.end,
      )
    return {
      haplotype: h.haplotype,
      items,
      key: items
        .map(i => `${i.site}:${i.words}@${i.spot.start}-${i.spot.end}`)
        .join('|'),
    }
  })
  const byKey = new Map<string, typeof lists>()
  for (const l of lists) {
    byKey.set(l.key, (byKey.get(l.key) ?? []).concat(l))
  }
  const forms = [...byKey].map(([key, members]): StructuralForm => {
    const [first] = members
    const marks = (first?.items ?? []).map((item, k): FormMark => {
      const owned = members.flatMap(m => {
        const c = m.items[k]?.change
        return c ? [{ haplotype: m.haplotype, c }] : []
      })
      const at =
        owned.length > 0 ? commonest(owned.map(o => placeKey(o.c))) : ''
      const c = owned.find(o => placeKey(o.c) === at)?.c
      const owners = owned.map(o => ({
        haplotype: o.haplotype,
        start: o.c.refStart,
        end: o.c.refEnd,
        refLength: o.c.refLength,
        altLength: o.c.altLength,
        delta: o.c.altLength - o.c.refLength,
        past: o.c.before || o.c.after,
        parts: o.c.parts.map(d => ({
          start: d.refStart,
          end: d.refEnd,
          refLength: d.refEnd - d.refStart,
          altLength: d.altLength,
        })),
      }))
      return c
        ? {
            kind: markKind(c),
            refStart: c.refStart,
            refEnd: c.refEnd,
            refLength: c.refLength,
            altLength: c.altLength,
            delta: c.altLength - c.refLength,
            site: item.site,
            start: c.refStart,
            end: c.refEnd,
            state: item.words,
            spot: item.spot,
            owners,
            spread: spreadOf(owners, markKind(c)),
          }
        : {
            kind: 'uncalled',
            site: item.site,
            ...item.spot,
            own: spanOver(members.flatMap(m => m.items[k]?.noCalls ?? []))[0],
          }
    })
    return {
      members: members.map(m => m.haplotype),
      key,
      deltas: formDeltas(marks),
      inversions: marks.filter(m => m.kind === 'inversion').length,
      uncalled: marks.filter(m => m.kind === 'uncalled').length,
      marks,
    }
  })
  return {
    window,
    sites,
    forms: forms.toSorted((a, b) => b.members.length - a.members.length),
    notWhole: own.filter(h => !h.whole).map(h => h.haplotype),
  }
}

// A window's forms as the page reads them off its haplotypes' departures:
// gfa-tabix places them, and each placed haplotype's own changes make its row.
// The reference row is GRCh38's structure, so no walk reading says the
// haplotypes compared share one that differs from it
const placing = (haplotypes: HaplotypeDepartures[], window: Span) =>
  structuralForms(haplotypes, { window, exclude: EXCLUDED_SAMPLES })

const placedBy = (result: ReturnType<typeof placing>) =>
  new Set(result.forms.flatMap(f => f.members))

export function formsOfWalks(
  haplotypes: HaplotypeDepartures[],
  window: Span,
  edgeReads: EdgeRead[] = [],
  result = placing(haplotypes, window),
): StructuralFormsResult {
  const placed = placedBy(result)
  const written = writtenForms(
    haplotypes,
    placed,
    result.floorBp,
    window,
    edgeReads,
  )
  return {
    sites: written.sites.length,
    informative: written.sites.length,
    informativeSites: written.sites,
    forms: written.forms,
    unplaced: result.unplaced.concat(written.notWhole),
    pastEdge: result.pastEdge.concat(written.notWhole),
    rareCarriers: [],
    minCarriers: result.minCarriers,
    floorBp: result.floorBp,
    leftOut: referenceLeftOut(
      haplotypes,
      written.forms,
      result.floorBp,
      window,
      placed,
    ),
    written: written.window,
  }
}

const overlapsWindow = (s: Span, window: Span) =>
  s.start < window.end && window.start < s.end

// The haplotypes that the strip of a page without rows counts, each with its
// changes in the window and what is not known of it there: every haplotype the
// page compares that is aligned in the window, less those the graph misreads
// there. A run over contig the read did not load may be any number of changes, so
// it is unknown
export function countedOf(
  haplotypes: HaplotypeDepartures[],
  window: Span,
  misread: StripRequest['misread'],
) {
  const left = new Set(
    misread.filter(m => overlapsWindow(m, window)).flatMap(m => m.haplotypes),
  )
  const here = new Set(compared(alignedIn(haplotypes, window)))
  return haplotypes
    .filter(h => here.has(h.haplotype) && !left.has(h.haplotype))
    .map(read => {
      const runs = joinedRuns(read.departures)
        .concat(sameLengthRuns(read.departures))
        .filter(run => touches(run, window))
      return {
        read,
        changes: runs
          .filter(run => !unloaded(run))
          .map(run => ({ ...run, ...sidesOf(run.parts) })),
        unknown: noCallsIn(read, STRUCTURAL_BP, window).concat(
          runs.filter(unloaded).map(run => pointed(run, window)),
        ),
      }
    })
}

type Counted = ReturnType<typeof countedOf>

// Whether any haplotype read whole makes a change that the graph would draw, which
// folds those under FOLD_BELOW_BP into the reference
function branchesIn(counted: Counted, notWhole: readonly string[] = []) {
  const cut = new Set(notWhole)
  return counted.some(
    ({ read, changes }) =>
      !cut.has(read.haplotype) &&
      changes.some(
        c => Math.max(c.refLength, c.altLength, c.invertedBp) >= FOLD_BELOW_BP,
      ),
  )
}

// What a page without rows shows of a read: its strip, and `branches`, whether it
// has a graph to draw
export function differsOfWalks(
  haplotypes: HaplotypeDepartures[],
  window: Span,
  { misread, named }: StripRequest = { misread: [], named: [] },
  notWhole?: readonly string[],
) {
  const counted = countedOf(haplotypes, window, misread)
  return {
    strip: {
      haplotypes: counted.length,
      at: differsAt(
        counted.map(({ changes, unknown }) =>
          changes
            .flatMap(differencesOf)
            .concat(unknown.map(s => ({ ...s, kind: 'unknown' as const }))),
        ),
        window,
      ),
      named: namedCounts(
        counted.map(c => c.read),
        named,
        window,
      ),
    },
    branches: branchesIn(counted, notWhole),
  }
}

const readingProgress = (
  { phase, start, end }: FormsProgress,
  asked: Span,
): WalkFormsProgress =>
  start < asked.start || end > asked.end
    ? { stage: 'reading', phase, widenedBp: end - start }
    : { stage: 'reading', phase }

// What gfa-tabix reads the haplotypes' paths by, in place of the walk file: the
// smallest change the rows tell apart
type Lines = NonNullable<FormsForRangeOptions['lines']>

// The haplotypes over a window as the page takes them: read on past an edge that
// a change crosses, and with no call where the list of moved copies has them.
// `movedCopies` is undefined for a dataset with no hosted list
export async function readHaplotypes(
  walks: WalkFile,
  movedCopies: MovedCopies | undefined,
  region: ParsedRegion,
  signal?: AbortSignal,
  onProgress?: (progress: WalkFormsProgress) => void,
  lines?: Lines,
) {
  const asked = { start: region.start, end: region.end }
  const referenceGaps = await referenceGapsIn(walks, region.chrom, signal)
  const withoutMovedCopies = await movedCopiesReader(
    walks,
    movedCopies,
    region.chrom,
    { signal, referenceGaps },
  )
  const read = await walks
    .getWholeFormsForRange(region.chrom, region.start, region.end, {
      signal,
      maxBp: isWide(region) ? MAX_READ_BP : MAX_DETAIL_WINDOW_BP,
      exclude: EXCLUDED_SAMPLES,
      referenceGaps,
      lines,
      onProgress: progress => {
        onProgress?.(readingProgress(progress, asked))
      },
    })
    .catch(async (e: unknown) => {
      if (e instanceof MissingSequenceError) {
        const header = await walks.getHeader({ signal })
        return {
          ...asked,
          haplotypes: header.haplotypes.map(haplotype => ({
            haplotype,
            covered: [],
            departures: [],
          })),
        }
      } else {
        throw walkFormsError(e)
      }
    })
  const window = { start: read.start, end: read.end }
  const haplotypes = await withoutMovedCopies(read.haplotypes, window).catch(
    (e: unknown) => {
      throw walkFormsError(e)
    },
  )
  return { window, haplotypes, referenceGaps, withoutMovedCopies }
}

export async function walkFileForms(
  walks: WalkFile,
  movedCopies: MovedCopies | undefined,
  region: ParsedRegion,
  signal?: AbortSignal,
  onProgress?: (progress: WalkFormsProgress) => void,
  strip?: StripRequest,
  lines?: Lines,
) {
  const asked = { start: region.start, end: region.end }
  onProgress?.({ stage: 'reading' })
  const { window, haplotypes, referenceGaps, withoutMovedCopies } =
    await readHaplotypes(walks, movedCopies, region, signal, onProgress, lines)
  const result = placing(haplotypes, window)
  const placed = placedBy(result)
  const spans = edgeReadSpans(
    haplotypes.filter(h => placed.has(h.haplotype)),
    window,
  )
  let edgesDone = 0
  const edgeProgress = () => {
    onProgress?.({ stage: 'edges', done: edgesDone, total: spans.length })
  }
  if (spans.length > 0) {
    edgeProgress()
  }
  const edgeReads = await Promise.all(
    spans.map(span =>
      walks
        .getFormsForRange(region.chrom, span.start, span.end, {
          signal,
          referenceGaps,
          lines,
        })
        .then(async (past): Promise<EdgeRead[]> => [
          { ...span, haplotypes: await withoutMovedCopies(past, span) },
        ])
        .catch((e: unknown) => {
          if (walkFormsError(e) instanceof WalkFormsTooLarge) {
            return []
          } else {
            throw e
          }
        })
        .finally(() => {
          edgesDone++
          edgeProgress()
        }),
    ),
  )
  onProgress?.({ stage: 'placing' })
  const formed = formsOfWalks(haplotypes, window, edgeReads.flat(), result)
  const forms = {
    ...formed,
    // a strip counts small changes too, which the haplotypes' paths leave out
    ...(lines
      ? {
          branches: branchesIn(
            countedOf(haplotypes, window, strip?.misread ?? []),
            formed.pastEdge,
          ),
        }
      : differsOfWalks(haplotypes, window, strip, formed.pastEdge)),
    aligned: alignedIn(haplotypes, window),
    gapped: haplotypes
      .filter(h => hasNoCall(h, window, result.floorBp))
      .map(h => h.haplotype),
  }
  // gfa-tabix also reads on where a stretch without a call runs past the asked
  // window, or where a change ends at its edge
  const crossesEdge = (start: number, end: number) =>
    [asked.start, asked.end].some(edge => start < edge && end > edge)
  // a tandem copy is a point, and the stretch it walks again is `copied`
  const runsPast = (run: Run) =>
    crossesEdge(run.refStart, run.refEnd) ||
    run.parts.some(d => d.copied && crossesEdge(d.copied[0], d.copied[1]))
  return window.start < asked.start || window.end > asked.end
    ? {
        ...forms,
        widened: window,
        changesRunPast: haplotypes.some(h =>
          joinedRuns(h.departures).some(runsPast),
        ),
      }
    : forms
}

// A window's rows from the haplotypes' paths, in a third of the CPU time that the
// walk file takes over HLA-DRB1's 114 kb, or undefined where they can't be read or
// the rows go down to changes that the paths leave out, as they do in a window
// that is under 25 kb with all its changes whole. No strip comes with them
async function formsOfPaths(
  request: WalkFormsRequest,
  signal?: AbortSignal,
  onProgress?: (progress: WalkFormsProgress) => void,
) {
  const { walksUrl, eventsUrl, region } = request
  if (eventsUrl === undefined) {
    return undefined
  }
  try {
    const forms = await walkFileForms(
      walkFile(walksUrl, eventsUrl),
      movedCopiesFile(request),
      region,
      signal,
      onProgress,
      request.strip,
      { floorBp: Math.max(placing([], region).floorBp, FOLD_BELOW_BP) },
    )
    return (forms.floorBp ?? 0) < FOLD_BELOW_BP
      ? undefined
      : { ...forms, fromPaths: true as const }
  } catch (e) {
    // the walk file's rows need the list as much
    if (signal?.aborted || e instanceof MovedCopiesUnread) {
      throw e
    }
    console.warn(`the rows are read without ${eventsUrl}`, e)
    return undefined
  }
}

export const readWalkForms = (
  request: WalkFormsRequest,
  signal?: AbortSignal,
  onProgress?: (progress: WalkFormsProgress) => void,
): Promise<StructuralFormsResult | undefined> =>
  request.readsPaths
    ? formsOfPaths(request, signal, onProgress)
    : walkFileForms(
        walkFile(request.walksUrl, request.eventsUrl),
        movedCopiesFile(request),
        request.region,
        signal,
        onProgress,
        request.strip,
      )
