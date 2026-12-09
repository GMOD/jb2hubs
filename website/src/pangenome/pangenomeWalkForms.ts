// A window's structural forms read off the graph's walk file (`gfa-to-tabix
// --walks`) by @gmod/gfa-tabix, in the sidecar reader's result with
// gfa-tabix's own marks, so the panel, headline and map read either.

import {
  DepartureReadError,
  MissingSequenceError,
  NO_CALL_STATE,
  OTHER_STATE,
  RARER_STATE,
  REFERENCE_STATE,
  RegionTooLargeError,
  STRUCTURAL_BP,
  changeKind,
  formStateAt,
  stateKey,
  structuralForms,
} from '@gmod/gfa-tabix'

import { formDeltas } from './pangenomeMarks.ts'
import {
  inversionName,
  placedKey,
  sidedName,
  writtenSize,
} from './pangenomePanels.ts'
import { EXCLUDED_SAMPLES } from './pangenomeSvStates.ts'
import { walkFile } from './pangenomeWalkCut.ts'
import { MAX_DETAIL_WINDOW_BP } from './pangenomeWindow.ts'

import type { ChangeMark, FormMark } from './pangenomeMarks.ts'
import type { ParsedRegion } from './pangenomeRegion.ts'
import type {
  LeftOut,
  StructuralForm,
  StructuralFormsResult,
} from './pangenomeSvStates.ts'
import type {
  Departure,
  HaplotypeDepartures,
  Mark,
  SiteMark,
  StructuralForms,
  WalkFile,
} from '@gmod/gfa-tabix'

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

