// The page's wording of an answer: its sizes and shares, the headline, the
// sentence that says what a reading found, and who carries a known allele.

import {
  PATIENT_WALK_FORMS_DEADLINE_MS,
  WALK_FORMS_DEADLINE_MS,
} from './pangenomeDeadlines.ts'
import { countedChanges } from './pangenomeKnownAlleles.ts'
import { ownParts } from './pangenomeMarks.ts'
import { formatRegion } from './pangenomeRegion.ts'
import { STRUCTURAL_BP } from './pangenomeSvStates.ts'

import type { FormsError, Reading, RegionAnswer } from './pangenomeAnswer.ts'
import type { PangenomeDataset } from './pangenomeDataset.ts'
import type { KnownAllele } from './pangenomeKnownAlleles.ts'
import type { Owner } from './pangenomeMarks.ts'
import type { StructuralPanel } from './pangenomePanels.ts'
import type { WalkFormsProgress } from './pangenomeWalkForms.ts'

export const bp = (n: number) =>
  n >= 1_000_000
    ? `${Number((n / 1_000_000).toPrecision(2))} Mb`
    : n >= 1000
      ? `${Number((n / 1000).toPrecision(2))} kb`
      : `${n} bp`

const BYTE_UNITS = [
  { unit: 'GB', by: 1024 ** 3 },
  { unit: 'MB', by: 1024 ** 2 },
  { unit: 'KB', by: 1024 },
]

export function humanBytes(bytes: number) {
  const scale = BYTE_UNITS.find(s => bytes >= s.by)
  return scale
    ? `${(bytes / scale.by).toFixed(bytes / scale.by < 10 ? 1 : 0)} ${scale.unit}`
    : `${bytes} B`
}

// The graph folds at one size and the rows split out changes from the
// window's own floor, so where the two differ the caption names both
export const foldCaption = (belowBp: number, rowsFloorBp?: number) =>
  belowBp <= 0
    ? undefined
    : rowsFloorBp === undefined || rowsFloorBp === belowBp
      ? `Changes under ${bp(belowBp)} are left out.`
      : rowsFloorBp < belowBp
        ? `The graph leaves out changes under ${bp(belowBp)}, which the rows count from ${bp(rowsFloorBp)}.`
        : `The graph leaves out changes under ${bp(belowBp)}; the rows split out only changes of ${bp(rowsFloorBp)} or more.`

export const THREADS_CAPTION =
  'Each thread is one route through the graph and the haplotypes that take it.'

// The haplotypes of the read as the map counts them: those with a call here,
// in a row or in none, those not read whole and those with no call
export interface ReadGroups {
  called: number
  notReadWhole: number
  noCall: number
}

export const readGroupsText = ({ called, notReadWhole, noCall }: ReadGroups) =>
  `${called.toLocaleString('en-US')} with a call here, ${notReadWhole.toLocaleString('en-US')} not read whole here and ${noCall.toLocaleString('en-US')} with no call here`

export const rowsOnlyCaption = ({
  drawn,
  others,
}: {
  drawn: number
  others: number
}) =>
  `Drawn from the ${count(drawn, 'haplotype')} with a call here; with all ${(drawn + others).toLocaleString('en-US')} the graph is too large to draw.`

export const abridgedSummary = (n: number) =>
  `${count(n, 'haplotype')} ${n === 1 ? 'is' : 'are'} drawn in part by length alone`

// One share format for the page: a nonzero share under 1% reads "<1%".
export const percent = (n: number, of: number) =>
  n > 0 && n < of / 100 ? '<1%' : `${Math.round((100 * n) / of)}%`

const sameLengthAs = (referenceLabel: string) =>
  `the same length as ${referenceLabel} (within ${bp(STRUCTURAL_BP)})`

export const referenceRowLabel = (
  panel: Pick<StructuralPanel, 'floorBp'>,
  referenceLabel: string,
) =>
  panel.floorBp === undefined
    ? `Same length as ${referenceLabel} (within ${bp(STRUCTURAL_BP)})`
    : `No change of ${bp(panel.floorBp)} or more`

