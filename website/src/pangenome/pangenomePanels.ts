// One lane per way a window's haplotypes differ structurally, commonest first,
// out of the forms `pangenomeSvStates.ts` groups them into. The page's
// examples, a typed region and `check-pangenome-launches` all go through here.

import { sizeTag } from '@gmod/gfa-tabix'

import { drawnChangeOf, ownAlleleOf } from './pangenomeKnownAlleles.ts'
import { rulerDigits } from './pangenomeMapLayout.ts'
import {
  diffuse,
  formDeltas,
  gains,
  isChange,
  sizeOf,
} from './pangenomeMarks.ts'

import type { KnownAllele } from './pangenomeKnownAlleles.ts'
import type { ChangeMark, FormMark, StateMark } from './pangenomeMarks.ts'
import type { ParsedRegion } from './pangenomeRegion.ts'
import type {
  StructuralForm,
  StructuralFormsResult,
} from './pangenomeSvStates.ts'

interface PanelLane {
  // PanSN prefix, `HG01123#1`, which is how the lane track names a haplotype.
  haplotype: string
  // Haplotypes carrying this form, this one included.
  shares: number
  // How the form differs from the reference, in words, and its largest change
  // for the lane's name.
  structure: string
  label: string
  marks: FormMark[]
}

const LISTED_CHANGES = 2

const SIZED_KINDS = new Set([
  'deletion',
  'insertion',
  'replacement',
  'net',
  'duplication',
])

// A size as the page writes it, to three figures
const written = (m: FormMark) => Number(sizeOf(m).toPrecision(3))

// Largest first, and of sizes written alike the first on the reference:
// GSTM1's 18,445 bp skipped before the 18,447 bp added 20 bp past them
const sizedMarks = (marks: FormMark[]) =>
  marks
    .filter(m => SIZED_KINDS.has(m.kind))
    .toSorted((a, b) => written(b) - written(a) || a.start - b.start)

const STATE_WORDS: Record<StateMark['kind'], string> = {
  uncalled: 'unknown',
}

const spaced = (n: number) => sizeTag(n).replace(/(bp|kb|Mb)$/, ' $1')

const shorterOrLonger = (delta: number) =>
  `${spaced(Math.abs(delta))} ${delta < 0 ? 'shorter' : 'longer'}`

// A size as a walk row names it, to two figures, a rounded three-digit bp
// size marked so: "~570 bp"
export const twoFigures = (n: number) => {
  const r = Number(n.toPrecision(2))
  return r >= 1e6
    ? `${Number((r / 1e6).toPrecision(2))} Mb`
    : r >= 1000
      ? `${Number((r / 1000).toPrecision(2))} kb`
      : r >= 100
        ? `~${r} bp`
        : `${r} bp`
}

export const inversionName = (bp: number, size = spaced) =>
  `${size(bp)} inversion`

// A change by its two sides, as what the haplotype's path through the graph
// does: it skips some of the reference, adds sequence of its own, or both. The
// graph doesn't show whether skipped sequence is gone from the genome, so
// "deletion" and "insertion" stand only in names of alleles that a paper
// describes
const sidesSaid = (ref: string, alt: string) =>
  ref === '0 bp'
    ? `adds ${alt}`
    : alt === '0 bp'
      ? `skips ${ref}`
      : `${ref} replaced by ${alt}`

export const sidedName = (
  refLength: number,
  altLength: number,
  size = spaced,
) => sidesSaid(size(refLength), size(altLength))

// A replacement whose two sides the page writes alike, a walk's to two figures
// and a sidecar's to three: chr1:146.95 Mb's 2,605 bp replaced by 2,611 reads
// "2.6 kb replaced by 2.6 kb"
export const asMuchReplaced = (m: FormMark) =>
  isChange(m) &&
  m.kind === 'replacement' &&
  (m.state === undefined
    ? !diffuse(m) && spaced(m.refEnd - m.refStart) === spaced(m.altLength)
    : twoFigures(m.refLength) === twoFigures(m.altLength))

const CHANGE_WORDS: Record<ChangeMark['kind'], (m: ChangeMark) => string> = {
  deletion: m => sidedName(-m.delta, 0),
  insertion: m => sidedName(0, m.delta),
  duplication: m =>
    m.refLength > 0
      ? `${spaced(m.refLength)} replaced by ${spaced(m.altLength)}`
      : `${spaced(m.delta)} duplication`,
  inversion: m => `${spaced(m.refEnd - m.refStart)} inversion`,
  net: m => shorterOrLonger(m.delta),
  replacement: m => sidedName(m.refEnd - m.refStart, m.altLength),
}

// A sidecar's mark, which has no state, knows its size change and not its route,
// so a diffuse replacement off one is told by its size change alone
const wordKind = (m: ChangeMark) =>
  m.state === undefined && diffuse(m) ? 'net' : m.kind

// A change in words: "skips 18.4 kb", "12 kb replaced by 2.01 kb", "240 kb
// shorter". GSTT1's 37,159 bp that leave 6 bp read "37.2 kb replaced by 6 bp"
export const plainName = (m: FormMark) =>
  isChange(m) ? CHANGE_WORDS[wordKind(m)](m) : STATE_WORDS[m.kind]

// A size written once for both ends of a range: "29.6–31.3 kb", or "950 bp–1.2
// kb" where the units differ
const spacedRange = (least: number, most: number) => {
  const [low, high] = [spaced(least), spaced(most)]
  const [lowSize, lowUnit] = low.split(' ')
  return low === high
    ? low
    : lowUnit === high.split(' ')[1]
      ? `${lowSize}–${high}`
      : `${low}–${high}`
}

