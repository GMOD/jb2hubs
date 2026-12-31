import assert from 'node:assert'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  DepartureReadError,
  RegionTooLargeError,
  WalkFile,
} from '@gmod/gfa-tabix'

import {
  COMPLETE_PANEL_SIZE,
  asMuchReplaced,
  graphRow,
  litRows,
  structuralPanel,
} from './pangenomePanels.ts'
import { referenceRowLabel } from './pangenomeProse.ts'
import {
  EDGE_READ_BP,
  WalkFormsTooLarge,
  edgeReadSpans,
  formsOfWalks,
  walkFileForms,
  walkFormsError,
} from './pangenomeWalkForms.ts'

import type { KnownAllele } from './pangenomeKnownAlleles.ts'
import type { EdgeRead, WalkFormsProgress } from './pangenomeWalkForms.ts'
import type { Departure, HaplotypeDepartures } from '@gmod/gfa-tabix'

const WINDOW = { start: 0, end: 20_000 }

const change = (
  refStart: number,
  refEnd: number,
  altLength: number,
): Departure => ({
  refStart,
  refEnd,
  altLength,
  invertedBp: 0,
  repeatedBp: 0,
})

const many = (
  n: number,
  prefix: string,
  departures: Departure[] = [],
  covered: [number, number][] = [[WINDOW.start, WINDOW.end]],
): HaplotypeDepartures[] =>
  Array.from({ length: n }, (_, i) => ({
    haplotype: `${prefix}${i}#1`,
    covered,
    departures,
  }))

const panelOf = (
  haplotypes: HaplotypeDepartures[],
  alleles: KnownAllele[] = [],
  size?: number,
  window = WINDOW,
) =>
  structuralPanel(formsOfWalks(haplotypes, window), {
    alleles,
    ...(size ? { size, completeSize: size } : {}),
  })

const rowsOf = (...args: Parameters<typeof panelOf>) =>
  panelOf(...args)!.rows.map(r => [r.label, r.shares, r.titles])

const named = (...args: Parameters<typeof panelOf>) =>
  panelOf(...args)!.rows.map(r => [r.label, r.shares])

test("a read past gfa-tabix's budgets falls back to the callset, and nothing else does", () => {
  const bytes = new RegionTooLargeError('Zoom in', 8_000_000, 150_000, 1000)
  const departures = new DepartureReadError(3_000_000, 2_000_000)
  for (const e of [bytes, departures]) {
    assert.ok(walkFormsError(e) instanceof WalkFormsTooLarge)
  }
  assert.throws(() => {
    throw walkFormsError(bytes)
  }, /Zoom in/)
  const unreadable = new Error('HTTP 403')
  assert.equal(walkFormsError(unreadable), unreadable)
})

test('a read past a budget keeps how far to narrow, and a departure read says narrowing does not help', () => {
  const bytes = walkFormsError(
    new RegionTooLargeError('Zoom in', 8_000_000, 150_000, 41_000),
  )
  assert.ok(bytes instanceof WalkFormsTooLarge)
  assert.equal(bytes.fitsBp, 41_000)
  assert.equal(bytes.zoomHelps, true)
  const departures = walkFormsError(
    new DepartureReadError(3_000_000, 2_000_000),
  )
  assert.ok(departures instanceof WalkFormsTooLarge)
  assert.equal(departures.fitsBp, undefined)
  assert.equal(departures.zoomHelps, false)
})

test("a read reports its window's phases, widened where it reads past the window, its edges one by one, then the placing", async () => {
  const walks = new WalkFile({
    walksPath: fileURLToPath(
      new URL('fixtures/reach.R.walks.gz', import.meta.url),
    ),
  })
  const heard: WalkFormsProgress[] = []
  await walkFileForms(
    walks,
    undefined,
    { chrom: 'c', start: 3000, end: 4000 },
    undefined,
    progress => {
      heard.push(progress)
    },
  )
  assert.deepEqual(
    heard.filter(p => p.stage === 'reading'),
    [
      { stage: 'reading' },
      { stage: 'reading', phase: 'records' },
      { stage: 'reading', phase: 'records', widenedBp: 5000 },
      { stage: 'reading', phase: 'fetching', widenedBp: 5000 },
      { stage: 'reading', phase: 'cutting', widenedBp: 5000 },
      { stage: 'reading', phase: 'departures', widenedBp: 5000 },
    ],
  )
  assert.deepEqual(heard[0], { stage: 'reading' })
  assert.deepEqual(heard.at(-1), { stage: 'placing' })
  const edges = heard.flatMap(p => (p.stage === 'edges' ? [p] : []))
  assert.ok(edges.every(e => e.done <= e.total))
  assert.equal(edges.at(-1)?.done, edges.at(-1)?.total)
})

test('a haplotype with no walk in the window is unplaced', () => {
  const result = formsOfWalks(
    [
      ...many(10, 'D', [change(1000, 7000, 0)]),
      ...many(9, 'R'),
      { haplotype: 'X#1', covered: [], departures: [] },
    ],
    WINDOW,
  )
  assert.deepEqual(result.unplaced, ['X#1'])
})

test("a window inside a change reads on to the change's far ends, and its rows state it whole", async () => {
  const walks = new WalkFile({
    walksPath: fileURLToPath(
      new URL('fixtures/reach.R.walks.gz', import.meta.url),
    ),
  })
  const result = await walkFileForms(walks, undefined, {
    chrom: 'c',
    start: 3000,
    end: 4000,
  })
  assert.deepEqual(result.widened, { start: 1000, end: 6000 })
  assert.deepEqual(result.unplaced, [])
  assert.deepEqual(
    result.forms
      .map(f => [f.members, f.marks.map(m => [m.kind, m.start, m.end])])
      .toSorted((a, b) => String(b[0]).localeCompare(String(a[0]))),
    [
      [
        ['SWAP#1'],
        [
          ['deletion', 2000, 5000],
          ['insertion', 5500, 5500],
        ],
      ],
      [['REF#1'], []],
      [['DEL#1'], [['deletion', 2000, 5000]]],
    ],
  )
})

// chr1:146.95 Mb: 2,605 bp replaced by 2,610, by 2,606 and 2,604 by 2,610
test('a row is the haplotypes whose own changes read alike to two figures, and its hover states their own sizes to the bp', () => {
  assert.deepEqual(
    rowsOf([
      ...many(100, 'REF'),
      ...many(6, 'LONGER', [change(1000, 3605, 2610)]),
      ...many(5, 'SHORTER', [change(1000, 3605, 2606)]),
      ...many(4, 'ROUNDED', [change(1000, 3604, 2610)]),
    ]),
    [
      ['', 100, []],
      [
        '2.6 kb replaced by 2.6 kb',
        15,
        ['2,604–2,605 bp replaced by 2,606–2,610 bp'],
      ],
    ],
  )
})

// FCGR: an 82 kb insertion at 161.51 Mb and at 161.61 Mb
test('the same words at two places are two rows, and their names say where', () => {
  assert.deepEqual(
    named([
      ...many(100, 'REF'),
      ...many(6, 'NEAR', [change(1000, 1600, 0)]),
      ...many(5, 'FAR', [change(9000, 9600, 0)]),
    ]),
    [
      ['', 100],
      ['skips ~600 bp at 0.001 Mb', 6],
      ['skips ~600 bp at 0.009 Mb', 5],
    ],
  )
})

const WIDE: [number, number][] = [[-5000, 25_000]]
const LONG: [number, number][] = [[0, 100_000]]

// chr7:73.08 Mb: 377 haplotypes whose 28 kb deletion runs past the window's
// left edge read "not aligned" though their walks cover the window
test('a change running past the window and read whole is written as what it is, and no call is only where a walk does not reach, named with where it lies', () => {
  const insertion = change(5000, 5000, 1800)
  assert.deepEqual(
    named([
      ...many(100, 'REF', [], WIDE),
      ...many(10, 'DEL', [change(1000, 1600, 0)], WIDE),
      ...many(6, 'INS', [insertion], WIDE),
      ...many(5, 'EDGE', [change(-300, 200, 0), insertion], WIDE),
      ...many(5, 'SHORT', [insertion], [[0, 4000]]),
    ]),
    [
      ['', 100],
      ['skips ~600 bp', 10],
      ['adds 1.8 kb, skips ~500 bp, starting before this window', 5],
      ['adds 1.8 kb', 6],
      ['unknown at 0.004 Mb', 5],
    ],
  )
})

