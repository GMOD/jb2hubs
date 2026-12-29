#!/usr/bin/env node
// Holds the /pangenomes pages to known places (website/pangenome-config/known-places.tsv):
// a real variant must stay stated, and a place that once showed a false loss must stay
// free of it. Each row asks what one surface says, with the page's own reader over the
// hosted file that the dataset or the hosted config names, so a switch to a new file is
// tested by itself.
//
//   rows    the forms the page's map and rows are made from (walk file or sv-states
//           sidecar), and where a page read from a walk file has no rows, the changes
//           its strip draws, each haplotype's own from 50 bp on
//   table   the variant table the dataset names (its VCF), read by region
//   events  the confirmed event marks the hosted graph config names
//
// The rows surface is also held to gfa-to-tabix's table of the variants the graphs
// draw (--shared, scripts/check-deletions/known-variants.tsv): a `deleted` row's loss
// is listed with both ends within 1 kb, in `least` haplotypes or more, and a `not`
// row's loss for no haplotype. A row of our own with the same ends takes its place.
//
// Usage: node scripts/checkKnownPlaces.ts [--table file.tsv] [--shared file.tsv] [--only substring]
// Exit 0 when every row holds, 1 on a finding, 2 when something could not be read.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import {
  Worker,
  isMainThread,
  parentPort,
  workerData,
} from 'node:worker_threads'

import { WalkFile } from '../website/node_modules/@gmod/gfa-tabix/esm/index.js'
import { outgrewSmallChanges } from '../website/src/pangenome/pangenomeAnswer.ts'
import {
  compared,
  tooManyUnplaced,
} from '../website/src/pangenome/pangenomeComplex.ts'
import { PANGENOME_DATASETS } from '../website/src/pangenome/pangenomeDataset.ts'
import { differencesOf } from '../website/src/pangenome/pangenomeDiffers.ts'
import { overlapsAllele } from '../website/src/pangenome/pangenomeKnownAlleles.ts'
import {
  misreadIn,
  onCutInCells,
  pathsHold,
  onWrongCopy,
} from '../website/src/pangenome/pangenomeLinks.ts'
import { movedCopiesFile } from '../website/src/pangenome/pangenomeMovedCopies.ts'
import { structuralPanel } from '../website/src/pangenome/pangenomePanels.ts'
import { sequenceNames } from '../website/src/pangenome/pangenomeRegion.ts'
import {
  EXCLUDED_SAMPLES,
  minCarriersFor,
  structuralForms,
  withoutHaplotypes,
} from '../website/src/pangenome/pangenomeSvStates.ts'
import { openSvStates } from '../website/src/pangenome/pangenomeSvStatesFile.ts'
import {
  fileRefName,
  tabixFile,
} from '../website/src/pangenome/pangenomeTabix.ts'
import { walkFile } from '../website/src/pangenome/pangenomeWalkCut.ts'
import {
  countedOf,
  readHaplotypes,
  readWalkForms,
} from '../website/src/pangenome/pangenomeWalkForms.ts'
import {
  MAX_DETAIL_WINDOW_BP,
  MAX_READ_BP,
  showsSmallChanges,
} from '../website/src/pangenome/pangenomeWindow.ts'

import type { PangenomeDataset } from '../website/src/pangenome/pangenomeDataset.ts'
import type { ParsedRegion } from '../website/src/pangenome/pangenomeRegion.ts'
import type { StructuralFormsResult } from '../website/src/pangenome/pangenomeSvStates.ts'

const root = path.resolve(import.meta.dirname, '..')
export const TABLE = path.join(
  root,
  'website/pangenome-config/known-places.tsv',
)

// gfa-to-tabix's table as its main branch has it; --shared reads a file instead
const SHARED =
  'https://raw.githubusercontent.com/GMOD/gfa-to-tabix/main/scripts/check-deletions/known-variants.tsv'

