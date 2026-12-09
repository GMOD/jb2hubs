// A window's structural forms read off the graph's walk file (`gfa-to-tabix
// --walks`) by @gmod/gfa-tabix, as rows of the haplotypes whose own changes
// read alike, in the sidecar reader's result shape so the panel, headline and
// map read either.

import {
  DepartureReadError,
  MissingSequenceError,
  RegionTooLargeError,
  STRUCTURAL_BP,
  structuralForms,
} from '@gmod/gfa-tabix'

import { formDeltas } from './pangenomeMarks.ts'
import { inversionName, sidedName, twoFigures } from './pangenomePanels.ts'
import { EXCLUDED_SAMPLES } from './pangenomeSvStates.ts'
import { walkFile } from './pangenomeWalkCut.ts'
import { MAX_DETAIL_WINDOW_BP } from './pangenomeWindow.ts'

import type { FormMark, Pair } from './pangenomeMarks.ts'
import type { ParsedRegion } from './pangenomeRegion.ts'
import type {
  LeftOut,
  StructuralForm,
  StructuralFormsResult,
} from './pangenomeSvStates.ts'
import type { Departure, HaplotypeDepartures, WalkFile } from '@gmod/gfa-tabix'

export class WalkFormsTooLarge extends Error {
  constructor(reason: string) {
    super(reason)
    this.name = 'WalkFormsTooLarge'
  }
}

// A read past one of gfa-tabix's budgets: the window's steps or bytes, or
// its departure records' bytes
export function walkFormsError(e: unknown) {
  return e instanceof RegionTooLargeError || e instanceof DepartureReadError
    ? new WalkFormsTooLarge(e.message)
    : e
}

interface Run {
  parts: Departure[]
  refStart: number
  refEnd: number
  delta: number
  invertedBp: number
}

const isSmall = (d: Departure) =>
  d.refEnd - d.refStart < STRUCTURAL_BP && d.altLength < STRUCTURAL_BP

function joinRun(departures: Departure[]) {
  const runs: Run[] = []
  for (const d of departures) {
    const refLength = d.refEnd - d.refStart
    const last = runs.at(-1)
    if (last && d.refStart - last.refEnd < STRUCTURAL_BP) {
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
      })
    }
  }
  return runs
}

// A haplotype's departures as gfa-tabix's joinDepartures joins them (which
// its package does not export): each that changes the reference's length,
// turns it or walks it again, joined to the run before it where it starts
// under 50 bp past that run's end, a departure under 50 bp on both sides only
// to another such, so a repeat's change split into small pieces adds up
function joinedRuns(departures: Departure[]) {
  const structural = departures.filter(
    d =>
      d.altLength !== d.refEnd - d.refStart ||
      d.invertedBp > 0 ||
      d.repeatedBp > 0,
  )
  return joinRun(structural.filter(isSmall))
    .concat(joinRun(structural.filter(d => !isSmall(d))))
    .toSorted((a, b) => a.refStart - b.refStart || a.refEnd - b.refEnd)
}

// Under this, a side of a departure joined into a change gfa-tabix marks as
// nothing is not stated either
const UNMARKED_SIDE_BP = 1000

interface Span {
  start: number
  end: number
}

