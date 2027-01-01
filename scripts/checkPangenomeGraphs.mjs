#!/usr/bin/env node
/* global window, document -- page.evaluate() bodies run in the browser, not here */
//
// Opens each example of a dataset's page (HPRC's unless --dataset names
// another), clicks every row of its map, and fails
// where a page breaks the rules of PANGENOME_PAGES.md "A graph page", checked
// against the walk file read here in node.
//
// A graph page:
// - opens on its whole window as one folded graph, and draws it whole on
//   every click
// - holds in the rows it shows all but under a tenth of the haplotypes
//   aligned in its window
// - has a row besides the reference's whose haplotypes take a node or link of
//   the fold the reference row's do not, or have an inversion none of those
//   has (FLNA), which the fold keeps on the reference's nodes, and no
//   reference-row haplotype takes one off the reference's route
// - holds in each row the haplotypes whose own departures in the walk file
//   make exactly the row's changes, at the sizes its name states to two
//   figures where it states them all, and no others; and says "skips" or
//   "adds" of a change only where its other side is 0 bp. The claims sweep in
//   gfa-to-tabix holds each row's members exactly; this is the browser's
//   looser look
// - counts no haplotypes anywhere: no count or share beside a row, no count
//   row, none in a row's hover, none in the graph's key, no lane count, depth
//   or links, and writes no length on the graph, which only the rows give
// - lights a row's own haplotypes on every route and none of another row's,
//   and makes a row a button only where its haplotypes are in the drawing
// - under stress, on a click of a row with an inversion, lifts its line off the
//   others there, which the key then names "direction each line runs"
//
// Every example falls in one of these cases (pangenomeComplex.ts), read here off
// the walk file. Its page has rows where the page's reader has any and under a
// tenth of the compared haplotypes aligned in the window are in none of them. A
// `quiet` one has none, since no change is shared by enough haplotypes: it has no
// note and draws its graph, but where that is one straight line it says "Nothing to
// plot here." and the graph's caption instead, with no layouts to pick. On an
// `unlisted` one too many haplotypes are in no row, and it says so. The graph is
// there where the page's worker folds the window and, on an `unlisted` page, the
// fold has READABLE_NODES or fewer nodes, offers a haplotype a choice and holds all
// but under a tenth of those aligned haplotypes. A page without rows has no
// Multiway synteny link. The check fails where rows or graph are shown or withheld
// against that, where the note is not the case's, where a graph withheld leaves a
// row a button or a "light it in the graph" hint, and where a page without rows
// names a row or the map, counts haplotypes, or lights rows in the graph
//
// It opens some genes by name as well, as a reader types them (TYPED), each held
// to what is said there that its page shows: nothing to plot (APOE), a graph alone
// (GBA1), windows over 150 kb (EGFR, HTT, ESR1), GSTM1, whose graph alone is wrong and which has only lanes,
// and pages that list no changes (ADAM6, NTAN1) or are too wide to read (DMD). AMY2B
// opens AMY1's example, whose lanes draw it, and a window inside AMY1 has its own rows
// under those lanes.
//
// On CFHR, RHD, HP, PRSS1, GSTT1 and CYP2D6, and on the typed genes that have lanes, it
// also fails where the fold of haplotype lanes is not open on load, gives way to
// its link, draws a lane in part, shows a gene past what a lane matches, or lacks
// a lane whose heading is its row's name, how many haplotypes are in the row, and
// the one drawn.
//
// It also opens the window of each locus off the example list and holds it to its
// case alone: those loci are off the list for failing a graph page's other rules,
// and KIR and HLA cut too large for the row checks' whole-window read. It opens
// them by window, as typed: a name goes to the gene lookup (LPA's gene) or, with
// lanes of its own, to the lanes with no walk read (FCGR), and neither reads the
// window.
//
// A locus off the list whose own lanes stand for it (FCGR) is opened by its
// name too, as a reader types it: its rows have to be drawn, in the page's
// order, each with the genes the page lists for it and joined to the reference.
//
// A staging deploy runs it for every walk dataset whenever the pangenome inputs
// change, and production waits on its pass (scripts/pangenomeGate.sh). Run it
// by hand against a dev server before that.
//
// Usage:
//   pnpm check-pangenome-graphs https://genomes.jbrowse.org
//   pnpm check-pangenome-graphs http://localhost:4321 --out <dir> --examples cfhr,rhd
//   pnpm check-pangenome-graphs http://localhost:4321 --layout fmmm
//   pnpm check-pangenome-graphs http://localhost:4321 --dataset dog
//
// With --out, results.json and every drawing's SVG land in <dir>.

import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { parseArgs } from 'node:util'

import { TimeoutError, launch } from 'puppeteer-core'

import { findChrome } from './findChrome.mjs'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: 'string' },
    examples: { type: 'string' },
    timeout: { type: 'string', default: '45000' },
    layout: { type: 'string' },
    dataset: { type: 'string', default: 'hprc' },
  },
})
const [base] = positionals
if (!base) {
  throw new Error(
    'usage: check-pangenome-graphs <base url> [--out dir] [--examples id,id] [--timeout ms] [--layout stress|fmmm] [--dataset id]',
  )
}
const SITE = base.replace(/\/+$/, '')
const TIMEOUT = Number(values.timeout)

if (values.out) {
  fs.mkdirSync(values.out, { recursive: true })
}

const sleep = ms => new Promise(r => setTimeout(r, ms))

const site = (file, of = '../website/src/pangenome') =>
  import(new URL(`${of}/${file}`, import.meta.url).href)
const { PANGENOME_DATASETS } = await site('pangenomeDataset.ts')
const { misreadIn, referenceNames } = await site('pangenomeLinks.ts')
const { EXCLUDED_SAMPLES } = await site('pangenomeSvStates.ts')
const {
  GRAPH_SHOWN_NOTE,
  NOTHING_DRAWS,
  NOTHING_TO_PLOT,
  NOT_DRAWN,
  NOT_LISTED,
  READABLE_NODES,
  UNPLACED_SHARE,
  WRONG_COPY,
  graphLeavesOutMany,
  refusedPicks,
  showsAlternativePath,
  tangle,
} = await site('pangenomeComplex.ts')
const { graphRow } = await site('pangenomePanels.ts')
const { groupName } = await site('pangenomeProse.ts')
const { rowMembers } = await site('pangenomeMemberNames.ts')
const {
  laneChanges,
  lanesFold,
  locusLanesOf,
  ownLanesIn,
  regionAnswer,
  syntenyLanes,
} = await site('pangenomeAnswer.ts')
const { LANES_DEADLINE_MS } = await site('pangenomeLanesFrame.ts')
const { matchPx, pxIntoView } = await site(
  'laneInView.ts',
  '../website/pangenome-lanes/src',
)
const { lanesAlone } = await site('pangenomeLocusLanes.ts')
const { MAX_READ_BP, WIDE_WINDOW_NOTE, isUnread } =
  await site('pangenomeWindow.ts')
const { pangenomeExamples, unlistedExamples } = await site(
  'pangenomeExamples.ts',
)
const { foldCaption, referenceRowLabel } = await site('pangenomeProse.ts')
const { referenceGapsIn } = await site('pangenomeReferenceGaps.ts')
const { movedCopiesFile, movedCopiesReader } = await site(
  'pangenomeMovedCopies.ts',
)
const { abridgedWalks, cutWalks, readWindow, walkFile } = await site(
  'pangenomeWalkCut.ts',
)
const { FOLD_BELOW_BP, graphHaplotypes, readWhole } = await site(
  'pangenomeGraphLayout.ts',
)
const fromWebsite = createRequire(
  new URL('../website/package.json', import.meta.url),
)
const core = file =>
  import(fromWebsite.resolve(`@jbrowse/bandage-core/${file}`))
const { loadGraph } = await core('pipeline')
const { foldThreads } = await core('threadFold')
const { foldThreadRuns } = await core('threadFoldRuns')
const { calledOver, panSNHaplotype } = await import(
  fromWebsite.resolve('@gmod/gfa-tabix')
)

const DATASET = PANGENOME_DATASETS.find(d => d.id === values.dataset)
if (!DATASET?.walksUrl) {
  throw new Error(`no dataset with a walk file is named ${values.dataset}`)
}
const REFERENCE = DATASET.reference.label
const notCompared = new Set([REFERENCE, ...EXCLUDED_SAMPLES])
const allExamples = pangenomeExamples(DATASET)
const haplotypeOf = name => panSNHaplotype(name) ?? name

// The walk file's haplotypes the page compares over a region: not the
// reference, nor a sample left out everywhere, nor one misread there
async function comparedForms(region) {
  const misread = misreadIn(DATASET, region)
  const walks = walkFile(DATASET.walksUrl)
  const { chrom, start, end } = region
  const opts = {
    referenceGaps: await referenceGapsIn(walks, chrom),
    maxBp: MAX_READ_BP,
  }
  const forms = await walks.getFormsForRange(chrom, start, end, opts)
  const withoutMovedCopies = await movedCopiesReader(
    walks,
    movedCopiesFile(DATASET),
    chrom,
    opts,
  )
  return (await withoutMovedCopies(forms, { start, end })).filter(h => {
    const name = haplotypeOf(h.haplotype)
    return !notCompared.has(name.split('#')[0]) && !misread.has(name)
  })
}