// The window in one line, for the live region: the reference's form as a
// share of the haplotypes placed, and the share left out of the rows. A
// callset's reference state is a size within 50 bp of the reference's, with
// the sequence not compared, so its share is of the haplotypes with that
// state wherever the callset calls them.
// Every haplotype of the read the map counts, the base of its shares and the
// headline's: those placed or not read whole, and those with no call
export const mapTotal = (
  panel: Pick<StructuralPanel, 'placed' | 'unplaced' | 'pastEdge'>,
) => panel.placed + panel.unplaced - panel.pastEdge

export function headline(panel: StructuralPanel, referenceLabel: string) {
  const { floorBp } = panel
  const matching = floorBp === undefined ? panel.sameLength : panel.reference
  const total = mapTotal(panel)
  const share = matching < total / 100 ? 'Under 1%' : percent(matching, total)
  const reference =
    floorBp === undefined
      ? matching === 0
        ? `No haplotype here is known to be ${sameLengthAs(referenceLabel)}.`
        : `${share} of haplotypes here are ${sameLengthAs(referenceLabel)}.`
      : panel.reference === 0
        ? `Every haplotype read in full here has a change of ${bp(floorBp)} or more.`
        : `${share} of haplotypes here have no change of ${bp(floorBp)} or more.`
  return [
    reference,
    ...(panel.leftOut > 0
      ? [
          `${percent(panel.leftOut, total)} ${leftOutSaid(panel.leftOutWhy, floorBp ?? 0)}.`,
        ]
      : []),
  ].join(' ')
}

const leftOutSaid = (
  { past, inside, partly }: Reading['leftOut'],
  floorBp: number,
) =>
  partly === 0
    ? `have a change of ${bp(floorBp)} or more that no row splits out`
    : past + inside === 0
      ? 'have no call at part of this window'
      : 'are not split into rows'

export const leftOutRowName = (
  { past, inside, partly }: Reading['leftOut'],
  floorBp: number,
) =>
  partly === 0
    ? `change of ${bp(floorBp)} or more, not split out`
    : past + inside === 0
      ? 'no call at part of this window'
      : 'not split into rows'

const has = (n: number, verb: 'has' | 'is') =>
  n === 1 ? verb : verb === 'has' ? 'have' : 'are'

// Why the haplotypes no row holds are set apart, each reason with its count
// and its words for that many
function apartReasons(
  { past, inside, partly }: Reading['leftOut'],
  floorBp: number,
  rare = 0,
  unread = 0,
) {
  return [
    {
      n: past,
      says: `a change of ${bp(floorBp)} or more running past this window`,
      verb: 'has' as const,
    },
    {
      n: inside,
      says: `a change of ${bp(floorBp)} or more inside this window`,
      verb: 'has' as const,
    },
    {
      n: partly,
      says: 'no call at part of this window',
      verb: 'has' as const,
    },
    {
      n: rare,
      says: 'a structure here that fewer than 1% share',
      verb: 'has' as const,
    },
    {
      n: unread,
      says: 'not read whole here',
      verb: 'is' as const,
    },
  ]
    .filter(r => r.n > 0)
    .map(r => ({ n: r.n, says: `${has(r.n, r.verb)} ${r.says}` }))
}

export const leftOutReasons = (leftOut: Reading['leftOut'], floorBp: number) =>
  nameList(
    apartReasons(leftOut, floorBp).map(
      r => `${r.n.toLocaleString('en-US')} ${r.says}`,
    ),
  )