test('a place a walk passes twice, as in a tandem copy, is no call unless the place holds the whole twice-passed stretch', () => {
  const insertion = change(5000, 5000, 1800)
  const deletion = change(1000, 1600, 0)
  const twice = (
    n: number,
    prefix: string,
    departures: Departure[],
    passedTwice: [number, number][],
  ) => many(n, prefix, departures, WIDE).map(h => ({ ...h, passedTwice }))
  assert.deepEqual(
    named([
      ...many(100, 'REF', [], WIDE),
      ...many(10, 'INS', [insertion], WIDE),
      ...twice(6, 'ACROSS', [insertion], [[4000, 6000]]),
      ...twice(5, 'WITHIN', [deletion], [[1100, 1500]]),
      ...many(5, 'DEL', [deletion], WIDE),
    ]),
    [
      ['', 100],
      ['skips ~600 bp', 10],
      ['adds 1.8 kb', 10],
      ['unknown at 0.005 Mb', 6],
    ],
  )
})

test('changes running past either edge of the window say which', () => {
  const panel = panelOf([
    ...many(100, 'REF', [], WIDE),
    ...many(6, 'START', [change(-3000, 2000, 0)], WIDE),
    ...many(5, 'END', [change(18_000, 23_000, 0)], WIDE),
  ])!
  assert.deepEqual(
    panel.rows.map(r => [r.label, r.shares, r.marks.map(m => m.kind)]),
    [
      ['', 100, []],
      ['skips 5 kb, starting before this window', 6, ['deletion']],
      ['skips 5 kb, ending after this window', 5, ['deletion']],
    ],
  )
})

// A haplotype whose walk stops where its change crosses the edge may join more
// past it: it is not read whole, and in no row
test('a change running past the window not read whole puts its haplotype among those not read whole', () => {
  const result = formsOfWalks(
    [
      ...many(100, 'REF', [], WIDE),
      ...many(10, 'DEL', [change(1000, 1600, 0)], WIDE),
      ...many(5, 'CUT', [change(18_000, 23_000, 0)], [[-5000, 23_020]]),
    ],
    WINDOW,
  )
  assert.deepEqual(
    result.pastEdge,
    many(5, 'CUT').map(h => h.haplotype),
  )
  assert.equal(
    result.forms.some(f => f.members.includes('CUT0#1')),
    false,
  )
})

// chr22:18.78 Mb: HG00126#1's "79,478 bp replaced by 81,072 bp" summed 430
// small changes over contig the read did not load, the largest a 1,446 bp
// insertion
test('a run over contig the read did not load is no row name, and puts its haplotype among those not read whole', () => {
  const unread: Departure = { ...change(5000, 15_000, 11_000), loaded: false }
  const haplotypes = [
    ...many(100, 'REF', [], WIDE),
    ...many(10, 'DEL', [change(1000, 1600, 0)], WIDE),
    ...many(5, 'UNREAD', [unread], WIDE),
    ...many(5, 'BOTH', [change(1000, 1600, 0), unread], WIDE),
  ]
  assert.deepEqual(named(haplotypes), [
    ['', 100],
    ['skips ~600 bp', 10],
  ])
  assert.deepEqual(
    formsOfWalks(haplotypes, WINDOW).pastEdge.toSorted(),
    [...many(5, 'BOTH'), ...many(5, 'UNREAD')].map(h => h.haplotype),
  )
})

// chr7:73.08 Mb: 380 whose 28 kb deletion starts before the window are not
// read whole, and the shares left them out: 26 of 61 read "38%"
test('those not read whole stay among the haplotypes shares are of', () => {
  const window = { start: 20_000, end: 120_000 }
  const covered: [number, number][] = [[10_000, 200_000]]
  const panel = structuralPanel(
    formsOfWalks(
      [
        ...many(380, 'PAST', [change(0, 28_000, 0)], covered),
        ...many(26, 'REF', [], covered),
        ...many(35, 'INS', [change(60_000, 60_000, 28_000)], covered),
      ],
      window,
    ),
  )!
  assert.deepEqual(
    [panel.placed, panel.pastEdge, panel.rows.map(r => [r.label, r.shares])],
    [
      441,
      380,
      [
        ['', 26],
        ['adds 28 kb', 35],
      ],
    ],
  )
})

// A 970 bp deletion past the window's end whose walk stops 40 bp past it may
// join more there: under the floor or not, it is not read whole
test('a run past the edge under the floor and not read whole puts its haplotype among those not read whole', () => {
  const window = { start: 0, end: 100_000 }
  const result = formsOfWalks(
    [
      ...many(100, 'REF', [], [[0, 200_000]]),
      ...many(10, 'DEL', [change(40_000, 45_000, 0)], [[0, 200_000]]),
      ...many(5, 'CUT', [change(99_500, 100_470, 0)], [[0, 100_510]]),
    ],
    window,
  )
  assert.deepEqual(
    result.pastEdge,
    many(5, 'CUT').map(h => h.haplotype),
  )
})

// chr7:73.08 Mb: a 28 kb deletion starting 1.5 kb before the window, past the
// 1 kb the window's read reaches, is read whole by a second read over it
const EDGE_WINDOW = { start: 10_000, end: 60_000 }
const NEAR: [number, number][] = [[9000, 61_000]]
const EDGE_DELETION = change(8540, 36_540, 0)

test('a change past the edge not read whole is read again over its extent, and written whole as that read sizes it', () => {
  const haplotypes = [
    ...many(100, 'REF', [], NEAR),
    ...many(30, 'PAST', [EDGE_DELETION], NEAR),
    ...many(5, 'MORE', [EDGE_DELETION], NEAR),
  ]
  assert.deepEqual(edgeReadSpans(haplotypes, EDGE_WINDOW), [
    { start: 8490, end: 36_590 },
  ])
  const wide: [number, number][] = [[7490, 37_590]]
  const read: EdgeRead = {
    start: 8490,
    end: 36_590,
    haplotypes: [
      ...many(100, 'REF', [], wide),
      ...many(30, 'PAST', [EDGE_DELETION], wide),
      ...many(5, 'MORE', [change(7600, 8520, 0), EDGE_DELETION], wide),
    ],
  }
  const panel = structuralPanel(formsOfWalks(haplotypes, EDGE_WINDOW, [read]))!
  assert.deepEqual(
    [panel.placed, panel.pastEdge, panel.rows.map(r => [r.label, r.shares])],
    [
      135,
      0,
      [
        ['', 100],
        ['skips 29 kb, starting before this window', 5],
        ['skips 28 kb, starting before this window', 30],
      ],
    ],
  )
  assert.equal(formsOfWalks(haplotypes, EDGE_WINDOW).pastEdge.length, 35)
})

test('a second read is one per edge, one where they meet, and none for a run the window reads whole', () => {
  const window = { start: 10_000, end: 20_000 }
  const spans = (...departures: Departure[][]) =>
    edgeReadSpans(
      departures.map((d, i) => ({
        haplotype: `H${i}#1`,
        covered: [[9000, 21_000]],
        departures: d,
      })),
      window,
    )
  assert.deepEqual(
    spans([change(5000, 12_000, 0)], [change(18_000, 30_000, 0)]),
    [
      { start: 4950, end: 12_050 },
      { start: 17_950, end: 30_050 },
    ],
  )
  assert.deepEqual(
    spans([change(5000, 19_000, 0)], [change(18_000, 30_000, 0)]),
    [{ start: 4950, end: 30_050 }],
  )
  assert.deepEqual(spans([change(9500, 12_000, 0)]), [])
})

// HG01943#2 at chr2:242.06 Mb: a change running 148 kb past the window's start
test('a run past an edge longer than the bound is not read again, and its haplotype stays not read whole', () => {
  const window = { start: 100_000, end: 200_000 }
  const near: [number, number][] = [[99_000, 201_000]]
  const long = change(100_000 - EDGE_READ_BP, 102_000, 0)
  const haplotypes = [
    ...many(100, 'REF', [], near),
    ...many(3, 'LONG', [long], near),
  ]
  assert.deepEqual(edgeReadSpans(haplotypes, window), [])
  assert.deepEqual(
    formsOfWalks(haplotypes, window).pastEdge,
    many(3, 'LONG').map(h => h.haplotype),
  )
})

test('a run that runs on past what its second read covers stays not read whole', () => {
  const haplotypes = [
    ...many(100, 'REF', [], NEAR),
    ...many(5, 'PAST', [EDGE_DELETION], NEAR),
  ]
  const read: EdgeRead = {
    start: 8490,
    end: 36_590,
    haplotypes: many(
      5,
      'PAST',
      [change(8400, 8520, 0), EDGE_DELETION],
      [[8480, 37_590]],
    ),
  }
  assert.deepEqual(
    formsOfWalks(haplotypes, EDGE_WINDOW, [read]).pastEdge,
    many(5, 'PAST').map(h => h.haplotype),
  )
})

const readAll = (haplotypes: HaplotypeDepartures[]): EdgeRead => ({
  start: 0,
  end: 10_000_000,
  haplotypes,
})
const AROUND: [number, number][] = [[9000, 61_000]]