// What the walk file says of an example, read here: its rows as the page's
// reader gives them, each member's form, the whole window cut and folded as
// the worker folds it, and each haplotype's departures
async function walkFacts(example) {
  const answer = await regionAnswer(DATASET, allExamples, example.region)
  const { region, reading } = answer
  const panel = reading?.panel
  const rows = (panel?.rows ?? []).map(r => ({
    name: r.label === '' ? referenceRowLabel(panel, REFERENCE) : r.label,
    members: r.members,
    marks: r.marks,
    cited: r.cited,
  }))
  const departures = new Map(
    (await comparedForms(region)).map(h => [h.haplotype, h]),
  )
  const tables = await cutWalks(
    walkFile(DATASET.walksUrl),
    region,
    [],
    reading?.matrixRows.order ?? [],
  )
  const { graph } = foldThreads(
    loadGraph(tables, `${region.chrom}:${region.start}-${region.end}`),
    FOLD_BELOW_BP,
  )
  return { answer, region, panel, rows, departures, graph }
}

// The nodes and links, a link either way round, each haplotype's threads take
const bare = id => id.replace(/[+-]$/, '')
const byName = (a, b) => (a < b ? -1 : 1)
const marksOf = thread => {
  const ids = thread.nodeIds.map(bare)
  return [
    ...ids,
    ...ids.slice(1).map((id, k) => [ids[k], id].toSorted(byName).join('|')),
  ]
}

function routes(graph) {
  const reference = graph.paths.find(
    p =>
      p.name === graph.referencePath ||
      (p.members ?? []).includes(graph.referencePath),
  )
  const of = new Map()
  // the inversions each makes, whose thread the fold runs along the reference's
  // own nodes and tells of among its events alone
  const inverts = new Map()
  for (const p of graph.paths) {
    for (const walk of p.members ?? [p.name]) {
      const h = haplotypeOf(walk)
      of.set(h, new Set([...(of.get(h) ?? []), ...marksOf(p)]))
      inverts.set(h, [
        ...(inverts.get(h) ?? []),
        ...(graph.threadEvents ?? [])
          .filter(e => e.kind === 'inversion' && e.paths.includes(p.name))
          .map(e => `inversion ${e.refStart}-${e.refEnd}`),
      ])
    }
  }
  return {
    reference: new Set(reference ? marksOf(reference) : []),
    of,
    inverts,
  }
}

// Where a haplotype's walk covers some of the window past its gaps: a run of N
// in its assembly or in the reference, or contig the graph left out
const alignedHere = ({ covered, departures }, { start, end }) => {
  const gaps = departures.filter(d => d.gap === true)
  const spans = gaps.reduce(
    (held, g) =>
      held
        .flatMap(([a, b]) => [
          [a, Math.min(b, g.refStart)],
          [Math.max(a, g.refEnd), b],
        ])
        .filter(([a, b]) => a < b),
    covered,
  )
  return spans.some(([a, b]) => a < b && Math.max(a, start) < Math.min(b, end))
}

// Where a gap in a window leaves a haplotype no call over the page's floor or
// more, of the reference or of its own: with no row to say so, it is in none
const gappedHere = ({ departures }, { start, end }, floorBp) =>
  departures.some(
    d =>
      d.gap === true &&
      d.refStart <= end &&
      d.refEnd >= start &&
      (d.refEnd - d.refStart >= floorBp || d.altLength >= floorBp),
  )

// The rule a graph page meets, read off the walks alone
function graphRule({ rows, graph, departures, region }) {
  const inRows = new Set(rows.flatMap(r => r.members))
  const aligned = [...departures.values()].filter(h => alignedHere(h, region))
  const other = aligned.filter(h => !inRows.has(h.haplotype)).length
  const { reference, of, inverts } = routes(graph)
  const taken = members =>
    new Set(
      members.flatMap(h => [...(of.get(h) ?? []), ...(inverts.get(h) ?? [])]),
    )
  // the row with no change, which a window where every haplotype has one lacks
  const referenceRow = rows.find(r => r.marks.length === 0)
  const referenceTakes = taken(referenceRow?.members ?? [])
  const offRoute = (referenceRow?.members ?? []).filter(h =>
    [...(of.get(h) ?? [])].some(m => !reference.has(m)),
  )
  const beyond = rows.filter(r =>
    [...taken(r.members)].some(m => !referenceTakes.has(m)),
  )
  return [
    ...(other >= UNPLACED_SHARE * aligned.length
      ? [
          `${other} of ${aligned.length} haplotypes aligned here are in no row, a tenth or more`,
        ]
      : []),
    ...(beyond.length === 0
      ? [
          'no row besides the reference row lights a node or link the reference row does not, or has an inversion it does not',
        ]
      : []),
    ...(offRoute.length > 0
      ? [
          `the reference row lights ${offRoute.length} haplotypes off ${REFERENCE}'s route, ${offRoute.slice(0, 3).join(', ')} among them`,
        ]
      : []),
  ]
}

const changes = marks => marks.filter(m => m.kind !== 'uncalled')
const refBp = m => m.refLength ?? m.refEnd - m.refStart
const near = (x, y) => Math.abs(x - y) <= Math.max(50, 0.1 * Math.max(x, y))
const piece = d => ({
  refStart: d.refStart,
  refEnd: d.refEnd,
  ref: d.refEnd - d.refStart,
  own: d.altLength,
  turned: d.invertedBp > 0,
  pieces: 1,
  gap: d.gap === true,
})
const changed = d => d.refEnd - d.refStart !== d.altLength || d.invertedBp > 0
const small = d => Math.max(d.refEnd - d.refStart, d.altLength) < 50
const joinRuns = ds =>
  ds.reduce((out, d) => {
    const last = out.at(-1)
    return last && !last.gap && !d.gap && d.refStart - last.refEnd < 50
      ? [
          ...out.slice(0, -1),
          {
            refStart: last.refStart,
            refEnd: Math.max(last.refEnd, d.refEnd),
            ref: last.ref + d.refEnd - d.refStart,
            own: last.own + d.altLength,
            turned: last.turned ? true : d.invertedBp > 0,
            pieces: last.pieces + 1,
          },
        ]
      : [...out, piece(d)]
  }, [])
// as gfa-tabix's joinDepartures joins them: a departure under 50 bp on both
// sides only to another such, so a repeat's change split into small pieces
// adds up, the rest among themselves. One across a gap is no change and joins
// none across it
const joinedBySize = ds =>
  [
    ...joinRuns(ds.filter(d => d.gap ?? (changed(d) && small(d)))),
    ...joinRuns(ds.filter(d => d.gap ?? (changed(d) && !small(d)))),
  ]
    .filter(run => !run.gap)
    .toSorted((a, b) => a.refStart - b.refStart || a.refEnd - b.refEnd)
// a change at the page's floor, which gfa-tabix's autoFloor sets by the
// window's width: 50 bp under 25 kb, 1 kb under 300 kb
const atFloor = floorBp => c =>
  Math.max(c.ref, c.own) >= floorBp &&
  (c.ref !== c.own || c.pieces > 1 || c.turned === true)
const kindOf = c =>
  c.turned
    ? 'inversion'
    : c.own === 0
      ? 'deletion'
      : c.ref === 0
        ? 'insertion'
        : 'replacement'

const placedAt = (c, m) =>
  (m.kind === 'duplication' || kindOf(c) === m.kind) &&
  c.refStart <= m.refEnd + 1000 &&
  m.refStart <= c.refEnd + 1000
// where the row's name states every change's sizes, a haplotype's change
// fits a mark only within the sizes the name gives that mark
const fitsToken = (c, t) =>
  t.kind === 'replacement'
    ? kindOf(c) === 'replacement' &&
      within(c.ref, t.sides[0]) &&
      within(c.own, t.sides[1])
    : kindOf(c) === t.kind &&
      within(t.kind === 'insertion' ? c.own : c.ref, t.sides[0])
const tokenOf = (m, tokens) =>
  tokens.find(t =>
    fitsToken(
      {
        ref: refBp(m),
        own: m.altLength,
        turned: m.kind === 'inversion',
      },
      t,
    ),
  )

const fits = (cs, marks, tokens) =>
  cs.length === marks.length &&
  marks.every(m => {
    const t = tokens && tokenOf(m, tokens)
    return cs.some(
      c =>
        placedAt(c, m) &&
        (t
          ? fitsToken(c, t)
          : near(c.ref, refBp(m)) && near(c.own, m.altLength)),
    )
  })

