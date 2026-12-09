import assert from 'node:assert'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  DepartureReadError,
  RegionTooLargeError,
  WalkFile,
  structuralForms,
} from '@gmod/gfa-tabix'

import { gains } from './pangenomeMarks.ts'
import { placedKey, structuralPanel } from './pangenomePanels.ts'
import {
  WalkFormsTooLarge,
  formsOfWalks,
  referenceLeftOut,
  walkFileForms,
  walkFormsError,
  walkFormsResult,
} from './pangenomeWalkForms.ts'

import type {
  Departure,
  FormsOptions,
  HaplotypeDepartures,
} from '@gmod/gfa-tabix'

const WINDOW = { start: 0, end: 20_000 }

const groupedForms = (
  haplotypes: HaplotypeDepartures[],
  window: { start: number; end: number },
) => formsOfWalks(haplotypes, window, false)

const haplotype = (
  name: string,
  departures: Departure[] = [],
): HaplotypeDepartures => ({
  haplotype: name,
  covered: [[WINDOW.start, WINDOW.end]],
  departures,
})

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

const many = (n: number, prefix: string, departures: Departure[] = []) =>
  Array.from({ length: n }, (_, i) => haplotype(`${prefix}${i}#1`, departures))

function windowOf(
  haplotypes: HaplotypeDepartures[],
  options: FormsOptions = {},
) {
  return walkFormsResult(
    structuralForms(haplotypes, { window: WINDOW, floorBp: 50, ...options }),
  )
}

// GSTM1: an 18 kb deletion on most haplotypes, the reference on the rest
test('walk forms read as the sidecar shape: a deletion and the reference', () => {
  const result = windowOf([
    ...Array.from({ length: 12 }, (_, i) =>
      haplotype(`D${i}#1`, [change(1000, 7000, 0)]),
    ),
    ...Array.from({ length: 8 }, (_, i) => haplotype(`R${i}#1`)),
  ])
  assert.deepEqual(
    result.forms.map(f => [f.members.length, f.marks.map(m => m.kind)]),
    [
      [12, ['deletion']],
      [8, []],
    ],
  )
  assert.deepEqual(result.forms[0]!.deltas, [-6000])
  assert.equal(result.informativeSites.length, 1)
  assert.equal(result.informativeSites[0]!.aligned, 20)
  assert.equal(result.unplaced.length, 0)
})

// AMY1 and C4: a copy deleted at one end and inserted at the other, which the
// page called realigned on their lengths alone
test('a stretch deleted at one place and inserted at another reads as both', () => {
  const panel = structuralPanel(
    windowOf([
      ...Array.from({ length: 10 }, (_, i) =>
        haplotype(`S${i}#1`, [change(1000, 4000, 0), change(9000, 9000, 3000)]),
      ),
      ...Array.from({ length: 6 }, (_, i) =>
        haplotype(`D${i}#1`, [change(1000, 4000, 0)]),
      ),
      ...Array.from({ length: 4 }, (_, i) => haplotype(`R${i}#1`)),
    ]),
  )!
  assert.deepEqual(
    panel.rows.map(r => [r.label, r.shares]),
    [
      ['', 4],
      ['3 kb deletion, 3 kb insertion', 10],
      ['3 kb deletion', 6],
    ],
  )
  assert.equal(panel.shiftedOnly, 0)
})

// GSTM1: 82 haplotypes skip GRCh38's 18.4 kb and run 18.4 kb of their own 20
// bp on, which gfa-tabix joins into one change of no net length
test('a stretch skipped for as much of its own just past it reads as both, not as the reference', () => {
  const panel = structuralPanel(
    groupedForms(
      [
        ...many(8, 'REF'),
        ...many(10, 'DEL', [change(1000, 7000, 0)]),
        ...many(6, 'BOTH', [change(1000, 7000, 0), change(7020, 7020, 5990)]),
      ],
      WINDOW,
    ),
  )!
  assert.deepEqual(
    panel.rows.map(r => [r.label, r.shares]),
    [
      ['', 8],
      ['6 kb deletion', 10],
      ['6 kb deletion, 5.99 kb insertion', 6],
    ],
  )
  assert.equal(panel.reference, 8)
  assert.deepEqual(
    panel.rows[2]!.marks.map(m => m.kind),
    ['deletion', 'insertion'],
  )
})