// A 5 bp deletion across the start whose second read also holds a 300 bp
// insertion joined to the 2 kb deletion after it: the page took that larger
// run for the 5 bp one, and stated the 2 kb deletion twice
test("a run past the edge is the second read's run holding its own departures, not one of the other size class spanning it", () => {
  const small = change(9998, 10_003, 0)
  const large = change(10_020, 12_020, 0)
  const haplotypes = [
    ...many(100, 'REF', [], NEAR),
    ...many(30, 'X', [small, large], [[9998, 61_000]]),
  ]
  const read = readAll([
    ...many(100, 'REF', [], AROUND),
    ...many(30, 'X', [change(9980, 9980, 300), small, large], AROUND),
  ])
  assert.deepEqual(
    structuralPanel(formsOfWalks(haplotypes, EDGE_WINDOW, [read]))!.rows.map(
      r => [r.label, r.shares],
    ),
    [
      ['', 100],
      ['skips 2 kb', 30],
    ],
  )
  const replacing = change(9990, 10_005, 5000)
  const mirror = [
    ...many(100, 'REF', [], NEAR),
    ...many(
      30,
      'INS',
      [replacing, change(10_020, 10_025, 0)],
      [[9990, 61_000]],
    ),
  ]
  const mirrorRead = readAll([
    ...many(100, 'REF', [], AROUND),
    ...many(
      30,
      'INS',
      [change(9975, 9980, 0), replacing, change(10_020, 10_025, 0)],
      AROUND,
    ),
  ])
  assert.deepEqual(
    structuralPanel(formsOfWalks(mirror, EDGE_WINDOW, [mirrorRead]))!.rows.map(
      r => [r.label, r.shares],
    ),
    [
      ['', 100],
      ['15 bp replaced by 5 kb, starting before this window', 30],
    ],
  )
})

// A 700 bp deletion across the start, under the floor, that the second read
// joins to 770 bp more 30 bp out
test('a run past the edge is held to the floor as its second read joins it', () => {
  const haplotypes = [
    ...many(100, 'REF', [], NEAR),
    ...many(30, 'G', [change(9500, 10_200, 0)], [[9500, 61_000]]),
  ]
  const read = readAll([
    ...many(100, 'REF', [], [[8000, 61_000]]),
    ...many(
      30,
      'G',
      [change(8700, 9470, 0), change(9500, 10_200, 0)],
      [[8000, 61_000]],
    ),
  ])
  assert.deepEqual(
    structuralPanel(formsOfWalks(haplotypes, EDGE_WINDOW, [read]))!.rows.map(
      r => [r.label, r.shares],
    ),
    [
      ['', 100],
      ['skips 1.5 kb, starting before this window', 30],
    ],
  )
})

// A 5 kb insertion at the window's last base dropped out of its list, and a
// deletion ending where the window starts made a place 0 bp wide per haplotype.
// That deletion's end lies in the 1 kb the graph draws before the window, so
// its haplotypes are in no row of the window, as changing past its edge
test("a change at the window's end is in its list, and one ending where the window starts is no change of it", () => {
  const window = { start: 100_000, end: 200_000 }
  const result = formsOfWalks(
    [
      ...many(150, 'REF', [], [[0, 1_000_000]]),
      ...many(30, 'END', [change(200_000, 200_000, 5000)], [[0, 1_000_000]]),
      ...many(30, 'BEFORE', [change(95_000, 100_000, 0)], [[0, 1_000_000]]),
      ...many(10, 'D', [change(150_000, 155_000, 0)], [[0, 1_000_000]]),
    ],
    window,
  )
  const panel = structuralPanel(result)!
  assert.deepEqual(
    panel.rows.map(r => [r.label, r.shares]),
    [
      ['', 150],
      ['skips 5 kb', 10],
      ['adds 5 kb', 30],
    ],
  )
  assert.deepEqual(
    new Set(result.leftOut?.map(l => `${l.haplotype.slice(0, 6)} ${l.why}`)),
    new Set(['BEFORE past']),
  )
})

// A repeat's change split into small pieces adds up, as gfa-tabix joins them
test('changes split into small pieces add up', () => {
  assert.deepEqual(
    named([
      ...many(140, 'REF'),
      ...many(60, 'VNTR', [change(5000, 5000, 30), change(5020, 5020, 30)]),
    ]),
    [
      ['', 140],
      ['adds 60 bp', 60],
    ],
  )
  const pieces = Array.from({ length: 30 }, (_, i) =>
    change(50_000 + 10 * i, 50_000 + 10 * i, 40),
  )
  const result = formsOfWalks(
    [...many(140, 'REF', [], LONG), ...many(60, 'VNTR', pieces, LONG)],
    { start: 0, end: 100_000 },
  )
  assert.deepEqual(
    result.forms.map(f => [
      f.members.length,
      f.marks.map(m => 'state' in m && m.state),
    ]),
    [
      [140, []],
      [60, ['adds 1.2 kb']],
    ],
  )
})

const HUNDRED_KB = { start: 0, end: 100_000 }

// The review's case: 40,400 bp replaced by 39,600 nets 800 bp
test('the first row is the haplotypes with no change of the floor or more', () => {
  const panel = panelOf(
    [
      ...many(83, 'REF', [], LONG),
      ...many(6, 'NEAR', [change(5000, 45_400, 39_600)], LONG),
      ...many(11, 'DEL', [change(50_000, 52_000, 0)], LONG),
    ],
    [],
    undefined,
    HUNDRED_KB,
  )!
  assert.deepEqual(
    panel.rows.map(r => [r.label, r.shares]),
    [
      ['', 83],
      ['skips 2 kb', 11],
      ['40 kb replaced by 40 kb', 6],
    ],
  )
  assert.equal(referenceRowLabel(panel, 'GRCh38'), 'No change of 1 kb or more')
})

// chr2:242.03 Mb: 1 kb replaced by 58 bp in two pieces
test('a change whose pieces each stay under the floor, but whose side reaches it, is a change of the floor', () => {
  assert.deepEqual(
    named(
      [
        ...many(100, 'REF', [], LONG),
        ...many(
          8,
          'PIECES',
          [change(5000, 5600, 30), change(5620, 6040, 28)],
          LONG,
        ),
      ],
      [],
      undefined,
      HUNDRED_KB,
    ),
    [
      ['', 100],
      ['1 kb replaced by 58 bp', 8],
    ],
  )
})

test('a stretch replaced by one as long is a change of the floor where its sides reach it', () => {
  assert.deepEqual(
    named(
      [
        ...many(100, 'REF', [], LONG),
        ...many(6, 'SWAP', [change(5000, 6200, 1200)], LONG),
        ...many(5, 'SNPS', [change(7000, 7900, 900)], LONG),
      ],
      [],
      undefined,
      HUNDRED_KB,
    ),
    [
      ['', 105],
      ['1.2 kb replaced by 1.2 kb', 6],
    ],
  )
})

test('at a 50 bp floor, 60 bp replaced by 55 bp is a change of the floor', () => {
  assert.deepEqual(
    named([
      ...many(100, 'REF'),
      ...many(6, 'SHORT', [change(1000, 1060, 55)]),
      ...many(5, 'SMALL', [change(3000, 3040, 30)]),
    ]),
    [
      ['', 105],
      ['60 bp replaced by 55 bp', 6],
    ],
  )
})

test('a run past the edge read whole, netting under the floor with no piece of it stated inside the window, is listed whole where its side reaches the floor', () => {
  const before: [number, number][] = [[-5000, 100_000]]
  assert.deepEqual(
    named(
      [
        ...many(100, 'REF', [], before),
        ...many(
          8,
          'PIECES',
          [change(-500, 100, 300), change(120, 600, 250)],
          before,
        ),
        ...many(
          6,
          'OUTSIDE',
          [change(-2000, -20, 1900), change(0, 300, 250)],
          before,
        ),
      ],
      [],
      undefined,
      HUNDRED_KB,
    ),
    [
      ['', 100],
      ['1.1 kb replaced by ~550 bp, starting before this window', 8],
      ['2.3 kb replaced by 2.2 kb, starting before this window', 6],
    ],
  )
})

// PGA: a 2.2 kb deletion and a 1.5 kb insertion 30 bp past it, which the
// page wrote as two changes where its haplotypes make one run
test('a run netting under the floor is one change written from its summed sides', () => {
  const panel = panelOf(
    [
      ...many(100, 'REF', [], LONG),
      ...many(
        6,
        'RUN',
        [change(5000, 7200, 0), change(7230, 7230, 1500)],
        LONG,
      ),
    ],
    [],
    undefined,
    HUNDRED_KB,
  )!
  assert.deepEqual(
    panel.rows.map(r => [
      r.label,
      r.shares,
      r.marks.map(m =>
        'owners' in m ? m.owners?.map(o => o.parts.length) : [],
      ),
    ]),
    [
      ['', 100, []],
      ['2.2 kb replaced by 1.5 kb', 6, [[2, 2, 2, 2, 2, 2]]],
    ],
  )
})