// Each row's changes against the walk file read raw: one that skips has 0 bp of
// the haplotype's own, one that adds 0 bp of the reference's, and a row holds every
// haplotype spanning the window whose own departures with a side at the
// panel's floor (`floorBp`, which the reference row's name states), joined
// as gfa-tabix joins them (the page's one reading), pair one to one with its changes, same
// kind, both sides within a tenth or 50 bp and within 1 kb of it, and no
// other. A haplotype spans the window where gfa-tabix's `calledOver` calls it
// there, as the page's reader does. One with a gap in the window
// (`alignedHere`) has no call over it: its row states its other changes, and
// it may be in none where it makes no other
function rowTruths({ rows, departures, region, panel }) {
  if (rows.length > 0 && panel?.floorBp === undefined) {
    throw new Error('a panel with rows states no floorBp')
  }
  const big = atFloor(panel?.floorBp)
  const named = rows.flatMap(r =>
    changes(r.marks).flatMap(m =>
      (m.kind === 'deletion' && m.altLength !== 0) ||
      (m.kind === 'insertion' && refBp(m) !== 0)
        ? [
            `row "${r.name}" tells one side alone of a change that has ${m.kind === 'deletion' ? `${m.altLength} bp of its own` : `${refBp(m)} bp of ${REFERENCE}'s`} on the other`,
          ]
        : [],
    ),
  )
  const gapped = new Set()
  const ways = new Map(
    [...departures].flatMap(([h, haplotype]) => {
      const inWindow = haplotype.departures.filter(
        d => d.refEnd >= region.start && d.refStart <= region.end,
      )
      if (inWindow.some(d => d.gap === true)) {
        gapped.add(h)
      }
      const pastGaps = {
        ...haplotype,
        departures: haplotype.departures.filter(d => d.gap !== true),
      }
      return calledOver(pastGaps, region.start, region.end, region)
        ? [[h, [joinedBySize(inWindow).filter(big)]]]
        : []
    }),
  )
  const fittingOf = rows.map(r => {
    const own = changes(r.marks)
    const parsed = r.name.split(', ').map(sizesOfName)
    const tokens =
      parsed.length === own.length && parsed.every(Boolean) ? parsed : undefined
    return new Set(
      [...ways]
        .filter(([, w]) => w.some(cs => fits(cs, own, tokens)))
        .map(([h]) => h),
    )
  })
  // A haplotype that fits its own row and another, whose names the check's
  // tolerance cannot tell apart (Arabidopsis's S-locus "~530 bp" and "~560 bp"
  // rows), is not misplaced
  const placed = new Set(
    rows.flatMap((r, k) => r.members.filter(h => fittingOf[k].has(h))),
  )
  const counted = rows.flatMap((r, k) => {
    const fitting = fittingOf[k]
    const off = r.members.filter(h => !fitting.has(h))
    const outside = [...fitting].filter(
      h => !r.members.includes(h) && !placed.has(h) && !gapped.has(h),
    )
    return [
      ...(off.length > 0
        ? [
            `row "${r.name}" holds ${off.length} haplotypes whose walks do not make exactly its changes, ${off.slice(0, 3).join(', ')} among them`,
          ]
        : []),
      ...(outside.length > 0
        ? [
            `${outside.length} haplotypes outside row "${r.name}" make exactly its changes, ${outside.slice(0, 3).join(', ')} among them`,
          ]
        : []),
    ]
  })
  return [...named, ...counted]
}

const BP = { bp: 1, kb: 1000, Mb: 1_000_000 }

const UNIT = '(bp|kb|Mb)'
const ONE = new RegExp(`^([\\d.]+) ${UNIT}$`)
const SAME_UNIT = new RegExp(`^([\\d.]+)–([\\d.]+) ${UNIT}$`)
const TWO_UNITS = new RegExp(`^([\\d.]+) ${UNIT}–([\\d.]+) ${UNIT}$`)
const inBp = (n, unit) => Math.round(Number(n) * BP[unit])

// One side of a name, "3.81 kb", "3.81–4.27 kb" or "950 bp–1.2 kb", as
// [least, most] in bp
function range(side) {
  const one = ONE.exec(side)
  const same = SAME_UNIT.exec(side)
  const two = TWO_UNITS.exec(side)
  return one
    ? [inBp(one[1], one[2]), inBp(one[1], one[2])]
    : same
      ? [inBp(same[1], same[3]), inBp(same[2], same[3])]
      : two
        ? [inBp(two[1], two[2]), inBp(two[3], two[4])]
        : undefined
}

// A change's sizes as a row names it, "adds 3.81–4.27 kb", "skips 950 bp–1.2
// kb" or "1–11 bp replaced by 18.7 kb", each side [least, most] in bp;
// undefined for a name with no sizes, a cited allele's or "+2 more"
const NAMES = [
  { kind: 'replacement', words: /^(.+) replaced by (.+)$/ },
  { kind: 'deletion', words: /^skips (.+)$/ },
  { kind: 'insertion', words: /^adds (.+)$/ },
  { kind: 'inversion', words: /^(.+) inversion$/ },
]
function sizesOfName(said) {
  const text = said.replace(/ at [\d.–]+ Mb$/, '')
  return NAMES.flatMap(({ kind, words }) => {
    const sides = words.exec(text)?.slice(1).map(range)
    return sides?.every(Boolean) ? [{ kind, sides }] : []
  })[0]
}

// A size within a named range, as a row writes it to two figures
const within = (bp, [least, most]) => {
  const written = Number(bp.toPrecision(2))
  return written >= least && written <= most
}

const graphState = page =>
  page.evaluate(() => {
    const fig = document.querySelector('figure.ui-graph:not(.ui-locus-figure)')
    return {
      figure: fig !== null,
      busy: fig?.getAttribute('aria-busy') === 'true',
      src: fig?.querySelector('img')?.getAttribute('src') ?? undefined,
      alt: fig?.querySelector('img')?.getAttribute('alt') ?? undefined,
      error: fig?.querySelector('.ui-error')?.textContent ?? undefined,
    }
  })

// A drawing has settled when the figure is not busy and shows an error, a new
// image, or after a few seconds the same one, as a click may redraw it so, or when
// the page has no figure, as where it withholds a graph once it is folded.
async function settle(page, prevSrc) {
  const start = Date.now()
  let state = await graphState(page)
  while (
    state.figure &&
    Date.now() - start < TIMEOUT &&
    (state.busy ||
      !(
        state.error ||
        (state.src && (state.src !== prevSrc || Date.now() - start > 3000))
      ))
  ) {
    await sleep(250)
    state = await graphState(page)
  }
  return { ...state, ms: Date.now() - start }
}

const saveSvg = (name, src) => {
  if (values.out && src?.startsWith('data:image/svg+xml')) {
    fs.writeFileSync(
      path.join(values.out, `${name}.svg`),
      decodeURIComponent(src.slice(src.indexOf(',') + 1)),
    )
  }
}

const svgTexts = src =>
  src?.startsWith('data:image/svg+xml')
    ? [
        ...decodeURIComponent(src.slice(src.indexOf(',') + 1)).matchAll(
          /<text[^>]*>(.*?)<\/text>/gs,
        ),
      ].map(m => m[1].replace(/<[^>]+>/g, '').trim())
    : []

// The graph's key and labels state no count of haplotypes
const keyCounts = src =>
  svgTexts(src).filter(
    t => /\b[\d,]+ haplotypes?\b/.test(t) || /^(depth|links) /.test(t),
  )

// Nor any length, which only the rows give
const lengthLabels = src =>
  svgTexts(src).filter(t => /^[\d.,]+(?:[–-][\d.,]+)? ?(?:bp|kb|Mb)$/.test(t))

const readMap = page =>
  page.evaluate(() => {
    return {
      rows: [...document.querySelectorAll('.ui-lanes .ui-form-row')].map(b => {
        const square = b.querySelector('.ui-swatch')
        return {
          group: b.querySelector('.ui-lane-name')?.textContent ?? '',
          // its changes, which the hover leads with: "adds 14 kb: adds 14 kb at
          // 42.126 Mb, HG00408#2 among them"
          name: (b.querySelector('.ui-lane-name')?.getAttribute('title') ?? '')
            .replace(/, \S+ among them$/, '')
            .replace(/: .*$/, ''),
          about: (b.getAttribute('aria-label') ?? '').replace(
            /^Group \d+: /,
            '',
          ),
          button: b.matches('button'),
          disabled: b.getAttribute('aria-disabled') === 'true',
          lit: square
            ? (square.getAttribute('data-haplotypes') ?? '')
                .split(' ')
                .filter(Boolean)
            : undefined,
        }
      }),
      counts: [
        ...document.querySelectorAll(
          '.ui-lane-count, .ui-lane-share, .ui-lane-rest, .ui-lane-head',
        ),
      ].map(e => e.textContent),
      lanes: !!document.querySelector('.ui-lanes'),
      body: document.querySelector('.ui-answer')?.textContent ?? '',
    }
  })

