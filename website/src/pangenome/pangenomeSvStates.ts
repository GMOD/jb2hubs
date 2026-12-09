// The structural states of a callset, and the forms a window of them groups the
// haplotypes into. `buildHprcSvStates.sh` writes one row per structural record
// (chrom, start, end, id, what each state means, one character per haplotype)
// to a tabix-indexed sidecar, so a window of any size is one small ranged read.
//
// An allele within 50 bp of the reference's length is the reference's
// structure, which folds a poly-A tract's 46 lengths into one and took RHD from
// 29 forms to 3 (2026-09-17). Why a no call is two states, `_` and `.`, is in
// agent-docs/reference/PANGENOME_PORTAL.md.

import { formDeltas, sizeOf, sizedChange } from './pangenomeMarks.ts'

import type { ChangeMark, FormMark } from './pangenomeMarks.ts'

// 1% of the haplotypes, and at least one: the smallest group worth its own
// lane, and the threshold under which a state is folded into its site's
// majority rather than splitting a form off by itself. HPRC's 462 give 5;
// cattle's 11 assemblies give 1, since yak, bison and gaur each stand alone.
export const minCarriersFor = (haplotypes: number) =>
  Math.max(1, Math.round(haplotypes / 100))

export const HPRC_MIN_CARRIERS = minCarriersFor(462)

// CHM13 is in HPRC's callset as a haploid column and in its graph as a walk,
// a second reference, not a haplotype anyone compares against the rest.
export const EXCLUDED_SAMPLES = ['CHM13']

// Under this, an allele is the reference's structure.
export const STRUCTURAL_BP = 50

// `0` is the reference's structure, `.` not placed, `_` on another route
// through a parent that calls the haplotype, `v` an inversion, `~` a state past
// the names, always rare.
export const REFERENCE_STATE = '0'
export const MISSING_STATE = '.'
export const PLACED_STATE = '_'
export const INVERTED_STATE = 'v'
export const OTHER_STATE = '~'

// What a state does to its site's reference bases. The site spans the record's
// REF, so a state whose REF is under the structural floor inserts at a point,
// one leaving under it deletes, and the rest replace the site's bases with
// longer or shorter sequence: LPA's KIV-2 array replaces 30.7 kb with 44 kb to
// 130 kb, and is no insertion.
type ChangeKind = 'insertion' | 'deletion' | 'replacement'

// A state's size change is rounded to two figures, so what a deletion leaves is
// known to within half that rounding: 18,446 bp to 1 bp reads as -18,000 and
// leaves 446.
export function changeKind(refLength: number, delta: number): ChangeKind {
  const slack = 10 ** (Math.floor(Math.log10(Math.abs(delta))) - 1) / 2
  return delta > 0 && refLength < STRUCTURAL_BP
    ? 'insertion'
    : delta < 0 && refLength + delta < STRUCTURAL_BP + slack
      ? 'deletion'
      : 'replacement'
}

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
  // a restored parent, whose sizes are what its children leave unexplained
  restored?: true
}

// Format v3 adds a seventh column, `r` on a restored parent's row; v2 and the
// cattle and Arabidopsis sidecars, which restore nothing, end at the sixth.
export function parseSvStateRow(line: string): SvStateRow {
  const [chrom, start, end, id, states, genotypes, restored] = line.split('\t')
  return {
    chrom: chrom!,
    start: Number(start),
    end: Number(end),
    id: id!,
    states: states!,
    genotypes: genotypes!,
    ...(restored === 'r' ? { restored: true as const } : {}),
  }
}