type Ranges = (readonly [number, number])[]

const bothSides = ({ spread, refLength, altLength }: ChangeMark): Ranges => [
  spread?.refLength ?? [refLength, refLength],
  spread?.altLength ?? [altLength, altLength],
]

const RANGED_SIDES: Record<ChangeMark['kind'], (m: ChangeMark) => Ranges> = {
  deletion: bothSides,
  insertion: bothSides,
  replacement: bothSides,
  duplication: m => (m.refLength > 0 ? bothSides(m) : [[m.delta, m.delta]]),
  inversion: m => [
    m.spread?.refLength ?? [m.refEnd - m.refStart, m.refEnd - m.refStart],
  ],
  net: m => [[Math.abs(m.delta), Math.abs(m.delta)]],
}

// A change named by every size the changes `alike` give it, and the sizes its
// carriers' own walks give it where they are read, where they differ once
// written: at HBA one haplotype of those that add 3.81 kb adds 4.27 kb, and the
// change reads "adds 3.81–4.27 kb"
export function rangedName(m: FormMark, alike: FormMark[]) {
  const sidesOf = isChange(m) ? RANGED_SIDES[wordKind(m)] : undefined
  const sizes = alike
    .filter(isChange)
    .flatMap(o => (sidesOf ? [sidesOf(o)] : []))
  const ranges = (sizes[0] ?? []).map((_, i): [number, number] => [
    sizes.reduce((least, o) => Math.min(least, o[i]![0]), Infinity),
    sizes.reduce((most, o) => Math.max(most, o[i]![1]), 0),
  ])
  const [size, altSize] = ranges.map(r => spacedRange(...r))
  return size === undefined
    ? plainName(m)
    : altSize !== undefined
      ? sidesSaid(size, altSize)
      : isChange(m) && wordKind(m) === 'net'
        ? `${size} ${m.delta < 0 ? 'shorter' : 'longer'}`
        : `${size} ${m.kind}`
}

const GRAPH_FLANK_BP = 2000

// The window a form's own graph is cut over, where the whole window's is too
// large to draw: its largest change whose place the sidecar knows, else an
// inversion, with a flank either side. Undefined when it has neither.
export function changeWindow(marks: FormMark[], chrom: string) {
  const mark =
    sizedMarks(marks).find(m => !diffuse(m)) ??
    marks.find(m => m.kind === 'inversion')
  const flank = mark
    ? Math.max(GRAPH_FLANK_BP, Math.round((mark.end - mark.start) / 10))
    : 0
  const region: ParsedRegion | undefined = mark && {
    chrom,
    start: Math.max(0, mark.start - flank),
    end: mark.end + flank,
  }
  return mark && region ? { mark, region } : undefined
}

const citesAllele = (
  panel: Pick<StructuralPanel, 'alleleNames'>,
  row: Pick<PanelRow, 'marks'>,
) => row.marks.some(m => panel.alleleNames[changeKey(m)] !== undefined)

// The rows as most haplotypes have them, whatever order the page draws them in
export const commonestFirst = <T extends Pick<PanelRow, 'members'>>(
  rows: readonly T[],
) => rows.toSorted((a, b) => b.members.length - a.members.length)

// The lane a lanes launch opens on: the picked one, else the commonest row's
// that carries a cited allele, so the allele the page's card tells of is on top
export const leadHaplotype = (
  panel: Pick<StructuralPanel, 'rows' | 'alleleNames'>,
  picked?: string,
) =>
  picked ??
  commonestFirst(panel.rows).find(r => citesAllele(panel, r))?.haplotype

// The row lit in the graph before any is clicked: the commonest that carries a
// cited allele, else the commonest with a change the graph can place. CFH /
// CFHR opened on a change 1% make under a card about an allele 30% carry.
export function graphRow(
  panel: Pick<StructuralPanel, 'rows' | 'alleleNames'>,
  chrom: string,
) {
  const drawable = commonestFirst(panel.rows).filter(r =>
    changeWindow(r.marks, chrom),
  )
  return drawable.find(r => citesAllele(panel, r)) ?? drawable[0]
}

export const unchanged = (r: Pick<PanelRow, 'marks'>) => r.marks.length === 0

// How many rows the graph lights before a click, one per colour bandage-core
// has
const LIT_ROWS = 4

// The rows lit in the graph, the one with no change first where there is one:
// with it, the picked row alone after a click, and before one the row a visit
// opens on and the commonest others. With two lit, a rare branch was a faint
// grey line.
export const litRows = (
  { rows }: Pick<StructuralPanel, 'rows'>,
  picked: PanelRow,
  focused: boolean,
) =>
  [
    ...new Set([
      ...rows.filter(unchanged),
      picked,
      ...(focused ? [] : commonestFirst(rows)),
    ]),
  ]
    .slice(0, LIT_ROWS)
    .map(({ haplotype, members, marks }) => ({
      haplotype,
      members,
      inverted: marks.some(m => m.kind === 'inversion'),
    }))

const changesIn = (marks: FormMark[]) =>
  marks.filter(m => m.kind !== 'uncalled')

// A form with no call at any place it is told apart at, which no launch can
// show.
export const notAligned = (marks: FormMark[]) =>
  changesIn(marks).length === 0 && marks.some(m => m.kind === 'uncalled')