async function textOf(from: string) {
  if (!from.startsWith('https://')) {
    return fs.readFileSync(from, 'utf8')
  }
  const res = await fetch(from, { signal: AbortSignal.timeout(60_000) })
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${from}`)
  }
  return res.text()
}

// A loss or replacement this long, stated at a `none` place, is a finding
const LOSS_BP = 1000
const AT_ONCE = 8
// Reading walks is CPU, so the rows are shared among this many threads
const THREADS = 4

const SURFACES = ['rows', 'table', 'events'] as const
const KINDS = ['deletion', 'insertion', 'inversion'] as const
type Surface = (typeof SURFACES)[number]
type Kind = (typeof KINDS)[number]

export const COLUMNS = [
  'name',
  'dataset',
  'surface',
  'window',
  'haplotype',
  'expect',
  'kind',
  'start',
  'end',
  'off',
  'haplotypes',
  'why',
  'until',
] as const

export interface Place {
  name: string
  dataset: string
  surface: Surface
  chrom: string
  // the window, 1-based, both ends in it
  from: number
  to: number
  // a name, or `*` for any
  haplotype: string
  // undefined expects `none`
  states?: {
    kind: Kind
    start: number
    end: number
    off: number
    haplotypes: number
    exact?: boolean
  }
  // no row lists it, for the reason `why` gives, and the page's strip shows it
  unlisted?: boolean
  // nor does a strip, since too many haplotypes are unknown there
  withheld?: boolean
  // of a `none` place: only a loss with these ends is a finding
  ends?: { start: number; end: number; off: number }
  why: string
  until: string
}

// One change a surface states for one haplotype, `start` and `end` 1-based
export interface Statement {
  haplotype: string
  start: number
  end: number
  // reference bases the change takes out, and bases it puts in
  refLength: number
  altLength: number
  inverted?: boolean
}

function count(text: string, what: string) {
  const n = Number(text.replaceAll(',', ''))
  if (!text || !Number.isInteger(n) || n < 0) {
    throw new Error(`${what} is not a count: "${text}"`)
  }
  return n
}

export function parsePlaces(text: string): Place[] {
  const [header, ...lines] = text
    .split('\n')
    .filter(l => l.trim() && !l.startsWith('#'))
  if (header !== COLUMNS.join('\t')) {
    throw new Error(`the table's header is not ${COLUMNS.join(' ')}`)
  }
  if (lines.length === 0) {
    throw new Error('the table has no rows')
  }
  return lines.map(line => {
    const cells = line.split('\t')
    if (cells.length < COLUMNS.length - 1) {
      throw new Error(`too few columns: ${line}`)
    }
    const row = (column: (typeof COLUMNS)[number]) =>
      cells[COLUMNS.indexOf(column)] ?? ''
    const at = /^([^:]+):([\d,]+)-([\d,]+)$/.exec(row('window'))
    const surface = SURFACES.find(s => s === row('surface'))
    if (!at || !surface || !row('why')) {
      throw new Error(`bad window, surface or why: ${line}`)
    }
    const kind = KINDS.find(k => k === row('kind'))
    if (
      row('expect') !== 'none' &&
      (!['states', 'unlisted', 'withheld'].includes(row('expect')) || !kind)
    ) {
      throw new Error(
        `expect is none, or states, unlisted or withheld with a kind: ${line}`,
      )
    }
    return {
      name: row('name'),
      dataset: row('dataset'),
      surface,
      chrom: at[1]!,
      from: count(at[2]!, 'window start'),
      to: count(at[3]!, 'window end'),
      haplotype: row('haplotype'),
      unlisted: row('expect') === 'unlisted',
      withheld: row('expect') === 'withheld',
      states:
        row('expect') !== 'none'
          ? {
              kind: kind!,
              start: count(row('start'), `${row('name')} start`),
              end: count(row('end'), `${row('name')} end`),
              off: count(row('off'), `${row('name')} off`),
              // `=3` is exactly 3, `3` is 3 or more
              exact: row('haplotypes').startsWith('='),
              haplotypes: Math.max(
                1,
                count(
                  row('haplotypes').replace('=', ''),
                  `${row('name')} haplotypes`,
                ),
              ),
            }
          : undefined,
      ends:
        row('expect') === 'none' && row('start')
          ? {
              start: count(row('start'), `${row('name')} start`),
              end: count(row('end'), `${row('name')} end`),
              off: count(row('off'), `${row('name')} off`),
            }
          : undefined,
      why: row('why'),
      until: row('until'),
    }
  })
}

// How far off an end of a shared row's variant may be
const SHARED_OFF = 1000
const SHARED_DATASETS: Record<string, string> = {
  human: 'hprc',
  cattle: 'bovine',
}

