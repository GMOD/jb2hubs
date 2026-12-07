// The page's wording of an answer: its sizes and shares, the headline, the
// sentence that says what a reading found, and who carries a known allele.

import { countedChanges } from './pangenomeKnownAlleles.ts'
import { sizeOf } from './pangenomeMarks.ts'
import { alignedAt, nameChange, similar } from './pangenomePanels.ts'
import { formatRegion } from './pangenomeRegion.ts'

import type { Reading, RegionAnswer } from './pangenomeAnswer.ts'
import type { PangenomeDataset } from './pangenomeDataset.ts'
import type { KnownAllele } from './pangenomeKnownAlleles.ts'
import type { FormMark } from './pangenomeMarks.ts'
import type { StructuralPanel } from './pangenomePanels.ts'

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

export const foldCaption = (belowBp: number) =>
  belowBp > 0 ? `Changes under ${bp(belowBp)} are left out.` : undefined

export const steps = (n: number) =>
  n >= 1000 ? `${Number((n / 1000).toPrecision(2))} k` : `${n}`

// One share format for the page: a nonzero share under 1% reads "<1%".
export const percent = (n: number, of: number) =>
  n > 0 && n < of / 100 ? '<1%' : `${Math.round((100 * n) / of)}%`

const LEAST_FLOOR_BP = 50

const stated = (floorBp?: number) => (floorBp ?? 0) > LEAST_FLOOR_BP

export const referenceRowLabel = (
  panel: Pick<StructuralPanel, 'floorBp'>,
  referenceLabel: string,
) =>
  stated(panel.floorBp)
    ? `Each change gains or loses under ${bp(panel.floorBp ?? 0)}`
    : `${referenceLabel}'s structure`

export const countHeading = (
  panel: Pick<StructuralPanel, 'exact' | 'floorBp'>,
) =>
  panel.exact && !stated(panel.floorBp)
    ? 'haplotypes with exactly these'
    : 'haplotypes'

// A change at least this share of the haplotypes aligned at its site carry is
// common enough to lead the headline.
const COMMON_SHARE = 0.05