// What the map and the drawing say of one view, against the walks
function viewProblems(map, state, facts, window) {
  const loc = `${window.chrom}:${window.start + 1}-${window.end}`
  const { rows } = facts
  const sameRows =
    rows.length === map.rows.length &&
    rows.every((w, i) => w.name === map.rows[i].name)
  const counted = map.rows.flatMap(r =>
    /\bof [\d,]+ haplotypes\b/.test(r.about)
      ? [`row "${r.name}" counts haplotypes in its hover: "${r.about}"`]
      : [],
  )
  const lighting = map.rows.flatMap((r, i) => {
    const own = new Set(sameRows ? rows[i].members : [])
    const lit = new Set(r.lit ?? [])
    const outside = [...lit].filter(h => !own.has(h))
    const unlit = [...own].filter(h => !lit.has(h))
    return r.lit === undefined || !sameRows
      ? []
      : [
          ...(outside.length > 0
            ? [
                `row "${r.name}" lights ${outside.length} haplotypes the walks place in other rows, ${outside.slice(0, 3).join(', ')} among them`,
              ]
            : []),
          ...(unlit.length > 0
            ? [
                `row "${r.name}" leaves ${unlit.length} of its ${own.size} haplotypes unlit`,
              ]
            : []),
        ]
  })
  return [
    ...(state.alt?.startsWith(`Graph of ${loc},`)
      ? []
      : [`draws "${state.alt?.slice(0, 60)}", not the whole window ${loc}`]),
    ...keyCounts(state.src).map(t => `the graph counts haplotypes: "${t}"`),
    ...lengthLabels(state.src).map(t => `the graph states a length: "${t}"`),
    ...(sameRows
      ? []
      : [
          `the map's rows are not those the walks give: ${map.rows.map(r => r.name).join('; ')} against ${rows.map(r => r.name).join('; ')}`,
        ]),
    // by its place, with the alleles a paper names in it: "Group 2 · CYP2D6*5", or its animals
    ...map.rows.flatMap((r, i) => {
      const group = groupName(
        i,
        sameRows ? rows[i].cited : [],
        sameRows ? rowMembers(DATASET, rows[i].members) : undefined,
      )
      return r.group === group
        ? []
        : [`row ${i + 1} is called "${r.group}", not "${group}"`]
    }),
    ...counted,
    ...lighting,
  ]
}

// bandage-core lifts the line of a lit row over its inversion under stress, the
// page's default layout, where the inversion is drawn 8 px long or more, and
// the key then says so. An inversion under INVERSION_SHARE of the window may be
// drawn shorter, and one that also loses or gains sequence may have a change
// inside it, which draws no lift
const STEP_KEY = 'direction each line runs'
const INVERSION_SHARE = 0.0125
function inversionProblems(src, marks, region) {
  const wide = marks.filter(
    m =>
      m.kind === 'inversion' &&
      refBp(m) >= INVERSION_SHARE * (region.end - region.start) &&
      Math.abs(m.altLength - refBp(m)) < 0.05 * refBp(m),
  )
  return (values.layout ?? 'stress') === 'stress' &&
    wide.length > 0 &&
    !svgTexts(src).includes(STEP_KEY)
    ? [`its ${refBp(wide[0])} bp inversion is not lifted off the other lines`]
    : []
}

// The map's own text: no count column or count row, and the box
function mapProblems(map) {
  return [
    ...map.counts.map(t => `the map prints a count column or row: "${t}"`),
    ...(/other forms/.test(map.body) ? ['the page says "other forms"'] : []),
  ]
}

const pangenomePage = `${SITE}/pangenomes/${DATASET.id}/`
const browser = await launch({
  executablePath: findChrome(),
  args: ['--no-sandbox'],
  defaultViewport: { width: 1280, height: 1000 },
})

const listing = await browser.newPage()
await listing.goto(pangenomePage, { waitUntil: 'networkidle2' })
const wanted = values.examples?.split(',')
const listed = await listing.evaluate(() =>
  [...document.querySelectorAll('select[aria-label="Examples"] option')]
    .map(o => o.value)
    .filter(Boolean),
)
await listing.close()
// The examples whose pages legitimately list no rows, by `<dataset>/<example>`,
// each with why: `quiet`, where no change is shared by enough haplotypes, so the
// graph is drawn alone unless it is a line, but at SRGAP2, which has no launch; `unlisted`, where too
// many are in no row (LPA, RPP5), which says that changes are not listed; `wide`, a
// window over MAX_READ_BP, which opens in JBrowse only (the Arabidopsis knob at 1.28
// Mb); `wrong copy`, a locus whose haplotypes the graph lines up with the wrong gene
// copy, which must show no rows, graph or launch and say WRONG_COPY; and `wrong
// graph` (GSTM1), which must do the same and has lanes. Every other example must draw rows. The page's
// reading classes a window too (withoutRowsAs), but a check that took its word
// would pass a regression that empties every example, so an example it classes
// that is not here fails, as does one here it no longer classes
const WITHOUT_ROWS = {
  'arabidopsis/knob': 'wide',
  'arabidopsis/mam': 'unlisted',
  'arabidopsis/rpp1': 'unlisted',
  'arabidopsis/rpp5': 'unlisted',
  'arabidopsis/s-locus': 'unlisted',
  'fly/plexus': 'wrong copy',
  'hprc/fcgr': 'wrong copy',
  'hprc/gstm1': 'wrong graph',
  'hprc/lpa': 'unlisted',
  // its rows were of haplotypes that the graph misreads (`misreadOver`)
  'hprc/mns': 'quiet',
  'hprc/srgap2': 'quiet',
}

// Genes that no example is labelled by, opened by name, and windows, which take an
// `id`, each with what its page must show: `rows`, one of the cases of WITHOUT_ROWS, or
// `own lanes`, those of the example that it opens; a `graph`; `lanes`, open and drawn;
// and whether it `opens` JBrowse. Said here for the same reason
const TYPED = {
  hprc: [
    { gene: 'APOE', shows: 'quiet' },
    { gene: 'HTT', shows: 'quiet' },
    { gene: 'BRCA1', shows: 'quiet' },
    { gene: 'HBB', shows: 'quiet', graph: true },
    { gene: 'ESR1', shows: 'quiet', graph: true },
    // five haplotypes add 21 kb, two of them with a second change, so no row
    { gene: 'GBA1', shows: 'quiet', graph: true },
    { gene: 'EGFR', shows: 'rows', graph: true, lanes: true },
    { gene: 'HLA-A', shows: 'rows', graph: true, lanes: true },
    { gene: 'MUC1', shows: 'rows', graph: true, lanes: true },
    { gene: 'GSTM1', shows: 'wrong graph', lanes: true, opens: false },
    // of whose lanes one lost an end past a large gap, with the gene
    { gene: 'TPSAB1', shows: 'rows', graph: true, lanes: true },
    { gene: 'SIGLEC14', shows: 'rows', graph: true, lanes: true },
    { gene: 'ADAM6', shows: 'unlisted' },
    // which 110 haplotypes skip and have on a stretch turned round
    { gene: 'NTAN1', shows: 'unlisted' },
    { gene: 'DMD', shows: 'wide' },
    { gene: 'AMY1A', shows: 'own lanes', lanes: true },
    { gene: 'AMY2B', shows: 'own lanes', lanes: true },
    // whose walks pair the wrong gene copies, so its lanes are AMY1's own
    {
      id: 'amy1-window',
      gene: 'chr1:103,640,000-103,700,000',
      shows: 'rows',
      lanes: true,
    },
  ],
}

const examples = [
  ...allExamples,
  ...unlistedExamples(DATASET).map(e => ({ ...e, unlisted: true })),
  ...(TYPED[DATASET.id] ?? []).map(typed => ({
    id: typed.id ?? typed.gene,
    region: typed.gene,
    unlisted: true,
    typed,
  })),
].filter(e => !wanted || wanted.includes(e.id))
if (examples.length === 0) {
  throw new Error(`no examples named ${values.examples}`)
}
for (const key of Object.keys(WITHOUT_ROWS)) {
  const [dataset, id] = key.split('/')
  const ids = [...allExamples, ...unlistedExamples(DATASET)].map(e => e.id)
  if (dataset === DATASET.id && !ids.includes(id)) {
    throw new Error(`WITHOUT_ROWS lists ${key}, which is no example`)
  }
}

// The page's answer, which mounts once the window is read, with its rows, or of a locus with lanes of its own those. An error answers too.
async function mapShown(page, { own }) {
  try {
    await page.waitForSelector(
      own
        ? own.figure
          ? '.ui-locus-figure, .ui-error'
          : '.ui-lanes-fold, .ui-error'
        : '.ui-answer, .ui-error',
      { timeout: TIMEOUT },
    )
    return true
  } catch (e) {
    if (!(e instanceof TimeoutError)) {
      throw e
    }
    return false
  }
}

