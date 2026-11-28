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
  stateKey,
  structuralForms,
} from '@gmod/gfa-tabix'

import { formDeltas } from './pangenomeMarks.ts'
import { EXCLUDED_SAMPLES } from './pangenomeSvStates.ts'
import { walkFile } from './pangenomeWalkCut.ts'

import type { ChangeMark, FormMark } from './pangenomeMarks.ts'
import type { ParsedRegion } from './pangenomeRegion.ts'
import type {
  StructuralForm,
  StructuralFormsResult,
} from './pangenomeSvStates.ts'
import type {
  Departure,
  HaplotypeDepartures,
  Mark,
  SiteMark,
  StructuralForms,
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
function pageMark(m: SiteMark, site: number): ChangeMark {
  const [start, end] =
    m.kind === 'duplication' && m.copied ? m.copied : [m.refStart, m.refEnd]
  return { ...m, site, start, end }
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
// GRCh38's structure.
export function unmarkedChanges(
  haplotypes: HaplotypeDepartures[],
  floorBp: number,
  window: { start: number; end: number },
) {
  const sideBp = Math.max(floorBp, UNMARKED_SIDE_BP)
  return new Map(
    haplotypes.flatMap(({ haplotype, departures }) => {
      const marks = joinedRuns(departures).flatMap(run =>
        run.refEnd >= window.start &&
        run.refStart <= window.end &&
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

// A haplotype's own bp of the reference and of its own at a site, as
// gfa-tabix finds them: at a site up to 1 kb wide every departure there that
// changes something, summed; at a wider one its one joined run there with a
// side of the floor, undefined where it has none or several
function sidesAt(
  own: Departure[],
  site: { refStart: number; refEnd: number },
  floorBp: number,
) {
  const at = (d: { refStart: number; refEnd: number }) =>
    d.refEnd >= site.refStart && d.refStart <= site.refEnd
  const runs = joinedRuns(own).filter(
    r =>
      at(r) &&
      r.parts.some(d => Math.max(d.refEnd - d.refStart, d.altLength) >= floorBp),
  )
  return site.refEnd - site.refStart <= SUMMED_SITE_BP
    ? sidesOf(
        own.filter(
          d =>
            at(d) &&
            (d.altLength !== d.refEnd - d.refStart ||
              d.invertedBp > 0 ||
              d.repeatedBp > 0),
        ),
      )
    : runs.length === 1
      ? sidesOf(runs[0]!.parts)
      : undefined
}

const SIDE_SLACK = 0.1
const SIDE_SLACK_BP = 50

const sidesAgree = (
  own: { refLength: number; altLength: number } | undefined,
  m: Mark,
) =>
  own === undefined ||
  (
    [
      [own.refLength, m.refLength],
      [own.altLength, m.altLength],
    ] as const
  ).every(
    ([x, y]) =>
      Math.abs(x - y) <= Math.max(SIDE_SLACK_BP, SIDE_SLACK * Math.max(x, y)),
  )

// `unmarked` gives each haplotype's departures gfa-tabix marks as nothing
// (unmarkedChanges): a form's members that make them alike are a form of
// their own, each change on the first site it lies within 50 bp of, or on a
// site of its own. `departures`, where given, are each member's own: one
// whose sides at a site its form states one change at differ from that
// change's by more than a tenth and 50 bp is a form of its own. A form of
// fewer than minCarriers is no row, so a row holds only haplotypes with
// exactly its changes: HBA's −α3.7 row leaves out the one haplotype that
// also replaces 1,241 bp with 782, and its 3.81 kb insertion the one whose
// insertion is 4.27 kb.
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
  const siteOf = (m: Mark) => {
    const at = spans.findIndex(
      s =>
        s.start <= m.refEnd + STRUCTURAL_BP &&
        m.refStart <= s.end + STRUCTURAL_BP,
    )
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
    const marks = [
      ...f.marks.map(m => pageMark(m, index.get(m.site)!)),
      ...stateMarks,
    ]
    const told = f.marks.filter(
      m => f.marks.filter(o => o.site === m.site).length === 1,
    )
    const offSize = (member: string) =>
      told.some(m => {
        const own = departures.get(member)
        const site = result.sites[m.site]
        return own !== undefined && site !== undefined
          ? !sidesAgree(sidesAt(own, site, result.floorBp), m)
          : false
      })
    const split = new Map<string, { members: string[]; made: ChangeMark[] }>()
    for (const member of f.members) {
      const made = unmarkedOf(member)
      const key = [
        ...made.map(m => `${m.site}:${m.state}`),
        ...(offSize(member) ? [`size of ${member}`] : []),
      ].join(' ')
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
      ...(kept.length > 0 ? [pageForm(kept, f.key, marks, stateMarks)] : []),
      ...apart.map(([key, { members, made }]) =>
        pageForm(
          members,
          `${f.key}|${key}`,
          [...marks, ...made].toSorted(byStart),
          stateMarks,
        ),
      ),
    ]
  })
  return {
    sites: result.sites.filter(s => !s.edge).length,
    informative: result.informative.length,
    informativeSites: spans,
    forms: forms.toSorted(
      (a, b) =>
        Number(a.other ?? false) - Number(b.other ?? false) ||
        b.members.length - a.members.length,
    ),
    unplaced: result.unplaced,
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

// A window's forms as the page reads them off its haplotypes' departures
export function formsOfWalks(
  haplotypes: HaplotypeDepartures[],
  window: { start: number; end: number },
) {
  const result = structuralForms(haplotypes, {
    window,
    exclude: EXCLUDED_SAMPLES,
  })
  return walkFormsResult(
    result,
    unmarkedChanges(haplotypes, result.floorBp, window),
    new Map(haplotypes.map(h => [h.haplotype, h.departures])),
  )
}

export async function readWalkForms(
  walksUrl: string,
  region: ParsedRegion,
  signal?: AbortSignal,
) {
  const walks = walkFile(walksUrl)
  const haplotypes = await walks
    .getFormsForRange(region.chrom, region.start, region.end, { signal })
    .catch(async (e: unknown) => {
      if (e instanceof MissingSequenceError) {
        const header = await walks.getHeader({ signal })
        return header.haplotypes.map(haplotype => ({
          haplotype,
          covered: [],
          departures: [],
        }))
      } else {
        throw walkFormsError(e)
      }
    })
  return formsOfWalks(haplotypes, { start: region.start, end: region.end })
}
