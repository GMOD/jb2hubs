// The structural states of a callset, and the forms a window of them groups the
// haplotypes into. `build*SvStates.sh` writes one row per structural record
// (chrom, start, end, id, what each state means, one character per haplotype)
// to a tabix-indexed sidecar, so a window of any size is one small ranged read.
//
// An allele within 50 bp of the reference's length is the reference's state,
// its sequence not compared, which folds a poly-A tract's 46 lengths into one
// and took RHD from 29 forms to 3 (2026-09-17).

import { formDeltas, sizedChange } from './pangenomeMarks.ts'

import type { FormMark } from './pangenomeMarks.ts'

// 1% of the haplotypes, and at least one: the smallest group worth its own
// lane. HPRC's 462 give 5; cattle's 11 assemblies give 1, since yak, bison and
// gaur each stand alone.
export const minCarriersFor = (haplotypes: number) =>
  Math.max(1, Math.round(haplotypes / 100))

export const HPRC_MIN_CARRIERS = minCarriersFor(462)

// CHM13 is in HPRC's callset as a haploid column and in its graph as a walk,
// a second reference, not a haplotype anyone compares against the rest.
export const EXCLUDED_SAMPLES = ['CHM13']

// Under this, an allele is the reference's state.
export const STRUCTURAL_BP = 50

// `0` is the reference's structure, `.` not placed, `v` an inversion.
export const REFERENCE_STATE = '0'
export const MISSING_STATE = '.'
export const INVERTED_STATE = 'v'

// What a sidecar knows of a state: its record's REF length exactly and its
// size change to two figures, not its sequence. A gain at a REF of 0 bp is an
// insertion; anything else only makes the site shorter or longer, since what a
// loss keeps and what a gain replaces are unknown.
type ChangeKind = 'insertion' | 'net'

export const changeKind = (refLength: number, delta: number): ChangeKind =>
  delta > 0 && refLength === 0 ? 'insertion' : 'net'

export interface SvStateRow {
  chrom: string
  start: number
  end: number
  id: string
  // symbol to size change, `1:-1700,2:+65000`, or `.`
  states: string
  // one character per haplotype, in the sidecar's haplotype order
  genotypes: string
  // set where the row merges several records, whose spans are not one REF
  kinds?: ReadonlyMap<string, ChangeKind>
}

export function parseSvStateRow(line: string): SvStateRow {
  const [chrom, start, end, id, states, genotypes] = line.split('\t')
  return {
    chrom: chrom!,
    start: Number(start),
    end: Number(end),
    id: id!,
    states: states!,
    genotypes: genotypes!,
  }
}

// The snarl a record belongs to, from its first graph id: vcfwave splits one
// bubble into records `>163282936>163284855_1`, `_2`, …, anchoring one event at
// several bases. Undefined for an id that names no snarl.
function snarlOf(id: string) {
  return id
    .split(';')
    .find(i => /^[<>]/.test(i))
    ?.replace(/_\d+$/, '')
}

// One record per size change per stretch of a snarl. C4's extra 26 kb module is
// anchored at a dozen bases, and each anchor's carriers would otherwise be a
// form of their own. Only records within the change's own size (1 kb at least)
// of each other merge: CFHR's +330 bp at one base and at another 21 kb away
// are two places, and one span over both would draw a placed change as net.
//
// A haplotype carries the merged change if it carries it at any of the
// records, else the reference's structure unless none of them calls it. Two copies of one change read as
// one. A record with an inversion or with no size change is left alone.
export function mergeSplitEvents(rows: SvStateRow[]) {
  const bySnarl = new Map<string, SvStateRow[]>()
  const merged: SvStateRow[] = []
  for (const row of rows) {
    const snarl = snarlOf(row.id)
    if (
      snarl &&
      stateDeltas(row.states).size > 0 &&
      !row.states.includes(`${INVERTED_STATE}:`)
    ) {
      bySnarl.set(snarl, [...(bySnarl.get(snarl) ?? []), row])
    } else {
      merged.push(row)
    }
  }
  for (const [snarl, group] of bySnarl) {
    if (group.length === 1) {
      merged.push(group[0]!)
      continue
    }
    const deltas = group.map(r => stateDeltas(r.states))
    const sizes = [...new Set(deltas.flatMap(d => [...d.values()]))]
    for (const size of sizes) {
      const reach = Math.max(Math.abs(size), 1000)
      const clusters: SvStateRow[][] = []
      for (const row of group.filter((_, j) =>
        [...deltas[j]!.values()].includes(size),
      )) {
        const last = clusters.at(-1)
        if (last && row.start - Math.max(...last.map(r => r.end)) <= reach) {
          last.push(row)
        } else {
          clusters.push([row])
        }
      }
      for (const cluster of clusters) {
        const inCluster = new Set(cluster)
        let genotypes = ''
        for (let i = 0; i < group[0]!.genotypes.length; i++) {
          const states = group.map(r => r.genotypes[i]!)
          genotypes += states.some(
            (s, j) => inCluster.has(group[j]!) && deltas[j]!.get(s) === size,
          )
            ? '1'
            : states.every(s => s === MISSING_STATE)
              ? MISSING_STATE
              : REFERENCE_STATE
        }
        const inserts = cluster.every(
          r => changeKind(r.end - r.start, size) === 'insertion',
        )
        merged.push({
          chrom: cluster[0]!.chrom,
          start: Math.min(...cluster.map(r => r.start)),
          end: Math.max(...cluster.map(r => r.end)),
          id: snarl,
          states: `1:${size}`,
          genotypes,
          kinds: new Map([['1', inserts ? 'insertion' : 'net']]),
        })
      }
    }
  }
  return merged.toSorted((a, b) => a.start - b.start || a.end - b.end)
}