// What the page answers at an example: the rows, the notes, the graph
const answerState = page =>
  page.evaluate(() => {
    // the graph drawn from the walks, not a locus's figure of it (checkOwn)
    const img = document.querySelector(
      'figure.ui-graph:not(.ui-locus-figure) img',
    )
    return {
      rows: document.querySelectorAll('.ui-lanes .ui-form-row').length,
      buttons: document.querySelectorAll('.ui-lanes .ui-lane-btn').length,
      lanes: document.querySelector('.ui-lanes-fold') !== null,
      refused: document.querySelector('.ui-refused')?.textContent,
      synteny: [...document.querySelectorAll('a')].some(a =>
        /multiway synteny/i.test(a.textContent),
      ),
      noGraph: document.querySelector('.ui-no-graph')?.textContent,
      nothing: document.querySelector('.ui-nothing')?.textContent,
      layouts: document.querySelector('.ui-graph-layouts') !== null,
      text: document.querySelector('.ui-answer')?.textContent ?? '',
      hints: [...document.querySelectorAll('.ui-answer .ui-hint')].map(
        h => h.textContent,
      ),
      opens: [...document.querySelectorAll('.ui-answer .ui-actions a')].some(
        a => /open in jbrowse/i.test(a.textContent),
      ),
      error: document.querySelector('.ui-error')?.textContent,
      graph: img !== null,
      alt: img?.getAttribute('alt') ?? '',
    }
  })

// What the page has in place of rows, by its own reading (WITHOUT_ROWS), or
// undefined where it lists some
function withoutRowsAs(answer) {
  const { reading } = answer
  return answer.wrongCopy
    ? 'wrong copy'
    : answer.wrongGraph
      ? 'wrong graph'
      : isUnread(answer.region)
        ? 'wide'
        : !reading
          ? 'an error'
          : reading.tooManyUnplaced
            ? 'unlisted'
            : reading.panel
              ? undefined
              : 'quiet'
}

// What a page that shows no rows or graph of its window must have: its own words, and the
// JBrowse button where it has a launch and only there
function checkNothing(seen, want) {
  const says = want.nothing === 'wide' ? WIDE_WINDOW_NOTE : WRONG_COPY
  return [
    ...(seen.hints.includes(says) ? [] : [`does not say "${says}"`]),
    ...(want.launches > 0 && !seen.opens
      ? ['has a launch but no "Open in JBrowse"']
      : []),
    ...(want.launches === 0 && seen.opens
      ? ['has no launch and an "Open in JBrowse"']
      : []),
    ...(seen.rows > 0 || seen.graph
      ? ['draws rows or a graph where it shows nothing']
      : []),
    ...(seen.refused !== undefined || seen.noGraph !== undefined
      ? [`notes "${seen.refused ?? seen.noGraph}" where it shows nothing`]
      : []),
  ]
}

// What a `quiet` page says where the JBrowse button is: that nothing draws there
// where it has no launch, and else the button with no word of the window
function checkWords(seen, want) {
  const said = [NOTHING_DRAWS, WIDE_WINDOW_NOTE, WRONG_COPY].filter(words =>
    seen.hints.includes(words),
  )
  const says = want.launches > 0 ? [] : [NOTHING_DRAWS]
  return [
    ...(said.join() === says.join()
      ? []
      : [`says "${said.join(' ')}", not "${says.join(' ')}"`]),
    ...(want.launches > 0 === seen.opens
      ? []
      : [
          want.launches > 0
            ? 'has a launch but no "Open in JBrowse"'
            : 'has no launch and an "Open in JBrowse"',
        ]),
  ]
}

// What is said of a typed gene (TYPED), against the case its walks make and the
// page
function checkTyped(
  { shows, graph = false, lanes = false, opens = true },
  seen,
  want,
) {
  const { rows, quiet, nothing, own } = want
  const is = own
    ? 'own lanes'
    : (nothing ?? (rows ? 'rows' : quiet ? 'quiet' : 'unlisted'))
  return [
    ...(is === shows
      ? []
      : [`its walks make it ${is}, and TYPED says ${shows}`]),
    ...(graph === seen.graph
      ? []
      : [`${seen.graph ? 'draws' : 'has no'} graph, against TYPED`]),
    ...(lanes === seen.lanes
      ? []
      : [`${seen.lanes ? 'has' : 'has no'} haplotype lanes, against TYPED`]),
    ...(opens === seen.opens
      ? []
      : [`${seen.opens ? 'opens' : 'does not open'} JBrowse, against TYPED`]),
  ]
}

// The two tests the page applies, read here: whether its reader has rows and a
// tenth or more of the compared haplotypes aligned in the window are in none of
// them, counted off the walk file, and whether the haplotypes the page then draws
// fold within the worker's limit and, where rows are withheld, to READABLE_NODES or
// fewer, branch and leave out under a tenth of the aligned haplotypes
async function expectedCase(example) {
  const answer = await regionAnswer(DATASET, allExamples, example.region)
  const { region, reading } = answer
  const own = locusLanesOf(DATASET, answer)
  if (lanesAlone(own)) {
    return { own }
  }
  const reads = withoutRowsAs(answer)
  const saidAs =
    example.typed?.shows === 'rows'
      ? undefined
      : (example.typed?.shows ?? WITHOUT_ROWS[`${DATASET.id}/${example.id}`])
  const launches = answer.launches.length
  const unsaid =
    reads === saidAs
      ? []
      : !example.unlisted
        ? ['is on the example list and lists no rows: make it `unlisted`']
        : [
            `is said to have ${saidAs ?? 'rows'}, but the page's reading has ${reads ?? 'rows'}`,
          ]
  if (['wide', 'wrong copy', 'wrong graph'].includes(reads)) {
    return { nothing: reads, launches, unsaid }
  }
  const departures = await comparedForms(region)
  const aligned = departures
    .filter(h => alignedHere(h, region))
    .map(h => h.haplotype)
  const gapped = new Set(
    departures
      .filter(h => gappedHere(h, region, reading?.floorBp ?? 0))
      .map(h => h.haplotype),
  )
  const inRows = new Set(
    reading?.panel
      ? reading.panel.rows.flatMap(r => r.members)
      : (reading?.matrixRows.order ?? []).filter(h => !gapped.has(h)),
  )
  const other = aligned.filter(h => !inRows.has(h)).length
  const tooMany = aligned.length > 0 && other >= UNPLACED_SHARE * aligned.length
  const rows = reading?.panel !== undefined && !tooMany
  const quiet = reading !== undefined && !reading.panel && !tooMany
  const requested = reading
    ? rows
      ? graphHaplotypes(reading.matrixRows)
      : readWhole(reading.matrixRows, reading.notReadWhole)
    : { haplotypes: [], placed: [] }
  const opening = reading
    ? ((rows ? graphRow(reading.panel, region.chrom)?.haplotype : undefined) ??
      refusedPicks(reading, REFERENCE)[0])
    : undefined
  const asksTooFew =
    tooMany && graphLeavesOutMany(aligned, requested.haplotypes)
  // a window with no launch draws no graph
  const asks = opening !== undefined && !asksTooFew && launches > 0
  const graph = asks ? await pageFold(region, requested, opening) : undefined
  // one path, so nothing to plot
  const line =
    quiet && graph !== undefined && !showsAlternativePath(graph.edges)
  const shown =
    graph !== undefined &&
    !line &&
    (!tooMany ||
      (graph.nodes.length <= READABLE_NODES &&
        showsAlternativePath(graph.edges) &&
        !graphLeavesOutMany(aligned, heldOf(graph))))
  return {
    rows,
    quiet,
    beside: ownLanesIn(DATASET, answer),
    graph: shown,
    line,
    // the page says of a graph beside rows, or alone, that it is not drawn
    refused: !tooMany && !shown && !line && (rows || asks),
    launches,
    unsaid,
    other,
    aligned: aligned.length,
    listed: !example.unlisted,
  }
}

// The haplotypes a folded graph's threads hold, as the page's drawing reports
const heldOf = graph => [
  ...new Set(
    graph.paths.flatMap(p =>
      p.count === undefined ? [] : (p.members ?? [p.name]).map(haplotypeOf),
    ),
  ),
]

// The window folded as the page's worker folds it: cut, or read as runs where
// the cut refuses, with the opening haplotype read in full where the cut
// abridged it, refused where it is a tangle, and on a refusal folded again
// from the haplotypes with a call alone. Undefined where both are refused
async function pageFold(region, { haplotypes, placed }, opening) {
  const name = `${region.chrom}:${region.start}-${region.end}`
  const file = walkFile(DATASET.walksUrl)
  const fold = async drawn => {
    const first = await readWindow(file, region, [], drawn)
    const abridged = first.tables ? abridgedWalks(first.tables) : []
    const read = abridged.some(w => w.haplotype === opening)
      ? await readWindow(file, region, [opening], drawn)
      : first
    const runs = read.tables
      ? undefined
      : foldThreadRuns(read.runs, FOLD_BELOW_BP, { name })
    const graph = read.tables
      ? foldThreads(loadGraph(read.tables, name), FOLD_BELOW_BP).graph
      : runs?.folded
        ? runs.graph
        : undefined
    return graph && tangle(graph) === undefined ? graph : undefined
  }
  const all = await fold(haplotypes).catch(refusedAs(undefined))
  return (
    all ??
    (placed.length < haplotypes.length
      ? fold(placed).catch(refusedAs(undefined))
      : undefined)
  )
}

