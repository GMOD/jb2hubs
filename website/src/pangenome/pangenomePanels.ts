// One lane per way a window's haplotypes differ structurally, commonest first,
// out of the forms `pangenomeSvStates.ts` groups them into. The page's
// examples, a typed region and `check-pangenome-launches` all go through here.

import { markTag, sizeTag } from '@gmod/gfa-tabix'

import { drawnChangeOf, ownAlleleOf } from './pangenomeKnownAlleles.ts'
import { rulerDigits } from './pangenomeMapLayout.ts'
import { diffuse, gains, isChange, sizeOf } from './pangenomeMarks.ts'

import type { KnownAllele } from './pangenomeKnownAlleles.ts'
import type {
  ChangeMark,
  FormMark,
  Owner,
  StateMark,
} from './pangenomeMarks.ts'
import type { ParsedRegion } from './pangenomeRegion.ts'
import type {
  LeftOut,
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
  'shift',
  'duplication',
])

// A size as the page writes it, to three figures
const written = (m: FormMark) => Number(sizeOf(m).toPrecision(3))

// Largest first, and of sizes written alike the first on the reference:
// GSTM1's 18,445 bp deletion before the 18,447 bp insertion 20 bp past it
const sizedMarks = (marks: FormMark[]) =>
  marks
    .filter(m => SIZED_KINDS.has(m.kind))
    .toSorted((a, b) => written(b) - written(a) || a.start - b.start)

const STATE_TAGS: Record<StateMark['kind'], string> = {
  uncalled: 'no call',
  rarer: 'rarer',
  bypassed: 'other route',
}

const signedSize = (n: number) => `${n < 0 ? '-' : '+'}${sizeTag(Math.abs(n))}`

// Whether a shift's net change says more than its two-figure size can: a 94
// kb shift 62 bp short is a shift, and one 2.8 kb longer says so
const shiftChanges = (m: ChangeMark) =>
  Math.abs(m.delta) >= 10 ** Math.max(0, Math.floor(Math.log10(sizeOf(m))) - 1)

const tag = (m: ChangeMark) =>
  m.kind === 'net'
    ? `net ${signedSize(m.delta)}`
    : m.kind === 'shift'
      ? `shift ${sizeTag(sizeOf(m))}${shiftChanges(m) ? ` net ${signedSize(m.delta)}` : ''}`
      : markTag({ ...m, kind: m.kind })

// "del 18kb", "repl 32.7kb->58.7kb", "shift 94.2kb": gfa-tabix's markTag, as
// the JBrowse forms track names a change; the page says it in words with
// plainName. A sidecar's mark, which has no state, knows its size change and
// not its route, so a diffuse replacement off one is named net, "net +78kb":
// the bases either side of it say less than its size change.
export const changeName = (m: FormMark) =>
  isChange(m)
    ? tag(m.state === undefined && diffuse(m) ? { ...m, kind: 'net' } : m)
    : STATE_TAGS[m.kind]

const STATE_WORDS: Record<StateMark['kind'], string> = {
  uncalled: 'not aligned',
  rarer: 'another change',
  bypassed: 'another route',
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

// A change by its two sides: a deletion or insertion only where the other
// side is 0 bp, else one replaced by the other
export const sidedName = (
  refLength: number,
  altLength: number,
  size = spaced,
) =>
  refLength === 0
    ? `${size(altLength)} insertion`
    : altLength === 0
      ? `${size(refLength)} deletion`
      : `${size(refLength)} replaced by ${size(altLength)}`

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
  deletion: m => `${spaced(-m.delta)} deletion`,
  insertion: m => `${spaced(m.delta)} insertion`,
  duplication: m =>
    m.refLength > 0
      ? `${spaced(m.refLength)} replaced by ${spaced(m.altLength)}`
      : `${spaced(m.delta)} duplication`,
  inversion: m => `${spaced(m.refEnd - m.refStart)} inversion`,
  net: m => shorterOrLonger(m.delta),
  shift: m =>
    tag(m).includes(' net ')
      ? `${spaced(sizeOf(m))} realigned, ${shorterOrLonger(m.delta)}`
      : `${spaced(sizeOf(m))} realigned`,
  replacement: m => sidedName(m.refEnd - m.refStart, m.altLength),
}

const wordKind = (m: ChangeMark) =>
  m.state === undefined && diffuse(m) ? 'net' : m.kind