// A form's changes, largest first, then the sites it has no call at, which the
// graph does not carry the haplotype through. A cited allele comes first, so a
// form is named by the allele the page's story tells of.
function namedMarks(marks: FormMark[], cited = noneCited) {
  const named = [
    ...sizedMarks(marks),
    ...marks.filter(m => m.kind === 'inversion'),
    ...marks.filter(m => m.kind === 'uncalled'),
  ]
  return named.length > 0
    ? [...named.filter(cited), ...named.filter(m => !cited(m))]
    : marks.slice(0, 1)
}

const noneCited = (_: FormMark) => false

const tokens = (
  marks: FormMark[],
  name: (m: FormMark) => string,
  cited = noneCited,
) => namedMarks(marks, cited).map(name)

// The first `listed` of a form's changes, the rest counted
const listing = (words: string[], listed: number) =>
  words.length > listed
    ? `${words.slice(0, listed).join(', ')} +${words.length - listed} more`
    : words.join(', ')

// The largest change, or a cited allele, for a lane's name, with ` +N more` for
// the rest. Empty only for the reference's structure.
export const formLabel = (
  marks: FormMark[],
  name = plainName,
  cited = noneCited,
) => listing(tokens(marks, name, cited), 1)

// How a form differs from the reference: its largest changes, the rest
// counted, since MHC class II's forms carry 38 and a list of sizes says
// nothing.
export const describeForm = (
  { marks }: Pick<StructuralForm, 'marks'>,
  name = plainName,
  cited = noneCited,
) => listing(tokens(marks, name, cited), LISTED_CHANGES) || 'ref'

// A row's name and its longer one: its largest change, or its two largest, and
// a count of the rest. A change that every form has takes no place of those,
// so a name lists it beside them, and tells the row apart as if it weren't
// there: "22 kb shorter, 1.1 kb longer +2 more" where all are 22 kb shorter
function rowNames(
  marks: FormMark[],
  { name, cited, ofAll }: Pick<RowNaming, 'name' | 'cited' | 'ofAll'>,
) {
  const named = namedMarks(marks, cited)
  const words = named.map(name)
  const own = named.flatMap((m, i) => (ofAll(m) ? [] : [i]))
  const downTo = (n: number) =>
    listing(words, Math.max(n, (own.slice(0, n).at(-1) ?? 0) + 1))
  // both of two changes named apart, where neither is a cited allele, whose
  // names may hold a comma: GSTM1's "skips 18.4 kb, adds 18.4 kb" is a row of
  // its own beside "skips 18.4 kb"
  const both = [words, own.map(i => words[i])].some(
    w => w.length === LISTED_CHANGES && new Set(w).size === LISTED_CHANGES,
  )
  return {
    label: downTo(both && !marks.some(cited) ? LISTED_CHANGES : 1),
    structure: downTo(LISTED_CHANGES) || 'ref',
  }
}

// A row of the page's map: the forms that differ only by changes under a tenth
// of their largest, drawn as what they all carry.
export interface PanelRow {
  // The haplotype that stands for the row
  haplotype: string
  members: string[]
  shares: number
  structure: string
  label: string
  // the names, each from a paper, of the alleles among its changes
  cited: string[]
  marks: FormMark[]
  titles: string[]
}

export interface StructuralPanel {
  // forms with enough carriers to tell apart, whether or not they fit on the
  // panel
  forms: number
  lanes: PanelLane[]
  // the haplotypes with no change first, where there are any, then the
  // commonest
  rows: PanelRow[]
  // LANE_COUNT haplotypes shared out over the forms by how many carry each,
  // every form getting one
  laneHaplotypes: string[]
  // how many haplotypes carry each lane haplotype's form, itself included
  laneAlike: Record<string, number>
  // haplotypes with no call at any site, which get no lane
  unplaced: number
  // those of them with a change running past the window
  pastEdge: number
  // those placed, and those not read whole here, whose change at an edge sets
  // them apart
  placed: number
  floorBp?: number
  // every change a form carries, with the haplotypes that carry it over all
  // forms, commonest first
  changes: {
    mark: FormMark
    carriers: number
    members: string[]
  }[]
  // A known allele's name for each change that is one, by `changeKey`.
  alleleNames: Record<string, string>
}

// What the page calls a change: a known allele's name where it is one.
export const nameChange = (
  panel: Pick<StructuralPanel, 'alleleNames'>,
  m: FormMark,
) => panel.alleleNames[changeKey(m)] ?? plainName(m)

// An inversion gains and loses nothing, so its size is the stretch it turns.
const extent = (m: FormMark) =>
  isChange(m) && m.kind === 'inversion' ? m.refEnd - m.refStart : sizeOf(m)

export const changeKey = (m: FormMark) =>
  [
    m.site,
    m.kind,
    `${gains(m) ? '+' : ''}${extent(m)}`,
    isChange(m) ? m.state : undefined,
    isChange(m) && m.spot ? `${m.spot.start}-${m.spot.end}` : undefined,
  ].join(':')

export const placedKey = (m: FormMark) => `${changeKey(m)}@${m.start}-${m.end}`

const COUNTED_KINDS = new Set([
  'deletion',
  'insertion',
  'replacement',
  'net',
  'inversion',
  'duplication',
])

function changesByCarriers(forms: StructuralForm[]) {
  const changes = new Map<string, { mark: FormMark; members: Set<string> }>()
  for (const f of forms) {
    for (const mark of f.marks.filter(m => COUNTED_KINDS.has(m.kind))) {
      const change = changes.get(placedKey(mark)) ?? {
        mark,
        members: new Set<string>(),
      }
      for (const member of f.members) {
        change.members.add(member)
      }
      changes.set(placedKey(mark), change)
    }
  }
  return [...changes.values()]
    .map(c => ({
      mark: c.mark,
      members: [...c.members],
      carriers: c.members.size,
    }))
    .toSorted((a, b) => b.carriers - a.carriers)
}