// HBA: one haplotype of the −α3.7 form also replaces 1,241 bp with 782, which
// gfa-tabix states nothing of; alone it is no row, and not in the row of the
// deletion alone
test('a change too rare for a row of its own takes its haplotype out of its form', () => {
  const panel = structuralPanel(
    groupedForms(
      [
        ...many(200, 'REF'),
        ...many(100, 'DEL', [change(1000, 7000, 0)]),
        ...many(1, 'ODD', [
          change(1000, 7000, 0),
          change(9000, 11_000, 1600),
          change(11_020, 11_020, 380),
        ]),
      ],
      WINDOW,
    ),
    { exact: true },
  )!
  assert.deepEqual(
    panel.rows.map(r => [r.label, r.shares]),
    [
      ['', 200],
      ['6 kb deletion', 100],
    ],
  )
  assert.equal(panel.placed, 301)
})

// HBA: one haplotype of the 3.81 kb insertion's form inserts 4.27 kb, which
// a 1 kb floor puts in the same state
test("a row is named by the least and most its haplotypes' own walks change", () => {
  const wide = { start: 0, end: 100_000 }
  const placed = (n: number, prefix: string, departures: Departure[] = []) =>
    Array.from({ length: n }, (_, i) => ({
      haplotype: `${prefix}${i}#1`,
      covered: [[wide.start, wide.end]] as [number, number][],
      departures,
    }))
  const rows = (big: number) =>
    structuralPanel(
      groupedForms(
        [
          ...placed(300, 'REF'),
          ...placed(100, 'INS', [change(5000, 5000, 3805)]),
          ...placed(1, 'BIG', [change(5000, 5000, big)]),
        ],
        wide,
      ),
    )!.rows.map(r => [r.label, r.shares])
  assert.deepEqual(rows(4270), [
    ['', 300],
    ['3.81–4.27 kb insertion', 101],
  ])
  assert.deepEqual(rows(3810), [
    ['', 300],
    ['3.81 kb insertion', 101],
  ])
})

// A 100 kb window's floor is 1 kb: 2 kb skipped and 2.9 kb of the
// haplotype's own run 20 bp on join to 900 bp, which gfa-tabix marks as
// nothing, and which is 45% of the larger side
test('a joined change under the floor and far from its own length is stated, not the reference', () => {
  const wide = { start: 0, end: 100_000 }
  const placed = (n: number, prefix: string, departures: Departure[] = []) =>
    Array.from({ length: n }, (_, i) => ({
      haplotype: `${prefix}${i}#1`,
      covered: [[wide.start, wide.end]] as [number, number][],
      departures,
    }))
  const panel = structuralPanel(
    groupedForms(
      [
        ...placed(8, 'REF'),
        ...placed(6, 'DEL', [change(50_000, 60_000, 0)]),
        ...placed(6, 'REP', [change(1000, 3000, 0), change(3020, 3020, 2900)]),
      ],
      wide,
    ),
  )!
  assert.deepEqual(
    panel.rows.map(r => [r.label, r.shares]),
    [
      ['', 8],
      ['2.9 kb insertion, 2 kb deletion', 6],
      ['10 kb deletion', 6],
    ],
  )
})

test('a stretch turned in place stays an inversion and is not realigned', () => {
  const panel = structuralPanel(
    groupedForms(
      [
        ...many(8, 'REF'),
        ...many(6, 'INV', [
          {
            refStart: 1000,
            refEnd: 7000,
            altLength: 6000,
            invertedBp: 6000,
            repeatedBp: 0,
          },
        ]),
      ],
      WINDOW,
    ),
  )!
  assert.deepEqual(
    panel.rows.map(r => r.label),
    ['', '6 kb inversion'],
  )
})

// PGA: an 18.7 kb insertion before PGA5 on 122 haplotypes, and on 28 the
// same length in place of 1 bp
test('a change that replaces a base is a replacement, never in the row of the insertion that replaces none', () => {
  const panel = structuralPanel(
    windowOf([
      ...many(10, 'REF'),
      ...many(10, 'INS', [change(5000, 5000, 18_700)]),
      ...many(5, 'ONE', [change(5300, 5301, 18_701)]),
    ]),
    { exact: true },
  )!
  assert.deepEqual(
    panel.rows.map(r => [r.label, r.shares]),
    [
      ['', 10],
      ['18.7 kb insertion', 10],
      ['1 bp replaced by 18.7 kb', 5],
    ],
  )
})

