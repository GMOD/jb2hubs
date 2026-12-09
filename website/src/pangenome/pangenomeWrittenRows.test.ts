import assert from 'node:assert'
import { test } from 'node:test'

import { structuralPanel } from './pangenomePanels.ts'
import { formsOfWalks } from './pangenomeWalkForms.ts'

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

const rowsOf = (
  haplotypes: HaplotypeDepartures[],
  figures: 2 | 3,
  alleles: KnownAllele[] = [],
) =>
  structuralPanel(formsOfWalks(haplotypes, WINDOW, figures), {
    exact: true,
    alleles,
  })!.rows.map(r => [r.label, r.shares, r.titles])

// chr1:146.95 Mb: 2,605 bp replaced by 2,610 and by 2,606 both read "2.61 kb
// replaced by 2.61 kb"; 2,604 bp reads "2.6 kb"
const twoSixes = [
  ...many(100, 'REF'),
  ...many(6, 'LONGER', [change(1000, 3605, 2610)]),
  ...many(5, 'SHORTER', [change(1000, 3605, 2606)]),
  ...many(4, 'ROUNDED', [change(1000, 3604, 2610)]),
]

test('to three figures, a row is the haplotypes whose own changes read alike', () => {
  assert.deepEqual(rowsOf(twoSixes, 3), [
    ['', 100, []],
    ['2.61 kb replaced by 2.61 kb', 11, ['2.61 kb replaced by 2.61 kb']],
    ['2.6 kb replaced by 2.61 kb', 4, ['2.6 kb replaced by 2.61 kb']],
  ])
})

test('to two figures they read alike, and the hover states their own sizes', () => {
  assert.deepEqual(rowsOf(twoSixes, 2), [
    ['', 100, []],
    ['2.6 kb replaced by 2.6 kb', 15, ['2.6–2.61 kb replaced by 2.61 kb']],
  ])
})

test('the same words at two places are two changes', () => {
  assert.deepEqual(
    rowsOf(
      [
        ...many(100, 'REF'),
        ...many(6, 'NEAR', [change(1000, 1600, 0)]),
        ...many(5, 'FAR', [change(9000, 9600, 0)]),
      ],
      2,
    ).map(([label, shares]) => [label, shares]),
    [
      ['', 100],
      ['600 bp deletion', 6],
      ['600 bp deletion', 5],
    ],
  )
})

// chr7:73.08 Mb: 377 haplotypes whose 28 kb deletion runs past the window's
// left edge read "not aligned" though their walks cover the window
test('a change running past the window is one, and not aligned is only where a walk does not reach', () => {
  const insertion = change(5000, 5000, 1800)
  assert.deepEqual(
    rowsOf(
      [
        ...many(100, 'REF'),
        ...many(10, 'DEL', [change(1000, 1600, 0)]),
        ...many(6, 'INS', [insertion]),
        ...many(5, 'EDGE', [change(-300, 200, 0), insertion]),
        ...many(5, 'SHORT', [insertion], [[0, 4000]]),
      ],
      2,
    ).map(([label, shares]) => [label, shares]),
    [
      ['', 100],
      ['600 bp deletion', 10],
      ['1.8 kb insertion', 6],
      ['1.8 kb insertion, change running past this window', 5],
      ['not aligned', 5],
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

test("a row is named by a cited allele where each haplotype's own change is it", () => {
  assert.deepEqual(
    rowsOf(
      [
        ...many(100, 'REF'),
        ...many(6, 'GENE', [change(5000, 5000, 54_200)]),
        ...many(5, 'LONGER', [change(5000, 5000, 54_300)]),
        ...many(4, 'OTHER', [change(5000, 5000, 40_000)]),
      ],
      2,
      [GENE],
    ),
    [
      ['', 100, []],
      ['the gene', 11, ['the gene (54.2–54.3 kb insertion)']],
      ['40 kb insertion', 4, ['40 kb insertion']],
    ],
  )
})