function siteMark(
  state: string,
  site: number,
  {
    start,
    end,
    deltas,
    kinds,
  }: {
    start: number
    end: number
    deltas: ReadonlyMap<string, number>
    kinds: ReadonlyMap<string, ChangeKind>
  },
): FormMark | undefined {
  const at = { site, start, end }
  const delta = deltas.get(state)
  const kind = delta === undefined ? undefined : kinds.get(state)
  return state === INVERTED_STATE
    ? sizedChange('inversion', at, 0)
    : state === MISSING_STATE
      ? { ...at, kind: 'uncalled' }
      : delta === undefined || kind === undefined
        ? undefined
        : sizedChange(kind, at, delta)
}

export interface StructuralForm {
  // the haplotypes identical at every informative site in the window
  members: string[]
  // what they carry, one character per informative site
  key: string
  // its size changes, largest first, and how many sites it inverts or has no
  // call at
  deltas: number[]
  inversions: number
  uncalled: number
  // in window order
  marks: FormMark[]
  // the walks' haplotypes no common form fits, which share no structure, so
  // it states nothing
  other?: true
}

// A row's `1:-1700,2:+65000` as symbol to size change.
function stateDeltas(states: string) {
  return new Map(
    states.split(',').flatMap(entry => {
      const [symbol, delta] = entry.split(':')
      return symbol && Number.isFinite(Number(delta))
        ? [[symbol, Number(delta)] as const]
        : []
    }),
  )
}

export interface StructuralFormsResult {
  sites: number
  // sites where a second state reaches minCarriers; the rest say nothing about
  // how these haplotypes differ
  informative: number
  // their spans, and how many haplotypes the graph calls at each
  informativeSites: { start: number; end: number; aligned: number }[]
  // largest first, over the haplotypes with a call at some site
  forms: StructuralForm[]
  // haplotypes with no call at any site: the graph does not carry them through
  // one, so no form holds them
  unplaced: string[]
  // those of `unplaced` with a change running past the window's edge
  pastEdge: string[]
  // the window read, where changes ran past the asked one's edges
  widened?: { start: number; end: number }
  // only stretches with no call run past those edges, and no change does
  widenedByNoCall?: boolean
  // haplotypes carrying a state too rare to define a row of its own
  rareCarriers: string[]
  // sites whose commonest state is not the reference's structure: a deletion
  // most haplotypes carry, or a site most of their paths skip
  nonReferenceMajority: number
  // the fewest carriers a state needs to tell a form apart
  minCarriers: number
  // walks only: the reference row's haplotypes set apart, and those in no
  // row, each with its reason
  floorBp?: number
  leftOut?: LeftOut[]
  otherLeftOut?: LeftOut[]
  // walks only: the window whose haplotypes' own changes, read alike, make
  // each form (pangenomeWalkForms.ts)
  written?: { start: number; end: number }
  // walks only: the haplotypes aligned in the window (pangenomeComplex.ts)
  aligned?: string[]
  // and those of them a gap leaves with no call over the floor or more of it
  gapped?: string[]
}

export interface LeftOut {
  haplotype: string
  why: 'inside' | 'past' | 'partly'
  // where one change inside the window sets it apart and turns nothing, that
  // change's two sides
  change?: { refLength: number; altLength: number }
}