// GSTT1: 37,159 bp that leave 6 bp
test('a deletion or an insertion has 0 bp on its other side, and any change with bp on both is one replaced by the other', () => {
  const panel = structuralPanel(
    windowOf([
      ...many(10, 'REF'),
      ...many(10, 'GONE', [change(1000, 6000, 0)]),
      ...many(10, 'DEL', [change(1000, 6000, 20)]),
      ...many(10, 'REP', [change(10_000, 16_000, 2000)]),
    ]),
    { exact: true },
  )!
  assert.deepEqual(panel.rows.map(r => r.label).toSorted(), [
    '',
    '5 kb deletion',
    '5 kb replaced by 20 bp',
    '6 kb replaced by 2 kb',
  ])
})

// C4: 23 bp replaced by 26.4 kb on 8 haplotypes, 6.33 kb by 32.7 kb on 5
test('replacements that gain alike are one row only where both their sides are alike', () => {
  const panel = structuralPanel(
    windowOf([
      ...many(10, 'REF'),
      ...many(8, 'SHORT', [change(5000, 5023, 26_394)]),
      ...many(5, 'LONG', [change(5023, 11_352, 32_699)]),
    ]),
    { exact: true },
  )!
  assert.deepEqual(
    panel.rows.map(r => [r.label, r.shares]),
    [
      ['', 10],
      ['23 bp replaced by 26.4 kb', 8],
      ['6.33 kb replaced by 32.7 kb', 5],
    ],
  )
})

// chr1:146.95 Mb: 2,605 bp replaced by 2,608 to 2,612 bp all read "2.61 kb
// replaced by 2.61 kb", and drew a row of 42 where 57 make both changes
test('rows that read alike are one row, with every form of them however few carry it', () => {
  const both = (n: number, prefix: string, alt: number) =>
    many(n, prefix, [change(1000, 3605, alt), change(10_000, 15_629, 13_462)])
  const panel = structuralPanel(
    groupedForms(
      [
        ...many(200, 'REF'),
        ...both(42, 'SIX', 2611),
        ...both(5, 'FIVE', 2610),
        ...both(5, 'SEVEN', 2612),
        ...both(4, 'FOUR', 2609),
        ...both(1, 'THREE', 2608),
      ],
      WINDOW,
    ),
    { exact: true },
  )!
  assert.deepEqual(
    panel.rows.map(r => [r.label, r.shares]),
    [
      ['', 200],
      ['5.63 kb replaced by 13.5 kb, 2.61 kb replaced by 2.61 kb', 57],
    ],
  )
})

const DELETED = change(10_000, 16_000, 0)
const FAR_DELETED = change(104_000, 110_000, 0)

const rowsOf = (haplotypes: HaplotypeDepartures[], end = WINDOW.end) =>
  structuralPanel(
    groupedForms(
      haplotypes.map(h => ({ ...h, covered: [[0, end]] })),
      { start: 0, end },
    ),
    { exact: true },
  )!.rows.map(r => ({
    label: r.label,
    shares: r.shares,
    gains: r.marks.map(gains),
  }))

test('replacements written alike are one row whichever way their net length goes, drawn as its commonest', () => {
  assert.deepEqual(
    rowsOf([
      ...many(100, 'REF'),
      ...many(15, 'LONGER', [change(1000, 3607, 2610), DELETED]),
      ...many(25, 'SHORTER', [change(1000, 3607, 2606), DELETED]),
    ]),
    [
      { label: '', shares: 100, gains: [] },
      {
        label: '6 kb deletion, 2.61 kb replaced by 2.61 kb',
        shares: 40,
        gains: [false, false],
      },
    ],
  )
})

test('replacements written alike are one row however far apart their nets', () => {
  assert.deepEqual(
    rowsOf(
      [
        ...many(100, 'REF'),
        ...many(20, 'FORTY', [change(1000, 102_000, 101_040), FAR_DELETED]),
        ...many(20, 'HUNDRED', [change(1000, 102_000, 101_100), FAR_DELETED]),
      ],
      120_000,
    ),
    [
      { label: '', shares: 100, gains: [] },
      {
        label: '6 kb deletion, 101 kb replaced by 101 kb',
        shares: 40,
        gains: [true, false],
      },
    ],
  )
})

// chr5:117.45 Mb: HG04115#2 alone deletes 2,877 bp, and the reading sentence
// counted it among those whose every change is under 1 kb
test("a haplotype of the walks' other form is set apart with the reason true of it", () => {
  const forms = groupedForms(
    [...many(461, 'REF'), ...many(1, 'ODD', [change(5000, 7877, 0)])],
    WINDOW,
  )
  assert.deepEqual(
    forms.forms.filter(f => f.other).map(f => f.members),
    [['ODD0#1']],
  )
  assert.deepEqual(forms.leftOut, [])
  assert.deepEqual(forms.otherLeftOut, [
    {
      haplotype: 'ODD0#1',
      why: 'inside',
      change: { refLength: 2877, altLength: 0 },
    },
  ])
})