// The map's rows under its rows of changes, which with them add to every
// haplotype of the read: those in no row, those left out, those not read
// whole and those with no call, each with its share of all of them, then all
// of them
export function countRows(
  panel: { rows: readonly { shares: number }[] } & Pick<
    StructuralPanel,
    'placed' | 'unplaced' | 'pastEdge' | 'leftOut' | 'leftOutWhy' | 'floorBp'
  >,
) {
  const { rows, placed, unplaced, pastEdge, leftOut } = panel
  const uncalled = unplaced - pastEdge
  const total = mapTotal(panel)
  const other =
    placed - rows.reduce((n, r) => n + r.shares, 0) - leftOut - pastEdge
  return [
    ...(other > 0
      ? [
          {
            name: 'in no row above',
            count: other,
            share: percent(other, total),
          },
        ]
      : []),
    ...(leftOut > 0
      ? [
          {
            name: leftOutRowName(panel.leftOutWhy, panel.floorBp ?? 0),
            count: leftOut,
            share: percent(leftOut, total),
            title: leftOutTitle(panel),
          },
        ]
      : []),
    ...(pastEdge > 0
      ? [
          {
            name: 'not read whole here',
            count: pastEdge,
            share: percent(pastEdge, total),
            title: `${pastEdge} of ${total} haplotypes have a change reaching beyond the window's edge that was not read whole`,
          },
        ]
      : []),
    ...(uncalled > 0
      ? [
          {
            name: 'with no call here',
            count: uncalled,
            share: percent(uncalled, total),
            title: `No call for ${uncalled} of ${total} haplotypes in this window`,
          },
          { name: 'all haplotypes here', count: total },
        ]
      : []),
  ]
}

export const leftOutTitle = (
  panel: Pick<StructuralPanel, 'leftOutWhy' | 'floorBp'>,
) =>
  `Not split into rows: ${leftOutReasons(panel.leftOutWhy, panel.floorBp ?? 0)}${
    panel.leftOutWhy.past > 0
      ? '. A change running past this window not read whole puts its haplotype among those not read whole here'
      : ''
  }`

// "an" before a size read aloud from a vowel: 8, 11, 18 and 80 to 89 of any
// unit, "an 18.4 kb deletion"
const article = (words: string) =>
  /^(?:8|1[18](?!\d))/.test(words) ? 'an' : 'a'

const hasChange = (change: string) =>
  change.includes(' replaced by ')
    ? `has ${change}`
    : `has ${article(change)} ${change}`

const count = (n: number, noun: string) =>
  `${n.toLocaleString('en-US')} ${noun}${n === 1 ? '' : 's'}`

// What a window with no map says: the haplotypes called in it share one
// structure. Those with no call are counted apart, as are those with no call
// but a change reaching past the window, not read whole (at chr9:40.25 Mb the
// graph calls 22 of its 462), those the rows would leave out, and those with
// a structure fewer than 1% share. One set apart is named, with its change
// where one change sets it apart: at chr5:117.45 Mb, HG04115#2's 2.88 kb
// deletion inside the window. Where every haplotype called is set apart, the
// sentence is their reasons alone.
export function readingSentence(reading: Reading, referenceLabel: string) {
  const whose = reading.source === 'walks' ? 'graph' : 'callset'
  const { floorBp, rareCarriers } = reading
  const setApart = reading.setApart.concat(
    rareCarriers.map(haplotype => ({ haplotype })),
  )
  // a walk reading compares those not read whole too, set apart as such
  const unread = reading.source === 'walks' ? reading.pastEdge : 0
  const reasons = apartReasons(
    reading.leftOut,
    floorBp ?? 0,
    rareCarriers.length,
    unread,
  )
  const leftOut = reasons.reduce((n, r) => n + r.n, 0)
  const unaligned = reading.matrixRows.omitted.length - unread
  const uncalled = unaligned - (reading.pastEdge - unread)
  const called = reading.haplotypes - unaligned
  const compared = called - leftOut
  const whom =
    unaligned > 0
      ? `the ${count(called, 'haplotype')} the ${whose} calls here`
      : `the ${whose}'s ${count(reading.haplotypes, 'haplotype')}`
  const among =
    leftOut > 0 ? `${compared.toLocaleString('en-US')} of ${whom}` : whom
  const here = unaligned === 0 ? ' here' : ''
  const [one] = setApart
  const subject = `${among.charAt(0).toUpperCase()}${among.slice(1)}`
  const whole =
    reading.nonReferenceMajority > 0
      ? `${subject} ${compared === 1 ? 'has' : 'share'} one structure${here}, which differs from ${referenceLabel} at ${count(reading.nonReferenceMajority, 'site')}.`
      : floorBp === undefined
        ? `${subject}${here} ${has(compared, 'is')} ${sameLengthAs(referenceLabel)}.`
        : `${subject}${here} ${has(compared, 'has')} no change of ${bp(floorBp)} or more.`
  const counted = nameList(
    reasons.map(r => `${r.n.toLocaleString('en-US')} ${r.says}`),
  )
  const noneCompared = compared === 0 && leftOut > 0
  const apart = [
    ...(noneCompared
      ? []
      : reasons.length > 1
        ? [`Of the other ${leftOut.toLocaleString('en-US')}, ${counted}.`]
        : reasons.length === 1
          ? [
              leftOut === 1 && setApart.length === 1 && one
                ? `The other, ${one.haplotype}, ${one.change ? hasChange(one.change) : reasons[0]!.says}.`
                : leftOut === 1
                  ? `The other haplotype ${reasons[0]!.says}.`
                  : `The other ${leftOut.toLocaleString('en-US')} ${reasons[0]!.says}.`,
            ]
          : []),
    ...(uncalled > 0
      ? [`The ${whose} has no call for ${uncalled.toLocaleString('en-US')}.`]
      : []),
    ...(reading.pastEdge > unread
      ? [
          `${reading.pastEdge.toLocaleString('en-US')} ${has(reading.pastEdge, 'is')} not read whole here.`,
        ]
      : []),
  ]
    .map(s => ` ${s}`)
    .join('')
  const every =
    reasons.length === 1
      ? `${whom.charAt(0).toUpperCase()}${whom.slice(1)} ${reasons[0]!.says}.`
      : `Of ${whom}, ${counted}.`
  return `${noneCompared ? every : whole}${apart}`
}