const refusedAs = value => e => {
  if (e instanceof Error && 'regionTooLarge' in e) {
    return value
  }
  throw e
}

// A locus whose lanes stand for it (`lanesAlone`): its figure drawn, where it
// has one, its own
// lanes open under it with every row, the JBrowse button, and nothing read off
// the walks, which draw it wrongly or do not say what it shows
// a size alone: puppeteer reloads a page it turns into a mobile one
const PHONE = { width: 390, height: 844 }

// The same page at a phone's width: nothing to scroll sideways, and each row's
// name above its genes, which it would cover there. Printed and not failed on: a
// phone is a nice-to-have, and must not hold up a deploy
async function checkOwnOnPhone(page, own) {
  const wide = page.viewport()
  await page.setViewport(PHONE)
  try {
    const frame = await (await page.$('.ui-lanes-frame'))?.contentFrame()
    const above = await frame
      ?.waitForFunction(
        () =>
          window.JBrowseRootModel?.session?.view?.tracks?.[0]?.displays?.[0]
            ?.inlineLaneNames === false,
        { timeout: 5000 },
      )
      .then(
        () => true,
        e => {
          if (!(e instanceof TimeoutError)) {
            throw e
          }
          return false
        },
      )
    const px = await page.evaluate(() => ({
      page: document.documentElement.scrollWidth,
      lanes: Math.round(
        document.querySelector('.ui-lanes-frame')?.getBoundingClientRect()
          .width ?? 0,
      ),
    }))
    return [
      ...(own.inlineFrom && !above
        ? ["on a phone its rows' names print over their genes"]
        : []),
      ...(px.page > PHONE.width || px.lanes > PHONE.width
        ? [
            `on a phone ${PHONE.width} px wide its page is ${px.page} px and its lanes ${px.lanes}`,
          ]
        : []),
    ]
  } finally {
    await page.setViewport(wide)
  }
}

// A line of the lanes' text that is a row's name: alone, or with the contig and
// coordinates the display writes after a name above its row, which the lanes page
// hides with a stylesheet and the text keeps. A row that is one contig of its
// genome has a space where another has a colon
const namesRow = (line, label) =>
  line === label ||
  (line.startsWith(`${label} `) &&
    /^\S+[: ][\d,]+\.\.[\d,]+$/.test(line.slice(label.length + 1)))

// 'ready' once an open fold's lanes are drawn, else what stands in their place.
// The page loads them where the fold is near the screen
async function lanesOutcome(page) {
  await page.$eval('.ui-lanes-fold', fold => {
    fold.scrollIntoView()
  })
  return page
    .waitForFunction(
      () => {
        const phase = document.querySelector('.ui-lanes-frame')?.dataset.phase
        return phase === 'ready'
          ? 'ready'
          : document.querySelector('.ui-lanes-fold .ui-note')?.textContent
      },
      { timeout: LANES_DEADLINE_MS + 5000, polling: 250 },
    )
    .then(
      handle => handle.jsonValue(),
      e => {
        if (!(e instanceof TimeoutError)) {
          throw e
        }
        return 'neither drew nor said why'
      },
    )
}

// A locus's own lanes, drawn with every row it names and no notice
async function ownLanesDrawn(page, own) {
  const lanes = await lanesOutcome(page)
  const labels = own.rows.map(r => r.label ?? r.name)
  const drawn = await (
    await page.$('.ui-lanes-frame')
  )
    ?.contentFrame()
    .then(frame =>
      frame.evaluate(() => {
        const d =
          window.JBrowseRootModel?.session?.view?.tracks?.[0]?.displays?.[0]
        return {
          text: document.body.innerText.split('\n'),
          notices: [...(d?.notices ?? [])].map(String),
        }
      }),
    )
  return [
    ...(lanes === 'ready' ? [] : [`its lanes: ${lanes}`]),
    ...labels
      .filter(label => !drawn?.text.some(line => namesRow(line, label)))
      .map(label => `its lanes have no row "${label}"`),
    ...(drawn?.notices ?? []).map(n => `its lanes say "${n}"`),
  ]
}

// The same over a window's own rows: open on load, and linked to
async function checkBeside(page, own) {
  const open = await page.$eval('.ui-lanes-fold', d => d.open)
  const { synteny } = await answerState(page)
  return [
    ...(open ? [] : ['lanes: the fold is shut on load']),
    ...(synteny ? [] : ['no link to Multiway synteny']),
    ...(await ownLanesDrawn(page, own)),
  ]
}

async function checkOwn(page, own) {
  const lanes = await ownLanesDrawn(page, own)
  const seen = await answerState(page)
  const figure = await page.evaluate(async src => {
    const img = document.querySelector('figure.ui-locus-figure img')
    await img?.decode().catch(() => undefined)
    return img ? { src: img.src === src, width: img.naturalWidth } : undefined
  }, own.figure?.src)
  return [
    ...(!own.figure || (figure?.src && figure.width > 0)
      ? []
      : [`its figure ${own.figure.src} is not drawn`]),
    ...lanes,
    ...(seen.opens ? [] : ['no "Open in JBrowse"']),
    ...(seen.rows > 0 || seen.graph
      ? ['draws rows or a graph of its walks beside its own lanes']
      : []),
    ...(seen.refused !== undefined || seen.noGraph !== undefined
      ? [`notes "${seen.refused ?? seen.noGraph}" beside its own lanes`]
      : []),
  ]
}

// In the place of a graph that is one straight line
const LINE_WORDS = `${NOTHING_TO_PLOT} ${foldCaption(FOLD_BELOW_BP)}`

function checkCase(seen, want) {
  const note =
    want.rows || want.quiet
      ? undefined
      : want.graph
        ? GRAPH_SHOWN_NOTE
        : NOT_LISTED
  return [
    ...(want.listed && !(want.rows && want.graph)
      ? [
          'is on the example list and draws no rows or no graph: make it `unlisted`, or narrow its window',
        ]
      : []),
    ...(want.rows && seen.rows === 0
      ? [
          `shows no rows, though ${want.other} of ${want.aligned} aligned haplotypes are in no row`,
        ]
      : []),
    ...(!want.rows && seen.rows > 0
      ? [
          `shows rows, though ${want.other} of ${want.aligned} aligned haplotypes are in no row`,
        ]
      : []),
    ...(want.graph && !seen.graph
      ? [
          `shows no graph, though the worker folds it and none of its rows are withheld, or it has ${READABLE_NODES} nodes or fewer`,
        ]
      : []),
    ...(!want.graph && seen.graph
      ? [
          `shows a graph, though it is refused, or with its rows withheld folds to over ${READABLE_NODES} nodes, offers no choice or leaves out a tenth of the aligned haplotypes`,
        ]
      : []),
    ...(!want.rows && seen.synteny
      ? ['has no rows but links to Multiway synteny']
      : []),
    ...(seen.refused === note
      ? []
      : [`notes "${seen.refused ?? 'nothing'}", not "${note ?? 'nothing'}"`]),
    ...(want.refused && seen.noGraph !== NOT_DRAWN
      ? [`graph refused with the note "${seen.noGraph}"`]
      : []),
    ...(!want.refused && seen.noGraph !== undefined
      ? [`says "${seen.noGraph}" of a graph it draws or does not ask for`]
      : []),
    ...(seen.nothing === (want.line ? LINE_WORDS : undefined)
      ? []
      : [
          `says "${seen.nothing ?? 'nothing'}" in a graph's place, not "${want.line ? LINE_WORDS : 'nothing'}"`,
        ]),
    ...(want.line && seen.layouts
      ? ['offers layouts of a graph it does not draw']
      : []),
    ...(want.quiet ? checkWords(seen, want) : []),
    ...(!want.graph && /light it in the graph/i.test(seen.text)
      ? ['offers to light a row in a graph that is not drawn']
      : []),
    ...(!want.graph && seen.buttons > 0
      ? ['makes rows buttons with no graph to light']
      : []),
    ...(!want.rows && /\brows?\b|\bmap\b/i.test(seen.text)
      ? ['has no rows but its answer names a row or the map']
      : []),
    ...(!want.rows && /\brows?\b/i.test(seen.alt)
      ? ['has no rows but its graph lights rows']
      : []),
    ...(!want.rows &&
    /\d[\d,]*\s+(haplotypes?|read here|not read whole|unknown here)\b/i.test(
      seen.text,
    )
      ? ['has no rows but its answer counts haplotypes']
      : []),
  ]
}