// CYP2D6: 4 haplotypes insert 14 kb at 42,134,095, 8 kb right of the 38 that
// insert it at 42,126,000, at one place through a deletion spanning both, and
// were drawn in their row at its start
test('changes alike at one place more than 500 bp apart are two lists, every owner at its own mark', () => {
  const insertion = (at: number) => change(at, at, 14_000)
  const panel = panelOf([
    ...many(100, 'REF'),
    ...many(12, 'LEFT', [insertion(5000)]),
    ...many(8, 'NEAR', [insertion(5030)]),
    ...many(15, 'RIGHT', [insertion(13_000)]),
    ...many(10, 'SPAN', [change(4000, 14_000, 0)]),
  ])!
  assert.deepEqual(
    panel.rows.map(r => [r.label, r.shares]),
    [
      ['', 100],
      ['skips 10 kb', 10],
      ['adds 14 kb at 0.005 Mb', 20],
      ['adds 14 kb at 0.013 Mb', 15],
    ],
  )
  assert.ok(
    panel.rows.every(r =>
      r.marks.every(
        m =>
          'owners' in m &&
          (m.owners ?? []).every(o => Math.abs(o.start - m.start) < 50),
      ),
    ),
  )
})

const GENE: KnownAllele = {
  id: 'gene',
  name: 'gene',
  chrom: 'chr1',
  start: 5000,
  end: 5001,
  about: '',
  inPanel: '',
  drawn: [{ gain: true, bp: 54_000, label: 'the gene' }],
  citations: [],
}

// GSTT1: its gene inserted as 54 kb on some haplotypes and 55 kb on others
test("rows that read alike once a cited allele is named are one row, named by it where each haplotype's own change is it", () => {
  assert.deepEqual(
    rowsOf(
      [
        ...many(100, 'REF'),
        ...many(6, 'GENE', [change(5000, 5000, 54_200)]),
        ...many(5, 'LONGER', [change(5000, 5000, 55_300)]),
        ...many(4, 'OTHER', [change(5000, 5000, 40_000)]),
      ],
      [GENE],
    ),
    [
      ['', 100, []],
      ['adds 40 kb', 4, ['adds 40 kb']],
      ['the gene', 11, ['the gene (adds 54.2–55.3 kb)']],
    ],
  )
})

test('a change keeps its size words where one of its haplotypes makes it unlike the allele', () => {
  const smaller = {
    ...GENE,
    drawn: [{ gain: true, bp: 49_000, label: 'the gene' }],
  }
  assert.deepEqual(
    named(
      [
        ...many(100, 'REF'),
        ...many(6, 'GENE', [change(5000, 5000, 54_200)]),
        ...many(1, 'LONGER', [change(5000, 5000, 54_490)]),
      ],
      [smaller],
    ),
    [
      ['', 100],
      ['adds 54 kb', 7],
    ],
  )
})

const LOSS: KnownAllele = {
  ...GENE,
  start: 30_000,
  end: 35_000,
  drawn: [{ gain: false, bp: 5000, label: 'the loss' }],
}

// 30 haplotypes delete 5,552 bp, the allele within a tenth, and 20 delete
// 5,560 bp, not: both read "skips 5.6 kb"
test("a row is named for a cited allele only where each member's change is it", () => {
  const haplotypes = [
    ...many(150, 'REF', [], LONG),
    ...many(30, 'IN', [change(30_000, 35_552, 0)], LONG),
    ...many(20, 'OUT', [change(30_000, 35_560, 0)], LONG),
  ]
  const forms = formsOfWalks(haplotypes, { start: 0, end: 100_000 })
  const panel = structuralPanel(forms, { alleles: [LOSS] })!
  assert.deepEqual(
    panel.rows.map(r => [r.label, r.shares]),
    [
      ['', 150],
      ['skips 5.6 kb', 50],
    ],
  )
})

const NULL: KnownAllele = {
  ...GENE,
  start: 30_000,
  end: 48_445,
  drawn: [],
  told: [
    { gain: false, bp: 18_445, label: 'the deletion' },
    {
      gain: true,
      bp: 18_447,
      label: 'an insertion of a copy beside it',
      at: 48_505,
    },
  ],
}

// GSTM1: 82 haplotypes delete the gene and insert a copy beside it; their row
// reads the two as one change
test("a haplotype making an allele's changes as one run has its own row", () => {
  const deletion = change(30_000, 48_445, 0)
  const haplotypes = [
    ...many(150, 'REF', [], LONG),
    ...many(30, 'NULL', [deletion], LONG),
    ...many(20, 'COPY', [deletion, change(48_465, 48_465, 18_447)], LONG),
    ...many(6, 'ONLY', [change(48_465, 48_465, 18_447)], LONG),
  ]
  const forms = formsOfWalks(haplotypes, { start: 0, end: 100_000 })
  const panel = structuralPanel(forms, { alleles: [NULL] })
  assert.deepEqual(
    panel?.rows.map(r => [r.label, r.shares]),
    [
      ['', 150],
      ['skips 18 kb', 30],
      ['18 kb replaced by 18 kb', 20],
      ['adds 18 kb', 6],
    ],
  )
})

// GSTM1 at chr1:109.69 Mb: 82 haplotypes whose deletion and copy beside it
// read as one change, as in their own window, with the edge it crosses
test('a run past the edge netting under the floor reads as its parts, as inside the window', () => {
  const deletion = change(30_000, 48_445, 0)
  const copy = change(48_465, 48_465, 18_447)
  const haplotypes = [
    ...many(150, 'REF', [], LONG),
    ...many(30, 'NULL', [deletion], LONG),
    ...many(20, 'COPY', [deletion, copy], LONG),
  ]
  const shifted = { start: 40_000, end: 100_000 }
  const forms = formsOfWalks(haplotypes, shifted)
  assert.deepEqual(
    structuralPanel(forms, { alleles: [NULL] })!.rows.map(r => [
      r.label,
      r.shares,
    ]),
    [
      ['', 150],
      ['skips 18 kb, starting before this window', 30],
      ['18 kb replaced by 18 kb, starting before this window', 20],
    ],
  )
})

test('a replacement that loses as much as a deletion allele is not the allele', () => {
  assert.deepEqual(
    named(
      [
        ...many(150, 'REF', [], LONG),
        ...many(50, 'R', [change(30_000, 60_000, 25_000)], LONG),
      ],
      [LOSS],
      undefined,
      { start: 0, end: 100_000 },
    ).map(([label]) => label),
    ['', '30 kb replaced by 25 kb'],
  )
})

// Two groups with 200 bp more 300 bp apart, which the ruler writes as one place:
// told apart by a finer one, never dropped
test('two places the ruler cannot tell apart are named to one figure more, and to the bp where that is too few', () => {
  const rows = (other: number) =>
    named([
      ...many(80, 'REF'),
      ...many(40, 'A', [change(5000, 5000, 200)]),
      ...many(40, 'B', [change(other, other, 200)]),
      ...many(1, 'S', [change(9000, 9300, 0)]),
    ])
  assert.deepEqual(rows(5300), [
    ['', 80],
    ['adds ~200 bp at 0.0050 Mb', 40],
    ['adds ~200 bp at 0.0053 Mb', 40],
  ])
  assert.deepEqual(rows(5040), [
    ['', 80],
    ['adds ~200 bp at 5,000', 40],
    ['adds ~200 bp at 5,040', 40],
  ])
})

test('a row of many changes counts the rest as changes', () => {
  const four = [0, 1, 2, 3].map(k =>
    change(1000 + 2000 * k, 1000 + 2000 * k, 300 + 100 * k),
  )
  assert.deepEqual(named([...many(100, 'REF'), ...many(10, 'MANY', four)]), [
    ['', 100],
    ['adds ~600 bp, and 3 more changes', 10],
  ])
  const alike = [change(5000, 5000, 1800), change(9000, 9000, 1800)]
  assert.deepEqual(named([...many(100, 'REF'), ...many(10, 'TWO', alike)]), [
    ['', 100],
    ['adds 1.8 kb, and 1 more change', 10],
  ])
})

// HLA-DRB1 named three rows by all fifteen of their changes, nine lines each,
// since their largest and their number of changes were the same
test('rows of one name keep their largest change and add the fewest that set them apart', () => {
  const lost = change(1000, 6000, 0)
  const adds = (at: number, bp: number) => change(at, at, bp)
  const [a, b, c, d] = [
    adds(8000, 900),
    adds(10_000, 700),
    adds(12_000, 500),
    adds(14_000, 300),
  ]
  const labels = (...rows: (typeof lost)[][]) =>
    named([
      ...many(100, 'REF'),
      ...rows.flatMap((marks, i) => many(40 - i, `R${i}-`, marks)),
    ])
      .slice(1)
      .map(([label]) => label)
  assert.deepEqual(labels([lost, a, b], [lost, a, c]), [
    'skips 5 kb, adds ~500 bp, and 1 more change',
    'skips 5 kb, adds ~700 bp, and 1 more change',
  ])
  // no one change is the first row's alone, nor the last's
  assert.deepEqual(labels([lost, a, b, d], [lost, a, c, d], [lost, b, c, d]), [
    'skips 5 kb, adds ~700 bp, adds ~500 bp, and 1 more change',
    'skips 5 kb, adds ~900 bp, adds ~500 bp, and 1 more change',
    'skips 5 kb, adds ~900 bp, adds ~700 bp, and 1 more change',
  ])
})

