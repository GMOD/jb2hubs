import assert from 'node:assert'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  DepartureReadError,
  RegionTooLargeError,
  WalkFile,
} from '@gmod/gfa-tabix'

import { structuralPanel } from './pangenomePanels.ts'
import {
  WalkFormsTooLarge,
  formsOfWalks,
  walkFileForms,
  walkFormsError,
} from './pangenomeWalkForms.ts'

import type { KnownAllele } from './pangenomeKnownAlleles.ts'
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
) =>
  structuralPanel(formsOfWalks(haplotypes, WINDOW), {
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

// chr1:146.95 Mb: 2,605 bp replaced by 2,610, by 2,606 and 2,604 by 2,610
test('a row is the haplotypes whose own changes read alike to two figures, and its hover states their own sizes', () => {
  assert.deepEqual(
    rowsOf([
      ...many(100, 'REF'),
      ...many(6, 'LONGER', [change(1000, 3605, 2610)]),
      ...many(5, 'SHORTER', [change(1000, 3605, 2606)]),
      ...many(4, 'ROUNDED', [change(1000, 3604, 2610)]),
    ]),
    [
      ['', 100, []],
      ['2.6 kb replaced by 2.6 kb', 15, ['2.6–2.61 kb replaced by 2.61 kb']],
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
      ['600 bp deletion at 0.001 Mb', 6],
      ['600 bp deletion at 0.009 Mb', 5],
    ],
  )
})

// chr7:73.08 Mb: 377 haplotypes whose 28 kb deletion runs past the window's
// left edge read "not aligned" though their walks cover the window
test('a change running past the window is one, and not aligned is only where a walk does not reach', () => {
  const insertion = change(5000, 5000, 1800)
  assert.deepEqual(
    named([
      ...many(100, 'REF'),
      ...many(10, 'DEL', [change(1000, 1600, 0)]),
      ...many(6, 'INS', [insertion]),
      ...many(5, 'EDGE', [change(-300, 200, 0), insertion]),
      ...many(5, 'SHORT', [insertion], [[0, 4000]]),
    ]),
    [
      ['', 100],
      ['600 bp deletion', 10],
      ['1.8 kb insertion', 6],
      ['1.8 kb insertion, change running past this window', 5],
      ['not aligned', 5],
    ],
  )
})

test('changes running past either edge of the window are told apart by the edge', () => {
  assert.deepEqual(
    named([
      ...many(100, 'REF'),
      ...many(6, 'START', [change(-300, 200, 0)]),
      ...many(5, 'END', [change(19_800, 20_300, 0)]),
    ]),
    [
      ['', 100],
      ["change running past the window's start", 6],
      ["change running past the window's end", 5],
    ],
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
      ['the gene', 11, ['the gene (54.2–55.3 kb insertion)']],
      ['40 kb insertion', 4, ['40 kb insertion']],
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
      ['54 kb insertion', 7],
    ],
  )
})

test('rows whose names would still repeat are drawn in no row', () => {
  assert.deepEqual(
    named([
      ...many(100, 'REF'),
      ...many(7, 'OTHER', [change(9000, 9600, 0)]),
      ...many(6, 'A', [change(1100, 1200, 0)]),
      ...many(5, 'B', [change(1300, 1400, 0)]),
    ]),
    [
      ['', 100],
      ['600 bp deletion', 7],
    ],
  )
})

// chr5:117.45 Mb: HG04115#2 alone deletes 2,877 bp
test('a window whose rows draw no change is no map, and the one set apart is named with its change', () => {
  const result = formsOfWalks(
    [...many(461, 'REF'), ...many(1, 'ODD', [change(5000, 7877, 0)])],
    WINDOW,
  )
  assert.equal(structuralPanel(result), undefined)
  assert.deepEqual(result.otherLeftOut, [
    {
      haplotype: 'ODD0#1',
      why: 'inside',
      change: { refLength: 2877, altLength: 0 },
    },
  ])
  assert.equal(result.nonReferenceMajority, 0)
})

test('one in no row whose changes each gain or lose under the floor is set apart as too few share them, not for a change of the floor', () => {
  const result = formsOfWalks(
    [...many(461, 'REF'), ...many(1, 'SWAP', [change(5000, 7000, 2010)])],
    { start: 0, end: 100_000 },
  )
  assert.equal(result.floorBp, 1000)
  assert.deepEqual(result.otherLeftOut, [])
  assert.deepEqual(result.rareCarriers, ['SWAP0#1'])
})

test('a stretch most haplotypes walk and one leaves out sets it apart; one none walk does not', () => {
  const hole: [number, number][] = [
    [WINDOW.start, 9000],
    [11_000, WINDOW.end],
  ]
  assert.deepEqual(
    formsOfWalks(
      [
        ...many(20, 'REF'),
        ...many(10, 'DEL', [change(1000, 7000, 0)]),
        ...many(5, 'HOLE', [], hole),
      ],
      WINDOW,
    ).leftOut,
    many(5, 'HOLE').map(h => ({ haplotype: h.haplotype, why: 'partly' })),
  )
  assert.deepEqual(
    formsOfWalks(
      [
        ...many(20, 'REF', [], hole),
        ...many(10, 'DEL', [change(1000, 7000, 0)], hole),
      ],
      WINDOW,
    ).leftOut,
    [],
  )
})
