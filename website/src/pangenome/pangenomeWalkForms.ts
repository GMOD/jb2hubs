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

const LOPSIDED_SIDE_BP = 50
const LOPSIDED_RATIO = 0.05

// A replacement with one side under 50 bp and a twentieth of the other is an
// insertion or a deletion to the page, as it was to graph-walks until 9.0.0,
// which names it by both sides: PGA's commonest row split in two, one of them
// "1 bp → 18.7 kb", and GSTT1's deletion read "37.2 kb → 6 bp".
const pageKind = (m: SiteMark) => {
  const least = Math.min(m.refLength, m.altLength)
  const most = Math.max(m.refLength, m.altLength)
  return m.kind === 'replacement' &&
    least < LOPSIDED_SIDE_BP &&
    least < LOPSIDED_RATIO * most
    ? m.delta > 0
      ? 'insertion'
      : 'deletion'
    : m.kind
}

// A walk mark as the page numbers its site, placed over the stretch a
// duplication copies.
function pageMark(m: SiteMark, site: number): ChangeMark {
  const [start, end] =
    m.kind === 'duplication' && m.copied ? m.copied : [m.refStart, m.refEnd]
  const kind = pageKind(m)
  // a mark the page renames takes its new kind's state, so the insertion that
  // replaces 1 bp at a site is one change with the one that replaces none
  return {
    ...m,
    kind,
    state: kind === m.kind ? m.state : stateKey({ ...m, kind }),
    site,
    start,
    end,
  }
}

const SHIFT_MIN_BP = 1000
const SHIFT_TOLERANCE = 0.1

// A deletion of 1 kb or more and an insertion or duplication within 10% of
// its size, no further from it than twice that size, are the reference's
// length with the sequence placed elsewhere: at AMY1, 191 haplotypes pair a
// 94,204 bp deletion with a 94,142 bp insertion 18 kb away. graph-walks paired
// them until 9.0.0, by this rule, and the map's "realigned" rows are these.
export function pairWalkShifts(marks: ChangeMark[]) {
  const used = new Set<ChangeMark>()
  const deletions = marks
    .filter(m => m.kind === 'deletion' && -m.delta >= SHIFT_MIN_BP)
    .toSorted((a, b) => a.delta - b.delta)
  const shifts = deletions.flatMap((d): ChangeMark[] => {
    const size = -d.delta
    const gain = marks.find(
      m =>
        !used.has(m) &&
        (m.kind === 'insertion' || m.kind === 'duplication') &&
        Math.abs(m.delta - size) <= SHIFT_TOLERANCE * Math.max(m.delta, size) &&
        Math.max(m.refStart - d.refEnd, d.refStart - m.refEnd) <= 2 * size,
    )
    if (gain) {
      used.add(gain)
      used.add(d)
    }
    const refStart = gain ? Math.min(d.refStart, gain.refStart) : 0
    const refEnd = gain ? Math.max(d.refEnd, gain.refEnd) : 0
    const delta = gain ? d.delta + gain.delta : 0
    return gain
      ? [
          {
            kind: 'shift',
            site: d.site,
            state: `s${d.state ?? ''}`,
            start: refStart,
            end: refEnd,
            refStart,
            refEnd,
            refLength: refEnd - refStart,
            altLength: refEnd - refStart + delta,
            delta,
            shiftedBp: size,
          },
        ]
      : []
  })
  return [...marks.filter(m => !used.has(m)), ...shifts]
}

interface Joined {
  refStart: number
  refEnd: number
  refLength: number
  altLength: number
  invertedBp: number
}

// A haplotype's departures as gfa-tabix joins those that can make a mark:
// each that changes the reference's length, turns it or walks it again, with
// a side of 50 bp or more, joined to the one before it where it starts under
// 50 bp past that one's end, their sides summed
function joinedDepartures(departures: Departure[]) {
  const joined: Joined[] = []
  for (const d of departures) {
    const refLength = d.refEnd - d.refStart
    const last = joined.at(-1)
    if (
      (d.altLength !== refLength || d.invertedBp > 0 || d.repeatedBp > 0) &&
      (refLength >= STRUCTURAL_BP || d.altLength >= STRUCTURAL_BP)
    ) {
      if (last && d.refStart - last.refEnd < STRUCTURAL_BP) {
        last.refEnd = Math.max(last.refEnd, d.refEnd)
        last.refLength += refLength
        last.altLength += d.altLength
        last.invertedBp += d.invertedBp
      } else {
        joined.push({
          refStart: d.refStart,
          refEnd: d.refEnd,
          refLength,
          altLength: d.altLength,
          invertedBp: d.invertedBp,
        })
      }
    }
  }
  return joined
}