async function checkGraph(page, example, opened, facts) {
  const problems = [...graphRule(facts), ...rowTruths(facts)]
  if (!opened.src || opened.error) {
    return problems
  }
  const map = await readMap(page)
  problems.push(
    ...mapProblems(map),
    ...viewProblems(map, opened, facts, facts.region).map(c => `opens: ${c}`),
  )
  const held = new Set(routes(facts.graph).of.keys())
  map.rows.forEach((r, i) => {
    const inDrawing = (facts.rows[i]?.members ?? []).some(h => held.has(h))
    if (!r.disabled && r.button !== inDrawing) {
      problems.push(
        r.button
          ? `row "${r.name}" is a button with none of its haplotypes in the drawing`
          : `row "${r.name}" is not a button, though its haplotypes are in the drawing`,
      )
    }
  })
  if (map.rows.every(r => r.lit === undefined)) {
    problems.push('opens on a graph that lights no row')
  }
  const count = (await page.$$('.ui-lanes .ui-lane-btn')).length
  for (let i = 0; i < count; i++) {
    const button = (await page.$$('.ui-lanes .ui-lane-btn'))[i]
    const { name } = (await readMap(page)).rows.filter(r => r.button)[i]
    const before = await graphState(page)
    await button.click()
    await sleep(400)
    const s = await settle(page, before.src)
    saveSvg(`${example.id}__row${i}`, s.src)
    if (s.error || !s.src) {
      problems.push(
        `row "${name}": ${s.error ?? `no graph in ${TIMEOUT / 1000} s`}`,
      )
    } else {
      const clicked = await readMap(page)
      problems.push(
        ...viewProblems(clicked, s, facts, facts.region).map(
          c => `row "${name}": ${c}`,
        ),
        ...inversionProblems(
          s.src,
          facts.rows.find(r => r.name === name)?.marks ?? [],
          facts.region,
        ).map(c => `row "${name}": ${c}`),
      )
      if (!(await button.evaluate(b => !!b.querySelector('.ui-swatch')))) {
        problems.push(`row "${name}": drawn, lights nothing`)
      }
    }
    await button.click()
    await sleep(300)
  }
  return problems
}

// HP's lanes and PRSS1's each have one that the display alone draws in part, and
// some of GSTT1's have room at their ends for a gene that the others don't show.
// CYP2D6*5's skip of 12 kb was blank with a graph plugin that did not state it
const LANES_FOLDS = ['cfhr', 'rhd', 'hp', 'prss', 'gstt1', 'cyp2d6']

// Bases of the window that a lane matches on its contig and doesn't draw
function leftOut({ frame, pieces }, { start, end }) {
  return pieces
    .filter(
      p =>
        p.refName === frame.refName &&
        (p.mateEnd <= frame.fitMin || p.mateStart >= frame.fitMax),
    )
    .reduce(
      (n, p) =>
        n + Math.max(0, Math.min(end, p.end) - Math.max(start, p.start)),
      0,
    )
}

// How many bases more or fewer than the reference each lane has from `start` to
// `end` of it: all that the display paints, and what its alignment has that is
// under a pixel, which it leaves out. Where a lane has bases of its own in the
// place of what it skips, either is only the difference
const lanesIndels = frame =>
  frame.evaluate(() => {
    const [track] = window.JBrowseRootModel.session.view.tracks
    const [display] = track.displays
    const painted = display.paintedIndels.map(({ op, lane, anchor, mate }) => ({
      lane,
      start: anchor.start,
      end: anchor.end,
      more: op === 'I' ? mate.end - mate.start : -(anchor.end - anchor.start),
      painted: true,
    }))
    const lanes = display.laneStack.lanes
    const basesPerPx = new Map(lanes.map(l => [l.assemblyName, l.bpPerPx]))
    const unpainted = display.features.flatMap(f => {
      const lane = f.get('mate').assemblyName
      const ops = display.featureOps.get(f.id()) ?? []
      const found = []
      // the ops with no aligned base between them, which start at `start`
      const change = (start, those) => {
        const sum = adds =>
          those.reduce(
            (n, op) => n + (((op & 15) === 1) === adds ? op >>> 4 : 0),
            0,
          )
        const more = sum(true) - sum(false)
        const px = more > 0 ? basesPerPx.get(lane) : lanes[0].bpPerPx
        if (more !== 0 && Math.abs(more) < px) {
          found.push({ lane, start, end: start + sum(false), more })
        }
      }
      let at = f.get('start')
      let those = []
      for (let i = 0; i < ops.length; i++) {
        const code = ops[i] & 15
        if (code >= 1 && code <= 3) {
          those.push(ops[i])
        } else {
          change(at, those)
          at += those.reduce(
            (n, op) => n + ((op & 15) === 1 ? 0 : op >>> 4),
            ops[i] >>> 4,
          )
          those = []
          // a folded run is two words, the reference's length and the lane's
          i += code === 9 ? 1 : 0
        }
      }
      change(at, those)
      // the display cuts an alignment at a gap of 10 kb, which its two sides
      // hold beside them
      const { before, after } =
        display.currentFetch.gapsBeside.get(f.id()) ?? {}
      for (const beside of [before, after].filter(Boolean)) {
        change(beside.own, beside.ops)
      }
      return found
    })
    // two reads of the file that overlap list what both hold twice, and the two
    // sides of a gap both hold it
    return [
      ...new Map(
        [...painted, ...unpainted].map(indel => [JSON.stringify(indel), indel]),
      ).values(),
    ]
  })

// Changes with those they overlap or touch, since the map can list an insertion
// that lies in a stretch it has as replaced
function changeGroups(marks) {
  const groups = []
  for (const c of marks.toSorted((a, b) => a.start - b.start)) {
    const last = groups.at(-1)
    const more = c.own - (c.end - c.start)
    if (last && c.start <= last.end) {
      last.end = Math.max(last.end, c.end)
      last.more += more
    } else {
      groups.push({ start: c.start, end: c.end, more })
    }
  }
  return groups
}

// Where a lane's row and the map's do not say the same: between the two ends of a
// change each must have as many bases more or fewer than the reference, and where
// the map says that nothing is known the row paints nothing. An inversion is a
// band of the lane's
async function changesMissing(page, answer) {
  const frame = await (await page.$('.ui-lanes-frame'))?.contentFrame()
  const indels = frame ? await lanesIndels(frame) : []
  return Object.entries(laneChanges(DATASET, answer)).flatMap(
    ([lane, made]) => {
      // the display spells a lane by its assembly's name, HG00097.1
      const own = indels.filter(i => i.lane === lane.replace('#', '.'))
      const counted = made.filter(
        c => c.look !== 'inversion' && c.look !== 'uncalled',
      )
      return [
        ...changeGroups(counted).flatMap(({ start, end, more }) => {
          const onRow = own
            .filter(i => i.start >= start && i.end <= end)
            .reduce((n, i) => n + i.more, 0)
          return onRow === more
            ? []
            : [
                `lanes: ${lane} has ${more} bases more than the reference at ${start}-${end} on the map, and ${onRow} on its row`,
              ]
        }),
        ...made
          .filter(c => c.look === 'uncalled')
          .flatMap(({ start, end }) =>
            own
              .filter(i => i.painted && i.start < end && i.end > start)
              .map(
                i =>
                  `lanes: ${lane} is unknown at ${start}-${end} on the map, and its row paints ${i.more} bases at ${i.start}-${i.end}`,
              ),
          ),
      ]
    },
  )
}

// The fold of the walk lanes: open on load exactly where the page means it to be,
// then every lane drawn whole, each under its row's name, count and haplotype
// alone
async function checkLanes(page, example) {
  const answer = await regionAnswer(DATASET, allExamples, example.region)
  const fold = await page.$('.ui-lanes-fold')
  if (!fold) {
    return ['lanes: no fold']
  }
  const { startsOpen } = lanesFold(DATASET, answer, {
    unplaced: answer.reading?.tooManyUnplaced ?? false,
  })
  const open = await fold.evaluate(d => d.open)
  if (!open) {
    await (await page.$('.ui-lanes-fold > summary')).click()
  }
  const outcome = await lanesOutcome(page)
  const drawn = outcome === 'ready' ? ((await lanesDrawn(page)) ?? []) : []
  const [reference, ...lanes] = drawn.map(l => l.heading)
  const headings = syntenyLanes(DATASET, answer).map(l => l.group)
  const height =
    outcome === 'ready'
      ? await page.$eval('.ui-lanes-frame', frame => frame.clientHeight)
      : undefined
  return [
    ...(open === startsOpen
      ? []
      : [`lanes: the fold is ${open ? 'open' : 'shut'} on load`]),
    ...(outcome === 'ready' ? [] : [`lanes: ${outcome}`]),
    ...(height === 0 ? ['lanes: the frame has no height'] : []),
    ...(outcome === 'ready' ? await changesMissing(page, answer) : []),
    ...(outcome === 'ready' &&
    reference !== `Reference: ${referenceNames(DATASET)}`
      ? [`lanes: the reference's reads "${reference}"`]
      : []),
    ...(outcome === 'ready'
      ? headings
          .filter(label => !lanes.includes(label))
          .map(label => `lanes: none reads "${label}": ${lanes.join('; ')}`)
      : []),
    ...drawn
      .filter(
        ({ frame, width }) =>
          frame &&
          (frame.alsoAt.length > 0 || Math.abs(pxIntoView(frame, width)) >= 1),
      )
      .map(({ heading }) => `lanes: "${heading}" is drawn in part`),
    ...drawn
      .filter(lane => lane.frame && leftOut(lane, answer.region) > 0)
      .map(
        lane =>
          `lanes: "${lane.heading}" leaves out ${leftOut(lane, answer.region)} bases that it matches in the window`,
      ),
    ...drawn.flatMap(({ heading, frame, width, names }) => {
      const [from, to] = frame ? matchPx(frame, width) : [0, width]
      return names
        .filter(n => n.seen && (n.x < from - 1 || n.x > to + 1))
        .map(n => `lanes: "${heading}" shows ${n.text} past what it matches`)
    }),
  ]
}