// Screen height sets both, not load time, which is flat from 8 lanes to 16:
// 8 fit a laptop window, and a complete panel of 10 a 1080p one.
export const PANEL_SIZE = 8
export const COMPLETE_PANEL_SIZE = 10

// Enough lanes that a form one haplotype in ten carries gets three.
const LANE_COUNT = 32

// One lane per form, then the rest of `size` by largest remainder over the
// forms' carriers, so the seats add up to `size` and none is empty. A form
// has no more lanes than members.
export function allotLanes(
  forms: Pick<StructuralForm, 'members'>[],
  size: number,
  withoutGenes: ReadonlySet<string>,
) {
  const shown = forms.slice(0, size)
  const total = shown.reduce((n, f) => n + f.members.length, 0)
  const spare = size - shown.length
  const quota = shown.map(f => (spare * f.members.length) / total)
  const seats = quota.map(q => 1 + Math.floor(q))
  const byRemainder = quota
    .map((q, i) => ({ i, r: q - Math.floor(q) }))
    .toSorted((a, b) => b.r - a.r || a.i - b.i)
  let left = spare - quota.reduce((n, q) => n + Math.floor(q), 0)
  for (const { i } of byRemainder) {
    if (left-- <= 0) {
      break
    }
    seats[i]!++
  }
  return shown.flatMap((f, i) =>
    [...f.members]
      .toSorted(
        (a, b) =>
          Number(withoutGenes.has(a)) - Number(withoutGenes.has(b)) ||
          (a < b ? -1 : 1),
      )
      .slice(0, seats[i]),
  )
}

// The haplotype that stands for its form: the alphabetically first whose lane
// would draw gene models, else the alphabetically first, so a rerun over the
// same sidecar names the same lanes. Any member of a form draws the same
// structure, so this decides one thing: not to open a lane that reads "no
// annotation" when a member's would not.
function representative(members: string[], withoutGenes: ReadonlySet<string>) {
  const sorted = members.toSorted()
  return sorted.find(m => !withoutGenes.has(m)) ?? sorted[0]!
}

// How far apart two changes of one kind and size may be placed and still be
// one change to a row, as a share of their size. The 18.7 kb that haplotypes add
// at PGA sit at two points a few hundred bp apart before PGA5, a tandem copy's
// alignment placing them either way, and drew three rows of one name.
const PLACED_SLACK = 0.1
const SIDE_SLACK_BP = 50

// Two replacements or duplications are alike only where each side is, within
// a tenth or 50 bp: C4's 23 bp replaced by 26.4 kb and 6.33 kb replaced by
// 32.7 kb gain alike and are two changes, as are AMY1's 94.1 kb duplicated at
// a point and 113 kb replaced by 207 kb, while PGA's 1 bp and 11 bp replaced
// by 18.7 kb are one
const sidesAlike = (a: FormMark, b: FormMark) =>
  !isChange(a) ||
  !isChange(b) ||
  (a.kind !== 'replacement' && a.kind !== 'net' && a.kind !== 'duplication') ||
  (
    [
      [a.refLength, b.refLength],
      [a.altLength, b.altLength],
    ] as const
  ).every(
    ([x, y]) =>
      Math.abs(x - y) <= Math.max(SIDE_SLACK_BP, PLACED_SLACK * Math.max(x, y)),
  )

// A replacement's direction is part of it, as is a net change's.
const directed = (m: FormMark) => m.kind === 'replacement' || m.kind === 'net'

const placedAlike = (a: FormMark, b: FormMark) => {
  const slack = PLACED_SLACK * Math.max(sizeOf(a), sizeOf(b))
  return (
    !diffuse(a) &&
    !diffuse(b) &&
    a.kind === b.kind &&
    a.kind !== 'inversion' &&
    (!directed(a) || gains(a) === gains(b)) &&
    sidesAlike(a, b) &&
    Math.abs(sizeOf(a) - sizeOf(b)) <= slack &&
    a.start <= b.end + slack &&
    b.start <= a.end + slack
  )
}

// Each change's key for telling rows apart: that of the commonest change it
// is placed and sized alike with, itself where it is the commonest. A change
// joins a lead and never another joiner, so sizes a repeat apart do not chain.
function alikeKeys(forms: StructuralForm[]) {
  const carriers = new Map<string, { mark: FormMark; n: number }>()
  for (const f of forms) {
    for (const mark of f.marks.filter(isChange)) {
      const key = changeKey(mark)
      const held = carriers.get(key)
      carriers.set(key, { mark, n: (held?.n ?? 0) + f.members.length })
    }
  }
  const leads: { key: string; mark: FormMark }[] = []
  const keys = new Map<string, string>()
  for (const [key, { mark }] of [...carriers].toSorted(
    (a, b) => b[1].n - a[1].n,
  )) {
    const lead = leads.find(l => placedAlike(l.mark, mark))
    keys.set(key, lead?.key ?? key)
    if (!lead) {
      leads.push({ key, mark })
    }
  }
  return keys
}

// The changes that every form has, by `changeKey`
function changesOfAll(forms: StructuralForm[]) {
  const [first, ...rest] = forms.map(
    f => new Set(f.marks.filter(isChange).map(changeKey)),
  )
  return new Set([...(first ?? [])].filter(k => rest.every(f => f.has(k))))
}

const MAJOR_SHARE = 0.1