test('a change a row makes twice sets it apart from one that makes it once', () => {
  const adds = (at: number, bp: number) => change(at, at, bp)
  assert.deepEqual(
    named([
      ...many(100, 'REF'),
      ...many(20, 'A', [adds(2000, 1800), adds(6000, 1800), adds(9000, 1800)]),
      ...many(10, 'B', [adds(2000, 1800), adds(6000, 1800), adds(9000, 400)]),
    ]),
    [
      ['', 100],
      ['adds 1.8 kb, adds ~400 bp, and 1 more change', 10],
      ['adds 1.8 kb, adds 1.8 kb, adds 1.8 kb', 20],
    ],
  )
})

// chr5:117.45 Mb: HG04115#2 alone deletes 2,877 bp
test('a window whose rows draw no change is no map', () => {
  assert.equal(
    panelOf([...many(461, 'REF'), ...many(1, 'ODD', [change(5000, 7877, 0)])]),
    undefined,
  )
})

// chr10:46.80 Mb: 29 haplotypes leave GRCh38 800 bp past the window's end,
// inside the 1 kb the graph is cut and drawn past it, into 0.5 to 1.1 Mb the
// graph leaves out. With no change in the window they stood in the row with no
// change of 1 kb or more, whose lit threads then drew their branches
test('a change in the stretch the graph draws past the window keeps its haplotype out of the row with no change, and one past that stretch does not', () => {
  const result = formsOfWalks(
    [
      ...many(448, 'REF'),
      ...many(10, 'D', [change(5000, 10_000, 0)]),
      ...many(1, 'EDGE', [change(20_800, 20_800, 600_000)], [[0, 20_800]]),
      ...many(1, 'FAR', [change(21_500, 21_500, 600_000)], [[0, 21_500]]),
    ],
    WINDOW,
  )
  assert.deepEqual(result.leftOut, [{ haplotype: 'EDGE0#1', why: 'past' }])
  assert.deepEqual(
    structuralPanel(result)!.rows.map(r => [r.label, r.shares]),
    [
      ['', 449],
      ['skips 5 kb', 10],
    ],
  )
})

// FGF4's 3.5 kb window: 14 of 25 dogs insert 214 bp 726 bp past its end, in
// the 1 kb the graph is cut past it, where the graph folds a change under 1 kb
// into the reference and draws nothing on their thread. Set apart at the
// window's 50 bp floor, 14 of 25 were in no row, and the window's rows were
// withheld as "Changes here are not listed."
test('a change the graph folds away in the stretch it draws past the window leaves its haplotype in the row with no change', () => {
  const result = formsOfWalks(
    [
      ...many(100, 'REF'),
      ...many(10, 'D', [change(5000, 10_000, 0)]),
      ...many(14, 'NEAR', [change(20_726, 20_726, 214)]),
      ...many(1, 'EDGE', [change(20_500, 20_500, 1200)]),
    ],
    WINDOW,
  )
  assert.equal(result.floorBp, 50)
  assert.deepEqual(result.leftOut, [{ haplotype: 'EDGE0#1', why: 'past' }])
  assert.deepEqual(
    structuralPanel(result)!.rows.map(r => [r.label, r.shares]),
    [
      ['', 114],
      ['skips 5 kb', 10],
    ],
  )
})

// covered but for 40 bp, which is under the floor of 50 and so is not drawn
const HOLE: [number, number][] = [
  [WINDOW.start, 9000],
  [9040, WINDOW.end],
]

test('a stretch under the floor that most haplotypes walk and one leaves out sets it apart; one none walk does not', () => {
  assert.deepEqual(
    formsOfWalks(
      [
        ...many(20, 'REF'),
        ...many(10, 'DEL', [change(1000, 7000, 0)]),
        ...many(5, 'HOLE', [], HOLE),
      ],
      WINDOW,
    ).leftOut,
    many(5, 'HOLE').map(h => ({ haplotype: h.haplotype, why: 'partly' })),
  )
  assert.deepEqual(
    formsOfWalks(
      [
        ...many(20, 'REF', [], HOLE),
        ...many(10, 'DEL', [change(1000, 7000, 0)], HOLE),
      ],
      WINDOW,
    ).leftOut,
    [],
  )
})

test('a stretch most placed haplotypes walk counts though few of them are read whole', () => {
  const forms = formsOfWalks(
    [
      ...many(10, 'HOLE', [], HOLE),
      ...many(30, 'PAST', [change(15_000, 200_000, 0)]),
    ],
    WINDOW,
  )
  assert.deepEqual(
    forms.forms.map(f => f.members.length),
    [10],
  )
  assert.deepEqual(
    forms.leftOut,
    many(10, 'HOLE').map(h => ({ haplotype: h.haplotype, why: 'partly' })),
  )
})

test("a stretch most of the rows' haplotypes walk counts though most placed leave it out", () => {
  assert.deepEqual(
    formsOfWalks(
      [
        ...many(15, 'WHOLE'),
        ...many(4, 'HOLE', [], HOLE),
        ...many(30, 'PAST', [change(15_000, 200_000, 0)], HOLE),
      ],
      WINDOW,
    ).leftOut,
    many(4, 'HOLE').map(h => ({ haplotype: h.haplotype, why: 'partly' })),
  )
})

const drawnRows = (...args: Parameters<typeof panelOf>) =>
  panelOf(...args)!.rows.map(r => [
    r.label,
    r.shares,
    r.marks.map(m => `${m.kind}${asMuchReplaced(m) ? ' alike' : ''}`),
    r.titles,
  ])

// Two tandem copies: 30 haplotypes delete the first, 20 the second, the two
// stretches overlapping by 2 kb, which once shared a row and its mark
test('alike changes at one place whose starts and ends lie more than 500 bp apart are two items', () => {
  const panel = panelOf(
    [
      ...many(100, 'REF', [], LONG),
      ...many(30, 'FIRST', [change(1000, 20_000, 0)], LONG),
      ...many(20, 'SECOND', [change(18_000, 37_000, 0)], LONG),
      ...many(10, 'NEAR', [change(1030, 20_040, 0)], LONG),
    ],
    [],
    undefined,
    HUNDRED_KB,
  )!
  assert.deepEqual(
    panel.rows.map(r => [
      r.label,
      r.shares,
      r.marks.map(m => [m.start, m.end]),
    ]),
    [
      ['', 100, []],
      ['skips 19 kb at 0.00 Mb', 40, [[1000, 20_000]]],
      ['skips 19 kb at 0.02 Mb', 20, [[18_000, 37_000]]],
    ],
  )
})

// chr7:73.05 Mb: one 28 kb deletion whose start jitters by up to 190 bp in a
// segmental duplication was four rows at a 50 bp tolerance
test('alike changes whose starts and ends lie within 500 bp are one item', () => {
  assert.deepEqual(
    named(
      [
        ...many(100, 'REF', [], LONG),
        ...many(30, 'HERE', [change(1000, 20_000, 0)], LONG),
        ...many(20, 'JITTER', [change(1190, 20_190, 0)], LONG),
      ],
      [],
      undefined,
      HUNDRED_KB,
    ),
    [
      ['', 100],
      ['skips 19 kb', 50],
    ],
  )
})

// Ten rows besides the reference's are few enough to draw every one
test('a map of as many rows as the complete panel draws them all', () => {
  const rows = Array.from({ length: COMPLETE_PANEL_SIZE }, (_, k) =>
    many(5 + k, `R${k}_`, [change(1000 + 1500 * k, 1000 + 1500 * k, 1000)]),
  )
  assert.equal(
    panelOf([...many(100, 'REF'), ...rows.flat()])!.rows.length,
    COMPLETE_PANEL_SIZE + 1,
  )
})

// GSTM1: 82 haplotypes delete 18,445 bp and insert 18,447 bp 20 bp past it
test('a deletion and an insertion under 50 bp apart are one change, its hover the sizes alone', () => {
  const deletion = change(30_000, 48_445, 0)
  assert.deepEqual(
    drawnRows(
      [
        ...many(150, 'REF', [], LONG),
        ...many(30, 'NULL', [deletion], LONG),
        ...many(20, 'COPY', [deletion, change(48_465, 48_465, 18_447)], LONG),
      ],
      [],
      undefined,
      { start: 0, end: 100_000 },
    ),
    [
      ['', 150, [], []],
      ['skips 18 kb', 30, ['deletion'], ['skips 18.4 kb']],
      [
        '18 kb replaced by 18 kb',
        20,
        ['replacement alike'],
        ['18,445 bp replaced by 18,447 bp'],
      ],
    ],
  )
})