// What the lanes page draws, off its display: each row's label, top to bottom,
// the genes it holds and how many bands join it to the reference
const lanesDrawn = page =>
  page
    .$('.ui-lanes-frame')
    .then(frame => frame?.contentFrame())
    .then(frame =>
      frame?.evaluate(() => {
        const d =
          window.JBrowseRootModel?.session?.view?.tracks?.[0]?.displays?.[0]
        const tops = (d?.laneOrder ?? []).map(
          lane =>
            document
              .querySelector(
                `[data-testid="multiway-lane-label-${CSS.escape(lane)}"]`,
              )
              ?.getBoundingClientRect().top ?? Infinity,
        )
        // each gene's name: the lane it stands under, the middle of it, and
        // whether that is what a reader sees there
        const names = [
          ...document.querySelectorAll('[data-testid=multiway-gene-label]'),
        ].map(e => {
          const { left, right, top, bottom } = e.getBoundingClientRect()
          const x = (left + right) / 2
          return {
            text: e.textContent,
            top,
            x,
            seen:
              document.elementFromPoint(x, (top + bottom) / 2)?.className !==
              'lane-end',
          }
        })
        return (d?.laneOrder ?? []).map((lane, i) => {
          const [, genome] = /^\{(.+?)\}/.exec(lane) ?? [undefined, lane]
          // what a reader sees of the name: the page's own print of it where
          // it hides the display's (bareNamesCss), else the display's
          const name = document.querySelector(
            `[data-testid="multiway-lane-label-${CSS.escape(lane)}"]`,
          )
          const print = name && getComputedStyle(name, '::before').content
          return {
            label: d.laneLabel(lane),
            heading:
              print && print !== 'none' ? JSON.parse(print) : name?.textContent,
            // where the lane stands on the page (laneInView.ts)
            frame: d.rowFrames.get(lane),
            width: d.canvasWidthPx,
            genes: (d.laneGenes.held.get(d.laneKey(lane))?.genes ?? [])
              .map(g => g.feature)
              .toSorted((a, b) => a.get('start') - b.get('start'))
              .map(f => f.get('name')),
            bands: d.features.filter(
              f => d.laneKey(f.get('mate')?.assemblyName ?? '') === genome,
            ).length,
            names: names.filter(
              n => n.top >= tops[i] && n.top < (tops[i + 1] ?? Infinity),
            ),
            // the stretches of the reference that the lane matches, and where
            pieces: d.features
              .filter(
                f => d.laneKey(f.get('mate')?.assemblyName ?? '') === genome,
              )
              .map(f => ({
                start: f.get('start'),
                end: f.get('end'),
                refName: f.get('mate').refName,
                mateStart: f.get('mate').start,
                mateEnd: f.get('mate').end,
              })),
          }
        })
      }),
    )

async function checkNamedRows(page, own) {
  const [reference, ...others] = own.rows
  const want = others.toSpliced(own.above ?? 0, 0, reference)
  const drawn = (await lanesDrawn(page)) ?? []
  if (drawn.length !== want.length) {
    return [`draws ${drawn.length} rows of ${want.length}`]
  }
  return want.flatMap((row, i) => {
    const { label, genes, bands } = drawn[i]
    return [
      // a row joined to the reference has its contig after its label
      ...(label === row.label || label === `${row.label} ${row.contig}`
        ? []
        : [`row ${i + 1} is "${label}", not "${row.label}"`]),
      ...(genes.join(', ') === row.genes
        ? []
        : [
            `row ${i + 1} draws the genes "${genes.join(', ')}", not "${row.genes}"`,
          ]),
      ...(row === reference || bands > 0
        ? []
        : [`row ${i + 1} is joined to nothing`]),
    ]
  })
}

// The name a reader types for a locus off the list, whose window alone shows
// nothing of it
async function checkNamed(example, own) {
  const name = example.names[0] ?? example.label
  const page = await browser.newPage()
  await page.goto(`${pangenomePage}?region=${encodeURIComponent(name)}`, {
    waitUntil: 'domcontentloaded',
  })
  const shown = await mapShown(page, { own })
  const error = shown ? (await answerState(page)).error : undefined
  const problems = !shown
    ? [`draws no rows in ${TIMEOUT / 1000} s`]
    : error !== undefined
      ? [`answers with an error: ${error}`]
      : [...(await checkOwn(page, own)), ...(await checkNamedRows(page, own))]
  const warnings = problems.length === 0 ? await checkOwnOnPhone(page, own) : []
  await page.close()
  return { id: `${example.id}, typed as ${name}`, problems, warnings }
}

async function checkExample(example) {
  const want = await expectedCase(example)
  const page = await browser.newPage()
  const pageErrors = []
  page.on('pageerror', e => {
    pageErrors.push(String(e).split('\n')[0])
  })
  await page.goto(
    `${pangenomePage}?region=${encodeURIComponent(example.unlisted ? example.region : example.label)}${values.layout ? `&layout=${values.layout}` : ''}`,
    { waitUntil: 'domcontentloaded' },
  )
  const shown = await mapShown(page, want)
  const seen = shown ? await answerState(page) : undefined
  const rows = (seen?.rows ?? 0) > 0
  const opened =
    shown && !want.own && !want.nothing && seen?.error === undefined
      ? await settle(page)
      : undefined
  saveSvg(`${example.id}__default`, opened?.src)
  const facts =
    opened?.src && rows && !example.unlisted
      ? await walkFacts(example)
      : undefined
  const judged = shown && seen?.error === undefined
  // the notes wait for the graph
  const settled = opened ? await answerState(page) : seen
  const problems = [
    ...(want.unsaid ?? []),
    ...(!shown ? [`no answer in ${TIMEOUT / 1000} s`] : []),
    ...(seen?.error !== undefined
      ? [`answers with an error: ${seen.error}`]
      : []),
    ...(judged && want.nothing ? checkNothing(settled, want) : []),
    ...(judged && want.own ? await checkOwn(page, want.own) : []),
    ...(judged && !want.nothing && !want.own ? checkCase(settled, want) : []),
    ...(judged && example.typed
      ? checkTyped(example.typed, settled, want)
      : []),
    ...(opened?.error ? [`opens with an error: ${opened.error}`] : []),
    ...(facts ? await checkGraph(page, example, opened, facts) : []),
    ...(want.beside && seen?.lanes ? await checkBeside(page, want.beside) : []),
    ...(!want.own &&
    !want.beside &&
    ((rows && LANES_FOLDS.includes(example.id)) || example.typed?.lanes)
      ? await checkLanes(page, example)
      : []),
    ...(example.unlisted || listed.includes(example.id)
      ? []
      : ['not on the example list']),
    ...(example.unlisted && listed.includes(example.id)
      ? ['unlisted, yet on the example list']
      : []),
    ...pageErrors.map(e => `page error: ${e}`),
  ]
  const warnings =
    want.own && problems.length === 0
      ? await checkOwnOnPhone(page, want.own)
      : []
  await page.close()
  return { id: example.id, problems, warnings }
}

const lanesAloneOf = ({ id }) => {
  const own = DATASET.loci.find(l => l.id === id)?.lanes
  return lanesAlone(own) ? own : undefined
}

const checks = examples.flatMap(example => {
  const own = example.unlisted ? lanesAloneOf(example) : undefined
  return [
    () => checkExample(example),
    ...(own ? [() => checkNamed(example, own)] : []),
  ]
})

const results = []
for (const check of checks) {
  const result = await check()
  results.push(result)
  console.log(`${result.problems.length ? 'FAIL' : 'ok  '} ${result.id}`)
  for (const line of result.problems) {
    console.log(`       ${line}`)
  }
  for (const line of result.warnings) {
    console.log(`       warning: ${line}`)
  }
}
await browser.close()

if (values.out) {
  fs.writeFileSync(
    path.join(values.out, 'results.json'),
    `${JSON.stringify(results, null, 1)}\n`,
  )
}

const failed = results.filter(r => r.problems.length).length
console.log(
  failed
    ? `\n${failed}/${results.length} examples failed on ${SITE}`
    : `\nall ${results.length} examples keep the rules on ${SITE}`,
)
process.exit(failed ? 1 : 0)
