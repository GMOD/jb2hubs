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
import {
  PAST_WORDS,
  inversionName,
  sidedName,
  twoFigures,
} from './pangenomePanels.ts'
import { EXCLUDED_SAMPLES } from './pangenomeSvStates.ts'
import { walkFile } from './pangenomeWalkCut.ts'
import { MAX_DETAIL_WINDOW_BP } from './pangenomeWindow.ts'

import type { FormMark } from './pangenomeMarks.ts'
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

// A haplotype's departures as gfa-tabix joins those that can make a mark:
// each that changes the reference's length, turns it or walks it again, with
// a side of 50 bp or more, joined to the run before it where it starts under
// 50 bp past that run's end
function joinedRuns(departures: Departure[]) {
  const runs: Run[] = []
  for (const d of departures) {
    const refLength = d.refEnd - d.refStart
    const last = runs.at(-1)
    if (
      (d.altLength !== refLength || d.invertedBp > 0 || d.repeatedBp > 0) &&
      (refLength >= STRUCTURAL_BP || d.altLength >= STRUCTURAL_BP)
    ) {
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
  }
  return runs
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
  const touching = joinedRuns(departures).filter(
    run => run.refEnd >= window.start && run.refStart <= window.end,
  )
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
  past: boolean
}

const ownChange = (
  { refStart, refEnd, parts }: Run,
  inverted: boolean,
  past: boolean,
) => ({ refStart, refEnd, ...sidesOf(parts), inverted, past })

// A haplotype's changes at the floor: each joined run inside the window that
// nets or turns the floor, each departure the page states though its run nets
// under it, and each run with a side at the floor past an edge of the window
function ownChanges(departures: Departure[], floorBp: number, window: Span) {
  return joinedRuns(departures)
    .filter(run => run.refEnd >= window.start && run.refStart <= window.end)
    .flatMap((run): OwnChange[] => {
      const sides = sidesOf(run.parts)
      return run.refStart < window.start || run.refEnd > window.end
        ? Math.max(sides.refLength, sides.altLength) >= floorBp
          ? [ownChange(run, false, true)]
          : []
        : Math.abs(run.delta) >= floorBp || run.invertedBp >= floorBp
          ? [ownChange(run, Math.abs(run.delta) < floorBp, false)]
          : run.parts
              .filter(
                d =>
                  Math.max(d.refEnd - d.refStart, d.altLength) >=
                  Math.max(floorBp, UNMARKED_SIDE_BP),
              )
              .map(d => ({
                refStart: d.refStart,
                refEnd: d.refEnd,
                refLength: d.refEnd - d.refStart,
                altLength: d.altLength,
                inverted: false,
                past: false,
              }))
    })
}

interface Item {
  site: number
  words: string
  change?: OwnChange
}

const writtenWords = (c: OwnChange) =>
  c.past
    ? PAST_WORDS
    : c.inverted
      ? inversionName(c.refEnd - c.refStart, twoFigures)
      : sidedName(c.refLength, c.altLength, twoFigures)

const markKind = (c: OwnChange) =>
  c.inverted
    ? 'inversion'
    : c.refLength === 0
      ? 'insertion'
      : c.altLength === 0
        ? 'deletion'
        : 'replacement'

const pointed = (c: OwnChange, window: Span) => ({
  start: Math.max(c.refStart, window.start),
  end: Math.min(Math.max(c.refEnd, c.refStart + 1), window.end),
})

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
// a change inside the window that gains, loses or turns the floor, else one
// running past it, else a place it is not aligned at; one with none of these
// has a structure here too few share
const apartWhy = (
  items: Item[],
  floorBp: number,
): Omit<LeftOut, 'haplotype'> | undefined => {
  const inside = items.flatMap(i =>
    i.change &&
    !i.change.past &&
    (i.change.inverted ||
      Math.abs(i.change.altLength - i.change.refLength) >= floorBp)
      ? [i.change]
      : [],
  )
  const [only] = inside
  return only
    ? items.length === 1 && !only.inverted
      ? {
          why: 'inside',
          change: { refLength: only.refLength, altLength: only.altLength },
        }
      : { why: 'inside' }
    : items.some(i => i.change?.past)
      ? { why: 'past' }
      : items.some(i => !i.change)
        ? { why: 'partly' }
        : undefined
}

// Each placed haplotype's list: its own changes, each written as the page
// writes one, at the place it lies in, and "not aligned" at each place its
// walk does not cover; a form is the haplotypes whose lists are identical. A
// mark is drawn where most of its haplotypes make it, its spread is the least
// and most of their own sides, and `owners` each one's own change
export function writtenForms(
  haplotypes: HaplotypeDepartures[],
  placed: ReadonlySet<string>,
  floorBp: number,
  window: Span,
  minCarriers: number,
) {
  const read = haplotypes
    .filter(h => placed.has(h.haplotype))
    .map(h => ({
      haplotype: h.haplotype,
      changes: ownChanges(h.departures, floorBp, window),
      covered: h.covered,
    }))
  const places = placesOf(
    read.flatMap(h => h.changes.map(c => pointed(c, window))),
  )
  const placeOf = (c: OwnChange) =>
    places.findIndex(p => overlaps(p, pointed(c, window)))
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
      const own = members.flatMap(m => {
        const c = m.items[k]?.change
        return c ? [c] : []
      })
      const at = own.length > 0 ? commonest(own.map(placeKey)) : ''
      const c = own.find(o => placeKey(o) === at)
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
            owners: own.map(o => ({
              start: o.refStart,
              end: o.refEnd,
              delta: o.altLength - o.refLength,
            })),
            ...(c.past
              ? {}
              : {
                  spread: {
                    refLength: spanOfAll(
                      own.map(o =>
                        o.inverted ? o.refEnd - o.refStart : o.refLength,
                      ),
                    ),
                    altLength: spanOfAll(own.map(o => o.altLength)),
                  },
                }),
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
  const unrowed = [...byKey].filter(
    ([key, members]) => key !== '' && members.length < minCarriers,
  )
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
    otherLeftOut: unrowed.flatMap(([, members]) =>
      members.flatMap(m => {
        const why = apartWhy(m.items, floorBp)
        return why ? [{ haplotype: m.haplotype, ...why }] : []
      }),
    ),
    rare: unrowed.flatMap(([, members]) =>
      members.flatMap(m => (apartWhy(m.items, floorBp) ? [] : [m.haplotype])),
    ),
    nonReferenceMajority: places.filter(
      (_, site) =>
        2 * lists.filter(l => l.items.some(i => i.site === site)).length >
        lists.length,
    ).length,
  }
}

// A window's forms as the page reads them off its haplotypes' departures:
// gfa-tabix places them, and each placed haplotype's own changes make its row
export function formsOfWalks(
  haplotypes: HaplotypeDepartures[],
  window: { start: number; end: number },
): StructuralFormsResult {
  const result = structuralForms(haplotypes, {
    window,
    exclude: EXCLUDED_SAMPLES,
  })
  const written = writtenForms(
    haplotypes,
    new Set(result.forms.flatMap(f => f.members)),
    result.floorBp,
    window,
    result.minCarriers,
  )
  return {
    sites: written.places,
    informative: written.places,
    informativeSites: written.informativeSites,
    forms: written.forms,
    unplaced: result.unplaced,
    pastEdge: result.pastEdge,
    rareCarriers: written.rare,
    nonReferenceMajority: written.nonReferenceMajority,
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
  const forms = formsOfWalks(read.haplotypes, window)
  return window.start < asked.start || window.end > asked.end
    ? { ...forms, widened: window }
    : forms
}

export const readWalkForms = (
  walksUrl: string,
  region: ParsedRegion,
  signal?: AbortSignal,
) => walkFileForms(walkFile(walksUrl), region, signal)