// A change in words for the page, where changeName's tags read as code: "18.4
// kb deletion", "12 kb replaced by 2.01 kb", "240 kb shorter", "94.2 kb
// realigned". A deletion or insertion is one whose other side is 0 bp; GSTT1's
// 37,159 bp that leave 6 bp read "37.2 kb replaced by 6 bp". The JBrowse forms
// track keeps changeName's.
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

const RANGED_SIDES: Partial<
  Record<ChangeMark['kind'], (m: ChangeMark) => (readonly [number, number])[]>
> = {
  deletion: m => [m.spread?.refLength ?? [-m.delta, -m.delta]],
  insertion: m => [m.spread?.altLength ?? [m.delta, m.delta]],
  duplication: m =>
    m.refLength > 0
      ? [
          m.spread?.refLength ?? [m.refLength, m.refLength],
          m.spread?.altLength ?? [m.altLength, m.altLength],
        ]
      : [[m.delta, m.delta]],
  inversion: m => [
    m.spread?.refLength ?? [m.refEnd - m.refStart, m.refEnd - m.refStart],
  ],
  replacement: m =>
    m.spread
      ? [m.spread.refLength, m.spread.altLength]
      : [
          [m.refEnd - m.refStart, m.refEnd - m.refStart],
          [m.altLength, m.altLength],
        ],
}

