// What the region box on /pangenomes/<id> answers: the window a gene or region
// names, what it opens as, and where the dataset publishes a structural-state
// sidecar, the forms its haplotypes carry there. `check-pangenome-launches`
// asks the same function, so it boots what the page offers; a focused row opens
// the Haplotypes launch's lanes in another order.

import { PATIENT_WALK_FORMS_DEADLINE_MS } from './pangenomeDeadlines.ts'
import { unlistedExamples } from './pangenomeExamples.ts'
import { overlapsAllele } from './pangenomeKnownAlleles.ts'
import {
  MAX_LANES,
  haplotypeLanesForRegion,
  laneLabel,
  lanesPageUrl,
  regionLaunches,
} from './pangenomeLinks.ts'
import {
  leadHaplotype,
  leftOutCounts,
  sidedName,
  structuralPanel,
} from './pangenomePanels.ts'
import { referenceRowLabel } from './pangenomeProse.ts'
import {
  formatRegion,
  placeRegion,
  resolveRegion,
  sequenceNames,
  typedRefName,
  wholeSequence,
} from './pangenomeRegion.ts'
import { minCarriersFor, structuralForms } from './pangenomeSvStates.ts'
import { isWide } from './pangenomeWindow.ts'

import type { PangenomeDataset } from './pangenomeDataset.ts'
import type { PangenomeExample } from './pangenomeExamples.ts'
import type { KnownAllele } from './pangenomeKnownAlleles.ts'
import type { LaunchLink, MatrixRows } from './pangenomeLinks.ts'
import type { StructuralPanel } from './pangenomePanels.ts'
import type { ParsedRegion, WindowGene } from './pangenomeRegion.ts'
import type { WalkFormsProgress } from './pangenomeWalkForms.ts'

export interface Reading {
  // the graph's walks where it publishes a walk file, else the callset's sidecar
  source: 'walks' | 'callset'
  haplotypes: number
  // Undefined where nothing in the window tells the haplotypes apart.
  panel?: StructuralPanel
  pastEdge: number
  // those `pastEdge` counts
  notReadWhole: string[]
  // the reasons the haplotypes no row could hold are set apart, and those with
  // a structure fewer than 1% share and no such reason
  leftOut: ReturnType<typeof leftOutCounts>
  // those the rows would leave out, each with its one change inside the
  // window in words where that is what sets it apart
  setApart: { haplotype: string; change?: string }[]
  floorBp?: number
  rareCarriers: string[]
  nonReferenceMajority: number
  matrixRows: MatrixRows
}

export interface ReadHooks {
  onProgress?: (progress: WalkFormsProgress) => void
  patient?: boolean
}

export interface FormsError {
  name: string
  fitsBp?: number
  zoomHelps: boolean
}

export interface RegionAnswer {
  region: ParsedRegion
  // The window asked, where the walks' changes ran past it and the answer is
  // of `region`, the window that holds them whole.
  widenedFrom?: ParsedRegion
  // The example's name or the gene's symbol; a bare region has none.
  title?: string
  // Drawn where there is a reading; `named` are those the question names.
  genes: WindowGene[]
  named: string[]
  example?: PangenomeExample
  // The dataset's known alleles in the window, unless it is too wide for any
  // one to be what it is about.
  alleles: KnownAllele[]
  // Undefined without a sidecar, and past MAX_DETAIL_WINDOW_BP, where the forms
  // would be hundreds of singletons.
  reading?: Reading
  formsError?: FormsError
  launches: LaunchLink[]
}

async function readWalks(
  walksUrl: string,
  region: ParsedRegion,
  signal?: AbortSignal,
  { onProgress, patient }: ReadHooks = {},
) {
  const { walkForms } = await import('./pangenomeWalkFormsClient.ts')
  const forms = await walkForms({ walksUrl, region }, signal, {
    onProgress,
    deadlineMs: patient ? PATIENT_WALK_FORMS_DEADLINE_MS : undefined,
  })
  const placed = forms.forms.reduce((n, f) => n + f.members.length, 0)
  return {
    source: 'walks' as const,
    haplotypes: placed + forms.unplaced.length,
    forms,
  }
}

// A walk read past gfa-tabix's budgets, or past its deadline on a slow
// machine, or a worker or file that failed: the answer keeps its launches and
// says the forms could not be read. Tested by name, which survives the worker.
const WALKS_UNREAD = new Set([
  'WalkFormsTooLarge',
  'WalkFormsTooSlow',
  'WorkerFailed',
  'HttpError',
  'FileUnreachable',
  'NotInFile',
])

async function readCallset(
  svStatesUrl: string,
  region: ParsedRegion,
  signal?: AbortSignal,
) {
  const { openSvStates } = await import('./pangenomeSvStatesFile.ts')
  const { haplotypes, rows } = await openSvStates(svStatesUrl).query(
    region.chrom,
    region.start,
    region.end,
    signal,
  )
  return {
    source: 'callset' as const,
    haplotypes: haplotypes.length,
    forms: structuralForms(rows, haplotypes, minCarriersFor(haplotypes.length)),
  }
}