// A panel this small names its carriers; a larger one counts them.
const NAMED_PANEL_MAX = 30

// A haplotype as a reader knows it: cattle by breed, mouse strains with the
// slash the sidecar's names cannot hold.
function haplotypeName(dataset: PangenomeDataset, h: string) {
  const name = h.replace(/_T2T$/, ' (T2T)')
  return (
    dataset.graphVcf?.rows?.labels[h] ??
    (dataset.underscoreIsSlash ? name.replaceAll('_', '/') : name)
  )
}

function nameList(names: string[]) {
  return names.length <= 2
    ? names.join(' and ')
    : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}

// Who in the window carries each change an allele is counted by. On a walk
// page each placed haplotype is counted once, by the set of those changes its
// own walk makes, in a row or not: GSTM1's "the deletion without a copy
// beside it" and "the deletion with an insertion of a copy beside it" share no
// haplotype. Else the changes are read off the map's rows, so the box and the
// rows count the same haplotypes. A count is only ever of this read's
// haplotypes: where some are not read whole here, any of them could carry it,
// so none is stated
export function carriersHere(
  dataset: PangenomeDataset,
  allele: KnownAllele,
  panel: StructuralPanel | undefined,
  panelHaplotypes: string[],
  notReadWhole = 0,
) {
  const counted = countedChanges(allele)
  const said =
    notReadWhole > 0
      ? []
      : panel?.owned
        ? ownCarriers(counted, panel.owned).map(
            ({ label, members }) =>
              `${label}: ${countSaid(dataset, panel, members, panelHaplotypes)}`,
          )
        : panel
          ? counted.flatMap(change => {
              const members = new Set(
                panel.rows
                  .filter(r => r.marks.some(change.is))
                  .flatMap(r => r.members),
              )
              return members.size > 0
                ? [
                    `${change.label}: ${countSaid(dataset, panel, members, panelHaplotypes)}`,
                  ]
                : []
            })
          : []
  return said.length > 0
    ? `Here, ${said.join('; ')}.`
    : notReadWhole > 0
      ? 'Not every haplotype is read whole in this window, so no total of its carriers is given here.'
      : ''
}