// A change named by every size the changes `alike` give it, and the sizes its
// carriers' own walks give it where they are read, where they differ once
// written: HBA's 3.81 kb insertion holds one haplotype whose insertion is
// 4.27 kb and reads "3.81–4.27 kb insertion"
export function rangedName(m: FormMark, alike: FormMark[]) {
  const sidesOf = isChange(m) ? RANGED_SIDES[wordKind(m)] : undefined
  const sizes = alike
    .filter(isChange)
    .flatMap(o => (sidesOf ? [sidesOf(o)] : []))
  const ranges = (sizes[0] ?? []).map((_, i): [number, number] => [
    sizes.reduce((least, o) => Math.min(least, o[i]![0]), Infinity),
    sizes.reduce((most, o) => Math.max(most, o[i]![1]), 0),
  ])
  const sides = ranges.map(([least, most]) => spacedRange(least, most))
  const [refSide, altSide] = ranges
  return sides.length === 0
    ? plainName(m)
    : sides.length === 2
      ? refSide?.[1] === 0
        ? `${sides[1]} insertion`
        : altSide?.[1] === 0
          ? `${sides[0]} deletion`
          : sides.join(' replaced by ')
      : `${sides[0]} ${m.kind}`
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

// The row lit in the graph before any is clicked: the commonest that carries a
// cited allele, else the commonest with a change the graph can place. CFH /
// CFHR opened on a change 1% carry under a card about a deletion 30% carry.
export function graphRow(
  panel: Pick<StructuralPanel, 'rows' | 'alleleNames'>,
  chrom: string,
) {
  const drawable = panel.rows.filter(
    r => r.haplotype !== undefined && changeWindow(r.marks, chrom),
  )
  return (
    drawable.find(r =>
      r.marks.some(m => panel.alleleNames[changeKey(m)] !== undefined),
    ) ?? drawable[0]
  )
}

const changesIn = (marks: FormMark[]) =>
  marks.filter(m => m.kind !== 'bypassed' && m.kind !== 'uncalled')

// A form whose haplotypes the graph does not align here, which no launch can
// show.
export const notAligned = (marks: FormMark[]) =>
  changesIn(marks).length === 0 && marks.some(m => m.kind === 'uncalled')

// A form's changes, largest first, then those with no size: a site it has no
// call at is one the graph does not carry the haplotype through, and a rarer
// change a state too rare to tell a form apart, which in the callset is a call
// where most have none and in the walks one that agrees with no common state.
// A form that only bypasses sites takes another route through a snarl a
// restored parent calls: the reference's length on another path (AMY1 has
// two). A cited allele comes first, so a form is named by the allele the
// page's story tells of.
function namedMarks(marks: FormMark[], cited = noneCited) {
  const named = [
    ...sizedMarks(marks),
    ...marks.filter(m => m.kind === 'inversion'),
    ...marks.filter(m => m.kind === 'rarer'),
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

// The largest change, or a cited allele, for a lane's name, with ` +N` for the
// rest, as the JBrowse forms track names it. Empty only for the reference's
// structure.
export function formLabel(
  marks: FormMark[],
  name = changeName,
  more = '',
  cited = noneCited,
) {
  const [head, ...rest] = tokens(marks, name, cited)
  return head === undefined
    ? ''
    : rest.length > 0
      ? `${head} +${rest.length}${more}`
      : head
}

// How a form differs from the reference: its largest changes, the rest
// counted, since MHC class II's forms carry 38 and a list of sizes says
// nothing.
export function describeForm(
  { marks }: Pick<StructuralForm, 'marks'>,
  name = changeName,
  more = '',
  cited = noneCited,
) {
  const all = tokens(marks, name, cited)
  const listed = all.slice(0, LISTED_CHANGES)
  return all.length === 0
    ? 'ref'
    : all.length > listed.length
      ? `${listed.join(', ')} +${all.length - listed.length}${more}`
      : listed.join(', ')
}

// A row of the page's map: the forms that differ only by changes under a tenth
// of their largest, drawn as what they all carry.
export interface PanelRow {
  // The haplotype that stands for the row. A reference row no common form has
  // stands for none.
  haplotype?: string
  members: string[]
  shares: number
  forms: number
  structure: string
  label: string
  marks: FormMark[]
  titles: string[]
}

export interface StructuralPanel {
  // forms with enough carriers to tell apart, whether or not they fit on the
  // panel
  forms: number
  lanes: PanelLane[]
  // the reference's structure first, then the commonest
  rows: PanelRow[]
  // LANE_COUNT haplotypes shared out over the forms by how many carry each,
  // every form getting one
  laneHaplotypes: string[]
  // how many haplotypes carry each lane haplotype's form, itself included
  laneAlike: Record<string, number>
  // Those whose form bypasses every site it does not delete, with a deletion
  // at least the window's length, so the graph may have no walk to draw. A
  // walk reading has no bypassed sites and never sets it.
  lanesMayDrawEmpty: string[]
  // haplotypes with no call at any site, which get no lane
  unplaced: number
  // those of them with a change running past the window
  pastEdge: number
  // whom the shares are of: those placed, and those not read whole here,
  // whose change at an edge sets them apart; then those with GRCh38's
  // structure, and those whose only change is a stretch shifted at the same
  // length
  placed: number
  reference: number
  // placed, in no row: StructuralFormsResult's leftOut, by why
  leftOut: number
  leftOutWhy: Record<LeftOut['why'], number>
  floorBp?: number
  shiftedOnly: number
  siteSpans: StructuralFormsResult['informativeSites']
  // every change a form carries, with the haplotypes that carry it over all
  // forms, commonest first, and how many carry it or a `similar` change
  changes: {
    mark: FormMark
    carriers: number
    members: string[]
    similarCarriers: number
  }[]
  // A known allele's name for each change that is one, by `changeKey`.
  alleleNames: Record<string, string>
  // each row holds exactly its changes, told apart from another's by no
  // smaller change (structuralPanel's `exact`)
  exact: boolean
  // walk pages: every placed haplotype's own changes, in a row or not
  owned?: Owner[]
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
  ].join(':')

export const placedKey = (m: FormMark) => `${changeKey(m)}@${m.start}-${m.end}`

// The haplotypes aligned at a change's site, whom its carriers are a share of
export const alignedAt = (panel: StructuralPanel, m: FormMark) =>
  (panel.siteSpans[m.site]?.aligned ?? 0) || panel.placed

const COUNTED_KINDS = new Set([
  'deletion',
  'insertion',
  'replacement',
  'net',
  'shift',
  'inversion',
  'duplication',
])

// One change sized twice: the same kind, sizes within 10%, overlapping sites.
// GSTT1's insertion is 54 kb on 190 haplotypes and 55 kb on 20. A net change
// is never similar to another, since copy numbers a repeat apart chain:
// AMY1's rare 190 kb gain read as common. A replacement's direction is part
// of it, while a shift's few bases of net change are not: AMY1's 94.2 kb
// shift is one change on 187 haplotypes, 15 of them 2.8 kb longer.
export const similar = (a: FormMark, b: FormMark) =>
  changeKey(a) === changeKey(b) ||
  (!diffuse(a) &&
    !diffuse(b) &&
    a.kind === b.kind &&
    (a.kind !== 'replacement' || gains(a) === gains(b)) &&
    Math.abs(sizeOf(a) - sizeOf(b)) <= 0.1 * Math.max(sizeOf(a), sizeOf(b)) &&
    a.start <= b.end &&
    b.start <= a.end)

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
  const all = [...changes.values()]
  return all
    .map(c => ({
      mark: c.mark,
      members: [...c.members],
      carriers: c.members.size,
      similarCarriers: new Set(
        all.filter(o => similar(o.mark, c.mark)).flatMap(o => [...o.members]),
      ).size,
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
// one change to a row, as a share of their size. PGA's 18.7 kb insertion sits
// at two points a few hundred bp apart before PGA5, a tandem copy's alignment
// placing it either way, and drew three rows of one name.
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
  (a.kind !== 'replacement' && a.kind !== 'duplication') ||
  (
    [
      [a.refLength, b.refLength],
      [a.altLength, b.altLength],
    ] as const
  ).every(
    ([x, y]) =>
      Math.abs(x - y) <= Math.max(SIDE_SLACK_BP, PLACED_SLACK * Math.max(x, y)),
  )

const placedAlike = (a: FormMark, b: FormMark) => {
  const slack = PLACED_SLACK * Math.max(sizeOf(a), sizeOf(b))
  return (
    !diffuse(a) &&
    !diffuse(b) &&
    a.kind === b.kind &&
    a.kind !== 'inversion' &&
    (a.kind !== 'replacement' || gains(a) === gains(b)) &&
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

const MAJOR_SHARE = 0.1

interface RowNaming {
  name: (m: FormMark) => string
  cited: (m: FormMark) => boolean
  // A cited allele is one change however it is sized: GSTT1's gene is a 54 kb
  // insertion on 190 haplotypes and 55 kb on 20.
  same: (m: FormMark) => string
}

// What a form's row is told apart by: a cited allele, and each change at least
// a tenth the size of its largest, or every change where the rows are exact.
// Mouse Agouti's five forms carry one 15 kb deletion and differ by insertions
// under 1 kb, and cattle KIT's eight drew seven rows named "fewer KIT
// repeats". Walks size every change, so a row of theirs holds the haplotypes
// with exactly its changes: GSTT1's 9 with its gene and a 2.16 kb inversion
// are not in the row of the gene alone.
function rowKey(f: StructuralForm, { cited, same }: RowNaming) {
  const changes = f.marks.filter(isChange)
  const floor =
    MAJOR_SHARE * changes.reduce((most, m) => Math.max(most, extent(m)), 0)
  return changes.length > 0
    ? changes
        .filter(m => cited(m) || extent(m) >= floor)
        .map(same)
        .toSorted()
        .join(' ')
    : f.marks.map(m => `${m.site}:${m.kind}`).join(' ')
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
            forms: held.forms + r.forms,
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
  reference: string[],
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
  const { name, cited, same } = naming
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
            forms: forms.length,
            structure: describeForm({ marks }, rowName, ' more', cited),
            // both of two changes named apart, where neither is a cited
            // allele, whose names may hold a comma: GSTM1's "18.4 kb
            // deletion, 18.4 kb insertion" is a row of its own beside "18.4
            // kb deletion"
            label:
              new Set(tokens(marks, rowName)).size === LISTED_CHANGES &&
              tokens(marks, rowName).length === LISTED_CHANGES &&
              !marks.some(cited)
                ? describeForm({ marks }, rowName, ' more', cited)
                : formLabel(marks, rowName, ' more', cited),
            marks,
            titles: marks.map(m =>
              cited(m) ? `${name(m)} (${sizes(m)})` : sizes(m),
            ),
          },
        ]
      : []
  })
  const rows = mergeWritten(grouped)
  const others = rows.filter(r => r.marks.length > 0 && r.shares >= minCarriers)
  const shown =
    others.length < completeSize ? others : others.slice(0, size - 1)
  const named = (label: string) => shown.filter(r => r.label === label).length
  return [
    rows.find(r => r.marks.length === 0) ?? {
      members: reference,
      shares: reference.length,
      forms: 0,
      structure: 'ref',
      label: '',
      marks: [],
      titles: [],
    },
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

// Where a walk row's change lies, for a name that would otherwise repeat: its
// haplotypes' own starts, least to most, or the start of the place a row is
// not aligned at, written by `at`
// A place as the page writes regions, 1-based: a stretch by its first base, an
// insertion by the base it follows
const firstBase = (start: number, end: number) =>
  start === end ? start : start + 1

function placedWords(m: FormMark, words: string, at: (bp: number) => string) {
  const starts = isChange(m)
    ? (m.owners ?? []).map(o => firstBase(o.start, o.end))
    : [firstBase(m.start, m.end)]
  const [least, most] = bounds(starts.map(x => [x, x])).map(at)
  return least === most
    ? `${words} at ${least}`
    : `${words} at ${least?.replace(/ Mb$/, '')}–${most}`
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

const leastMost = (values: readonly number[]) =>
  bounds(values.map(v => [v, v])).map(basePairs)

const basePairsOf = (values: readonly number[]) => {
  const [least, most] = leastMost(values)
  return least === most ? `${least} bp` : `${least}–${most} bp`
}

const atOrBetween = (one: string, many: string, values: number[]) => {
  const [least, most] = leastMost(values)
  return least === most
    ? `${one} at ${least}`
    : `${many} between ${least} and ${most}`
}

// Where each side of a written pair lies over its haplotypes, 1-based, as
// GSTM1's hover ends ": a deletion at 109,683,913–109,702,357, an insertion at
// 109,702,377", where every haplotype of the mark makes a pair
const pairWords = (marks: FormMark[]) => {
  const owners = marks.flatMap(m => (isChange(m) ? (m.owners ?? []) : []))
  const pairs = owners.flatMap(o => (o.pair ? [o.pair] : []))
  const deletions = pairs.map(p => p.deletion)
  const [start] = deletions
  const deletion =
    start &&
    deletions.every(d => d.start === start.start && d.end === start.end)
      ? `a deletion at ${basePairs(start.start + 1)}–${basePairs(start.end)}`
      : atOrBetween(
          'a deletion starting',
          'deletions starting',
          deletions.map(d => d.start + 1),
        )
  return pairs.length > 0 && pairs.length === owners.length
    ? `: ${deletion}, ${atOrBetween(
        'an insertion',
        'insertions',
        pairs.map(p => p.insertion),
      )}`
    : ''
}

const asMuchTitle = (
  spread: {
    refLength: readonly [number, number]
    altLength: readonly [number, number]
  },
  edge: string,
  over: FormMark[],
) =>
  `${basePairsOf(spread.refLength)} replaced by ${basePairsOf(spread.altLength)}${edge}${pairWords(over)}`

const repeated = (names: string[]) => (name: string) =>
  names.filter(n => n === name).length > 1

const moreChanges = (n: number) =>
  n === 1 ? ' and 1 more change' : ` and ${n} more changes`

// Walk rows: the haplotypes whose own changes read alike, a cited allele's
// name read as its words, are one row, named by its changes, largest first;
// where names of rows drawn would repeat they name every change, then where
// each lies to the ruler's precision with any place they are not aligned at,
// then to the bp, which two places never share
function writtenRows(
  forms: StructuralForm[],
  reference: string[],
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
      .toSorted((a, b) => a.m.site - b.m.site || a.word.localeCompare(b.word))
    return {
      form: f,
      marks: order.map(o => o.m),
      words: order.map(o => o.word),
      key: order.map(o => `${o.m.site}:${o.word}`).join('|'),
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
  const said = (r: WrittenRow) => {
    const changes = r.marks.filter(isChange)
    return changes.length > 0 ? changes : r.marks.slice(0, 1)
  }
  const short = (r: WrittenRow) => {
    const all = tokens(said(r), wordOf(r), cited(r))
    const [head, second] = all
    return all.length === LISTED_CHANGES && head !== second
      ? all.join(', ')
      : all.length > 1
        ? `${head}${moreChanges(all.length - 1)}`
        : (head ?? '')
  }
  const every = (r: WrittenRow) =>
    tokens(said(r), wordOf(r), cited(r)).join(', ')
  const placed = (at: (bp: number) => string) => (r: WrittenRow) =>
    tokens(r.marks, m => placedWords(m, wordOf(r)(m), at), cited(r)).join(', ')
  const stages = [
    every,
    placed(megabases(rulerDigits(window.end - window.start))),
    placed(basePairs),
  ]
  const others = rows.filter(
    r => r.marks.length > 0 && r.members.length >= minCarriers,
  )
  const drawn =
    others.length < completeSize ? others : others.slice(0, size - 1)
  const names = stages.reduce(
    (held, stage) =>
      held.map((name, i) => {
        const r = drawn[i]
        return r && repeated(held)(name) ? stage(r) : name
      }),
    drawn.map(short),
  )
  const shown = drawn.map((r, i) => {
    const label = names[i] ?? ''
    return {
      haplotype: r.haplotype,
      members: r.members,
      shares: r.members.length,
      forms: 1,
      structure: label,
      label,
      marks: r.marks,
      titles: r.marks.map((m, k) => {
        const over = r.over[k] ?? []
        const spread = unionSpread(over)
        const edge = isChange(m) ? (m.state ?? '').replace(/^[^,]*/, '') : ''
        const sizes =
          isChange(m) && spread
            ? asMuchReplaced(m)
              ? asMuchTitle(spread, edge, over)
              : `${rangedName({ ...m, spread }, [{ ...m, spread }])}${edge}`
            : writtenWordsOf(m)
        return cited(r)(m) ? `${wordOf(r)(m)} (${sizes})` : sizes
      }),
    }
  })
  const referenceRow = rows.find(r => r.marks.length === 0)
  return [
    {
      ...(referenceRow ? { haplotype: referenceRow.haplotype } : {}),
      members: referenceRow?.members ?? reference,
      shares: (referenceRow?.members ?? reference).length,
      forms: referenceRow ? 1 : 0,
      structure: 'ref',
      label: '',
      marks: [],
      titles: [],
    },
    ...shown,
  ]
}

export const leftOutCounts = (leftOut: readonly LeftOut[]) => ({
  inside: leftOut.filter(l => l.why === 'inside').length,
  past: leftOut.filter(l => l.why === 'past').length,
  partly: leftOut.filter(l => l.why === 'partly').length,
})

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
    windowBp = 0,
    alleles = [],
  }: {
    size?: number
    completeSize?: number
    withoutGenes?: ReadonlySet<string>
    windowBp?: number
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
  // A form told apart only by changes under 1% is not a lane of its own, and
  // the walks' `other` form has no structure to draw; their haplotypes are
  // among the rest.
  const told = forms.filter(
    f =>
      !f.other &&
      (!f.marks.some(m => m.kind === 'rarer') ||
        f.marks.some(m => m.kind !== 'rarer' && m.kind !== 'bypassed')),
  )
  const common = told.filter(f => f.members.length >= result.minCarriers)
  const mayDrawEmpty = (f: StructuralForm) =>
    f.bypassed > 0 &&
    f.deltas.length > 0 &&
    f.deltas.every(d => d < 0) &&
    f.bypassed + f.deltas.length === f.key.length &&
    -f.deltas[0]! >= windowBp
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
  const alike = alikeKeys(told)
  const cited = (m: FormMark) => alleleNames[changeKey(m)] !== undefined
  const lanes = (
    common.length <= completeSize ? common : common.slice(0, size)
  ).map(f => ({
    haplotype: representative(f.members, withoutGenes),
    shares: f.members.length,
    structure: describeForm(f, name, ' more', cited),
    label: formLabel(f.marks, name, ' more', cited),
    marks: f.marks,
  }))
  const laneHaplotypes = allotLanes(common, LANE_COUNT, withoutGenes)
  const seated = new Set(laneHaplotypes)
  const empty = new Set(common.filter(mayDrawEmpty).flatMap(f => f.members))
  const reference = forms
    .filter(f => !f.other && f.marks.length === 0)
    .flatMap(f => f.members)
  const rows = result.written
    ? writtenRows(told, reference, {
        size,
        completeSize,
        withoutGenes,
        minCarriers: result.minCarriers,
        alleles,
        window: result.written,
      })
    : panelRows(told, reference, {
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
        },
      })
  return rows.length > 1 || !result.written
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
        lanesMayDrawEmpty: laneHaplotypes.filter(h => empty.has(h)),
        unplaced: result.unplaced.length,
        pastEdge: result.pastEdge.length,
        placed:
          result.forms.reduce((n, f) => n + f.members.length, 0) +
          result.pastEdge.length,
        reference: reference.length,
        leftOut: leftOut.size,
        leftOutWhy: leftOutCounts(result.leftOut ?? []),
        floorBp: result.floorBp,
        shiftedOnly: result.forms
          .filter(
            f =>
              f.onlyShifts ??
              (f.marks.length > 0 && f.marks.every(m => m.kind === 'shift')),
          )
          .reduce((n, f) => n + f.members.length, 0),
        siteSpans: result.informativeSites,
        changes: changesByCarriers(result.forms),
        alleleNames,
        exact: result.written !== undefined,
        ...(result.written
          ? {
              owned: result.forms.flatMap(f =>
                f.marks.flatMap(m => (isChange(m) ? (m.owners ?? []) : [])),
              ),
            }
          : {}),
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