// The window a reader would ask for a shared row's variant: the whole of it
// with a little around, or for a longer one the widest window at its left end
function askedFor(from: number, to: number) {
  const pad = 2000
  return to - from + 2 * pad <= MAX_READ_BP
    ? { from: Math.max(1, from - pad), to: to + pad }
    : {
        from: Math.max(1, from - MAX_DETAIL_WINDOW_BP / 3),
        to: from + (MAX_DETAIL_WINDOW_BP * 2) / 3 - 1,
      }
}

const SHARED_EXPECT = ['deleted', 'not', 'skipped', 'inverted', 'varied']

// gfa-to-tabix's `deleted`, `not` and `skipped` rows as places on the rows surface. Its
// `until` says what the graph's drawing waits for, not the site's rows
export function parseShared(text: string): Place[] {
  const all = text.split('\n').filter(l => l.trim())
  // the columns are named in a comment line
  const column = all
    .find(l => /^#\s*page\t/.test(l))
    ?.replace(/^#\s*/, '')
    .split('\t')
  if (!column) {
    throw new Error('the shared table names no columns')
  }
  const lines = all.filter(l => !l.startsWith('#'))
  const places = lines.flatMap(line => {
    const cells = line.split('\t')
    const cell = (name: string) => {
      const value = cells[column.indexOf(name)]
      if (value === undefined) {
        throw new Error(`the shared table has no ${name}: ${line}`)
      }
      return value
    }
    const expect = cell('expect')
    if (!SHARED_EXPECT.includes(expect)) {
      throw new Error(
        `the shared table expects "${expect}", a word unknown here`,
      )
    }
    // a `skipped` stretch is one the haplotype has elsewhere or turned round,
    // so like `not` it states no loss. A list's inversions and the bubbles
    // track are not the rows'
    if (
      ['tier', 'bubbles'].includes(cell('fold')) ||
      expect === 'inverted' ||
      expect === 'varied'
    ) {
      return []
    }
    const page = cell('page')
    const chrom = cell('sequence').split('#').at(-1)!
    const start = count(cell('from'), 'from')
    const end = count(cell('to'), 'to')
    const ends = { start, end, off: SHARED_OFF }
    return [
      {
        name: `shared ${page} ${chrom}:${start} ${expect}`,
        dataset: SHARED_DATASETS[page] ?? page,
        surface: 'rows' as const,
        chrom,
        ...askedFor(start, end),
        haplotype: '*',
        states:
          expect === 'deleted'
            ? {
                ...ends,
                kind: 'deletion' as const,
                haplotypes: count(cell('haplotypes'), 'haplotypes'),
                exact: true,
              }
            : undefined,
        ends: expect === 'deleted' ? undefined : ends,
        why: cell('what'),
        until: '',
      },
    ]
  })
  if (places.length === 0) {
    throw new Error('the shared table gave no deleted or not row')
  }
  return places
}

const sameEnds = (a: Place, b: Place) => {
  const x = a.states ?? a.ends
  const y = b.states ?? b.ends
  return (
    !!x &&
    !!y &&
    a.surface === b.surface &&
    a.dataset === b.dataset &&
    a.chrom === b.chrom &&
    Math.abs(x.start - y.start) <= SHARED_OFF &&
    Math.abs(x.end - y.end) <= SHARED_OFF
  )
}

// Our rows, and the shared ones no row of ours takes the place of
export const withShared = (own: Place[], shared: Place[]) => [
  ...own,
  ...shared.filter(s => !own.some(o => sameEnds(o, s))),
]

// Why the page shows nothing to hold a true row to, or undefined where it does.
// A page read from a sidecar has no strip
export function showsNothing(dataset: PangenomeDataset, place: Place) {
  const { states } = place
  return place.withheld || (place.unlisted && dataset.walksUrl === undefined)
    ? place.why
    : !states || !place.name.startsWith('shared ')
      ? undefined
      : onWrongCopy(dataset, region(place))
        ? 'the page shows nothing there, the graph mixing up gene copies'
        : dataset.walksUrl !== undefined &&
            states.end - states.start > MAX_READ_BP
          ? 'longer than the widest window the page reads'
          : undefined
}

// ---- what each surface states

export function rowStatements({ forms }: StructuralFormsResult): Statement[] {
  return forms.flatMap(form =>
    form.marks.flatMap(m => {
      if (!('delta' in m)) {
        return []
      }
      const inverted = m.kind === 'inversion'
      // a walk row's mark holds each haplotype's own change; a sidecar's is
      // the record itself, for every member
      return (
        m.owners?.map(o => ({
          haplotype: o.haplotype,
          start: o.start + 1,
          end: o.end,
          refLength: o.refLength,
          altLength: o.altLength,
          inverted,
        })) ??
        form.members.map(haplotype => ({
          haplotype,
          start: m.refStart + 1,
          end: m.refEnd,
          // a `net` mark knows its size change and no more
          refLength: m.kind === 'net' ? Math.max(0, -m.delta) : m.refLength,
          altLength: m.kind === 'net' ? Math.max(0, m.delta) : m.altLength,
          inverted,
        }))
      )
    }),
  )
}

// What the strip of a page without rows draws of 50 bp or more, haplotype by
// haplotype. Where one is unknown it draws no change of it
export const stripStatements = (
  counted: ReturnType<typeof countedOf>,
): Statement[] =>
  counted.flatMap(({ read, changes, unknown }) =>
    changes.flatMap(c => {
      const kind = differencesOf(c)[0]?.kind
      return !kind ||
        ['small', 'unknown'].includes(kind) ||
        unknown.some(u => u.start <= c.refStart && c.refEnd <= u.end)
        ? []
        : [
            {
              haplotype: read.haplotype,
              start: c.refStart + 1,
              end: c.refEnd,
              refLength: c.refLength,
              altLength: c.altLength,
              inverted: kind === 'inversion',
            },
          ]
    }),
  )

export function tableStatements(
  header: string,
  lines: readonly string[],
): Statement[] {
  const samples = header
    .split('\n')
    .find(l => l.startsWith('#CHROM'))
    ?.split('\t')
    .slice(9)
  if (!samples?.length) {
    throw new Error('the VCF has no #CHROM line with samples')
  }
  return lines.flatMap(line => {
    const [, pos, , ref, alt, , , info, format, ...calls] = line.split('\t')
    const at = Number(pos)
    const svlen = /(?:^|;)SVLEN=([^;]+)/.exec(info!)?.[1]?.split(',')
    const inversion = /(?:^|;)(?:SVTYPE=INV|INV)(?:;|$)/.test(info!)
    const alleles = alt!.split(',').map((a, i) => {
      const symbolic = a.startsWith('<')
      const delta = symbolic
        ? Number(svlen?.[i] ?? 0) * (a.startsWith('<DEL') ? -1 : 1)
        : a.length - ref!.length
      return a === '*'
        ? undefined
        : {
            // the anchor base both alleles share is not part of the change
            start: at + 1,
            end: at + Math.max(1, symbolic ? Math.abs(delta) : ref!.length - 1),
            refLength: Math.max(0, symbolic ? -delta : ref!.length - 1),
            altLength: Math.max(0, symbolic ? delta : a.length - 1),
            inverted: inversion || a.startsWith('<INV'),
          }
    })
    const gt = format!.split(':').indexOf('GT')
    return calls.flatMap((call, s) => {
      const called = call.split(':')[gt]?.split(/[|/]/) ?? []
      return called.flatMap((g, i) => {
        const allele = alleles[Number(g) - 1]
        return allele
          ? [
              {
                haplotype:
                  called.length > 1 ? `${samples[s]}#${i + 1}` : samples[s]!,
                ...allele,
              },
            ]
          : []
      })
    })
  })
}

interface EventRow {
  start: number
  end: number
  leavePos: number
  leaveStrand: '+' | '-'
  rejoinPos: number
  rejoinStrand: '+' | '-'
  ownBp: number
  haps: readonly number[]
}

export function eventStatements(
  events: readonly EventRow[],
  haplotypes: readonly string[],
): Statement[] {
  return events.flatMap(e =>
    e.haps
      .filter(i => !EXCLUDED_SAMPLES.includes(haplotypes[i]!.split('#')[0]!))
      .map(i => ({
        haplotype: haplotypes[i]!,
        start: e.start + 1,
        end: e.end,
        refLength: Math.max(0, Math.abs(e.rejoinPos - e.leavePos) - 1),
        altLength: e.ownBp,
        inverted: e.leaveStrand !== e.rejoinStrand,
      })),
  )
}

// ---- reading

export type Reader = (
  dataset: PangenomeDataset,
  place: Place,
) => Promise<Statement[]>

const region = ({ chrom, from, to }: Place) => ({
  chrom,
  start: from - 1,
  end: to,
})

// how far around an empty window a callset is asked whether it has the sequence
const NEAR_BP = 1_000_000

// A reader that finds nothing at all in a window has not looked at the place:
// a renamed sequence would otherwise pass every `none` row
function mustFind(anything: boolean) {
  if (!anything) {
    throw new Error('the file gives nothing in this window')
  }
}

// A wide window is read as ones of MAX_DETAIL_WINDOW_BP side by side, since the
// rows of a wider one leave out more: their floor rises with its width
export function tiles({ start, end }: { start: number; end: number }) {
  const n = Math.ceil((end - start) / MAX_DETAIL_WINDOW_BP)
  return Array.from({ length: n }, (_, i) => ({
    start: start + Math.round(((end - start) * i) / n),
    end: start + Math.round(((end - start) * (i + 1)) / n),
  }))
}

// What `regionAnswer` lists of a window's forms: none of the haplotypes the graph
// misreads there. No `rows` where it lists none: too many are left `unplaced`, or
// no change is shared by enough
function shownRows(
  dataset: PangenomeDataset,
  window: ParsedRegion,
  read: StructuralFormsResult,
) {
  const forms = withoutHaplotypes(read, misreadIn(dataset, window))
  const panel = structuralPanel(forms, {
    withoutGenes: new Set(dataset.haplotypesWithoutGenes ?? []),
    alleles: dataset.knownAlleles.filter(a => overlapsAllele(a, window)),
  })
  const aligned = forms.aligned
    ? compared(forms.aligned, dataset.reference.label)
    : undefined
  const gapped = new Set(forms.gapped)
  const unplaced = tooManyUnplaced(
    aligned,
    panel?.rows ??
      forms.forms.map(f => ({
        members: f.members.filter(h => !gapped.has(h)),
      })),
  )
  return {
    unplaced,
    rows: unplaced || !panel ? undefined : rowStatements(forms),
  }
}

// What the page shows of a window it lists no rows for: its strip, but where the
// sequenced cells had cut their own DNA, or too many haplotypes are `unplaced` and
// nothing outside holds the others' paths. A sidecar's page has no strip, so it is
// held to every form, as one shared by enough would be listed
async function shownWithoutRows(
  dataset: PangenomeDataset,
  window: ParsedRegion,
  read: StructuralFormsResult,
  unplaced: boolean,
) {
  const { walksUrl, movedCopiesUrl } = dataset
  const misread = misreadIn(dataset, window)
  if (walksUrl === undefined) {
    return rowStatements(withoutHaplotypes(read, misread))
  }
  const own = await readHaplotypes(
    walkFile(walksUrl),
    movedCopiesFile({ walksUrl, movedCopiesUrl }),
    window,
  )
  const shown = { ...window, ...own.window }
  return onCutInCells(dataset, shown) ||
    (unplaced && !pathsHold(dataset, shown))
    ? []
    : stripStatements(
        countedOf(own.haplotypes, own.window, [
          { ...window, haplotypes: [...misread] },
        ]),
      )
}

const readRows: Reader = async (dataset, place) => {
  const asked = region(place)
  const out: Statement[] = []
  let placed = false
  for (const tile of tiles(asked)) {
    const window = { chrom: place.chrom, ...tile }
    let forms: StructuralFormsResult
    if (dataset.walksUrl === undefined) {
      const { haplotypes, rows } = await openSvStates(
        dataset.svStatesUrl,
      ).query(window.chrom, window.start, window.end)
      forms = structuralForms(
        rows,
        haplotypes,
        minCarriersFor(haplotypes.length),
      )
      placed ||= rows.length > 0
    } else {
      const { walksUrl, eventsUrl, movedCopiesUrl } = dataset
      // as the page does, which reads the walk file where the haplotypes' paths
      // show no rows, and asks the paths of a small window only where it grows
      let asksPaths = !showsSmallChanges(window)
      const read = (readsPaths: boolean) =>
        readWalkForms(
          {
            walksUrl,
            eventsUrl,
            readsPaths,
            movedCopiesUrl,
            region: window,
          },
          undefined,
          progress => {
            asksPaths ||= outgrewSmallChanges(progress)
          },
        )
      const whole = asksPaths ? undefined : await read(false)
      const paths = asksPaths ? await read(true) : undefined
      forms =
        paths && shownRows(dataset, window, paths).rows
          ? paths
          : (whole ?? (await read(false)))!
      placed ||= !!forms.aligned?.length
    }
    if (!onWrongCopy(dataset, window)) {
      const { rows, unplaced } = shownRows(dataset, window, forms)
      out.push(
        ...(rows ?? (await shownWithoutRows(dataset, window, forms, unplaced))),
      )
    }
  }
  // a sidecar has no row where no assembly differs, so ask around the window
  if (!placed && dataset.walksUrl === undefined) {
    const near = await openSvStates(dataset.svStatesUrl).query(
      place.chrom,
      Math.max(0, asked.start - NEAR_BP),
      asked.end + NEAR_BP,
    )
    placed = near.rows.length > 0
  }
  mustFind(placed)
  return out
}

const readTable: Reader = async (dataset, place) => {
  if (!dataset.graphVcf) {
    throw new Error(`${dataset.id} names no variant table`)
  }
  const file = tabixFile(dataset.graphVcf.url, 'tbi')
  const chrom = await fileRefName(
    file,
    sequenceNames(place.chrom, dataset.graphBrowser.chromosomes),
    'the variant table',
  )
  const lines: string[] = []
  const { start, end } = region(place)
  const [header] = await Promise.all([
    file.getHeader(),
    file.getLines(chrom, start, end, {
      lineCallback: line => {
        lines.push(line)
      },
    }),
  ])
  // a point window may rightly hold no record once a false one is gone
  if (lines.length === 0) {
    let near = false
    await file.getLines(chrom, Math.max(0, start - NEAR_BP), end + NEAR_BP, {
      lineCallback: () => {
        near = true
      },
    })
    mustFind(near)
  }
  return tableStatements(header, lines)
}

const eventFiles = new Map<string, Promise<WalkFile>>()

async function openEvents(dataset: PangenomeDataset) {
  const { configUrl, segmentsTrackId } = dataset.graphBrowser
  const res = await fetch(configUrl, { signal: AbortSignal.timeout(60_000) })
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${configUrl}`)
  }
  // our own config, read by the two names checked below
  // oxlint-disable-next-line typescript/no-unsafe-assignment
  const config: {
    tracks: {
      trackId: string
      adapter: { walksUri?: string; eventsLocation?: { uri: string } }
    }[]
  } = await res.json()
  const adapter = config.tracks.find(
    t => t.trackId === segmentsTrackId,
  )?.adapter
  if (!adapter?.walksUri || !adapter.eventsLocation) {
    throw new Error(`${segmentsTrackId} in ${configUrl} names no events file`)
  }
  return new WalkFile({
    walksUrl: new URL(`${adapter.walksUri}.walks.gz`, configUrl).href,
    eventsUrl: new URL(adapter.eventsLocation.uri, configUrl).href,
  })
}

const readEvents: Reader = async (dataset, place) => {
  let opened = eventFiles.get(dataset.id)
  if (!opened) {
    opened = openEvents(dataset)
    eventFiles.set(dataset.id, opened)
  }
  const walks = await opened
  const [{ haplotypes }, found] = await Promise.all([
    walks.getHeader(),
    walks.getEvents(place.chrom, { level: 'all' }),
  ])
  const { start, end } = region(place)
  const here = (r: { start: number; end: number }) =>
    r.start < end && r.end > start
  mustFind(!!found?.cover.some(c => here(c) && c.haps.length > 0))
  return eventStatements(found!.events.filter(here), haplotypes)
}

export const READERS: Record<Surface, Reader> = {
  rows: readRows,
  table: readTable,
  events: readEvents,
}

// ---- judging

// `asked` is `*`, a name, or names with a comma between them
const named = (asked: string, haplotype: string) =>
  asked === '*' ||
  asked.split(',').some(a => haplotype === a || haplotype.startsWith(`${a}#`))

const isLoss = (surface: Surface, s: Statement) =>
  surface === 'table'
    ? s.refLength - s.altLength >= LOSS_BP
    : // a turn stated as reference taken out is a loss or replacement too
      s.refLength >= LOSS_BP

// A table's record is at a place it starts in, and an event one it lies within:
// a real change beside the window, or across it, is not what the row is about.
// A row's change is at any window it reaches
const at = (place: Place, s: Statement) =>
  place.surface === 'table'
    ? s.start >= place.from && s.start <= place.to + 1
    : place.surface === 'events'
      ? s.start >= place.from && s.end <= place.to + 1
      : true

const isKind = (kind: Kind, s: Statement) =>
  kind === 'inversion'
    ? !!s.inverted
    : !s.inverted &&
      (kind === 'deletion'
        ? s.refLength > s.altLength
        : s.altLength > s.refLength)

const bp = (n: number) => n.toLocaleString('en-US')
const haplotypesIn = (statements: Statement[]) =>
  new Set(statements.map(s => s.haplotype)).size

const said = (s: Statement) =>
  `${s.inverted ? 'inverted, ' : ''}${bp(s.refLength)} bp of reference for ${bp(s.altLength)} bp at ${bp(s.start)}-${bp(s.end)}`

// The commonest of a list of statements, by their words
function commonest(statements: Statement[]) {
  const by = new Map<string, Statement[]>()
  for (const s of statements) {
    by.set(said(s), [...(by.get(said(s)) ?? []), s])
  }
  return [...by]
    .map(([words, group]) => ({ words, n: haplotypesIn(group) }))
    .toSorted((a, b) => b.n - a.n)
}

// What is wrong at a place, or undefined where it holds
export function judge(place: Place, statements: Statement[]) {
  const own = statements.filter(s => named(place.haplotype, s.haplotype))
  const who = place.haplotype === '*' ? 'any haplotype' : place.haplotype
  if (!place.states) {
    const { ends } = place
    // a record with the ends a row names is meant whatever bases it keeps
    const losses = own.filter(s =>
      ends
        ? s.refLength >= LOSS_BP &&
          Math.abs(s.start - ends.start) <= ends.off &&
          Math.abs(s.end - ends.end) <= ends.off
        : isLoss(place.surface, s) && at(place, s),
    )
    const [first, ...rest] = commonest(losses)
    return first
      ? `expected no loss or replacement of 1 kb or more for ${who}; stated for ${haplotypesIn(losses)} haplotype(s), most often ${first.words} (${first.n})${rest.length ? `, and ${rest.length} other(s)` : ''}`
      : undefined
  }
  const { kind, start, end, off, haplotypes, exact } = place.states
  const ofKind = own.filter(s => isKind(kind, s))
  const held = haplotypesIn(
    ofKind.filter(
      s => Math.abs(s.start - start) <= off && Math.abs(s.end - end) <= off,
    ),
  )
  if (exact ? held === haplotypes : held >= haplotypes) {
    return undefined
  }
  const [near] = commonest(
    ofKind.filter(s => s.start <= end + off && s.end >= start - off),
  ).toSorted((a, b) => b.n - a.n)
  return `expected ${kind} at ${bp(start)}-${bp(end)} (within ${bp(off)} bp) in ${exact ? `exactly ${haplotypes} haplotype(s)` : `${haplotypes} haplotype(s) or more`} for ${who}; stated by ${held}${near ? `; the commonest ${kind} there is ${near.words} (${near.n})` : ''}`
}

interface Result {
  place: Place
  status: 'holds' | 'finding' | 'waiting' | 'unread' | 'skipped'
  line?: string
}

export async function checkPlaces(
  places: Place[],
  datasets: readonly PangenomeDataset[] = PANGENOME_DATASETS,
  readers: Record<Surface, Reader> = READERS,
) {
  const one = async (place: Place): Promise<Result> => {
    const label = `${place.name} [${place.dataset} ${place.surface} ${place.chrom}:${bp(place.from)}-${bp(place.to)} ${place.haplotype}]`
    try {
      const dataset = datasets.find(d => d.id === place.dataset)
      if (!dataset) {
        throw new Error(`no dataset ${place.dataset}`)
      }
      const skip = showsNothing(dataset, place)
      if (skip) {
        return { place, status: 'skipped', line: `SKIP ${label}: ${skip}` }
      }
      const wrong = judge(place, await readers[place.surface](dataset, place))
      return wrong === undefined
        ? place.until
          ? {
              place,
              status: 'finding',
              line: `FAIL ${label}: passes now, so remove its until note: ${place.until}`,
            }
          : { place, status: 'holds' }
        : place.until
          ? {
              place,
              status: 'waiting',
              line: `WAIT ${label}: ${wrong}. Until ${place.until}`,
            }
          : { place, status: 'finding', line: `FAIL ${label}: ${wrong}` }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      const cause = e instanceof Error ? e.cause : undefined
      return {
        place,
        status: 'unread',
        line: `UNREAD ${label}: ${message}${cause instanceof Error ? ` (${cause.message})` : ''}`,
      }
    }
  }
  const results: Result[] = []
  let next = 0
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      while (next < places.length) {
        const i = next++
        results[i] = await one(places[i]!)
      }
    }),
  )
  return results
}