// The window in one line, for the live region: its largest common change, as a
// share of the haplotypes aligned at its site, and the reference's form as a
// share of those placed. The largest leads because AMY1's commonest was a 79 bp
// deletion beside a 94 kb one, and a shifted pair leads only when nothing else
// does.
export function headline(panel: StructuralPanel, referenceLabel: string) {
  const named = panel.changes.filter(c => c.mark.kind !== 'shift')
  const alignedAtAny = (m: FormMark) =>
    named
      .filter(c => similar(c.mark, m))
      .reduce((most, c) => Math.max(most, alignedAt(panel, c.mark)), 0)
  const largest = named
    .filter(c => c.similarCarriers >= COMMON_SHARE * alignedAtAny(c.mark))
    .toSorted((a, b) => sizeOf(b.mark) - sizeOf(a.mark))[0]
  const lead =
    largest &&
    named
      .filter(c => similar(c.mark, largest.mark))
      .toSorted((a, b) => b.carriers - a.carriers)[0]
  const top = lead ?? named[0] ?? panel.changes[0]
  const [carriers, aligned] = lead
    ? [lead.similarCarriers, alignedAtAny(lead.mark)]
    : top
      ? [top.carriers, alignedAt(panel, top.mark)]
      : [0, 1]
  const floorBp = panel.floorBp ?? 0
  const shifted =
    panel.shiftedOnly > 0
      ? `${percent(panel.shiftedOnly, panel.placed)} have ${stated(floorBp) ? `${referenceLabel}'s` : 'its'} length with a stretch aligned elsewhere`
      : ''
  const share =
    panel.reference < panel.placed / 100
      ? 'Under 1%'
      : percent(panel.reference, panel.placed)
  const reference = stated(floorBp)
    ? panel.reference === 0
      ? `In no haplotype here does each change gain or lose under ${bp(floorBp)}${shifted ? `; ${shifted}` : ''}.`
      : `In ${share.toLowerCase()} of haplotypes here, each change gains or loses under ${bp(floorBp)}${shifted ? `, and ${shifted}` : ''}.`
    : panel.reference === 0
      ? `No haplotype here has ${referenceLabel}'s structure${shifted ? `; ${shifted}` : ''}.`
      : `${share} of haplotypes here have ${referenceLabel}'s structure${shifted ? `, and ${shifted}` : ''}.`
  return [
    ...(top && carriers >= COMMON_SHARE * aligned
      ? [
          `${lead ? 'Largest common' : 'Commonest'} change: ${nameChange(panel, top.mark)}, in ${percent(carriers, aligned)} of haplotypes aligned there.`,
        ]
      : []),
    reference,
    ...(panel.leftOut > 0
      ? [
          `${percent(panel.leftOut, panel.placed)} ${leftOutSaid(panel.leftOutWhy, floorBp)}.`,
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
      ? 'are aligned to only part of this window'
      : 'are not split into rows'

export const leftOutRowName = (
  { past, inside, partly }: Reading['leftOut'],
  floorBp: number,
) =>
  partly === 0
    ? `change of ${bp(floorBp)} or more, not split out`
    : past + inside === 0
      ? 'aligned to only part of this window'
      : 'not split into rows'

const has = (n: number, verb: 'has' | 'is') =>
  n === 1 ? verb : verb === 'has' ? 'have' : 'are'

export function leftOutReasons(
  { past, inside, partly }: Reading['leftOut'],
  floorBp: number,
) {
  return nameList([
    ...(past > 0
      ? [
          `${past} ${has(past, 'has')} a change of ${bp(floorBp)} or more running past this window`,
        ]
      : []),
    ...(inside > 0
      ? [
          `${inside} ${has(inside, 'has')} a change of ${bp(floorBp)} or more inside this window`,
        ]
      : []),
    ...(partly > 0
      ? [`${partly} ${has(partly, 'is')} aligned to only part of this window`]
      : []),
  ])
}

export const leftOutTitle = (
  panel: Pick<StructuralPanel, 'leftOutWhy' | 'floorBp'>,
) =>
  `Not split into rows: ${leftOutReasons(panel.leftOutWhy, panel.floorBp ?? 0)}${
    panel.leftOutWhy.past > 0
      ? '. A change running past this window gets no row here, since its far end lies outside it'
      : ''
  }`

const count = (n: number, noun: string) =>
  `${n.toLocaleString('en-US')} ${noun}${n === 1 ? '' : 's'}`

// What a window with no map says: the haplotypes called in it share one
// structure. Those with no call are counted apart, as are those with no call
// but a change reaching past the window, not read whole (at chr9:40.25 Mb the
// graph calls 22 of its 462), and those the rows would leave out.
export function readingSentence(reading: Reading, referenceLabel: string) {
  const whose = reading.source === 'walks' ? 'graph' : 'callset'
  const floorBp = reading.floorBp ?? 0
  const { past, inside, partly } = reading.leftOut
  const leftOut = past + inside + partly
  const unaligned = reading.matrixRows.omitted.length
  const uncalled = unaligned - reading.pastEdge
  const called = reading.haplotypes - unaligned
  const compared = called - leftOut
  const among =
    leftOut > 0
      ? `${compared.toLocaleString('en-US')} of the ${count(called, 'haplotype')} the ${whose} calls here`
      : unaligned > 0
        ? `the ${count(called, 'haplotype')} the ${whose} calls here`
        : `the ${whose}'s ${reading.haplotypes} haplotypes`
  const here = leftOut === 0 && unaligned === 0 ? ' here' : ''
  const whole =
    reading.nonReferenceMajority === 0 && stated(floorBp)
      ? `In ${among}${here}, each change gains or loses under ${bp(floorBp)}.`
      : `${among.charAt(0).toUpperCase()}${among.slice(1)} ${compared === 1 ? 'has' : 'share'} ${
          reading.nonReferenceMajority > 0
            ? `one structure${here}, which differs from ${referenceLabel} at ${count(reading.nonReferenceMajority, 'site')}`
            : `${referenceLabel}'s structure${here}`
        }.`
  const apart = [
    ...(leftOut > 0
      ? [
          `The other ${leftOut.toLocaleString('en-US')} ${has(leftOut, 'is')} set apart: ${leftOutReasons(reading.leftOut, floorBp)}.`,
        ]
      : []),
    ...(uncalled > 0
      ? [`The ${whose} has no call for ${uncalled.toLocaleString('en-US')}.`]
      : []),
    ...(reading.pastEdge > 0
      ? [
          `${reading.pastEdge.toLocaleString('en-US')} ${has(reading.pastEdge, 'is')} not read whole here.`,
        ]
      : []),
  ]
    .map(s => ` ${s}`)
    .join('')
  const rare =
    reading.rareCarriers > 0
      ? ` ${count(reading.rareCarriers, 'haplotype')} also ${reading.rareCarriers === 1 ? 'carries' : 'carry'} something rarer.`
      : ''
  return `${whole}${apart}${rare}`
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

// Who in the window carries each change an allele is counted by, read off the
// map's rows, so the box and the rows count the same haplotypes: GSTM1's
// deletion is in its rows of 305 and 82, not in 390 of the sidecar's. Where
// no row carries it, a walk reading states no count, and a callset reading
// the allele's own `inPanel`, read off that callset.
export function carriersHere(
  dataset: PangenomeDataset,
  allele: KnownAllele,
  panel: StructuralPanel | undefined,
  panelHaplotypes: string[],
) {
  const said = panel
    ? countedChanges(allele).flatMap(change =>
        carriersOf(dataset, panel, change, panelHaplotypes),
      )
    : []
  return said.length > 0
    ? `Here, ${said.join('; ')}.`
    : panel?.exact
      ? ''
      : `In this panel: ${allele.inPanel}.`
}

function carriersOf(
  dataset: PangenomeDataset,
  panel: StructuralPanel,
  change: ReturnType<typeof countedChanges>[number],
  panelHaplotypes: string[],
) {
  const members = new Set(
    panel.rows.filter(r => r.marks.some(change.is)).flatMap(r => r.members),
  )
  const others = panelHaplotypes.filter(h => !members.has(h))
  const named = (haplotypes: string[]) =>
    nameList(haplotypes.map(h => haplotypeName(dataset, h)))
  return members.size > 0
    ? [
        `${change.label}: ${
          panelHaplotypes.length > NAMED_PANEL_MAX
            ? `${members.size} of the ${panel.placed} haplotypes (${percent(members.size, panel.placed)})`
            : others.length > 0 &&
                others.length <= 3 &&
                members.size > others.length
              ? `all but ${named(others)}`
              : named([...members])
        }`,
      ]
    : []
}

// What the live region reads out when an answer arrives. It sits outside the
// answer, which remounts per question, so a screen reader hears each one.
export function spoken(answer: RegionAnswer, referenceLabel: string) {
  const { reading } = answer
  const said = reading?.panel
    ? headline(reading.panel, referenceLabel)
    : reading
      ? readingSentence(reading, referenceLabel)
      : ''
  return `${answer.title ?? formatRegion(answer.region)}. ${said}`.trim()
}