// C4: 95 haplotypes delete a 33 kb module and insert one 12 kb before it, which
// one mark would draw as 45 kb replaced, 12 kb of it kept
test('a deletion and an insertion written alike 50 bp or more apart stay two changes', () => {
  const deletion = change(22_700, 55_400, 0)
  assert.deepEqual(
    drawnRows(
      [
        ...many(150, 'REF', [], LONG),
        ...many(30, 'APART', [change(10_800, 10_800, 32_710), deletion], LONG),
        ...many(20, 'NEAR', [change(22_680, 22_680, 32_710), deletion], LONG),
      ],
      [],
      undefined,
      { start: 0, end: 100_000 },
    ).map(([label, shares, kinds]) => [label, shares, kinds]),
    [
      ['', 150, []],
      ['33 kb replaced by 33 kb', 20, ['replacement alike']],
      ['adds 33 kb, skips 33 kb', 30, ['insertion', 'deletion']],
    ],
  )
})

// FCGR: a 1.6 kb insertion beside a 1.5 kb deletion
test('a deletion and an insertion not written alike stay two changes', () => {
  assert.deepEqual(
    drawnRows([
      ...many(100, 'REF'),
      ...many(30, 'TWO', [change(5000, 6500, 0), change(7000, 7000, 1600)]),
    ]).map(([label, shares, kinds]) => [label, shares, kinds]),
    [
      ['', 100, []],
      ['adds 1.6 kb, skips 1.5 kb', 30, ['deletion', 'insertion']],
    ],
  )
})

// A run read whole is one change, so one the window's end falls between runs
// past it
test("a deletion and an insertion the window's end falls between are one change past it", () => {
  assert.deepEqual(
    drawnRows([
      ...many(100, 'REF', [], WIDE),
      ...many(
        30,
        'PAST',
        [change(17_000, 19_980, 0), change(20_010, 20_010, 2980)],
        WIDE,
      ),
    ]).map(([label, shares, kinds]) => [label, shares, kinds]),
    [
      ['', 100, []],
      [
        '3 kb replaced by 3 kb, ending after this window',
        30,
        ['replacement alike'],
      ],
    ],
  )
})

const COVERED: [number, number][] = [[0, 200_000]]
const COPY_AT: KnownAllele = {
  ...NULL,
  told: [NULL.told![0]!, { ...NULL.told![1]!, at: 48_465 }],
}

// GSTM1's 82 at chr1:109,680,001-109,715,000, at chr1:109,550,001-109,695,000
// whose end cuts the deletion, and at chr1:109,702,366-109,850,000 which
// starts past it: one change in each
for (const [name, window, row] of [
  ['the whole', { start: 0, end: 100_000 }, '18 kb replaced by 18 kb'],
  [
    'its end cutting the deletion',
    { start: 0, end: 40_000 },
    '18 kb replaced by 18 kb, ending after this window',
  ],
  [
    'starting past the deletion',
    { start: 48_454, end: 150_000 },
    '18 kb replaced by 18 kb, starting before this window',
  ],
] as const) {
  test(`a run read whole is one change in a window ${name}`, () => {
    const deletion = change(30_000, 48_445, 0)
    const copy = change(48_465, 48_465, 18_447)
    const forms = formsOfWalks(
      [
        ...many(150, 'REF', [], COVERED),
        ...many(30, 'NULL', [deletion], COVERED),
        ...many(20, 'COPY', [deletion, copy], COVERED),
        ...many(6, 'ONLY', [copy], COVERED),
      ],
      window,
    )
    const panel = structuralPanel(forms, { alleles: [COPY_AT] })
    assert.ok(panel?.rows.some(r => r.label === row && r.shares === 20))
  })
}

// One name over a joined run and a single replacement: its hover says the
// sizes alone
test('a row of joined runs and single replacements alike gives the hover true of each', () => {
  assert.deepEqual(
    drawnRows(
      [
        ...many(150, 'REF', [], LONG),
        ...many(
          20,
          'PAIR',
          [change(30_000, 48_445, 0), change(48_465, 48_465, 18_447)],
          LONG,
        ),
        ...many(10, 'ONE', [change(30_000, 48_445, 18_447)], LONG),
      ],
      [],
      undefined,
      HUNDRED_KB,
    ),
    [
      ['', 150, [], []],
      [
        '18 kb replaced by 18 kb',
        30,
        ['replacement alike'],
        ['18,445 bp replaced by 18,447 bp'],
      ],
    ],
  )
})

test('a stretch of the reference replaced by one of its length takes the outline, its hover to the bp', () => {
  assert.deepEqual(
    drawnRows([
      ...many(100, 'REF'),
      ...many(20, 'SAME', [change(5000, 7000, 2000)]),
      ...many(10, 'LONGER', [change(9000, 11_000, 2400)]),
    ]),
    [
      ['', 100, [], []],
      [
        '2 kb replaced by 2 kb',
        20,
        ['replacement alike'],
        ['2,000 bp replaced by 2,000 bp'],
      ],
      [
        '2 kb replaced by 2.4 kb',
        10,
        ['replacement'],
        ['2 kb replaced by 2.4 kb'],
      ],
    ],
  )
})

// a run of N in the assembly between the walk's last step before it and its
// first past it, `own` bp of the contig's own beside the N
const gap = (refStart: number, refEnd: number, own = 0): Departure => ({
  ...change(refStart, refEnd, own),
  loaded: false,
  gap: true,
})

const saidOf = (haplotypes: HaplotypeDepartures[]) =>
  formsOfWalks(haplotypes, WINDOW).forms.map(f => [
    f.members,
    f.marks.map(m =>
      m.kind === 'uncalled'
        ? `no call ${m.start}-${m.end}`
        : `${m.state} at ${m.start}`,
    ),
  ])

test('a gap in an assembly is no change of its haplotype, whose list says where it is beside its other changes', () => {
  const said = saidOf([
    ...many(20, 'REF'),
    ...many(2, 'DEL', [change(1000, 7000, 0)]),
    ...many(1, 'GAP', [change(1000, 7000, 0), gap(9000, 18_000, 120)]),
  ])
  assert.deepEqual(said, [
    [many(20, 'REF').map(h => h.haplotype), []],
    [['DEL0#1', 'DEL1#1'], ['skips 6 kb at 1000']],
    [['GAP0#1'], ['skips 6 kb at 1000', 'no call 9000-18000']],
  ])
})

test('it has no call over the gap, whether or not another haplotype has a change there', () => {
  const others = [
    ...many(20, 'REF'),
    ...many(2, 'DEL', [change(10_000, 16_000, 0)]),
    ...many(2, 'INS', [change(5000, 5000, 3000)]),
  ]
  const rowOf = (...departures: Departure[]) =>
    saidOf([...others, ...many(1, 'GAP', departures)]).find(([members]) =>
      members!.includes('GAP0#1'),
    )?.[1]
  assert.deepEqual(rowOf(gap(9000, 18_000)), ['no call 9000-18000'])
  assert.deepEqual(rowOf(gap(5000, 5000, 200)), ['no call 5000-5001'])
  assert.deepEqual(rowOf(gap(8000, 9000)), ['no call 8000-9000'])
})

test('one under the floor is not drawn, and sets its haplotype apart from the row with no change', () => {
  assert.deepEqual(
    formsOfWalks(
      [...many(20, 'REF'), ...many(1, 'GAP', [gap(9000, 9010)])],
      WINDOW,
    ).leftOut,
    [{ haplotype: 'GAP0#1', why: 'partly' }],
  )
})

// chrX:52,115,748-52,121,771: 122 haplotypes skip 8 kb that the list of moved
// copies names them for, and nobody has a change there. Their row, "skips ~180
// bp", was plain over the 8 kb, as if they had it in place
test('a stretch without a call stands in the row of those with other changes, and makes a row of those with none', () => {
  const rows = (at: Departure) =>
    panelOf([
      ...many(40, 'REF'),
      ...many(60, 'GAP', [at]),
      ...many(20, 'DEL', [change(1000, 7000, 0), at]),
    ])!.rows.map(r => [
      r.label,
      r.shares,
      r.marks.flatMap(m => (m.kind === 'uncalled' ? [[m.start, m.end]] : [])),
    ])
  assert.deepEqual(rows(gap(9000, 18_000)), [
    ['', 40, []],
    ['skips 6 kb', 20, [[9000, 18_000]]],
    ['unknown at 0.009 Mb', 60, [[9000, 18_000]]],
  ])
  // what is not known lies between two bases, and takes one
  assert.deepEqual(rows(gap(9000, 9000, 24_000)), [
    ['', 40, []],
    ['skips 6 kb', 20, [[9000, 9001]]],
    ['unknown at 0.009 Mb', 60, [[9000, 9001]]],
  ])
  // one under the floor leaves no change of the floor or more unknown
  assert.deepEqual(rows(gap(9000, 9000, 40)), [
    ['', 100, []],
    ['skips 6 kb', 20, []],
  ])
})

