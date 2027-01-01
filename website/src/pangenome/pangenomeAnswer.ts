// What the region box on /pangenomes/<id> answers: the window a gene or region
// names, what it opens as, and where the dataset publishes a structural-state
// sidecar, the forms its haplotypes carry there. `check-pangenome-launches`
// asks the same function, so it boots what the page offers; a focused row opens
// the Haplotypes launch's lanes in another order.

import { lanePitch } from 'hubtools/lanePitch'

import { compared, tooManyUnplaced } from './pangenomeComplex.ts'
import { unlistedExamples } from './pangenomeExamples.ts'
import { graphSourceOf } from './pangenomeGraphSource.ts'
import { overlapsAllele } from './pangenomeKnownAlleles.ts'
import {
  MAX_LANES,
  haplotypeLanesForRegion,
  laneAbout,
  WALK_LANE_PITCH,
  rowsReference,
  lanesPageUrl,
  locusLanesPageUrl,
  locusLanesUrl,
  misreadIn,
  onWrongCopy,
  onWrongGraph,
  regionLaunches,
  walkLanesWrongIn,
} from './pangenomeLinks.ts'
import { lanesAlone } from './pangenomeLocusLanes.ts'
import { markLook } from './pangenomeMapLooks.ts'
import { isChange } from './pangenomeMarks.ts'
import { rowMembers } from './pangenomeMemberNames.ts'
import {
  commonestFirst,
  leadHaplotype,
  structuralPanel,
  unchanged,
} from './pangenomePanels.ts'
import { groupName, referenceRowLabel } from './pangenomeProse.ts'
import {
  formatRegion,
  placeRegion,
  resolveRegion,
  sequenceNames,
  typedRefName,
  wholeSequence,
} from './pangenomeRegion.ts'
import {
  minCarriersFor,
  structuralForms,
  withoutHaplotypes,
} from './pangenomeSvStates.ts'
import { isUnread, showsSmallChanges } from './pangenomeWindow.ts'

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
  floorBp?: number
  matrixRows: MatrixRows
  // walks only (pangenomeComplex.ts)
  tooManyUnplaced: boolean
  // walks only: the compared haplotypes aligned in the window
  aligned: string[]
}

export interface ReadHooks {
  onProgress?: (progress: WalkFormsProgress) => void
  // the reader stopped this window's read: the answer without it
  stopped?: boolean
}

export interface FormsError {
  name: string
  fitsBp?: number
  zoomHelps: boolean
}

export interface RegionAnswer {
  region: ParsedRegion
  // The window asked, where a change runs past it and the answer is of `region`,
  // the window that holds the changes whole. The page says so in words, so it is
  // unset where only a stretch with no call runs past.
  widenedFrom?: ParsedRegion
  // The example's name or the gene's symbol; a bare region has none.
  title?: string
  // Drawn where there is a reading; `named` are those the question names.
  genes: WindowGene[]
  // Whether the window has a coding gene, which is what its lanes draw: `genes`
  // holds a typed one that codes for nothing too
  codes: boolean
  named: string[]
  example?: PangenomeExample
  // The dataset's known alleles in the window, unless it is too wide for any
  // one to be what it is about.
  alleles: KnownAllele[]
  // Undefined without a sidecar, and for a window that the page doesn't read
  // (isUnread)
  reading?: Reading
  formsError?: FormsError
  // The window is on a `wrongCopy` locus, so it has no reading and no launch
  wrongCopy?: boolean
  // The window is on a `wrongGraph` locus, so it has no launch and no graph
  wrongGraph?: boolean
  launches: LaunchLink[]
}

async function readWalks(
  dataset: PangenomeDataset,
  walksUrl: string,
  region: ParsedRegion,
  signal?: AbortSignal,
  { onProgress, stopped }: ReadHooks = {},
  readsPaths = true,
) {
  const { WalkFormsStopped, walkForms } =
    await import('./pangenomeWalkFormsClient.ts')
  if (stopped) {
    throw new WalkFormsStopped()
  }
  const { eventsUrl, movedCopiesUrl } = dataset
  const forms = await walkForms(
    {
      walksUrl,
      eventsUrl,
      readsPaths,
      movedCopiesUrl,
      region,
    },
    signal,
    { onProgress },
  )
  if (!forms) {
    return undefined
  }
  const placed = forms.forms.reduce((n, f) => n + f.members.length, 0)
  return {
    source: 'walks' as const,
    haplotypes: placed + forms.unplaced.length,
    forms,
  }
}