// The forms as if some haplotypes were not in the read, and no form of theirs
export function withoutHaplotypes(
  forms: StructuralFormsResult,
  gone: ReadonlySet<string>,
): StructuralFormsResult {
  const kept = (haplotypes: string[]) => haplotypes.filter(h => !gone.has(h))
  const keptWhy = (leftOut?: LeftOut[]) =>
    leftOut?.filter(l => !gone.has(l.haplotype))
  return gone.size === 0
    ? forms
    : {
        ...forms,
        forms: forms.forms
          .map(f => ({ ...f, members: kept(f.members) }))
          .filter(f => f.members.length > 0),
        unplaced: kept(forms.unplaced),
        pastEdge: kept(forms.pastEdge),
        rareCarriers: kept(forms.rareCarriers),
        leftOut: keptWhy(forms.leftOut),
        otherLeftOut: keptWhy(forms.otherLeftOut),
        aligned: forms.aligned && kept(forms.aligned),
        gapped: forms.gapped && kept(forms.gapped),
      }
}

const ranking = (genotypes: string) => {
  const counts = new Map<string, number>()
  for (const state of genotypes) {
    counts.set(state, (counts.get(state) ?? 0) + 1)
  }
  return { counts, ranked: [...counts].toSorted((a, b) => b[1] - a[1]) }
}

// The forms a window's records group `haplotypes` into.
export function structuralForms(
  records: SvStateRow[],
  haplotypes: string[],
  minCarriers: number,
): StructuralFormsResult {
  const rows = mergeSplitEvents(records)
  const informative: {
    start: number
    end: number
    genotypes: string
    deltas: ReadonlyMap<string, number>
    kinds: ReadonlyMap<string, ChangeKind>
  }[] = []
  const carriesRare = new Set<string>()
  // Counted over the records, so a snarl split into one row per size change
  // still counts once per record.
  const nonReferenceMajority = records.filter(
    r => ranking(r.genotypes).ranked[0]![0] !== REFERENCE_STATE,
  ).length
  for (const row of rows) {
    const { counts, ranked } = ranking(row.genotypes)
    const majorityState = ranked[0]![0]
    // Over every site, not only the informative ones: a deletion one haplotype
    // carries defines no form, and leaving it unsaid reads as a haplotype that
    // matches the reference here.
    for (let i = 0; i < row.genotypes.length; i++) {
      const state = row.genotypes[i]!
      if (
        state !== majorityState &&
        state !== MISSING_STATE &&
        counts.get(state)! < minCarriers
      ) {
        carriesRare.add(haplotypes[i]!)
      }
    }
    // Where most have no call the site says so of them, though it tells no two
    // of them apart: "Same length" over it is not known
    if (
      majorityState === MISSING_STATE ||
      (ranked.length > 1 && ranked[1]![1] >= minCarriers)
    ) {
      const deltas = stateDeltas(row.states)
      informative.push({
        start: row.start,
        end: row.end,
        genotypes: row.genotypes,
        deltas,
        kinds: new Map(
          [...deltas].map(([state, delta]) => [
            state,
            row.kinds?.get(state) ?? changeKind(row.end - row.start, delta),
          ]),
        ),
      })
    }
  }
  const unplaced = new Set(
    haplotypes.filter(
      (_, i) =>
        rows.length > 0 && rows.every(r => r.genotypes[i] === MISSING_STATE),
    ),
  )
  const byKey = new Map<string, string[]>()
  haplotypes.forEach((haplotype, i) => {
    if (unplaced.has(haplotype)) {
      return
    }
    const key = informative.map(site => site.genotypes[i]!).join('')
    byKey.set(key, [...(byKey.get(key) ?? []), haplotype])
  })
  const aligned = informative.map(() => 0)
  for (const [key, members] of byKey) {
    for (let i = 0; i < key.length; i++) {
      if (key[i] !== MISSING_STATE) {
        aligned[i]! += members.length
      }
    }
  }
  return {
    sites: records.length,
    informative: informative.length,
    informativeSites: informative.map(({ start, end }, i) => ({
      start,
      end,
      aligned: aligned[i]!,
    })),
    forms: [...byKey]
      .map(([key, members]) => {
        const states = [...informative.keys()].map(i => key.charAt(i))
        const marks = states.flatMap(
          (state, i) => siteMark(state, i, informative[i]!) ?? [],
        )
        return {
          key,
          members,
          deltas: formDeltas(marks),
          inversions: states.filter(s => s === INVERTED_STATE).length,
          uncalled: states.filter(s => s === MISSING_STATE).length,
          marks,
        }
      })
      .toSorted(
        (a, b) =>
          b.members.length - a.members.length || (a.key < b.key ? -1 : 1),
      ),
    unplaced: [...unplaced],
    pastEdge: [],
    rareCarriers: haplotypes.filter(h => carriesRare.has(h)),
    nonReferenceMajority,
    minCarriers,
  }
}