interface RowNaming {
  name: (m: FormMark) => string
  cited: (m: FormMark) => boolean
  // A cited allele is one change however it is sized: GSTT1's gene adds 54 kb
  // on 190 haplotypes and 55 kb on 20.
  same: (m: FormMark) => string
  // Whether every form has the change, which then tells no two rows apart
  ofAll: (m: FormMark) => boolean
}

// What a form's row is told apart by, of what not every form has: a cited
// allele, and each change at least a tenth the size of its largest, or every
// change where the rows are exact. All 18 mouse assemblies add 13 kb at
// chr2:71.50 Mb, and a tenth of that would leave no row to the 350 bp that two
// of them add beside it.
// Mouse Agouti's five forms are alike 15 kb shorter and differ by what they add
// under 1 kb, and cattle KIT's eight drew seven rows named "fewer KIT
// repeats". Walks size every change, so a row of theirs holds the haplotypes
// with exactly its changes: GSTT1's 9 with its gene and a 2.16 kb inversion
// are not in the row of the gene alone.
function rowKey(f: StructuralForm, { cited, same, ofAll }: RowNaming) {
  const marks = f.marks.filter(m => !ofAll(m))
  const changes = marks.filter(isChange)
  const floor =
    MAJOR_SHARE * changes.reduce((most, m) => Math.max(most, extent(m)), 0)
  return changes.length > 0
    ? changes
        .filter(m => cited(m) || extent(m) >= floor)
        .map(same)
        .toSorted()
        .join(' ')
    : marks.map(m => `${m.site}:${m.kind}`).join(' ')
}

// Rows that read alike are one row: each mark at the same site and written the
// same. At chr1:146.95 Mb 2,605 bp replaced by 2,610 and by 2,611 both read
// "2.61 kb replaced by 2.61 kb", and drew rows of 42 and 15 by that name. The
// row draws the marks of its commonest part.
const writtenKey = (r: PanelRow) =>
  r.marks.map((m, i) => `${m.site}:${m.kind}:${r.titles[i]}`).join('|')

function mergeWritten(rows: PanelRow[]) {
  const merged = new Map<string, PanelRow>()
  for (const r of rows.toSorted((a, b) => b.shares - a.shares)) {
    const key = writtenKey(r)
    const held = merged.get(key)
    merged.set(
      key,
      held
        ? {
            ...held,
            members: held.members.concat(r.members),
            shares: held.shares + r.shares,
          }
        : r,
    )
  }
  return [...merged.values()].toSorted((a, b) => b.shares - a.shares)
}

// A row holds every form it names alike, however few carry each, and is a row
// where together they reach `minCarriers`: at chr1:146.95 Mb 15 of the 57
// haplotypes with "5.63 kb replaced by 13.5 kb, 2.61 kb replaced by 2.61 kb"
// were in forms of 5, 5, 4 and 1 counted in no row.
function panelRows(
  told: StructuralForm[],
  {
    size,
    completeSize,
    withoutGenes,
    naming,
    minCarriers,
  }: {
    size: number
    completeSize: number
    withoutGenes: ReadonlySet<string>
    naming: RowNaming
    minCarriers: number
  },
): PanelRow[] {
  const { name, cited, same, ofAll } = naming
  const groups = new Map<string, StructuralForm[]>()
  for (const f of told) {
    const key = rowKey(f, naming)
    groups.set(key, [...(groups.get(key) ?? []), f])
  }
  const grouped = [...groups.values()].flatMap(forms => {
    const [lead, ...rest] = forms
    const marks = (lead?.marks ?? []).filter(m =>
      rest.every(f => f.marks.some(o => same(o) === same(m))),
    )
    const sizes = (m: FormMark) =>
      rangedName(
        m,
        forms.flatMap(f => f.marks.filter(o => same(o) === same(m))),
      )
    const rowName = (m: FormMark) => (cited(m) ? name(m) : sizes(m))
    return lead
      ? [
          {
            haplotype: representative(lead.members, withoutGenes),
            members: forms.flatMap(f => f.members),
            shares: forms.reduce((n, f) => n + f.members.length, 0),
            ...rowNames(marks, { name: rowName, cited, ofAll }),
            cited: [...new Set(marks.filter(cited).map(name))],
            marks,
            titles: marks.map(m =>
              cited(m) ? `${name(m)} (${sizes(m)})` : sizes(m),
            ),
          },
        ]
      : []
  })
  const rows = mergeWritten(grouped)
  const reference = rows.filter(unchanged)
  const others = rows.filter(r => !unchanged(r) && r.shares >= minCarriers)
  const shown =
    others.length > completeSize - reference.length
      ? others.slice(0, size - reference.length)
      : others
  const named = (label: string) => shown.filter(r => r.label === label).length
  return [
    ...reference,
    // two rows of one name are told apart by their second change
    ...shown.map(r => (named(r.label) > 1 ? { ...r, label: r.structure } : r)),
  ]
}

// A walk row's change is a cited allele where each haplotype's own change is
// it, of its kind, at its own place and size; a change running past the
// window is none
function writtenAllele(m: FormMark, alleles: readonly KnownAllele[]) {
  const owners = isChange(m) ? (m.owners ?? []) : []
  const found = owners.map(o => ownAlleleOf(o, alleles))
  const [first] = found
  return first && found.every(f => f?.drawn.label === first.drawn.label)
    ? first
    : undefined
}

const writtenWordsOf = (m: FormMark) =>
  isChange(m) && m.state !== undefined ? m.state : plainName(m)

const bounds = (
  ranges: (readonly [number, number])[],
): readonly [number, number] => [
  ranges.reduce((n, r) => Math.min(n, r[0]), Infinity),
  ranges.reduce((n, r) => Math.max(n, r[1]), -Infinity),
]