function walkedByMost(haplotypes: HaplotypeDepartures[], window: Span) {
  const steps = new Map<number, number>()
  for (const { covered } of haplotypes) {
    let at = window.start
    for (const [a, b] of covered.toSorted((x, y) => x[0] - y[0])) {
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
): Omit<LeftOut, 'haplotype'> | undefined {
  const touching = joinedRuns(departures).filter(run => touches(run, window))
  const within = (run: Run) =>
    run.refStart >= window.start && run.refEnd <= window.end
  const inside = touching.filter(
    run =>
      within(run) &&
      (Math.abs(run.delta) >= floorBp || run.invertedBp >= floorBp),
  )
  const [only] = inside
  return only
    ? inside.length === 1 && only.invertedBp === 0
      ? { why: 'inside', change: sidesOf(only.parts) }
      : { why: 'inside' }
    : touching.some(run => {
          const sides = sidesOf(run.parts)
          return (
            !within(run) &&
            (sides.refLength >= floorBp || sides.altLength >= floorBp)
          )
        })
      ? { why: 'past' }
      : holes(covered, window).some(h => walked.some(w => overlaps(h, w)))
        ? { why: 'partly' }
        : undefined
}

const isReference = (f: StructuralForm) => !f.other && f.marks.length === 0

export function referenceLeftOut(
  haplotypes: HaplotypeDepartures[],
  forms: StructuralForm[],
  floorBp: number,
  window: Span,
) {
  const reference = new Set(forms.filter(isReference).flatMap(f => f.members))
  const placed = new Set(forms.flatMap(f => f.members))
  const walked = walkedByMost(
    haplotypes.filter(h => placed.has(h.haplotype)),
    window,
  )
  return haplotypes.flatMap((h): LeftOut[] => {
    const why = reference.has(h.haplotype)
      ? leftOutWhy(h, floorBp, window, walked)
      : undefined
    return why ? [{ haplotype: h.haplotype, ...why }] : []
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
  pair?: Pair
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
})

const keepsLength = (d: Departure) =>
  d.altLength === d.refEnd - d.refStart &&
  d.invertedBp === 0 &&
  d.repeatedBp === 0

// A departure of the reference's length is no part of a joined run, so it is
// a run of its own
const sameLengthRuns = (departures: Departure[]): Run[] =>
  departures.filter(keepsLength).map(d => ({
    parts: [d],
    refStart: d.refStart,
    refEnd: d.refEnd,
    delta: 0,
    invertedBp: 0,
  }))

const departureLength = (d: Departure) => d.refEnd - d.refStart

const gapOf = (deletion: Departure, insertion: Departure) =>
  insertion.refStart < deletion.refStart
    ? deletion.refStart - insertion.refStart
    : Math.max(0, insertion.refStart - deletion.refEnd)

const extentOf = (deletion: Departure, insertion: Departure) => ({
  start: Math.min(deletion.refStart, insertion.refStart),
  end: Math.max(deletion.refEnd, insertion.refStart),
})

const lies = (d: Departure, extent: Span) =>
  isPoint(d)
    ? d.refStart >= extent.start && d.refStart <= extent.end
    : d.refStart < extent.end && d.refEnd > extent.start

// A deletion and an insertion of one run, written alike and under 50 bp apart
// as the page joins pieces, are one change at the stretch spanning both, "18
// kb replaced by 18 kb", nearest first and each in one at most, where no other
// departure of the run lies in that stretch: GSTM1's 18,445 bp deletion and
// the 18,447 bp insertion 20 bp past it, not a 1.2 kb deletion with a 700 bp
// and a 1.2 kb insertion after it, nor C4's 33 kb module deleted 12 kb from
// where one is inserted
function pairsOf(stated: Departure[], parts: Departure[]) {
  const deletions = stated.filter(d => d.altLength === 0)
  const insertions = stated.filter(d => isPoint(d))
  const candidates = deletions
    .flatMap(deletion =>
      insertions
        .filter(
          insertion =>
            twoFigures(insertion.altLength) ===
              twoFigures(departureLength(deletion)) &&
            gapOf(deletion, insertion) < STRUCTURAL_BP &&
            parts.every(
              d =>
                d === deletion ||
                d === insertion ||
                !lies(d, extentOf(deletion, insertion)),
            ),
        )
        .map(insertion => ({ deletion, insertion })),
    )
    .toSorted(
      (a, b) =>
        gapOf(a.deletion, a.insertion) - gapOf(b.deletion, b.insertion) ||
        a.deletion.refStart - b.deletion.refStart ||
        a.insertion.refStart - b.insertion.refStart,
    )
  const used = new Set<Departure>()
  const pairs: { deletion: Departure; insertion: Departure }[] = []
  for (const candidate of candidates) {
    if (!used.has(candidate.deletion) && !used.has(candidate.insertion)) {
      used.add(candidate.deletion)
      used.add(candidate.insertion)
      pairs.push(candidate)
    }
  }
  return { pairs, single: stated.filter(d => !used.has(d)) }
}

const departureChange = (d: Departure, window: Span) => ({
  refStart: d.refStart,
  refEnd: d.refEnd,
  refLength: departureLength(d),
  altLength: d.altLength,
  inverted: false,
  before: d.refStart < window.start,
  after: d.refEnd > window.end,
})

const pairChange = (
  { deletion, insertion }: { deletion: Departure; insertion: Departure },
  window: Span,
) => {
  const { start, end } = extentOf(deletion, insertion)
  return {
    refStart: start,
    refEnd: end,
    refLength: departureLength(deletion),
    altLength: insertion.altLength,
    inverted: false,
    before: start < window.start,
    after: end > window.end,
    pair: {
      deletion: { start: deletion.refStart, end: deletion.refEnd },
      insertion: insertion.refStart,
    },
  }
}

// A haplotype's changes at the floor: each run touching the window with a side
// at the floor, so a haplotype with none has no change of the floor or more.
// One that nets and turns under the floor is written as its departures with a
// side of the floor or 1 kb, whichever is more, paired over the whole run,
// those touching the window and each pair with a part that does, where it has
// any, so a run reads the same wherever the window cuts it, its edge words on
// what crosses
function ownChanges(runs: Run[], floorBp: number, window: Span) {
  return runs
    .filter(run => touches(run, window))
    .flatMap((run): OwnChange[] => {
      const sides = sidesOf(run.parts)
      const { pairs, single } = pairsOf(
        run.parts.filter(
          d =>
            Math.max(departureLength(d), d.altLength) >=
            Math.max(floorBp, UNMARKED_SIDE_BP),
        ),
        run.parts,
      )
      const paired: OwnChange[] = pairs
        .filter(
          p => touches(p.deletion, window) || touches(p.insertion, window),
        )
        .map(p => pairChange(p, window))
      const stated = paired
        .concat(
          single
            .filter(d => touches(d, window))
            .map(d => departureChange(d, window)),
        )
        .toSorted((a, b) => a.refStart - b.refStart || a.refEnd - b.refEnd)
      return Math.max(sides.refLength, sides.altLength) < floorBp
        ? []
        : Math.abs(run.delta) >= floorBp ||
            run.invertedBp >= floorBp ||
            stated.length === 0
          ? [ownChange(run, floorBp, window)]
          : stated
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
    !crosses(run, window) || readWholeIn(run, h.covered, window)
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
          whole: bounded(w) && readWholeIn(w, h.covered, window),
        })),
    )
    .find(w => w.whole)
  return found ?? { run, whole: false }
}

interface Item {
  site: number
  words: string
  change?: OwnChange
}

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

// A pair's parts, leftmost first, each a stretch places are made of: a pair
// lies at the place of its first, where its mark starts, and joins no two
const partsOf = (c: OwnChange) =>
  c.pair
    ? [
        { refStart: c.pair.deletion.start, refEnd: c.pair.deletion.end },
        { refStart: c.pair.insertion, refEnd: c.pair.insertion },
      ].toSorted((a, b) => a.refStart - b.refStart)
    : [c]

// Overlapping changes of any placed haplotypes, merged, are one place
function placesOf(spans: Span[]) {
  const places: Span[] = []
  for (const c of spans.toSorted((a, b) => a.start - b.start)) {
    const last = places.at(-1)
    if (last && c.start < last.end) {
      last.end = Math.max(last.end, c.end)
    } else {
      places.push({ ...c })
    }
  }
  return places
}

const placeKey = (c: OwnChange) => `${c.refStart}-${c.refEnd}`

const commonest = (keys: string[]) => {
  const counts = new Map<string, number>()
  for (const k of keys) {
    counts.set(k, (counts.get(k) ?? 0) + 1)
  }
  return [...counts].reduce((a, b) => (b[1] > a[1] ? b : a))[0]
}

const spanOfAll = (values: number[]): readonly [number, number] => [
  values.reduce((a, b) => Math.min(a, b), Infinity),
  values.reduce((a, b) => Math.max(a, b), -Infinity),
]

// Why a haplotype in no row is set apart, where the reading sentence says so:
// a change inside the window, each of the floor or more as the first row
// counts them, else one running past it, else a place it is not aligned at;
// one with none of these has a structure here too few share
const apartWhy = (items: Item[]): Omit<LeftOut, 'haplotype'> | undefined => {
  const inside = items.flatMap(i =>
    i.change && !i.change.before && !i.change.after ? [i.change] : [],
  )
  const [only] = inside
  return only
    ? items.length === 1 && !only.inverted
      ? {
          why: 'inside',
          change: { refLength: only.refLength, altLength: only.altLength },
        }
      : { why: 'inside' }
    : items.some(
          i => i.change !== undefined && (i.change.before || i.change.after),
        )
      ? { why: 'past' }
      : items.some(i => !i.change)
        ? { why: 'partly' }
        : undefined
}

// Each placed haplotype's list: its own changes, each written as the page
// writes one, at the place it lies in, and "not aligned" at each place its
// walk does not cover; a form is the haplotypes whose lists are identical. A
// haplotype with a change running past the window that is not read whole is
// in no form: it is not read whole here. A mark is drawn where most of its
// haplotypes make it, its spread is the least and most of their own sides,
// and `owners` each one's own change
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
        whole,
      }
    })
  const read = own.filter(h => h.whole)
  const places = placesOf(
    read.flatMap(h =>
      h.changes.flatMap(c => partsOf(c).map(part => pointed(part, window))),
    ),
  )
  const placeOf = (c: OwnChange) =>
    places.findIndex(p => overlaps(p, pointed(partsOf(c)[0] ?? c, window)))
  const lists = read.map(h => {
    const items = places.flatMap((p, site): Item[] => {
      const walks = h.covered.some(([a, b]) => a <= p.start && b >= p.end)
      return walks
        ? h.changes
            .filter(c => placeOf(c) === site)
            .map(c => ({ site, words: writtenWords(c), change: c }))
            .toSorted((a, b) => a.words.localeCompare(b.words))
        : [{ site, words: 'not aligned' }]
    })
    return {
      haplotype: h.haplotype,
      items,
      key: items.map(i => `${i.site}:${i.words}`).join('|'),
    }
  })
  const byKey = new Map<string, typeof lists>()
  for (const l of lists) {
    byKey.set(l.key, (byKey.get(l.key) ?? []).concat(l))
  }
  const forms = [...byKey].map(([key, members]): StructuralForm => {
    const [first] = members
    const marks = (first?.items ?? []).map((item, k): FormMark => {
      const place = places[item.site] ?? { start: 0, end: 0 }
      const owned = members.flatMap(m => {
        const c = m.items[k]?.change
        return c ? [{ haplotype: m.haplotype, c }] : []
      })
      const at =
        owned.length > 0 ? commonest(owned.map(o => placeKey(o.c))) : ''
      const c = owned.find(o => placeKey(o.c) === at)?.c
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
            owners: owned.map(o => ({
              haplotype: o.haplotype,
              start: o.c.refStart,
              end: o.c.refEnd,
              refLength: o.c.refLength,
              altLength: o.c.altLength,
              delta: o.c.altLength - o.c.refLength,
              past: o.c.before || o.c.after,
              ...(o.c.pair ? { pair: o.c.pair } : {}),
            })),
            spread: {
              refLength: spanOfAll(
                owned.map(o =>
                  o.c.inverted ? o.c.refEnd - o.c.refStart : o.c.refLength,
                ),
              ),
              altLength: spanOfAll(owned.map(o => o.c.altLength)),
            },
          }
        : {
            kind: 'uncalled',
            site: item.site,
            start: place.start,
            end: place.end,
          }
    })
    return {
      members: members.map(m => m.haplotype),
      key,
      deltas: formDeltas(marks),
      inversions: marks.filter(m => m.kind === 'inversion').length,
      uncalled: marks.filter(m => m.kind === 'uncalled').length,
      rarer: 0,
      bypassed: 0,
      marks,
    }
  })
  const changed = lists.filter(l => l.key !== '')
  return {
    window,
    places: places.length,
    informativeSites: places.map((p, site) => ({
      ...p,
      aligned: lists.filter(
        l => !l.items.some(i => i.site === site && i.change === undefined),
      ).length,
    })),
    forms: forms.toSorted((a, b) => b.members.length - a.members.length),
    notWhole: own.filter(h => !h.whole).map(h => h.haplotype),
    otherLeftOut: changed.flatMap(l => {
      const why = apartWhy(l.items)
      return why ? [{ haplotype: l.haplotype, ...why }] : []
    }),
    rare: changed.flatMap(l => (apartWhy(l.items) ? [] : [l.haplotype])),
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
  const written = writtenForms(
    haplotypes,
    placedBy(result),
    result.floorBp,
    window,
    edgeReads,
  )
  return {
    sites: written.places,
    informative: written.places,
    informativeSites: written.informativeSites,
    forms: written.forms,
    unplaced: result.unplaced.concat(written.notWhole),
    pastEdge: result.pastEdge.concat(written.notWhole),
    rareCarriers: written.rare,
    nonReferenceMajority: 0,
    minCarriers: result.minCarriers,
    floorBp: result.floorBp,
    leftOut: referenceLeftOut(
      haplotypes,
      written.forms,
      result.floorBp,
      window,
    ),
    otherLeftOut: written.otherLeftOut,
    written: written.window,
  }
}