// KIR, chr19:54,750,001-54,840,000: others' changes there overlap into one place
// of 112 kb. 37 haplotypes have no call over 15 kb of it, are read over the other
// 98 and skip 15 kb of them, and their row said none of that: no call at all
test('a stretch without a call stands by itself inside a place that others change, and a change beside it stays in the row', () => {
  const others = [
    ...many(20, 'REF'),
    ...many(2, 'WIDE', [change(2000, 14_000, 0)]),
    ...many(2, 'SITE', [change(16_000, 17_000, 0)]),
  ]
  const own = [change(4000, 7000, 0), gap(7015, 10_000)]
  assert.deepEqual(saidOf([...others, ...many(3, 'KIR', own)])[1], [
    ['KIR0#1', 'KIR1#1', 'KIR2#1'],
    ['skips 3 kb at 4000', 'no call 7015-10000'],
  ])
})

test('what keeps a haplotype from a call over a place that others change is without a call under the floor too, and no more than that', () => {
  const others = [
    ...many(20, 'REF', [], WIDE),
    ...many(2, 'DEL', [change(8000, 9000, 0)], WIDE),
    ...many(2, 'SITE', [change(16_000, 17_000, 0)], WIDE),
    ...many(2, 'FIRST', [change(WINDOW.start, 1000, 0)], WIDE),
  ]
  const uncalledOf = (h: Partial<HaplotypeDepartures>) =>
    formsOfWalks(
      [...others, ...many(3, 'OWN', [], WIDE).map(o => ({ ...o, ...h }))],
      WINDOW,
    )
      .forms.find(f => f.members.includes('OWN0#1'))!
      .marks.map(m => [m.kind, m.start, m.end])
  const [[from, to]] = WIDE as [[number, number]]
  // a gap that reaches past the place, whole
  assert.deepEqual(
    uncalledOf({ departures: [gap(8980, 9010)], gaps: [8980, 9010] }),
    [['uncalled', 8980, 9010]],
  )
  // but no piece that the list of moved copies takes for no change, as where one
  // base differs inside its stretch: it counts from the floor on
  assert.deepEqual(uncalledOf({ departures: [gap(8980, 9010)] }), [])
  assert.deepEqual(uncalledOf({ departures: [gap(8950, 9010)] }), [
    ['uncalled', 8950, 9010],
  ])
  // what its walks leave out
  assert.deepEqual(
    uncalledOf({
      covered: [
        [from, 8100],
        [8130, to],
      ],
    }),
    [['uncalled', 8100, 8130]],
  )
  // the point where one contig ends and the next starts, which no call crosses
  const meeting = (at: number) =>
    uncalledOf({
      covered: [
        [from, at],
        [at, to],
      ],
    })
  assert.deepEqual(meeting(8500), [['uncalled', 8500, 8501]])
  // of a tandem copy the part that lies in the place
  assert.deepEqual(uncalledOf({ passedTwice: [[3000, 8400]] }), [
    ['uncalled', 8000, 8400],
  ])
  // and nothing at a place that holds the whole copy, unless this lies at the
  // window's edge, where the rest of it may be, or the place has no call besides
  const held: [number, number][] = [[8200, 8400]]
  assert.deepEqual(uncalledOf({ passedTwice: held }), [])
  assert.deepEqual(uncalledOf({ passedTwice: [[WINDOW.start, 400]] }), [
    ['uncalled', WINDOW.start, 400],
  ])
  assert.deepEqual(
    uncalledOf({
      passedTwice: held,
      covered: [
        [from, 8600],
        [8700, to],
      ],
    }),
    [
      ['uncalled', 8200, 8400],
      ['uncalled', 8600, 8700],
    ],
  )
  // whether the haplotype's walk stops there, where nobody knows that the two
  // sides meet, or walks on past what is not to be trusted
  const gappedOf = (h: Partial<HaplotypeDepartures>) =>
    formsOfWalks(
      [...others, ...many(3, 'OWN', [], WIDE).map(o => ({ ...o, ...h }))],
      WINDOW,
    )
      .forms.find(f => f.members.includes('OWN0#1'))!
      .marks.map(m => (m.kind === 'uncalled' ? m.gapped?.length : undefined))
  assert.deepEqual(
    gappedOf({ departures: [gap(8950, 9010)], gaps: [8950, 9010] }),
    [3],
  )
  assert.deepEqual(gappedOf({ departures: [gap(8950, 9010)] }), [0])
  assert.deepEqual(
    gappedOf({
      covered: [
        [from, 8500],
        [8500, to],
      ],
    }),
    [3],
  )
  // nor anything under the floor beside a place that has none
  assert.deepEqual(
    uncalledOf({
      departures: [gap(3000, 3030)],
      gaps: [3000, 3030],
      covered: [
        [from, 8000],
        [8000, 8600],
        [8700, 9000],
        [9000, 12_000],
        [12_030, to],
      ],
    }),
    [['uncalled', 8600, 8700]],
  )
  // nor beside a place, where nobody changes
  assert.deepEqual(uncalledOf({ passedTwice: [[3000, 7000]] }), [])
  assert.deepEqual([3000, 8000, 9000].map(meeting), [[], [], []])
})

test('a stretch without a call takes in each change of the haplotype that it overlaps, which no row lists', () => {
  // a second contig starts inside what the first skips
  const second: [number, number][] = [
    [WINDOW.start, 5000],
    [9000, WINDOW.end],
  ]
  const rowOf = (...departures: Departure[]) =>
    saidOf([
      ...many(20, 'REF'),
      ...many(2, 'SITE', [change(16_000, 17_000, 0)]),
      ...many(3, 'BOTH', departures, second),
    ])[1]![1]
  assert.deepEqual(rowOf(change(3000, 6000, 0)), ['no call 3000-9000'])
  // one that only touches it stays in the row
  assert.deepEqual(rowOf(change(3000, 5000, 0)), [
    'skips 2 kb at 3000',
    'no call 5000-9000',
  ])
})

test('stretches without a call are one where they start and end within the floor of each other, drawn over all of them, and two rows of them never share a name', () => {
  assert.deepEqual(
    panelOf([
      ...many(40, 'REF'),
      ...many(20, 'A', [gap(9000, 18_000)]),
      ...many(20, 'B', [gap(9040, 18_040)]),
      ...many(10, 'LONGER', [gap(9000, 18_300)]),
    ])!.rows.map(r => [r.label, r.shares]),
    [
      ['', 40],
      ['unknown at 9,001–18,040', 40],
      ['unknown at 9,001–18,300', 10],
    ],
  )
  // two of one haplotype as well
  assert.deepEqual(
    saidOf([
      ...many(20, 'REF'),
      ...many(1, 'TWO', [gap(9000, 9000, 3000), gap(9030, 9030, 3000)]),
    ])[1],
    [['TWO0#1'], ['no call 9000-9031']],
  )
})

// KIR, chr19:54,754,089-54,868,515: 14 haplotypes unknown at one base, 417 bp
// from the edge that the stretch they share a place with starts at
test("a stretch without a call says what the row's own haplotypes have no call over, beside where it is drawn", () => {
  const ownOf = (...haplotypes: HaplotypeDepartures[][]) =>
    panelOf([...many(40, 'REF'), ...haplotypes.flat()])!.rows.flatMap(r =>
      r.marks.flatMap(m =>
        m.kind === 'uncalled'
          ? [[r.shares, m.start, m.end, m.own?.start, m.own?.end]]
          : [],
      ),
    )
  const inside = gap(8000, 12_000)
  const edge = many(20, 'EDGE', [gap(0, 900)])
  assert.deepEqual(
    ownOf(
      edge,
      many(10, 'NEAR', [gap(40, 900), inside]),
      many(5, 'FAR', [gap(45, 870), inside]),
    ),
    [
      [20, 0, 900, 0, 900],
      [15, 0, 900, 40, 900],
      [15, 8000, 12_000, 8000, 12_000],
    ],
  )
  // both of one haplotype's that are drawn as one
  assert.deepEqual(
    ownOf(
      many(20, 'EDGE', [gap(0, 0, 3000)]),
      many(10, 'TWO', [gap(20, 20, 3000), gap(40, 40, 3000), inside]),
    ),
    [
      [20, 0, 41, 0, 1],
      [10, 0, 41, 20, 41],
      [10, 8000, 12_000, 8000, 12_000],
    ],
  )
  // two lists that a cited allele makes one row: 5 of the 11 are unknown from
  // the edge, whichever list has more haplotypes
  const gene = (altLength: number, ...unknown: [number, number]) => [
    gap(...unknown),
    change(5000, 5000, altLength),
  ]
  const joined = (more: [number, number], fewer: [number, number]) =>
    panelOf(
      [
        ...many(40, 'REF'),
        ...many(6, 'GENE', gene(54_200, ...more)),
        ...many(5, 'LONGER', gene(55_300, ...fewer)),
      ],
      [GENE],
    )!.rows.flatMap(r =>
      r.marks.flatMap(m =>
        m.kind === 'uncalled' ? [[r.label, r.shares, m.own]] : [],
      ),
    )
  const whole = [['the gene', 11, { start: 0, end: 900 }]]
  assert.deepEqual(joined([40, 900], [0, 880]), whole)
  assert.deepEqual(joined([0, 880], [40, 900]), whole)
})