// A window's forms from the graph's own walks where it has a walk file, which
// give exact lengths, else from the callset's sidecar. Either reader, and
// @gmod/tabix with it, loads on the first reading rather than with the page.
const readStructuralForms = (
  dataset: PangenomeDataset,
  region: ParsedRegion,
  signal?: AbortSignal,
  hooks?: ReadHooks,
) =>
  dataset.walksUrl === undefined
    ? readCallset(dataset.svStatesUrl, region, signal)
    : readWalks(dataset.walksUrl, region, signal, hooks)

const allelesIn = (dataset: PangenomeDataset, region: ParsedRegion) =>
  isWide(region)
    ? []
    : dataset.knownAlleles.filter(a => overlapsAllele(a, region))

async function readForms(
  dataset: PangenomeDataset,
  asked: ParsedRegion,
  signal?: AbortSignal,
  hooks?: ReadHooks,
) {
  const { source, haplotypes, forms } = await readStructuralForms(
    dataset,
    asked,
    signal,
    hooks,
  )
  const region = forms.widened ? { ...asked, ...forms.widened } : asked
  const alleles = allelesIn(dataset, region)
  const leftOut = [...(forms.leftOut ?? []), ...(forms.otherLeftOut ?? [])]
  const said = new Set(leftOut.map(l => l.haplotype))
  const reading: Reading = {
    source,
    haplotypes,
    panel: structuralPanel(forms, {
      withoutGenes: new Set(dataset.haplotypesWithoutGenes ?? []),
      windowBp: region.end - region.start,
      alleles,
    }),
    pastEdge: forms.pastEdge.length,
    notReadWhole: forms.pastEdge,
    leftOut: leftOutCounts(leftOut),
    setApart: leftOut.map(l =>
      l.change
        ? {
            haplotype: l.haplotype,
            change: sidedName(l.change.refLength, l.change.altLength),
          }
        : { haplotype: l.haplotype },
    ),
    floorBp: forms.floorBp,
    rareCarriers: forms.rareCarriers.filter(h => !said.has(h)),
    nonReferenceMajority: forms.nonReferenceMajority,
    matrixRows: {
      order: forms.forms.flatMap(f => f.members),
      omitted: forms.unplaced,
    },
  }
  return { reading, region, alleles }
}

// The box gave up, or the next question dropped this one.
export const cancelled = (error: unknown) =>
  error instanceof DOMException &&
  (error.name === 'TimeoutError' || error.name === 'AbortError')

// A server that refused a read or never answered it, or a file without the
// window's sequence, told apart by name since a name survives the worker
const unreadable = (e: unknown) =>
  e instanceof Error &&
  (e.name === 'HttpError' ||
    e.name === 'FileUnreachable' ||
    e.name === 'NotInFile')

function ifUnreadable<T>(fallback: T) {
  return (error: unknown) => {
    if (!unreadable(error)) {
      throw error
    }
    return fallback
  }
}

// Genes dress the glyph, so an unreadable gene source draws it without them.
async function readGenes(
  dataset: PangenomeDataset,
  region: ParsedRegion,
  signal?: AbortSignal,
) {
  return !isWide(region)
    ? import('./pangenomeRefSeqGenes.ts').then(({ refSeqGenesInWindow }) =>
        refSeqGenesInWindow(
          dataset.reference.geneGffUrl,
          region,
          sequenceNames(region.chrom, dataset.graphBrowser.chromosomes),
          signal,
        ).catch(ifUnreadable([])),
      )
    : []
}

// An example asked for by its label or one of its names: GSTT1 sits on an alt
// contig that mygene places on no chromosome, and LPA's own span with flanks
// is wider than the map draws, while their examples answer both. The names are
// listed, not split out of the label, whose words opened mouse's "Agouti (a)"
// for a typed "a" and cattle's "BoLA class I" for "class". A name of one or
// two letters is matched in its own case, since fly's `w` is white and `W` is
// another gene.
export function exampleFor(examples: PangenomeExample[], text: string) {
  const asked = text.trim()
  const lower = asked.toLowerCase()
  return examples.find(
    e =>
      e.region === asked ||
      [e.label, ...e.names].some(
        name =>
          name === asked || (name.length > 2 && name.toLowerCase() === lower),
      ),
  )
}

function formsErrorOf(e: Error): FormsError {
  return {
    name: e.name,
    ...('fitsBp' in e && typeof e.fitsBp === 'number'
      ? { fitsBp: e.fitsBp }
      : {}),
    zoomHelps: !('zoomHelps' in e) || e.zoomHelps !== false,
  }
}