// Each haplotype's shifts that gfa-tabix marks as nothing, since joined they
// change the length by less than its floor: SHIFT_MIN_BP or more of the
// reference left out for its own sequence within SHIFT_TOLERANCE of that
// size, not turned. At GSTM1, 82 haplotypes skip GRCh38's 18.4 kb and run
// 18.4 kb of their own 20 bp on, and read as GRCh38's structure.
export function unmarkedShifts(
  haplotypes: HaplotypeDepartures[],
  floorBp: number,
  window: { start: number; end: number },
) {
  return new Map(
    haplotypes.flatMap(({ haplotype, departures }) => {
      const shifts = joinedDepartures(departures).flatMap((j): Mark[] => {
        const delta = j.altLength - j.refLength
        return j.refEnd >= window.start &&
          j.refStart <= window.end &&
          j.refLength >= SHIFT_MIN_BP &&
          Math.abs(delta) < floorBp &&
          Math.abs(delta) <=
            SHIFT_TOLERANCE * Math.max(j.refLength, j.altLength) &&
          j.invertedBp < floorBp
          ? [
              {
                kind: 'replacement',
                refStart: j.refStart,
                refEnd: j.refEnd,
                refLength: j.refLength,
                altLength: j.altLength,
                delta,
              },
            ]
          : []
      })
      return shifts.length > 0 ? [[haplotype, shifts] as const] : []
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
  onlyShifts:
    stateMarks.length === 0 &&
    marks.length > 0 &&
    marks.every(m => m.kind === 'shift'),
})

const byStart = (a: FormMark, b: FormMark) => a.start - b.start

// `unmarked` gives each haplotype's shifts gfa-tabix marks as nothing
// (unmarkedShifts): a form's members that carry them are a form of their own,
// each shift on the first site it overlaps, or on a site of its own
export function walkFormsResult(
  result: StructuralForms,
  unmarked: ReadonlyMap<string, Mark[]> = new Map(),
): StructuralFormsResult {
  const order = pageSites(result)
  const index = new Map(order.map((s, i) => [s, i]))
  const spans = order.map(s => {
    const site = result.sites[s]!
    return { start: site.refStart, end: site.refEnd, aligned: site.covered }
  })
  const siteOf = (m: Mark) => {
    const at = spans.findIndex(s => s.start <= m.refEnd && m.refStart <= s.end)
    if (at < 0) {
      spans.push({ start: m.refStart, end: m.refEnd, aligned: 0 })
    }
    return at < 0 ? spans.length - 1 : at
  }
  const shiftsOf = (member: string) =>
    (unmarked.get(member) ?? []).map((m): ChangeMark => ({
      ...m,
      kind: 'shift',
      site: siteOf(m),
      state: `s${stateKey({ ...m, kind: 'deletion', delta: -m.refLength })}`,
      start: m.refStart,
      end: m.refEnd,
      shiftedBp: m.refLength,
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
      ...pairWalkShifts(f.marks.map(m => pageMark(m, index.get(m.site)!))),
      ...stateMarks,
    ]
    const split = new Map<string, { members: string[]; shifts: ChangeMark[] }>()
    for (const member of f.members) {
      const shifts = shiftsOf(member)
      const key = shifts.map(m => `${m.site}:${m.state}`).join(' ')
      const group = split.get(key)
      if (group) {
        group.members.push(member)
      } else {
        split.set(key, { members: [member], shifts })
      }
    }
    return [...split].map(([key, { members, shifts }]) =>
      pageForm(
        members,
        key ? `${f.key}|${key}` : f.key,
        [...marks, ...shifts].toSorted(byStart),
        stateMarks,
      ),
    )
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
    unmarkedShifts(haplotypes, result.floorBp, window),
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
