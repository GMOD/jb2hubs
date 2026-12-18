// The page's wording of an answer: its sizes, the graph's caption and what it
// says while it reads.

import {
  PATIENT_WALK_FORMS_DEADLINE_MS,
  WALK_FORMS_DEADLINE_MS,
} from './pangenomeDeadlines.ts'
import { formatRegion } from './pangenomeRegion.ts'
import { STRUCTURAL_BP } from './pangenomeSvStates.ts'

import type { FormsError, RegionAnswer } from './pangenomeAnswer.ts'
import type { StructuralPanel } from './pangenomePanels.ts'
import type { WalkFormsProgress } from './pangenomeWalkForms.ts'

export const bp = (n: number) =>
  n >= 1_000_000
    ? `${Number((n / 1_000_000).toPrecision(2))} Mb`
    : n >= 1000
      ? `${Number((n / 1000).toPrecision(2))} kb`
      : `${n} bp`

// A window where no haplotype's walk has a change from the reference's at the
// floor; CHM13 is left out here as everywhere on the page (the Method fold)
export const followsReferenceNote = (referenceLabel: string, floorBp: number) =>
  `No haplotype here has a change of ${bp(floorBp)} or more from ${referenceLabel}.`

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

export const referenceRowLabel = (
  panel: Pick<StructuralPanel, 'floorBp'>,
  referenceLabel: string,
) =>
  panel.floorBp === undefined
    ? `Same length as ${referenceLabel} (within ${bp(STRUCTURAL_BP)})`
    : `No change of ${bp(panel.floorBp)} or more`

const count = (n: number, noun: string) =>
  `${n.toLocaleString('en-US')} ${noun}${n === 1 ? '' : 's'}`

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
export function spoken({ title, region, formsError }: RegionAnswer) {
  const said = formsError ? formsErrorNote(formsError) : ''
  return `${title ?? formatRegion(region)}. ${said}`.trim()
}