// GSTT1: 9 haplotypes with the gene and a 2.16 kb inversion
test('rows read off walks hold exactly their changes, and a smaller change makes a row of its own', () => {
  const rows = (exact: boolean) =>
    structuralPanel(
      windowOf([
        ...many(10, 'REF'),
        ...many(10, 'INS', [change(5000, 5000, 54_000)]),
        ...many(5, 'BOTH', [
          change(5000, 5000, 54_000),
          { ...change(10_000, 12_160, 2160), invertedBp: 2160 },
        ]),
      ]),
      { exact },
    )!.rows.map(r => [r.label, r.shares])
  assert.deepEqual(rows(true), [
    ['', 10],
    ['54 kb insertion', 10],
    ['54 kb insertion, 2.16 kb inversion', 5],
  ])
  assert.deepEqual(rows(false), [
    ['', 10],
    ['54 kb insertion', 15],
  ])
})

test('a haplotype with no walk in the window is unplaced', () => {
  const result = windowOf([
    ...Array.from({ length: 10 }, (_, i) =>
      haplotype(`D${i}#1`, [change(1000, 7000, 0)]),
    ),
    ...Array.from({ length: 9 }, (_, i) => haplotype(`R${i}#1`)),
    { haplotype: 'X#1', covered: [], departures: [] },
  ])
  assert.deepEqual(result.unplaced, ['X#1'])
})

// Two haplotypes make both common changes, which no common form holds together
test("the walks' other form gets no lane and is not the reference's structure", () => {
  const result = windowOf(
    [
      ...many(10, 'D', [change(1000, 7000, 0)]),
      ...many(8, 'I', [change(12_000, 12_000, 3000)]),
      ...many(5, 'R'),
      ...many(2, 'X', [change(1000, 7000, 0), change(12_000, 12_000, 3000)]),
    ],
    { minCarriers: 3 },
  )
  const other = result.forms.find(f => f.other)
  assert.ok(other)
  assert.deepEqual(other.members, ['X0#1', 'X1#1'])
  assert.deepEqual(other.marks, [])
  const panel = structuralPanel(result, { completeSize: 10 })!
  assert.equal(panel.forms, 3)
  assert.deepEqual(
    panel.lanes.map(l => [l.shares, l.label]),
    [
      [10, '6 kb deletion'],
      [8, '3 kb insertion'],
      [5, ''],
    ],
  )
  assert.equal(panel.reference, 5)
  assert.equal(panel.placed, 25)
})

// Three haplotypes each insert a size no other carries, inside the common
// deletion's span
test('changes too rare to stand alone that agree with no common state read as rarer', () => {
  const result = windowOf(
    [
      ...many(10, 'D', [change(1000, 7000, 0)]),
      ...many(8, 'R'),
      haplotype('Q0#1', [change(3000, 3000, 300)]),
      haplotype('Q1#1', [change(3000, 3000, 3000)]),
      haplotype('Q2#1', [change(3000, 3000, 9000)]),
    ],
    { minCarriers: 3 },
  )
  const rarer = result.forms.find(f => f.rarer > 0)
  assert.ok(rarer)
  assert.deepEqual(rarer.members, ['Q0#1', 'Q1#1', 'Q2#1'])
  assert.deepEqual(
    rarer.marks.map(m => m.kind),
    ['rarer'],
  )
  assert.deepEqual(result.rareCarriers, ['Q0#1', 'Q1#1', 'Q2#1'])
  assert.deepEqual(
    structuralPanel(result)!.lanes.map(l => l.shares),
    [10, 8],
  )
})

// One site over 1 kb, two 2 kb deletions at different places in it
test('one size deleted at two places in a site is two changes', () => {
  const panel = structuralPanel(
    windowOf([
      ...many(10, 'A', [change(1000, 3000, 0)]),
      ...many(8, 'B', [change(2500, 4500, 0)]),
      ...many(6, 'R'),
    ]),
  )!
  assert.equal(panel.siteSpans.length, 1)
  assert.deepEqual(
    panel.changes.map(c => [c.mark.start, c.carriers]),
    [
      [1000, 10],
      [2500, 8],
    ],
  )
})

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