// A walk mark as the page numbers its site, placed over the stretch a
// duplication copies.
function pageMark(
  m: SiteMark,
  site: number,
  spread?: ChangeMark['spread'],
): ChangeMark {
  const [start, end] =
    m.kind === 'duplication' && m.copied ? m.copied : [m.refStart, m.refEnd]
  return { ...m, site, start, end, ...(spread ? { spread } : {}) }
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

// What a departure does, in gfa-tabix's kinds
const departureMark = (d: Departure): Mark => {
  const refLength = d.refEnd - d.refStart
  const delta = d.altLength - refLength
  return {
    kind:
      d.repeatedBp >= STRUCTURAL_BP && delta > 0
        ? 'duplication'
        : changeKind(refLength, d.altLength),
    refStart: d.refStart,
    refEnd: d.refEnd,
    refLength,
    altLength: d.altLength,
    delta,
  }
}

// Each haplotype's departures that gfa-tabix marks as nothing: it joins
// departures under 50 bp apart into one change and marks it only where the
// net length reaches its floor, so a stretch skipped and as much of the
// haplotype's own run just past it state nothing. Each such departure with a
// side of the floor or 1 kb, whichever is more, is stated as the walk makes
// it, unless the change turns the reference. At GSTM1, 82 haplotypes skip
// GRCh38's 18.4 kb and run 18.4 kb of their own 20 bp on, and read as
// GRCh38's structure. A run past a window edge states nothing, as in
// gfa-tabix: what the haplotype does beyond the edge is unread.
export function unmarkedChanges(
  haplotypes: HaplotypeDepartures[],
  floorBp: number,
  window: { start: number; end: number },
) {
  const sideBp = Math.max(floorBp, UNMARKED_SIDE_BP)
  return new Map(
    haplotypes.flatMap(({ haplotype, departures }) => {
      const marks = joinedRuns(departures).flatMap(run =>
        run.refStart >= window.start &&
        run.refEnd <= window.end &&
        Math.abs(run.delta) < floorBp &&
        run.invertedBp < floorBp
          ? run.parts
              .filter(
                d => Math.max(d.refEnd - d.refStart, d.altLength) >= sideBp,
              )
              .map(departureMark)
          : [],
      )
      return marks.length > 0 ? [[haplotype, marks] as const] : []
    }),
  )
}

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
  among: (f: StructuralForm) => boolean = isReference,
) {
  const reference = new Set(forms.filter(among).flatMap(f => f.members))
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

// The sites a form's marks or states name, in reference order, numbered as
// the page numbers informative sites
function pageSites(result: StructuralForms) {
  const named = new Set(result.informative)
  for (const f of result.forms) {
    for (const m of f.marks) {
      named.add(m.site)
    }
  }
  return [...named].toSorted(
    (a, b) => result.sites[a]!.refStart - result.sites[b]!.refStart,
  )
}

const pageForm = (
  members: string[],
  key: string,
  marks: FormMark[],
  stateMarks: FormMark[],
) => ({
  members,
  key,
  deltas: formDeltas(marks),
  inversions: marks.filter(m => m.kind === 'inversion').length,
  uncalled: stateMarks.filter(m => m.kind === 'uncalled').length,
  rarer: stateMarks.filter(m => m.kind === 'rarer').length,
  bypassed: 0,
  marks,
})

const byStart = (a: FormMark, b: FormMark) => a.start - b.start

const SUMMED_SITE_BP = 1000

const sidesOf = (parts: Departure[]) => ({
  refLength: parts.reduce((n, d) => n + d.refEnd - d.refStart, 0),
  altLength: parts.reduce((n, d) => n + d.altLength, 0),
})

const meets = (
  d: { refStart: number; refEnd: number },
  at: { refStart: number; refEnd: number },
  slack = 0,
) => d.refEnd >= at.refStart - slack && d.refStart <= at.refEnd + slack

// A haplotype's own bp of the reference and of its own for a change at a
// site, as gfa-tabix finds them: at a site up to 1 kb wide every departure
// there that changes something, summed; at a wider one its one joined run
// with a side of the floor at the change's place, undefined where it has
// none or several
function sidesAt(
  own: Departure[],
  site: { refStart: number; refEnd: number },
  m: { refStart: number; refEnd: number },
  floorBp: number,
) {
  const runs = joinedRuns(own).filter(
    r =>
      meets(r, m, STRUCTURAL_BP) &&
      r.parts.some(
        d => Math.max(d.refEnd - d.refStart, d.altLength) >= floorBp,
      ),
  )
  return site.refEnd - site.refStart <= SUMMED_SITE_BP
    ? sidesOf(
        own.filter(
          d =>
            meets(d, site) &&
            (d.altLength !== d.refEnd - d.refStart ||
              d.invertedBp > 0 ||
              d.repeatedBp > 0),
        ),
      )
    : runs.length === 1
      ? sidesOf(runs[0]!.parts)
      : undefined
}

interface Sides {
  refLength: number
  altLength: number
}

const SIDED_KINDS = new Set<string>([
  'deletion',
  'insertion',
  'replacement',
  'duplication',
])

const SIDE_SLACK_BP = 50
const SIDE_SLACK = 0.1

const sidesNear = (own: Sides, m: Sides) =>
  (
    [
      [own.refLength, m.refLength],
      [own.altLength, m.altLength],
    ] as const
  ).every(
    ([a, b]) =>
      Math.abs(a - b) <= Math.max(SIDE_SLACK_BP, SIDE_SLACK * Math.max(a, b)),
  )

// The least and most of each side over some haplotypes' own changes
const spreadOf = (sides: Sides[]): ChangeMark['spread'] =>
  sides.length > 0
    ? {
        refLength: [
          sides.reduce((n, x) => Math.min(n, x.refLength), Infinity),
          sides.reduce((n, x) => Math.max(n, x.refLength), 0),
        ],
        altLength: [
          sides.reduce((n, x) => Math.min(n, x.altLength), Infinity),
          sides.reduce((n, x) => Math.max(n, x.altLength), 0),
        ],
      }
    : undefined

// `unmarked` gives each haplotype's departures gfa-tabix marks as nothing
// (unmarkedChanges): a form's members that make them alike are a form of
// their own, each change on the first site it lies within 50 bp of, or on a
// site of its own, however few: a form of fewer than minCarriers is no row,
// so a row holds only haplotypes with exactly its changes, and HBA's −α3.7
// row leaves out the one haplotype that also replaces 1,241 bp with 782.
// `departures`, where given, are each member's own, and each change a form
// states alone at its site carries the least and most its members' own sides
// are there (`spread`), which the page names it by: HBA's 3.81 kb insertion
// holds one of 4.27 kb and reads "3.81–4.27 kb insertion".
export function walkFormsResult(
  result: StructuralForms,
  unmarked: ReadonlyMap<string, Mark[]> = new Map(),
  departures: ReadonlyMap<string, Departure[]> = new Map(),
): StructuralFormsResult {
  const order = pageSites(result)
  const index = new Map(order.map((s, i) => [s, i]))
  const spans = order.map(s => {
    const site = result.sites[s]!
    return { start: site.refStart, end: site.refEnd, aligned: site.covered }
  })
  const siteAt = (m: Mark) =>
    spans.findIndex(
      s =>
        s.start <= m.refEnd + STRUCTURAL_BP &&
        m.refStart <= s.end + STRUCTURAL_BP,
    )
  const siteOf = (m: Mark) => {
    const at = siteAt(m)
    if (at < 0) {
      spans.push({ start: m.refStart, end: m.refEnd, aligned: 0 })
    }
    return at < 0 ? spans.length - 1 : at
  }
  const unmarkedOf = (member: string) =>
    (unmarked.get(member) ?? []).map(m => ({
      ...m,
      site: siteOf(m),
      state: stateKey(m),
      start: m.refStart,
      end: m.refEnd,
    }))
  const forms = result.forms.flatMap((f): StructuralForm[] => {
    if (f.key === OTHER_STATE) {
      return [
        {
          members: f.members,
          key: f.key,
          deltas: [],
          inversions: 0,
          uncalled: 0,
          rarer: 0,
          bypassed: 0,
          marks: [],
          other: true as const,
        },
      ]
    }
    const stateMarks = result.informative.flatMap((s, k): FormMark[] => {
      const state = f.states[k]
      const site = result.sites[s]!
      const common = {
        site: index.get(s)!,
        start: site.refStart,
        end: site.refEnd,
      }
      return state === NO_CALL_STATE
        ? [{ ...common, kind: 'uncalled' }]
        : state === RARER_STATE
          ? [{ ...common, kind: 'rarer' }]
          : []
    })
    const marksOf = (members: string[]) => [
      ...f.marks.map(m => {
        const site = result.sites[m.site]
        const alone = f.marks.filter(o => o.site === m.site).length === 1
        const sides = members.map(h => {
          const own = departures.get(h)
          return own &&
            site &&
            (alone || site.refEnd - site.refStart > SUMMED_SITE_BP)
            ? sidesAt(own, site, m, result.floorBp)
            : undefined
        })
        return pageMark(
          m,
          index.get(m.site)!,
          sides.every(x => x !== undefined) ? spreadOf(sides) : undefined,
        )
      }),
      ...stateMarks,
    ]
    const split = new Map<string, { members: string[]; made: ChangeMark[] }>()
    for (const member of f.members) {
      const made = unmarkedOf(member)
      const key = made.map(m => `${m.site}:${m.state}`).join(' ')
      const group = split.get(key)
      if (group) {
        group.members.push(member)
      } else {
        split.set(key, { members: [member], made })
      }
    }
    const apart = [...split].filter(([key]) => key)
    const moved = new Set(apart.flatMap(([, { members }]) => members))
    const kept = f.members.filter(m => !moved.has(m))
    return [
      ...(kept.length > 0
        ? [pageForm(kept, f.key, marksOf(kept), stateMarks)]
        : []),
      ...apart.map(([key, { members, made }]) =>
        pageForm(
          members,
          `${f.key}|${key}`,
          [
            ...marksOf(members),
            ...made.map((m, i) => ({
              ...m,
              spread: spreadOf(
                members.flatMap(h => {
                  const own = unmarkedOf(h)[i]
                  return own ? [own] : []
                }),
              ),
            })),
          ].toSorted(byStart),
          stateMarks,
        ),
      ),
    ]
  })
  const carriers = new Map<string, Set<string>>()
  const carry = (m: FormMark, haplotypes: readonly string[]) => {
    const held = carriers.get(placedKey(m)) ?? new Set<string>()
    for (const h of haplotypes) {
      held.add(h)
    }
    carriers.set(placedKey(m), held)
  }
  const placed = new Set(result.forms.flatMap(f => f.members))
  const makes = (h: string, m: SiteMark) => {
    const own = departures.get(h)
    const site = result.sites[m.site]
    const sides =
      own && site ? sidesAt(own, site, m, result.floorBp) : undefined
    return sides !== undefined && sidesNear(sides, m)
  }
  for (const f of result.forms.filter(form => form.key !== OTHER_STATE)) {
    for (const m of f.marks) {
      const state = formStateAt(result, f, m.site)
      carry(
        pageMark(m, index.get(m.site)!),
        SIDED_KINDS.has(m.kind) && departures.size > 0
          ? [...placed].filter(h => makes(h, m))
          : (result.sites[m.site]?.states.find(s => s.key === state)
              ?.carriers ?? f.members),
      )
    }
  }
  for (const [member, made] of unmarked) {
    for (const m of placed.has(member) ? made : []) {
      const site = siteAt(m)
      if (site >= 0) {
        carry(
          { ...m, site, state: stateKey(m), start: m.refStart, end: m.refEnd },
          [member],
        )
      }
    }
  }
  return {
    stateCarriers: Object.fromEntries(
      [...carriers].map(([key, held]) => [key, [...held]]),
    ),
    sites: result.sites.filter(s => !s.edge).length,
    informative: result.informative.length,
    informativeSites: spans,
    forms: forms.toSorted(
      (a, b) =>
        Number(a.other ?? false) - Number(b.other ?? false) ||
        b.members.length - a.members.length,
    ),
    unplaced: result.unplaced,
    pastEdge: result.pastEdge,
    rareCarriers: result.rareCarriers,
    nonReferenceMajority: result.sites.filter(
      s =>
        !s.edge &&
        s.states.length > 0 &&
        s.states.reduce((a, b) =>
          b.carriers.length > a.carriers.length ? b : a,
        ).key !== REFERENCE_STATE,
    ).length,
    minCarriers: result.minCarriers,
  }
}

// Rows as written: a row is the haplotypes whose own changes read alike,
// each written as the page writes one change, at its place, to this many
// figures; 0 groups forms as gfa-tabix and the panel do
export const ROWS_WRITTEN_FIGURES: 0 | 2 | 3 = 2

interface OwnChange {
  refStart: number
  refEnd: number
  refLength: number
  altLength: number
  inverted: boolean
  past: boolean
}

const PAST_WORDS = 'change running past this window'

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

const writtenWords = (c: OwnChange, figures: 2 | 3) => {
  const size = (bp: number) => writtenSize(bp, figures)
  return c.past
    ? PAST_WORDS
    : c.inverted
      ? inversionName(c.refEnd - c.refStart, size)
      : sidedName(c.refLength, c.altLength, size)
}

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

// Each placed haplotype's list: its own changes, each written as the page
// writes one, at the place it lies in, and "not aligned" at each place its
// walk does not cover; a form is the haplotypes whose lists are identical. A
// mark is drawn where most of its haplotypes make it, and its spread is the
// least and most of their own sides
export function writtenForms(
  haplotypes: HaplotypeDepartures[],
  placed: ReadonlySet<string>,
  floorBp: number,
  window: Span,
  figures: 2 | 3,
): StructuralFormsResult {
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
            .map(c => ({ site, words: writtenWords(c, figures), change: c }))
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
  const forms = [...byKey].map(([key, members]) => {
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
  return {
    sites: places.length,
    informative: places.length,
    informativeSites: places.map((p, site) => ({
      ...p,
      aligned: lists.filter(
        l => !l.items.some(i => i.site === site && i.change === undefined),
      ).length,
    })),
    forms: forms.toSorted((a, b) => b.members.length - a.members.length),
    unplaced: [],
    pastEdge: [],
    rareCarriers: [],
    nonReferenceMajority: 0,
    minCarriers: 0,
    written: true,
  }
}

// A window's forms as the page reads them off its haplotypes' departures
export function formsOfWalks(
  haplotypes: HaplotypeDepartures[],
  window: { start: number; end: number },
  figures = ROWS_WRITTEN_FIGURES,
) {
  const result = structuralForms(haplotypes, {
    window,
    exclude: EXCLUDED_SAMPLES,
  })
  const walked = walkFormsResult(
    result,
    unmarkedChanges(haplotypes, result.floorBp, window),
    new Map(haplotypes.map(h => [h.haplotype, h.departures])),
  )
  const { stateCarriers: _carriers, ...uncarried } = walked
  const forms =
    figures === 0
      ? walked
      : {
          ...uncarried,
          ...writtenForms(
            haplotypes,
            new Set(result.forms.flatMap(f => f.members)),
            result.floorBp,
            window,
            figures,
          ),
          unplaced: walked.unplaced,
          pastEdge: walked.pastEdge,
          minCarriers: walked.minCarriers,
        }
  return {
    ...forms,
    floorBp: result.floorBp,
    leftOut: referenceLeftOut(haplotypes, forms.forms, result.floorBp, window),
    otherLeftOut: referenceLeftOut(
      haplotypes,
      forms.forms,
      result.floorBp,
      window,
      f => f.other === true,
    ),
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