export async function walkFileForms(
  walks: WalkFile,
  region: ParsedRegion,
  signal?: AbortSignal,
) {
  const asked = { start: region.start, end: region.end }
  const read = await walks
    .getWholeFormsForRange(region.chrom, region.start, region.end, {
      signal,
      maxBp: MAX_DETAIL_WINDOW_BP,
      exclude: EXCLUDED_SAMPLES,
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
  const result = placing(read.haplotypes, window)
  const placed = placedBy(result)
  const edgeReads = await Promise.all(
    edgeReadSpans(
      read.haplotypes.filter(h => placed.has(h.haplotype)),
      window,
    ).map(span =>
      walks
        .getFormsForRange(region.chrom, span.start, span.end, { signal })
        .then((haplotypes): EdgeRead[] => [{ ...span, haplotypes }])
        .catch((e: unknown) => {
          if (walkFormsError(e) instanceof WalkFormsTooLarge) {
            return []
          } else {
            throw e
          }
        }),
    ),
  )
  const forms = formsOfWalks(read.haplotypes, window, edgeReads.flat(), result)
  return window.start < asked.start || window.end > asked.end
    ? { ...forms, widened: window }
    : forms
}

export const readWalkForms = (
  walksUrl: string,
  region: ParsedRegion,
  signal?: AbortSignal,
) => walkFileForms(walkFile(walksUrl), region, signal)