// A walk read past gfa-tabix's budgets, past its deadline or stopped by the
// reader, or a worker or file that failed: the answer keeps its launches and says
// the forms could not be read. Tested by name, which survives the worker.
const WALKS_UNREAD = new Set([
  'WalkFormsTooLarge',
  'WalkFormsTooSlow',
  'WalkFormsStopped',
  'WorkerFailed',
  'HttpError',
  'FileUnreachable',
  'NotInFile',
  'MovedCopiesUnread',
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
// `readsPaths` asks the haplotypes' paths for the rows, in less time, and gives
// undefined where they can't tell them
const readStructuralForms = (
  dataset: PangenomeDataset,
  region: ParsedRegion,
  signal?: AbortSignal,
  hooks?: ReadHooks,
  readsPaths?: boolean,
) =>
  dataset.walksUrl === undefined
    ? readCallset(dataset.svStatesUrl, region, signal)
    : readWalks(dataset, dataset.walksUrl, region, signal, hooks, readsPaths)

const allelesIn = (dataset: PangenomeDataset, region: ParsedRegion) =>
  isUnread(region)
    ? []
    : dataset.knownAlleles.filter(a => overlapsAllele(a, region))

// Whether the walk file's read says that its window grew to where rows show no
// small changes, which it does before its slow part
export const outgrewSmallChanges = (progress: WalkFormsProgress) =>
  progress.stage === 'reading' &&
  progress.widenedBp !== undefined &&
  !showsSmallChanges({ start: 0, end: progress.widenedBp })

// The haplotypes' paths show a window's rows, or that it has none. The walk file is
// read where they can't be, and where they leave too many haplotypes unknown to list
// rows: its read can go on over a large insertion just past the edge and have them.
// One after the other: begun beside the paths, the walk file's read took the
// processor from them, and HLA-DRB1's rows came later for a read that was then
// dropped.
//
// The paths leave out the small changes that rows show in a window under 25 kb, so
// such a window has the walk file read first. Where a change runs past it the read
// goes on to its end, HLA-A's from 23 kb to 96, and over 25 kb the paths have all
// that its rows show. The walk file's read tells how far it goes before its slow
// part, so the paths are asked then, beside it. The first to have the page gives it,
// and the other is dropped: the paths by seconds, unless a request of theirs stalls.
// The paths alone can't tell, since they can grow a window that the walk file
// doesn't (chr17:46.46 Mb).
//
// The walk file's read can still find a change there too wide for any read and go
// back to the window asked. That comes at its end, so the paths' wider page is shown:
// APOBR's of 55 kb for 24, and no other of the 3,114 genes asked at under 25 kb
async function readForms(
  dataset: PangenomeDataset,
  asked: ParsedRegion,
  signal?: AbortSignal,
  hooks?: ReadHooks,
) {
  const found = new AbortController()
  const reading = signal
    ? AbortSignal.any([signal, found.signal])
    : found.signal
  const grown = Promise.withResolvers<undefined>()
  const pageOfWalks = async () => {
    const read = await readStructuralForms(
      dataset,
      asked,
      reading,
      {
        ...hooks,
        onProgress: progress => {
          hooks?.onProgress?.(progress)
          if (outgrewSmallChanges(progress)) {
            grown.resolve(undefined)
          }
        },
      },
      false,
    )
    // only a read of the paths can have no answer
    return answerOf(dataset, asked, read!)
  }
  // The page of the paths, or undefined where the walk file has to give it. Beside
  // the walk file's read, that one tells its progress, the longer of the two
  const pageOfPaths = async (walksBegun: boolean) => {
    const read = await readStructuralForms(
      dataset,
      asked,
      reading,
      walksBegun ? undefined : hooks,
    ).catch((e: unknown) => {
      // The walk file's read is on its way, or has ended. With none begun, only a
      // crash leaves the time for one. A question that is dropped has no page, also
      // where that read has failed
      if (
        !signal?.aborted &&
        (walksBegun || (e instanceof Error && e.name === 'WorkerFailed'))
      ) {
        return undefined
      }
      throw e
    })
    const answer = read && answerOf(dataset, asked, read)
    return answer?.reading.tooManyUnplaced ? undefined : answer
  }
  try {
    if (dataset.walksUrl === undefined) {
      return await pageOfWalks()
    }
    if (!showsSmallChanges(asked)) {
      return (await pageOfPaths(false)) ?? (await pageOfWalks())
    }
    const ofWalks = pageOfWalks()
    const small = await Promise.race([ofWalks, grown.promise])
    if (small) {
      return small
    }
    const ofPaths = pageOfPaths(true).then(page => page ?? ofWalks)
    // The first to have a page. A walk file's read that fails leaves it to the
    // paths, which end with its error where they have none
    return await Promise.race([
      ofWalks.catch((e: unknown) => {
        if (signal?.aborted) {
          throw e
        }
        return ofPaths
      }),
      ofPaths,
    ])
  } finally {
    found.abort()
  }
}

// What a read of a window's forms says of it
function answerOf(
  dataset: PangenomeDataset,
  asked: ParsedRegion,
  read: NonNullable<Awaited<ReturnType<typeof readStructuralForms>>>,
) {
  const { source } = read
  const region = read.forms.widened
    ? { ...asked, ...read.forms.widened }
    : asked
  const misread = misreadIn(dataset, region)
  const forms = withoutHaplotypes(read.forms, misread)
  const haplotypes = read.haplotypes - misread.size
  const alleles = allelesIn(dataset, region)
  const panel = structuralPanel(forms, {
    withoutGenes: new Set(dataset.haplotypesWithoutGenes ?? []),
    alleles,
  })
  const aligned = forms.aligned
    ? compared(forms.aligned, dataset.reference.label)
    : undefined
  const gapped = new Set(forms.gapped)
  const reading: Reading = {
    source,
    haplotypes,
    panel,
    pastEdge: forms.pastEdge.length,
    notReadWhole: forms.pastEdge,
    tooManyUnplaced: tooManyUnplaced(
      aligned,
      panel?.rows ??
        forms.forms.map(f => ({
          members: f.members.filter(h => !gapped.has(h)),
        })),
    ),
    aligned: aligned ?? [],
    floorBp: forms.floorBp,
    matrixRows: {
      order: forms.forms.flatMap(f => f.members),
      omitted: forms.unplaced,
      misread: [...misread],
    },
  }
  const widenedFrom = read.forms.changesRunPast ? asked : undefined
  return { reading, region, alleles, widenedFrom }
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
  return !isUnread(region)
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

// The example a typed name opens before any gene lookup: a listed one, or,
// by its name and not its window, a locus off the list with lanes of its own
// (`regionAnswer`)
export function featuredExample(
  dataset: PangenomeDataset,
  examples: PangenomeExample[],
  text: string,
) {
  const own = exampleFor(
    unlistedExamples(dataset).filter(e =>
      dataset.loci.some(l => l.id === e.id && l.lanes),
    ),
    text,
  )
  return (
    exampleFor(examples, text) ??
    (own && own.region !== text.trim() ? own : undefined)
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
  // and no locus off the example list. A locus off the list with lanes of its
  // own (AMY1) answers to its own name before the gene lookup, as a listed
  // example does: NCBI files "AMY1" as a synonym of AMY1A, which would
  // otherwise take the name, so the locus's lanes could not be asked for.
  const sequences = dataset.graphBrowser.chromosomes
  const resolve = (typed: string) =>
    resolveRegion(typed, symbol =>
      import('./pangenomeGeneIndex.ts').then(({ geneLookup }) =>
        geneLookup(dataset.reference.geneIndexUrl, sequences, signal)(symbol),
      ),
    )
  const whole = wholeSequence(text, sequences, typedRefName)
  const featured = whole ? undefined : featuredExample(dataset, examples, text)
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
    widenedFrom: undefined,
  }
  // A locus with lanes of its own shows them and no rows or graph of its
  // walks, so the page does not read them: AMY1's read took seconds only to
  // say its changes are not listed.
  const own = locusLanesOf(dataset, { example })
  // Lanes made from the assemblies' own sequence are true where the
  // walks are not (C4)
  const alone = lanesAlone(own)
  const askedWrong = !alone && onWrongCopy(dataset, placedRegion)
  const [answered, askedGenes] = await Promise.all([
    isUnread(placedRegion) || own || askedWrong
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
  // A window beside the locus whose changes run into it reads on over it
  const wrongCopy =
    askedWrong || (!alone && onWrongCopy(dataset, answered.region))
  const wrongGraph = !alone && onWrongGraph(dataset, answered.region)
  const { reading, region, alleles, widenedFrom, formsError } = wrongCopy
    ? { ...unread, alleles: [], formsError: undefined }
    : answered
  const listed =
    region === placedRegion
      ? askedGenes
      : await readGenes(dataset, region, signal)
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
  const namedGenes = genes
    .filter(g => (symbol ? g.symbol === symbol : asksFor(g)))
    .map(g => g.symbol)
  return {
    region,
    ...(widenedFrom ? { widenedFrom } : {}),
    title,
    genes,
    codes: listed.length > 0,
    named: namedGenes,
    example,
    alleles,
    reading,
    formsError,
    wrongCopy,
    wrongGraph,
    // a locus whose lanes stand for it opens them alone
    launches:
      wrongCopy || wrongGraph || alone
        ? []
        : regionLaunches(
            dataset,
            {
              ...region,
              label: title ?? formatRegion(region),
              genes: namedGenes,
            },
            reading?.panel?.lanes.map(l => l.haplotype),
            reading && inRowOrder(reading),
          ),
  }
}

// The callset's rows as the page has its own, and then the haplotypes in none
function inRowOrder({ panel, matrixRows }: Reading): MatrixRows {
  const rows = panel?.rows.flatMap(r => r.members) ?? []
  const placed = new Set(matrixRows.order)
  return {
    ...matrixRows,
    order: [
      ...new Set([...rows.filter(h => placed.has(h)), ...matrixRows.order]),
    ],
  }
}

// A dataset with no walks has no graph a row could light, so its rows are not
// buttons.
export const rowsFocusable = (dataset: PangenomeDataset) =>
  graphSourceOf(dataset) !== undefined

const reachesEdge = (
  { start, end }: { start: number; end: number },
  window: { start: number; end: number },
) => start <= window.start || end >= window.end

// The page's rows that have a lane. One whose haplotypes are unknown up to an
// edge of the window has none: a lane of theirs ends short of it, or lies on
// another copy, as HG00097#2's at 12.02 Mb drew SPAG11B and DEFB103B under
// hg38's SPAG11A and DEFB103A. Its own haplotypes' stretches say so, since one is
// drawn over all alike to it: at KIR 14 haplotypes unknown at one base were drawn
// unknown from the edge 417 bp before it, and had no lane
const lanedRows = ({ region, reading }: RegionAnswer) =>
  (reading?.panel?.rows ?? []).filter(
    r =>
      !r.marks.some(
        m => m.kind === 'uncalled' && reachesEdge(m.own ?? m, region),
      ),
  )

// The lane put on top: the picked row's, where it has one
function topLane(answer: RegionAnswer, picked?: string) {
  const rows = lanedRows(answer)
  return leadHaplotype(
    { rows, alleleNames: answer.reading?.panel?.alleleNames ?? {} },
    rows.find(r => r.haplotype === picked)?.haplotype,
  )
}

// The lanes a page's gene rows draw, in the order the map under them uses
export function syntenyLanes(
  dataset: PangenomeDataset,
  answer: RegionAnswer,
  picked?: string,
) {
  const referenceLabel = dataset.reference.label
  const { floorBp, rows: mapped = [] } = answer.reading?.panel ?? {}
  const rows = lanedRows(answer)
  // past the most lanes drawn it is the rarest rows that have none, never the
  // one with no change nor the one a launch opens on
  const top = topLane(answer, picked)
  const kept = new Set(
    [
      ...new Set([
        ...rows.filter(r => unchanged(r) || r.haplotype === top),
        ...commonestFirst(rows),
      ]),
    ].slice(0, MAX_LANES),
  )
  const lanes = rows
    .filter(r => kept.has(r))
    .map(r => {
      const place = mapped.findIndex(m => m.haplotype === r.haplotype)
      const members = rowMembers(dataset, r.members)
      return {
        haplotype: r.haplotype,
        group: groupName(place, r.cited, members),
        place: groupName(place, [], members),
        alike: r.members.length,
        name: r.label || referenceRowLabel({ floorBp }, referenceLabel),
      }
    })
  // The map draws the row with no change first and the rest as the panel
  // built them, and the gene rows read the same way, so a row is in the same
  // place in both: at CYP2D6 the CYP2D6*5 row was second here and third in the
  // map, a glance apart on one screen. The lead row is still what the JBrowse
  // launch opens on top, where one view is asked for and not two to read down
  return lanes
}

// Each lane's changes as the map under the rows draws them, which
// `check-pangenome-graphs` holds the lanes to, by the lane's own haplotype: a
// row's haplotypes make a change at places a few bases apart, and the lane is one
// of them
export function laneChanges(
  dataset: PangenomeDataset,
  answer: RegionAnswer,
  picked?: string,
) {
  const drawn = new Set(
    syntenyLanes(dataset, answer, picked).map(l => l.haplotype),
  )
  return Object.fromEntries(
    lanedRows(answer)
      .filter(r => drawn.has(r.haplotype))
      .map(({ haplotype, marks }) => [
        haplotype,
        marks.map(m => {
          if (!isChange(m)) {
            const { start, end } = m.own ?? m
            return { look: markLook(m), start, end }
          }
          const own = m.owners?.find(o => o.haplotype === haplotype) ?? m
          return {
            look: markLook(m),
            start: own.start,
            end: own.end,
            // with the reference's bases it keeps in among them
            own: own.altLength + own.end - own.start - own.refLength,
          }
        }),
      ]),
  )
}

// The display leaves out an end of a lane that stands past a gap of a quarter of
// the window and is under a twentieth of what the lane matches: SIGLEC14, on the
// haplotypes that add 16 kb beside it. With a tenth of the window more on each
// side an end is a twelfth of it at least
const LANES_FLANK = 1 / 10

// The window the lanes draw: the answer's with a flank on each side, a wider one
// where a row adds more at one place than the window is long. The display would
// take the two sides of that for two places and draw one: HP's row that adds 65
// kb, in 50 kb, lost HP
function lanesRegion(dataset: PangenomeDataset, answer: RegionAnswer) {
  const { chrom, start, end } = answer.region
  const added = lanedRows(answer)
    .flatMap(r => r.marks)
    .reduce(
      (most, m) =>
        isChange(m)
          ? Math.max(most, m.spread?.altLength[1] ?? m.altLength)
          : most,
      0,
    )
  const pad = Math.ceil(
    Math.max(LANES_FLANK * (end - start), (1.05 * added - (end - start)) / 2),
  )
  const whole = dataset.graphBrowser.chromosomes.find(c => c.name === chrom)
  return {
    chrom,
    start: Math.max(0, start - pad),
    end: Math.min(whole?.length ?? Infinity, end + pad),
  }
}

const labelledLanes = (
  dataset: PangenomeDataset,
  answer: RegionAnswer,
  picked?: string,
) =>
  syntenyLanes(dataset, answer, picked).map(l => ({
    haplotype: l.haplotype,
    label: l.group,
    about: laneAbout(l),
  }))

// The lanes of the locus the answer is the example of, where it has its own
export const locusLanesOf = (
  dataset: PangenomeDataset,
  { example }: Pick<RegionAnswer, 'example'>,
) => (example ? dataset.loci.find(l => l.id === example.id)?.lanes : undefined)

// Those, or in a window typed over a locus whose walk lanes are wrong, that
// locus's: its gene copies drawn rightly, beside the window's own rows. A
// window too wide to list its rows gets none
export const ownLanesIn = (dataset: PangenomeDataset, answer: RegionAnswer) =>
  locusLanesOf(dataset, answer) ??
  (answer.reading && walkLanesWrongIn(dataset, answer.region)?.lanes)

export function lanesLaunch(
  dataset: PangenomeDataset,
  answer: RegionAnswer,
  picked?: string,
) {
  const own = ownLanesIn(dataset, answer)
  if (own) {
    return locusLanesUrl(dataset, own)
  }
  if (walkLanesWrongIn(dataset, answer.region)) {
    return undefined
  }
  const lanes = labelledLanes(dataset, answer, picked)
  return haplotypeLanesForRegion(
    dataset,
    {
      ...lanesRegion(dataset, answer),
      label: answer.title ?? formatRegion(answer.region),
    },
    lanes.map(l => l.haplotype),
    topLane(answer, picked),
    // JBrowse has no hover to say which haplotype is drawn
    Object.fromEntries(
      lanes.map(l => [l.haplotype, `${l.label} · ${l.haplotype}`]),
    ),
  )
}

export function lanesFrameUrl(
  dataset: PangenomeDataset,
  answer: RegionAnswer,
  picked?: string,
  colours?: Readonly<Record<string, string>>,
) {
  const own = ownLanesIn(dataset, answer)
  return own
    ? locusLanesPageUrl(dataset, own)
    : lanesPageUrl(
        dataset,
        lanesRegion(dataset, answer),
        labelledLanes(dataset, answer, picked),
        topLane(answer, picked),
        colours,
      )
}

// The header link's hover. A locus with lanes of its own has no rows to pick
// and its bands join neighbouring rows, not the reference
export const ROWS_SYNTENY_TITLE =
  "One lane per row's haplotype against the reference, the picked row's on top"
export const OWN_SYNTENY_TITLE = 'The same rows in JBrowse'

export function syntenyLinkTitle(
  dataset: PangenomeDataset,
  answer: RegionAnswer,
) {
  return ownLanesIn(dataset, answer) ? OWN_SYNTENY_TITLE : ROWS_SYNTENY_TITLE
}

// The lanes fold under an answer, and its header link. A locus with lanes of
// its own shows them even where its rows are withheld (`withoutRows`); any
// other window shows the walk lanes beside its rows, and where its changes
// are not listed links to none. Their ribbons join haplotypes by graph node,
// which pairs AMY1's gene copies wrongly, so a window over AMY1 shows that
// locus's own lanes.
export function lanesFold(
  dataset: PangenomeDataset,
  answer: RegionAnswer,
  {
    unplaced,
    picked,
    colours,
  }: {
    unplaced: boolean
    picked?: string
    // the colour the graph lights each row it lights in, so the gene rows
    // carry the same square the map does beside the same row
    colours?: Readonly<Record<string, string>>
  },
) {
  if (answer.wrongCopy) {
    return undefined
  }
  const own = ownLanesIn(dataset, answer)
  if (own) {
    return {
      title: own.title,
      src: locusLanesPageUrl(dataset, own),
      reference: undefined,
      launchUrl: locusLanesUrl(dataset, own),
      expectedHeight: (own.rowHeight ?? lanePitch(true)) * own.rows.length,
      about: own.about,
      figure: own.figure,
      // they stand for their locus, not for a window typed over it
      alone: lanesAlone(locusLanesOf(dataset, answer)),
      withoutRows: true,
      // what a visitor came to see, whether or not the window has rows below
      startsOpen: true,
    }
  }
  const src =
    dataset.walksUrl && !walkLanesWrongIn(dataset, answer.region)
      ? lanesFrameUrl(dataset, answer, picked, colours)
      : undefined
  const { length } = syntenyLanes(dataset, answer)
  return src
    ? {
        // One heading everywhere. "Genes on N haplotypes" counted the rows
        // drawn, not the haplotypes they stand for, so at GSTM1 it read "Genes
        // on 2 haplotypes" over two rows labelled 70 haplotypes and 305
        title: 'One haplotype of each group',
        src,
        // whose line the display draws again above each row but the first
        reference: length > 1 ? rowsReference(dataset) : undefined,
        aligned: rowsReference(dataset),
        launchUrl: unplaced ? undefined : lanesLaunch(dataset, answer, picked),
        expectedHeight: WALK_LANE_PITCH * (length + 1),
        about: undefined,
        figure: undefined,
        alone: false,
        // its rows are withheld for the haplotypes unknown there, and each lane
        // is right
        withoutRows: answer.wrongGraph === true,
        // First on the page and open (Colin, 2027-01-01), but on human only where
        // the window has a coding gene for its lanes to show. No other species'
        // haplotypes have genes of their own, so their genes are the reference's
        startsOpen:
          dataset.graphBrowser.haplotypeGenesUrl === undefined || answer.codes,
      }
    : undefined
}