export const exitCode = (results: Result[]) =>
  results.some(r => r.status === 'finding')
    ? 1
    : results.some(r => r.status === 'unread')
      ? 2
      : 0

type Read = Result & { index: number }

// Each thread takes the next row as it finishes one, the widest windows first
async function inThreads(places: Place[]) {
  const queue = places
    .map((place, index) => ({ place, index }))
    .toSorted((a, b) => b.place.to - b.place.from - (a.place.to - a.place.from))
  const results: Result[] = []
  const threads = Math.min(THREADS, os.availableParallelism(), places.length)
  await Promise.all(
    Array.from({ length: threads }, () => {
      const worker = new Worker(new URL(import.meta.url), {
        workerData: 'known-places',
      })
      let open = 0
      return new Promise<void>((resolve, reject) => {
        const give = () => {
          const next = queue.shift()
          if (next) {
            open++
            // a thread's port takes no target origin
            // oxlint-disable-next-line unicorn/require-post-message-target-origin
            worker.postMessage(next)
          } else if (open === 0) {
            resolve()
            void worker.terminate()
          }
        }
        worker.on('message', ({ index, ...result }: Read) => {
          results[index] = result
          open--
          give()
        })
        worker.on('error', reject)
        worker.on('exit', code => {
          reject(new Error(`a thread stopped early, code ${code}`))
        })
        for (let i = 0; i < AT_ONCE / THREADS; i++) {
          give()
        }
      })
    }),
  )
  return results
}