// Each set of an allele's counted changes some haplotype's own walk makes,
// with the haplotypes that make exactly that set: "the deletion without a copy
// beside it", "the deletion with an insertion of a copy beside it"
function ownCarriers(
  counted: ReturnType<typeof countedChanges>,
  owned: readonly Owner[],
) {
  const carried = new Map<string, number[]>()
  for (const o of owned.flatMap(ownParts)) {
    counted.forEach((change, i) => {
      const held = carried.get(o.haplotype) ?? []
      if (change.isOwn(o) && !held.includes(i)) {
        carried.set(o.haplotype, held.concat(i))
      }
    })
  }
  const sets = new Map<string, { indices: number[]; members: Set<string> }>()
  for (const [haplotype, indices] of carried) {
    const sorted = indices.toSorted((a, b) => a - b)
    const key = sorted.join(',')
    const held = sets.get(key) ?? { indices: sorted, members: new Set() }
    held.members.add(haplotype)
    sets.set(key, held)
  }
  const labelOf = (i: number) => counted[i]?.label ?? ''
  return [...sets.values()]
    .toSorted(
      (a, b) =>
        (a.indices[0] ?? 0) - (b.indices[0] ?? 0) ||
        a.indices.length - b.indices.length,
    )
    .map(({ indices, members }) => {
      const [first, ...rest] = indices.map(labelOf)
      return {
        label:
          rest.length > 0
            ? `${first} with ${nameList(rest)}`
            : counted.length > 1
              ? (counted[indices[0] ?? 0]?.without ?? `${first} alone`)
              : (first ?? ''),
        members,
      }
    })
}

function countSaid(
  dataset: PangenomeDataset,
  panel: StructuralPanel,
  members: ReadonlySet<string>,
  panelHaplotypes: string[],
) {
  const others = panelHaplotypes.filter(h => !members.has(h))
  const named = (haplotypes: string[]) =>
    nameList(haplotypes.map(h => haplotypeName(dataset, h)))
  return panelHaplotypes.length > NAMED_PANEL_MAX
    ? `${members.size} of the ${panel.placed} haplotypes (${percent(members.size, panel.placed)})`
    : others.length > 0 && others.length <= 3 && members.size > others.length
      ? `all but ${named(others)}`
      : named([...members])
}

const readingPhase = ({
  phase,
  widenedBp,
}: Extract<WalkFormsProgress, { stage: 'reading' }>) => {
  const over = widenedBp ? ` over the ${bp(widenedBp)} their changes span` : ''
  return phase === 'records'
    ? "Finding where the window's changes end"
    : phase === 'cutting'
      ? `Decoding the haplotypes' walks${over}`
      : phase === 'departures'
        ? `Tracing each haplotype's walk${over}`
        : `Reading the haplotypes' walks${over}`
}

export const readingStage = (progress?: WalkFormsProgress) =>
  progress?.stage === 'edges'
    ? `Reading past the window's edges, ${progress.done} of ${progress.total}`
    : progress?.stage === 'placing'
      ? 'Placing the haplotypes'
      : readingPhase(progress ?? { stage: 'reading' })

const seconds = (ms: number) => `${ms / 1000} s`

export function formsErrorNote(
  { name, fitsBp, zoomHelps }: FormsError,
  patient = false,
) {
  return name === 'WalkFormsTooLarge'
    ? zoomHelps
      ? `This window holds more of the graph than the page can read at once. ${
          fitsBp === undefined
            ? 'Narrow it to map it here.'
            : `A window of about ${bp(fitsBp)} or less maps here.`
        }`
      : 'The haplotypes leave the reference too often over this window for the page to read them, usually where a repeat collapses. Narrowing it will not help.'
    : name === 'WalkFormsTooSlow'
      ? patient
        ? `Reading this window had not finished after ${seconds(PATIENT_WALK_FORMS_DEADLINE_MS)}. Narrow it to map it here, or open it in JBrowse.`
        : `Reading this window took longer than ${seconds(WALK_FORMS_DEADLINE_MS)} on this device.`
      : 'This window could not be read here. Open it in JBrowse.'
}

// What the live region reads out when an answer arrives. It sits outside the
// answer, which remounts per question, so a screen reader hears each one.
export function spoken(answer: RegionAnswer, referenceLabel: string) {
  const { reading, formsError } = answer
  const said = reading?.panel
    ? headline(reading.panel, referenceLabel)
    : reading
      ? readingSentence(reading, referenceLabel)
      : formsError
        ? formsErrorNote(formsError)
        : ''
  return `${answer.title ?? formatRegion(answer.region)}. ${said}`.trim()
}