const megabases = (digits: number) => (bp: number) =>
  `${(bp / 1e6).toFixed(digits)} Mb`

const basePairs = (bp: number) => bp.toLocaleString('en-US')

// A place as the page writes regions, 1-based: a stretch by its first base, a
// point by the base it follows
const firstBase = (start: number, end: number) =>
  start === end ? start : start + 1

// Where a mark of a walk row lies, written by `at`: a change's haplotypes' own
// starts, least to most, or the start of a stretch they have no call over, and
// to the bp its end too, since two can start alike
function placeOf(m: FormMark, at: (bp: number) => string) {
  const places = isChange(m)
    ? (m.owners ?? []).map(o => firstBase(o.start, o.end))
    : [firstBase(m.start, m.end), ...(at === basePairs ? [m.end] : [])]
  const [least = '', most = ''] = bounds(places.map(x => [x, x])).map(at)
  return least === most ? least : `${withoutMb(least)}–${most}`
}

const withoutMb = (place: string) => place.replace(/ Mb$/, '')

// Where a row's haplotypes are unknown, said once for all the places, two
// stretches at one place as one: "unknown at 103.62, 103.68 and 103.72 Mb"
function unknownAt(marks: FormMark[], at: (bp: number) => string) {
  const places = [...new Set(marks.map(m => placeOf(m, at)))]
  const others = places.slice(0, -1).map(withoutMb).join(', ')
  return places.length > 0
    ? [
        `${STATE_WORDS.uncalled} at ${others && `${others} and `}${places.at(-1)}`,
      ]
    : []
}

interface WrittenRow {
  haplotype: string
  members: string[]
  marks: FormMark[]
  words: string[]
  // per mark, the marks of every list the row holds that it stands for
  over: FormMark[][]
}

const unionSpread = (marks: FormMark[]) => {
  const spreads = marks.flatMap(m =>
    isChange(m) && m.spread ? [m.spread] : [],
  )
  return spreads.length > 0
    ? {
        refLength: bounds(spreads.map(s => s.refLength)),
        altLength: bounds(spreads.map(s => s.altLength)),
      }
    : undefined
}

// A stretch without a call, over what the haplotypes of either of two lists that
// are one row have no call over
function bareInEither(m: FormMark, other: FormMark | undefined): FormMark {
  if (isChange(m) || !m.own || !other || isChange(other) || !other.own) {
    return m
  }
  return {
    ...m,
    own: {
      start: Math.min(m.own.start, other.own.start),
      end: Math.max(m.own.end, other.own.end),
    },
    gapped: [...(m.gapped ?? []), ...(other.gapped ?? [])],
  }
}

const leastMost = (values: readonly number[]) =>
  bounds(values.map(v => [v, v])).map(basePairs)

const basePairsOf = (values: readonly number[]) => {
  const [least, most] = leastMost(values)
  return least === most ? `${least} bp` : `${least}–${most} bp`
}

const asMuchTitle = (
  spread: {
    refLength: readonly [number, number]
    altLength: readonly [number, number]
  },
  edge: string,
) =>
  `${basePairsOf(spread.refLength)} replaced by ${basePairsOf(spread.altLength)}${edge}`

const spotOf = (m: FormMark) =>
  (isChange(m) ? m.spot : undefined) ?? { start: m.start, end: m.end }

const repeated = (names: string[]) => (name: string) =>
  names.filter(n => n === name).length > 1

// The comma keeps "adds 19 kb, and 3 more changes" from adding the changes
const moreChanges = (n: number) =>
  n === 1 ? ', and 1 more change' : `, and ${n} more changes`

// Some of a row's changes, and how many more it has
const saidOf = (said: string[], all: string[]) =>
  `${said.join(', ')}${all.length > said.length ? moreChanges(all.length - said.length) : ''}`

const timesIn = (words: string[], word: string) =>
  words.filter(w => w === word).length

const holds = (words: string[], some: string[]) =>
  some.every(w => timesIn(words, w) >= timesIn(some, w))

// Every choice of `n` of the words, those of the earliest words first
const choices = (words: string[], n: number): string[][] =>
  n === 0
    ? [[]]
    : words.flatMap((w, i) =>
        choices(words.slice(i + 1), n - 1).map(rest => [w, ...rest]),
      )

// What sets a row apart from the others of its name: its largest change still,
// then the fewest of its other changes, the largest first, that none of them
// has all of. Undefined where one of them has the same changes
function setApart(all: string[], others: string[][]) {
  const [largest, ...rest] = all
  if (largest === undefined || others.some(o => holds(o, all))) {
    return undefined
  }
  for (let n = 1; n < rest.length; n++) {
    const said = choices(rest, n)
      .map(c => [largest, ...c])
      .find(c => !others.some(o => holds(o, c)))
    if (said) {
      return said
    }
  }
  return all
}

const largestDelta = ({ marks }: Pick<PanelRow, 'marks'>) =>
  formDeltas(marks)[0] ?? 0

const netDelta = ({ marks }: Pick<PanelRow, 'marks'>) =>
  formDeltas(marks).reduce((sum, d) => sum + d, 0)

// Rows from the one that skips most to the one that adds most, by their largest
// change and then all of them, so rows alike in size are together: by how many
// haplotypes each has, the CYP2D6*5 row with no copy of the gene stood between
// two that add one. A row that is unknown has no size and is last. It orders the
// rows drawn and never picks them
const skipsToAdds = (rows: readonly PanelRow[]) =>
  rows.toSorted(
    (a, b) =>
      Number(notAligned(a.marks)) - Number(notAligned(b.marks)) ||
      largestDelta(a) - largestDelta(b) ||
      netDelta(a) - netDelta(b) ||
      b.members.length - a.members.length,
  )