async function main() {
  const { values } = parseArgs({
    options: {
      table: { type: 'string', default: TABLE },
      shared: { type: 'string', default: SHARED },
      only: { type: 'string', default: '' },
    },
  })
  const own = parsePlaces(fs.readFileSync(values.table, 'utf8'))
  // our own rows are still checked where the shared table is not to be had
  let shared: Place[] = []
  let unread = ''
  try {
    shared = parseShared(await textOf(values.shared))
  } catch (e) {
    unread = `UNREAD the shared table: ${e instanceof Error ? e.message : String(e)}`
  }
  const places = withShared(own, shared).filter(p =>
    `${p.name} ${p.dataset} ${p.surface}`.includes(values.only),
  )
  if (places.length === 0) {
    throw new Error(`no row matches ${values.only}`)
  }
  const results = await inThreads(places)
  for (const { line } of results) {
    if (line) {
      console.log(line)
    }
  }
  const n = (status: Result['status']) =>
    results.filter(r => r.status === status).length
  console.log(
    `known places: ${places.length} rows, ${n('holds')} hold, ${n('waiting')} wait for a fix, ${n('finding')} fail, ${n('unread')} unread, ${n('skipped')} with nothing to hold`,
  )
  if (unread) {
    console.log(unread)
  }
  return exitCode(results) || (unread ? 2 : 0)
}

if (!isMainThread && workerData === 'known-places') {
  parentPort!.on('message', ({ place, index }: Omit<Read, 'status'>) => {
    void checkPlaces([place]).then(([result]) => {
      // oxlint-disable-next-line unicorn/require-post-message-target-origin
      parentPort!.postMessage({ ...result, index })
    })
  })
} else if (isMainThread && process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(
    await main().catch((e: unknown) => {
      console.error(e)
      return 2
    }),
  )
}