// KIR's "29.6 kb deletion" row held 6 haplotypes that skip 31.3 kb
test('a row that merges one change at several sizes is named by their range', () => {
  const wide = { start: 0, end: 100_000 }
  const placed = (n: number, prefix: string, departures: Departure[] = []) =>
    Array.from({ length: n }, (_, i) => ({
      haplotype: `${prefix}${i}#1`,
      covered: [[wide.start, wide.end]] as [number, number][],
      departures,
    }))
  const panel = structuralPanel(
    groupedForms(
      [
        ...placed(20, 'REF'),
        ...placed(28, 'SHORT', [change(1000, 30_600, 0)]),
        ...placed(6, 'LONG', [change(1000, 32_300, 0)]),
      ],
      wide,
    ),
  )!
  assert.deepEqual(
    panel.rows.map(r => [r.label, r.shares]),
    [
      ['', 20],
      ['29.6–31.3 kb deletion', 34],
    ],
  )
})

// reach.R.gfa, from gfa-tabix's test data: R over 24 nodes of 500 bp. DEL#1
// skips R's 2000-5000, SWAP#1 skips it too and runs 3000 bp of its own at
// 5500, and REF#1 follows R
test("a window inside a change reads on to the change's far ends, and its rows state it whole", async () => {
  const walks = new WalkFile({
    walksPath: fileURLToPath(
      new URL('fixtures/reach.R.walks.gz', import.meta.url),
    ),
  })
  const result = await walkFileForms(walks, {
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

// AMY1's 29 haplotypes that replace 113 kb with 207 kb, walking a stretch
// again, gained as much as the 16 that duplicate 94.1 kb at a point, and
// shared their row and its name, which named one side
test('a duplication that replaces a stretch is named by both sides and shares no row with one at a point, however alike their gains', () => {
  const duplication = (
    refStart: number,
    refEnd: number,
    altLength: number,
  ): Departure => ({
    ...change(refStart, refEnd, altLength),
    repeatedBp: 9000,
  })
  const panel = structuralPanel(
    windowOf([
      ...many(10, 'A', [duplication(1000, 5000, 13_000)]),
      ...many(10, 'B', [duplication(5000, 5000, 9000)]),
      ...many(10, 'R'),
    ]),
  )!
  assert.deepEqual(
    panel.rows.map(r => [r.members.length, r.label]),
    [
      [10, ''],
      [10, '4 kb replaced by 13 kb'],
      [10, '9 kb duplication'],
    ],
  )
})

const across = (
  n: number,
  prefix: string,
  departures: Departure[] = [],
  covered: [number, number][] = [[WINDOW.start, WINDOW.end]],
) =>
  Array.from({ length: n }, (_, i) => ({
    haplotype: `${prefix}${i}#1`,
    covered,
    departures,
  }))

test("a haplotype whose change runs past the window's edge is not counted as the reference's structure, nor as another combination", () => {
  const panel = structuralPanel(
    groupedForms(
      [
        ...across(20, 'REF'),
        ...across(10, 'DEL', [change(1000, 7000, 0)]),
        ...across(10, 'PAST', [change(19_000, 25_000, 0)]),
      ],
      WINDOW,
    ),
    { exact: true },
  )!
  assert.deepEqual(
    panel.rows.map(r => [r.label, r.shares]),
    [
      ['', 20],
      ['6 kb deletion', 10],
    ],
  )
  assert.equal(panel.reference, 20)
  assert.equal(panel.leftOut, 10)
  assert.deepEqual(panel.leftOutWhy, { inside: 0, past: 10, partly: 0 })
  assert.equal(panel.placed, 40)
})

test('a change wholly inside the window that no form states is told apart from one past its edge', () => {
  const result = groupedForms(
    [
      ...across(20, 'REF'),
      ...across(10, 'DEL', [change(1000, 7000, 0)]),
      ...across(10, 'PAST', [change(19_000, 25_000, 0)]),
    ],
    WINDOW,
  )
  const inside = referenceLeftOut(
    across(1, 'IN', [change(12_000, 12_000, 3000)]),
    [{ ...result.forms[0]!, members: ['IN0#1'] }],
    1000,
    WINDOW,
  )
  assert.deepEqual(inside, [
    {
      haplotype: 'IN0#1',
      why: 'inside',
      change: { refLength: 0, altLength: 3000 },
    },
  ])
})

test('a change past the edge is judged by its sides, not its net length', () => {
  const result = groupedForms(
    [
      ...across(20, 'REF'),
      ...across(10, 'DEL', [change(1000, 7000, 0)]),
      ...across(10, 'SWAP', [change(19_900, 20_100, 180)]),
    ],
    WINDOW,
  )
  assert.deepEqual(
    result.leftOut,
    across(10, 'SWAP').map(h => ({ haplotype: h.haplotype, why: 'past' })),
  )
})

test('a stretch most haplotypes walk and one leaves out is a change; one none walk is not', () => {
  const hole: [number, number][] = [
    [WINDOW.start, 9000],
    [11_000, WINDOW.end],
  ]
  const someWalk = groupedForms(
    [
      ...across(20, 'REF'),
      ...across(10, 'DEL', [change(1000, 7000, 0)]),
      ...across(5, 'HOLE', [], hole),
    ],
    WINDOW,
  )
  assert.deepEqual(
    someWalk.leftOut,
    across(5, 'HOLE').map(h => ({ haplotype: h.haplotype, why: 'partly' })),
  )
  const noneWalk = groupedForms(
    [
      ...across(20, 'REF', [], hole),
      ...across(10, 'DEL', [change(1000, 7000, 0)], hole),
    ],
    WINDOW,
  )
  assert.deepEqual(noneWalk.leftOut, [])
})

test("a change's carriers are those whose own walks make it, whichever row or combination holds them", () => {
  const result = groupedForms(
    [
      ...across(200, 'D', [change(1000, 7000, 0)]),
      ...across(150, 'I', [change(12_000, 12_000, 3000)]),
      ...across(100, 'R'),
      ...across(2, 'X', [change(1000, 7000, 0), change(12_000, 12_000, 3000)]),
    ],
    WINDOW,
  )
  assert.deepEqual(result.forms.find(f => f.other)?.members, ['X0#1', 'X1#1'])
  const panel = structuralPanel(result, { exact: true })!
  assert.deepEqual(
    panel.changes.map(c => [c.mark.kind, c.carriers, c.similarCarriers]),
    [
      ['deletion', 202, 202],
      ['insertion', 152, 152],
    ],
  )
})

test("a site state's carriers count for the change it is named by only where their own sides make it", () => {
  const mark = (refStart: number, refEnd: number, altLength: number) => ({
    kind: 'replacement' as const,
    refStart,
    refEnd,
    refLength: refEnd - refStart,
    altLength,
    delta: altLength - (refEnd - refStart),
    site: 0,
    state: 'r+670',
  })
  const named = mark(1000, 2229, 1900)
  const elsewhere = mark(500, 962, 1134)
  const result = walkFormsResult(
    {
      sites: [
        {
          refStart: 0,
          refEnd: 4000,
          edge: false,
          shared: false,
          covered: 3,
          states: [
            {
              key: 'r+670',
              delta: 671,
              marks: [named],
              carriers: ['A#1', 'B#1'],
            },
            { key: '0', delta: 0, marks: [], carriers: ['R#1'] },
          ],
        },
      ],
      informative: [0],
      forms: [
        {
          members: ['A#1'],
          key: 'r+670',
          states: ['r+670'],
          marks: [named],
          net: 671,
        },
        {
          members: ['B#1'],
          key: 'r+670',
          states: ['r+670'],
          marks: [elsewhere],
          net: 671,
        },
        { members: ['R#1'], key: '0', states: ['0'], marks: [], net: 0 },
      ],
      placed: 3,
      unplaced: [],
      pastEdge: [],
      rareCarriers: [],
      minCarriers: 1,
      floorBp: 1000,
    },
    new Map(),
    new Map([
      ['A#1', [change(1000, 2229, 1900)]],
      ['B#1', [change(500, 962, 1134)]],
      ['R#1', []],
    ]),
  )
  const key = (m: typeof named) =>
    placedKey({ ...m, start: m.refStart, end: m.refEnd })
  assert.deepEqual(result.stateCarriers, {
    [key(named)]: ['A#1'],
    [key(elsewhere)]: ['B#1'],
  })
})

test("a change's hover names it in its row's own words", () => {
  const panel = structuralPanel(
    groupedForms(
      [
        ...across(20, 'REF'),
        ...across(9, 'SHORT', [change(1000, 3000, 0)]),
        ...across(3, 'LONG', [change(1000, 3200, 0)]),
      ],
      WINDOW,
    ),
    { exact: true },
  )!
  const row = panel.rows[1]!
  assert.equal(row.label, '2–2.2 kb deletion')
  assert.deepEqual(row.titles, ['2–2.2 kb deletion'])
})