// Walk rows: the haplotypes whose own changes read alike, a cited allele's
// name read as its words, are one row, named by its largest change and how many
// more it has. Where names of rows drawn would repeat, each adds the changes
// that set it apart; rows of the same changes say where each lies, to the
// ruler's precision with any place they have no call at, then to one figure
// more, then to the bp, which two places never share. A row with no call and
// no change says where, "unknown at 161.54 Mb", so it does not read as the
// haplotypes with no call anywhere in the window
function writtenRows(
  forms: StructuralForm[],
  {
    size,
    completeSize,
    withoutGenes,
    minCarriers,
    alleles,
    window,
  }: {
    size: number
    completeSize: number
    withoutGenes: ReadonlySet<string>
    minCarriers: number
    alleles: readonly KnownAllele[]
    window: { start: number; end: number }
  },
): PanelRow[] {
  const listed = forms.map(f => {
    const words = f.marks.map(
      m => writtenAllele(m, alleles)?.drawn.label ?? writtenWordsOf(m),
    )
    const order = f.marks
      .map((m, i) => ({ m, word: words[i] ?? '' }))
      .toSorted(
        (a, b) =>
          a.m.site - b.m.site ||
          a.word.localeCompare(b.word) ||
          spotOf(a.m).start - spotOf(b.m).start ||
          spotOf(a.m).end - spotOf(b.m).end,
      )
    return {
      form: f,
      marks: order.map(o => o.m),
      words: order.map(o => o.word),
      key: order
        .map(o => {
          const spot = spotOf(o.m)
          return `${o.m.site}:${o.word}@${spot.start}-${spot.end}`
        })
        .join('|'),
    }
  })
  const byKey = new Map<string, WrittenRow>()
  for (const l of listed.toSorted(
    (a, b) => b.form.members.length - a.form.members.length,
  )) {
    const held = byKey.get(l.key)
    byKey.set(
      l.key,
      held
        ? {
            ...held,
            members: held.members.concat(l.form.members),
            marks: held.marks.map((m, i) => bareInEither(m, l.marks[i])),
            over: held.over.map((o, i) => o.concat(l.marks[i] ?? [])),
          }
        : {
            haplotype: representative(l.form.members, withoutGenes),
            members: l.form.members,
            marks: l.marks,
            words: l.words,
            over: l.marks.map(m => [m]),
          },
    )
  }
  const rows = [...byKey.values()].toSorted(
    (a, b) => b.members.length - a.members.length,
  )
  const cited = (r: WrittenRow) => (m: FormMark) =>
    (r.words[r.marks.indexOf(m)] ?? '') !== writtenWordsOf(m)
  const wordOf = (r: WrittenRow) => (m: FormMark) =>
    r.words[r.marks.indexOf(m)] ?? writtenWordsOf(m)
  const placed = (at: (bp: number) => string) => (r: WrittenRow) =>
    tokens(
      r.marks.filter(isChange),
      m => `${wordOf(r)(m)} at ${placeOf(m, at)}`,
      cited(r),
    )
      .concat(
        unknownAt(
          r.marks.filter(m => !isChange(m)),
          at,
        ),
      )
      .join(', ')
  const digits = rulerDigits(window.end - window.start)
  const onRuler = placed(megabases(digits))
  const changesSaid = (r: WrittenRow) =>
    tokens(r.marks.filter(isChange), wordOf(r), cited(r))
  const short = (r: WrittenRow) => {
    const all = changesSaid(r)
    const [head, second] = all
    return head === undefined
      ? onRuler(r)
      : all.length === LISTED_CHANGES && head !== second
        ? all.join(', ')
        : saidOf([head], all)
  }
  const apart = (r: WrittenRow, alike: WrittenRow[]) => {
    const all = changesSaid(r)
    const said = setApart(all, alike.filter(o => o !== r).map(changesSaid))
    return said ? saidOf(said, all) : onRuler(r)
  }
  const stages = [
    apart,
    onRuler,
    placed(megabases(digits + 1)),
    placed(basePairs),
  ]
  const others = rows.filter(
    r => r.marks.length > 0 && r.members.length >= minCarriers,
  )
  const drawn =
    others.length <= completeSize ? others : others.slice(0, size - 1)
  const names = stages.reduce(
    (held, stage) =>
      held.map((name, i) => {
        const r = drawn[i]
        return r && repeated(held)(name)
          ? stage(
              r,
              drawn.filter((_, k) => held[k] === name),
            )
          : name
      }),
    drawn.map(short),
  )
  const shown = drawn.map((r, i) => {
    const label = names[i] ?? ''
    return {
      haplotype: r.haplotype,
      members: r.members,
      shares: r.members.length,
      structure: label,
      label,
      cited: [...new Set(r.marks.filter(cited(r)).map(wordOf(r)))],
      marks: r.marks,
      titles: r.marks.map((m, k) => {
        const over = r.over[k] ?? []
        const spread = unionSpread(over)
        const edge = isChange(m) ? (m.state ?? '').replace(/^[^,]*/, '') : ''
        const sizes =
          isChange(m) && spread
            ? asMuchReplaced(m)
              ? asMuchTitle(spread, edge)
              : `${rangedName({ ...m, spread }, [{ ...m, spread }])}${edge}`
            : writtenWordsOf(m)
        return cited(r)(m) ? `${wordOf(r)(m)} (${sizes})` : sizes
      }),
    }
  })
  return [
    ...rows.filter(unchanged).map(({ haplotype, members }) => ({
      haplotype,
      members,
      shares: members.length,
      structure: 'ref',
      label: '',
      cited: [],
      marks: [],
      titles: [],
    })),
    ...skipsToAdds(shown),
  ]
}