export async function regionAnswer(
  dataset: PangenomeDataset,
  examples: PangenomeExample[],
  text: string,
  signal?: AbortSignal,
  hooks?: ReadHooks,
): Promise<RegionAnswer> {
  // A sequence name as the file writes it first, so no example's name can
  // stand in front of one; in any other case only after no gene has the name,
  // and no locus off the example list.
  const sequences = dataset.graphBrowser.chromosomes
  const resolve = (typed: string) =>
    resolveRegion(typed, symbol =>
      import('./pangenomeGeneIndex.ts').then(({ geneLookup }) =>
        geneLookup(dataset.reference.geneIndexUrl, sequences, signal)(symbol),
      ),
    )
  const whole = wholeSequence(text, sequences, typedRefName)
  const featured = whole ? undefined : exampleFor(examples, text)
  const named = whole ?? (await resolve(featured?.region ?? text))
  const unlisted = named
    ? undefined
    : exampleFor(unlistedExamples(dataset), text)
  const example = featured ?? unlisted
  const asked =
    named ??
    (unlisted && (await resolve(unlisted.region))) ??
    wholeSequence(text, sequences)
  if (!asked) {
    throw new Error(
      `"${text}" is neither a region nor a gene on one of this graph's sequences`,
    )
  }
  const { symbol, gene, ...placed } = asked
  const placedRegion = placeRegion(placed, sequences)
  if (!placedRegion) {
    throw new Error(`${formatRegion(asked)} is not in the graph`)
  }
  const title = example?.label ?? symbol
  const unread = {
    reading: undefined,
    region: placedRegion,
    alleles: allelesIn(dataset, placedRegion),
  }
  const [{ reading, region, alleles, formsError }, askedGenes] =
    await Promise.all([
      isWide(placedRegion)
        ? { ...unread, formsError: undefined }
        : readForms(dataset, placedRegion, signal, hooks).then(
            read => ({ ...read, formsError: undefined }),
            (e: unknown) => {
              if (e instanceof Error && WALKS_UNREAD.has(e.name)) {
                return { ...unread, formsError: formsErrorOf(e) }
              }
              throw e
            },
          ),
      readGenes(dataset, placedRegion, signal),
    ])
  const widened = region !== placedRegion
  const listed = widened ? await readGenes(dataset, region, signal) : askedGenes
  const genes =
    symbol && gene && !listed.some(g => g.symbol === symbol)
      ? [...listed, { symbol, ...gene }]
      : listed
  // An example's label names a family as often as a gene: CFHR, HBA, KIR,
  // DEFB and HLA- name their genes by prefix, and in any case, since RefSeq
  // names cattle's BoLA-DQ genes BOLA-. A word of one or two letters is a
  // gene's whole symbol: HP, mouse's a, fly's w.
  const asks = [
    ...(example?.label.split(/[\s/,()]+/) ?? []),
    ...(example?.names ?? []),
  ].filter(t => /^[A-Za-z][A-Za-z0-9-]*$/.test(t))
  const asksFor = (g: WindowGene) =>
    asks.some(t =>
      t.length > 2
        ? g.symbol.toUpperCase().startsWith(t.toUpperCase())
        : g.symbol === t,
    )
  return {
    region,
    ...(widened ? { widenedFrom: placedRegion } : {}),
    title,
    genes,
    named: genes
      .filter(g => (symbol ? g.symbol === symbol : asksFor(g)))
      .map(g => g.symbol),
    example,
    alleles,
    reading,
    formsError,
    launches: regionLaunches(
      dataset,
      { ...region, label: title ?? formatRegion(region) },
      reading?.panel?.lanes.map(l => l.haplotype),
      reading?.matrixRows,
    ),
  }
}

// A dataset with no walks has no graph a row could light, so its rows are not
// buttons.
export const rowsFocusable = (dataset: PangenomeDataset) =>
  Boolean(dataset.walksUrl)

export function syntenyLanes(
  { reading }: RegionAnswer,
  referenceLabel: string,
  picked?: string,
) {
  const panel = reading?.panel
  const lead = leadHaplotype(panel, picked)
  const forms = (panel?.rows ?? []).flatMap(r =>
    r.haplotype && panel
      ? [
          {
            haplotype: r.haplotype,
            alike: r.members.length,
            name: r.label || referenceRowLabel(panel, referenceLabel),
          },
        ]
      : [],
  )
  return [
    ...forms.filter(f => f.haplotype === lead),
    ...forms.filter(f => f.haplotype !== lead),
  ].slice(0, MAX_LANES)
}

const labelledLanes = (
  dataset: PangenomeDataset,
  answer: RegionAnswer,
  picked?: string,
) =>
  syntenyLanes(answer, dataset.reference.label, picked).map(l => ({
    haplotype: l.haplotype,
    label: laneLabel(l),
  }))

export function lanesLaunch(
  dataset: PangenomeDataset,
  answer: RegionAnswer,
  picked?: string,
) {
  const lanes = labelledLanes(dataset, answer, picked)
  return haplotypeLanesForRegion(
    dataset,
    { ...answer.region, label: answer.title ?? formatRegion(answer.region) },
    lanes.map(l => l.haplotype),
    leadHaplotype(answer.reading?.panel, picked),
    Object.fromEntries(lanes.map(l => [l.haplotype, l.label])),
  )
}

export const lanesFrameUrl = (
  dataset: PangenomeDataset,
  answer: RegionAnswer,
  picked?: string,
) =>
  lanesPageUrl(
    dataset,
    answer.region,
    labelledLanes(dataset, answer, picked),
    leadHaplotype(answer.reading?.panel, picked),
  )