// A format-v3 row, as `restorePangenomeSvStates.ts` writes it
export const formatSvStateRow = (row: SvStateRow) =>
  [
    row.chrom,
    row.start,
    row.end,
    row.id,
    row.states,
    row.genotypes,
    row.restored ? 'r' : '.',
  ].join('\t')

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
// records, else a rare change if it has one at any, else the reference's
// structure unless none of them calls it. Two copies of one change read as
// one. A record with an inversion or with no size change is left alone.
export function mergeSplitEvents(rows: SvStateRow[]) {
  const bySnarl = new Map<string, SvStateRow[]>()
  const merged: SvStateRow[] = []
  for (const row of rows) {
    const snarl = snarlOf(row.id)
    if (
      snarl &&
      !row.restored &&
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
            : states.includes(OTHER_STATE)
              ? OTHER_STATE
              : states.every(s => s === MISSING_STATE)
                ? MISSING_STATE
                : states.every(s => s === MISSING_STATE || s === PLACED_STATE)
                  ? PLACED_STATE
                  : REFERENCE_STATE
        }
        // GSTM1's 18 kb insertion is pure at each of its five anchors, a
        // kilobase apart, so the merged row inserts too.
        const kinds = new Set(
          cluster.map(r => changeKind(r.end - r.start, size)),
        )
        merged.push({
          chrom: cluster[0]!.chrom,
          start: Math.min(...cluster.map(r => r.start)),
          end: Math.max(...cluster.map(r => r.end)),
          id: snarl,
          states: `1:${size}`,
          genotypes,
          kinds: new Map([
            ['1', kinds.size === 1 ? [...kinds][0]! : 'replacement'],
          ]),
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
    net,
  }: {
    start: number
    end: number
    deltas: ReadonlyMap<string, number>
    kinds: ReadonlyMap<string, ChangeKind>
    net: boolean
  },
): FormMark | undefined {
  const at = { site, start, end }
  const delta = deltas.get(state)
  const kind = delta === undefined ? undefined : kinds.get(state)
  return state === INVERTED_STATE
    ? sizedChange('inversion', at, 0)
    : state === MISSING_STATE
      ? { ...at, kind: 'uncalled' }
      : state === PLACED_STATE
        ? { ...at, kind: 'bypassed' }
        : state === OTHER_STATE
          ? { ...at, kind: 'rarer' }
          : delta === undefined || kind === undefined
            ? undefined
            : kind === 'deletion'
              ? sizedChange('deletion', at, -Math.abs(delta))
              : kind === 'insertion'
                ? sizedChange('insertion', at, Math.abs(delta))
                : sizedChange(net ? 'net' : 'replacement', at, delta)
}

// A pure deletion and a pure insertion of one size, within 10% and 1 kb or more and no
// further apart than twice that size, are the reference's length with the
// sequence aligned elsewhere: 77 GSTM1 haplotypes carry an 18 kb deletion over
// the gene and an 18 kb insertion at its end, and keep the gene. Drawn apart,
// they read as a loss. A net change says nothing about where, so it pairs with
// nothing.
const SHIFT_TOLERANCE = 0.1
const SHIFT_MIN_BP = 1000

export function pairShifts(marks: FormMark[]) {
  const unpaired = [...marks]
  const shifted: ChangeMark[] = []
  const deletions = marks
    .filter(m => m.kind === 'deletion' && sizeOf(m) >= SHIFT_MIN_BP)
    .toSorted((a, b) => sizeOf(b) - sizeOf(a))
  for (const deletion of deletions) {
    const bp = sizeOf(deletion)
    const insertion = unpaired.find(
      m =>
        m.kind === 'insertion' &&
        Math.abs(sizeOf(m) - bp) <= SHIFT_TOLERANCE * Math.max(sizeOf(m), bp) &&
        Math.max(m.start - deletion.end, deletion.start - m.end) <= 2 * bp,
    )
    if (insertion) {
      unpaired.splice(unpaired.indexOf(insertion), 1)
      unpaired.splice(unpaired.indexOf(deletion), 1)
      const at = {
        site: deletion.site,
        start: Math.min(deletion.start, insertion.start),
        end: Math.max(deletion.end, insertion.end),
      }
      shifted.push({ ...sizedChange('shift', at, 0), shiftedBp: bp })
    }
  }
  return [...unpaired, ...shifted].toSorted((a, b) => a.start - b.start)
}

export interface StructuralForm {
  // the haplotypes identical at every informative site in the window
  members: string[]
  // what they carry, one character per informative site
  key: string
  // the size changes left once shifted pairs are taken out, largest first, and
  // how many sites it inverts, has no call at, or carries a rare state at where
  // most haplotypes have no call
  deltas: number[]
  inversions: number
  uncalled: number
  rarer: number
  // sites it bypasses on another route through a snarl that calls it
  bypassed: number
  // in window order
  marks: FormMark[]
  // a walk form whose only changes are shifts, called at every site
  onlyShifts?: boolean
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
  // their spans, and how many haplotypes the graph aligns through each: a call
  // that is not a bypass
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
  // haplotypes carrying a state too rare to define a form of its own
  rareCarriers: string[]
  // sites whose commonest state is not the reference's structure: a deletion
  // most haplotypes carry, or a site most of their paths skip
  nonReferenceMajority: number
  // the fewest carriers a state needs to tell a form apart
  minCarriers: number
  // walks only: the reference form's haplotypes with a change of floorBp or
  // more no form states, the same reasons for the other form's, and each
  // change's carriers by changeKey
  floorBp?: number
  leftOut?: LeftOut[]
  otherLeftOut?: LeftOut[]
  stateCarriers?: Record<string, string[]>
  // each form is the haplotypes whose own changes read alike (ROWS_AS_WRITTEN)
  written?: true
}

export interface LeftOut {
  haplotype: string
  why: 'inside' | 'past' | 'partly'
  // where one change inside the window sets it apart and turns nothing, that
  // change's two sides
  change?: { refLength: number; altLength: number }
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
    majority: string
    common: Set<string>
    deltas: ReadonlyMap<string, number>
    kinds: ReadonlyMap<string, ChangeKind>
    net: boolean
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
        state !== PLACED_STATE &&
        counts.get(state)! < minCarriers
      ) {
        carriesRare.add(haplotypes[i]!)
      }
    }
    if (ranked.length > 1 && ranked[1]![1] >= minCarriers) {
      const deltas = stateDeltas(row.states)
      informative.push({
        start: row.start,
        end: row.end,
        genotypes: row.genotypes,
        majority: majorityState,
        common: new Set(
          ranked
            .filter(([state, n]) => n >= minCarriers && state !== OTHER_STATE)
            .map(([state]) => state),
        ),
        deltas,
        kinds: new Map(
          [...deltas].map(([state, delta]) => [
            state,
            row.kinds?.get(state) ?? changeKind(row.end - row.start, delta),
          ]),
        ),
        net: row.restored === true,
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
    const key = informative
      .map(site => {
        const state = site.genotypes[i]!
        // A rare state folds into the majority, except a call into a no-call
        // majority: at SMN's 1.6 Mb parent 157 haplotypes have no call and 97
        // carry a size fewer than minCarriers share. A bypass is no call
        // here either, so it folds.
        return site.common.has(state)
          ? state
          : state !== MISSING_STATE &&
              state !== PLACED_STATE &&
              site.majority === MISSING_STATE
            ? OTHER_STATE
            : site.majority
      })
      .join('')
    byKey.set(key, [...(byKey.get(key) ?? []), haplotype])
  })
  // Over the folded keys, so a site's carriers, also counted over the forms,
  // never pass the haplotypes aligned there: a rare no call folded into a
  // sized majority counts as both.
  const aligned = informative.map(() => 0)
  for (const [key, members] of byKey) {
    for (let i = 0; i < key.length; i++) {
      if (key[i] !== MISSING_STATE && key[i] !== PLACED_STATE) {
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
        const marks = pairShifts(
          states.flatMap(
            (state, i) => siteMark(state, i, informative[i]!) ?? [],
          ),
        )
        return {
          key,
          members,
          deltas: formDeltas(marks),
          inversions: states.filter(s => s === INVERTED_STATE).length,
          uncalled: states.filter(s => s === MISSING_STATE).length,
          rarer: states.filter(s => s === OTHER_STATE).length,
          bypassed: states.filter(s => s === PLACED_STATE).length,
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