test('a name lists the stretches without a call from left to right', () => {
  const [left, right] = [gap(5000, 6000), gap(15_000, 16_000)]
  assert.deepEqual(
    named([
      ...many(40, 'REF'),
      ...many(10, 'RIGHT', [right]),
      ...many(20, 'BOTH', [left, right]),
    ]),
    [
      ['', 40],
      ['unknown at 0.005 and 0.015 Mb', 20],
      ['unknown at 0.015 Mb', 10],
    ],
  )
})

test('a name says once that there is no call at a place, for two stretches there', () => {
  const two = [gap(9000, 9100), gap(9300, 9500)]
  const rows = (...others: HaplotypeDepartures[][]) =>
    named([...many(40, 'REF'), ...many(10, 'TWO', two), ...others.flat()])
  assert.deepEqual(rows(), [
    ['', 40],
    ['unknown at 0.009 Mb', 10],
  ])
  // each where that tells the row from another
  assert.deepEqual(rows(many(5, 'ONE', two.slice(0, 1))), [
    ['', 40],
    ['unknown at 0.0090 and 0.0093 Mb', 10],
    ['unknown at 0.0090 Mb', 5],
  ])
})

// AMY1, chr1:103,610,001-103,760,000: two rows unknown at three places each, of
// which the ruler tells one apart by no figure. To the bp they took three lines
test('a name says "unknown at" once for all its places, to one figure more than the ruler before it goes to the bp', () => {
  const [first, last] = [gap(1000, 3000), gap(15_000, 18_000)]
  assert.deepEqual(
    named([
      ...many(40, 'REF'),
      ...many(10, 'LEFT', [first, gap(7100, 9000), last]),
      ...many(8, 'RIGHT', [first, gap(7400, 9000), last]),
      ...many(6, 'OTHER', [first, gap(5000, 6000), last]),
    ]),
    [
      ['', 40],
      ['unknown at 0.0010, 0.0071 and 0.0150 Mb', 10],
      ['unknown at 0.0010, 0.0074 and 0.0150 Mb', 8],
      ['unknown at 0.001, 0.005 and 0.015 Mb', 6],
    ],
  )
  // after a change, whose own place takes the same figure
  const same = change(12_000, 12_000, 500)
  assert.deepEqual(
    named([
      ...many(40, 'REF'),
      ...many(10, 'LEFT', [first, gap(7100, 9000), same]),
      ...many(8, 'RIGHT', [first, gap(7400, 9000), same]),
    ]),
    [
      ['', 40],
      ['adds ~500 bp at 0.0120 Mb, unknown at 0.0010 and 0.0071 Mb', 10],
      ['adds ~500 bp at 0.0120 Mb, unknown at 0.0010 and 0.0074 Mb', 8],
    ],
  )
  // to the bp where that repeats too, each stretch by both its ends
  assert.deepEqual(
    named([
      ...many(40, 'REF'),
      ...many(10, 'SHORT', [first, gap(7100, 9000)]),
      ...many(8, 'LONG', [first, gap(7100, 9300)]),
    ]),
    [
      ['', 40],
      ['unknown at 1,001–3,000 and 7,101–9,000', 10],
      ['unknown at 1,001–3,000 and 7,101–9,300', 8],
    ],
  )
})

test('a gap that ends where the walk does is one stretch with what lies past it', () => {
  assert.deepEqual(
    saidOf([
      ...many(20, 'REF'),
      ...many(1, 'END', [gap(9000, 12_000)], [[WINDOW.start, 12_000]]),
    ])[1],
    [['END0#1'], ['no call 9000-20000']],
  )
})

test('changes either side of a gap stay two, and one beside it is its own size', () => {
  const [, row] = saidOf([
    ...many(20, 'REF'),
    ...many(1, 'GAP', [
      change(1000, 3000, 0),
      gap(3010, 3020, 50),
      change(3030, 6030, 0),
    ]),
  ])
  assert.deepEqual(row, [
    ['GAP0#1'],
    ['skips 2 kb at 1000', 'skips 3 kb at 3030', 'no call 3010-3020'],
  ])
})

test('a gap past an edge asks for no second read', () => {
  assert.deepEqual(
    edgeReadSpans(many(1, 'GAP', [gap(15_000, 60_000, 120)]), WINDOW),
    [],
  )
})

// chr2 of HPRC v2.1 at two places, the stretches between them one node.
// HG00128#2's graph lacks 10,571 bp of its contig at 88,807,032, which match
// GRCh38 at all but 5 bases, and HG00133#1 here lacks that stretch. GRCh38 has
// 50,000 N at 97,439,618, where every haplotype has 1,032 bp
const readUnknown = (start: number, end: number) =>
  walkFileForms(
    new WalkFile({
      walksPath: fileURLToPath(
        new URL('fixtures/unknown.GRCh38.walks.gz', import.meta.url),
      ),
    }),
    undefined,
    { chrom: 'chr2', start, end },
  )

// Each form's changes by its haplotypes, and those with no call at any
const saidIn = async (start: number, end: number) => {
  const { forms, unplaced, widened } = await readUnknown(start, end)
  return {
    said: Object.fromEntries(
      forms.map(f => [
        f.members.join(),
        f.marks.map(m => (m.kind === 'uncalled' ? 'no call' : m.state)),
      ]),
    ),
    unplaced,
    widened,
  }
}

test('contig the graph left out is no call, where the row said the reference there is replaced', async () => {
  assert.deepEqual(await saidIn(88_800_000, 88_830_000), {
    said: { 'HG00126#1': [], 'HG00133#1': ['skips 11 kb'] },
    unplaced: ['HG00128#2'],
    widened: undefined,
  })
})

test("the reference's own N is never lost: every haplotype has no call over it", async () => {
  assert.deepEqual(await saidIn(97_430_000, 97_500_000), {
    said: { 'HG00126#1,HG00128#2,HG00133#1': ['no call'] },
    unplaced: [],
    widened: undefined,
  })
  const read = await readUnknown(97_430_000, 97_500_000)
  // each is aligned beside the N, and none inside it
  assert.deepEqual(read.aligned, ['HG00126#1', 'HG00128#2', 'HG00133#1'])
  assert.deepEqual((await readUnknown(97_440_000, 97_480_000)).aligned, [])
  assert.deepEqual(read.gapped, read.aligned)
  assert.deepEqual((await readUnknown(88_800_000, 88_830_000)).gapped, [
    'HG00128#2',
  ])
})

test('neither widens a window it runs past, where a deletion does', async () => {
  const atDeletion = await saidIn(88_790_000, 88_815_000)
  assert.deepEqual(atDeletion.widened, { start: 88_790_000, end: 88_818_606 })
  assert.deepEqual(atDeletion.unplaced, ['HG00128#2'])
  assert.equal((await saidIn(97_410_000, 97_450_000)).widened, undefined)
})

// CYP2D6: by how many haplotypes each has, the row with no copy of the gene stood
// between two that add one
const CYP2D6 = [
  ...many(375, 'REF'),
  ...many(38, 'STAR36', [change(9000, 9000, 13_720)]),
  ...many(20, 'STAR5', [change(6000, 18_152, 0)]),
  ...many(14, 'TWICE', [change(9000, 9000, 12_156)]),
]

test('rows run from the one that skips most to the one that adds most, under the row with no change', () => {
  assert.deepEqual(named(CYP2D6), [
    ['', 375],
    ['skips 12 kb', 20],
    ['adds 12 kb', 14],
    ['adds 14 kb', 38],
  ])
})

test('the order of the rows never picks which are drawn, nor which the graph lights', () => {
  const panel = panelOf(CYP2D6, [], 2)!
  assert.deepEqual(
    panel.rows.map(r => [r.label, r.shares]),
    [
      ['', 375],
      ['adds 14 kb', 38],
    ],
  )
  // a rare row that skips the most is under the reference's, and has no colour
  const whole = panelOf([
    ...CYP2D6,
    ...many(8, 'RARE', [change(4000, 18_152, 0)]),
  ])!
  assert.equal(whole.rows[1]?.shares, 8)
  const opening = graphRow(whole, 'chr1')!
  assert.equal(opening.label, 'adds 14 kb')
  assert.deepEqual(
    litRows(whole, opening, false).map(l => l.members.length),
    [375, 38, 20, 14],
  )
})