// One lane per form a meaningful share of haplotypes carry, largest first: all
// of them where a window has few, else the largest `size`. Undefined where
// nothing in the window tells the haplotypes apart, which is what a locus with
// no structural variation looks like and is not a panel.
//
// A haplotype with no call at any site is in no form and gets no lane: no snarl
// in the window carries it, so the lane would draw empty. On chrX those are the
// 116 male haplotypes without one.
export function structuralPanel(
  result: StructuralFormsResult,
  {
    size = PANEL_SIZE,
    completeSize = COMPLETE_PANEL_SIZE,
    withoutGenes = new Set<string>(),
    alleles = [],
  }: {
    size?: number
    completeSize?: number
    withoutGenes?: ReadonlySet<string>
    alleles?: readonly KnownAllele[]
  } = {},
): StructuralPanel | undefined {
  if (result.informative === 0) {
    return undefined
  }
  const leftOut = new Set((result.leftOut ?? []).map(l => l.haplotype))
  const forms = result.forms.flatMap(f =>
    f.other || f.marks.length > 0
      ? [f]
      : f.members.some(m => !leftOut.has(m))
        ? [{ ...f, members: f.members.filter(m => !leftOut.has(m)) }]
        : [],
  )
  // The walks' `other` form has no structure to draw; its haplotypes are
  // among the rest.
  const told = forms.filter(f => !f.other)
  const common = told.filter(f => f.members.length >= result.minCarriers)
  const known = (m: FormMark) =>
    result.written ? writtenAllele(m, alleles) : drawnChangeOf(m, alleles)
  const marks = result.forms.flatMap(f => f.marks)
  const alleleNames = Object.fromEntries(
    marks.flatMap(m => {
      const label = known(m)?.drawn.label
      return label &&
        marks.every(
          o => changeKey(o) !== changeKey(m) || known(o)?.drawn.label === label,
        )
        ? [[changeKey(m), label]]
        : []
    }),
  )
  const name = (m: FormMark) => nameChange({ alleleNames }, m)
  const shared = changesOfAll(told)
  const ofAll = (m: FormMark) => shared.has(changeKey(m))
  const alike = alikeKeys(
    told.map(f => ({ ...f, marks: f.marks.filter(m => !ofAll(m)) })),
  )
  const cited = (m: FormMark) => alleleNames[changeKey(m)] !== undefined
  const lanes = (
    common.length <= completeSize ? common : common.slice(0, size)
  ).map(f => ({
    haplotype: representative(f.members, withoutGenes),
    shares: f.members.length,
    structure: describeForm(f, name, cited),
    label: formLabel(f.marks, name, cited),
    marks: f.marks,
  }))
  const laneHaplotypes = allotLanes(common, LANE_COUNT, withoutGenes)
  const seated = new Set(laneHaplotypes)
  const rows = result.written
    ? writtenRows(told, {
        size,
        completeSize,
        withoutGenes,
        minCarriers: result.minCarriers,
        alleles,
        window: result.written,
      })
    : panelRows(told, {
        size,
        completeSize,
        withoutGenes,
        minCarriers: result.minCarriers,
        naming: {
          name,
          cited,
          same: m =>
            alleleNames[changeKey(m)] ??
            alike.get(changeKey(m)) ??
            changeKey(m),
          ofAll,
        },
      })
  return rows.some(r => r.marks.length > 0 || !result.written)
    ? {
        forms: common.length,
        lanes,
        rows,
        laneHaplotypes,
        laneAlike: Object.fromEntries(
          common.flatMap(f =>
            f.members
              .filter(m => seated.has(m))
              .map(m => [m, f.members.length]),
          ),
        ),
        unplaced: result.unplaced.length,
        pastEdge: result.pastEdge.length,
        placed:
          result.forms.reduce((n, f) => n + f.members.length, 0) +
          result.pastEdge.length,
        floorBp: result.floorBp,
        changes: changesByCarriers(result.forms),
        alleleNames,
      }
    : undefined
}

export interface LaneConfig {
  tracks: {
    trackId: string
    type: string
    assemblyNames: string[]
    adapter: {
      assemblyNames?: string[]
      assemblyNameToPanSN?: Record<string, string | undefined>
    }
  }[]
}

// The haplotypes whose lanes draw gene models: those the lane track maps to an
// assembly that a feature track in the config annotates alone. That is the
// test `MultiWaySyntenyDisplay` applies when it looks for a lane's genes, so a
// haplotype outside this set draws its alignment with "no annotation" beside
// it.
export function annotatedHaplotypes(config: LaneConfig, laneTrackId: string) {
  const lanes = config.tracks.find(t => t.trackId === laneTrackId)
  const anchor = lanes?.adapter.assemblyNames?.[0]
  const annotated = new Set(
    config.tracks
      .filter(t => t.type === 'FeatureTrack' && t.assemblyNames.length === 1)
      .map(t => t.assemblyNames[0]),
  )
  return new Set(
    Object.entries(lanes?.adapter.assemblyNameToPanSN ?? {}).flatMap(
      ([assembly, haplotype]) =>
        haplotype && assembly !== anchor && annotated.has(assembly)
          ? [haplotype]
          : [],
    ),
  )
}
