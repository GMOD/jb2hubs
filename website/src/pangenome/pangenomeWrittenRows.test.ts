import assert from 'node:assert'
import { test } from 'node:test'

import { structuralPanel } from './pangenomePanels.ts'
import { formsOfWalks } from './pangenomeWalkForms.ts'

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

const rowsOf = (haplotypes: HaplotypeDepartures[]) =>
  structuralPanel(formsOfWalks(haplotypes, WINDOW, true), {
    exact: true,
  })!.rows.map(r => [r.label, r.shares, r.titles])

// chr1:146.95 Mb: 2,605 bp replaced by 2,610 and by 2,606 both read "2.61 kb
// replaced by 2.61 kb"; 2,604 bp reads "2.6 kb"
test('a row is the haplotypes whose own changes read alike, each as the page writes it', () => {
  assert.deepEqual(
    rowsOf([
      ...many(100, 'REF'),
      ...many(6, 'LONGER', [change(1000, 3605, 2610)]),
      ...many(5, 'SHORTER', [change(1000, 3605, 2606)]),
      ...many(4, 'ROUNDED', [change(1000, 3604, 2610)]),
    ]),
    [
      ['', 100, []],
      ['2.61 kb replaced by 2.61 kb', 11, ['2.61 kb replaced by 2.61 kb']],
      ['2.6 kb replaced by 2.61 kb', 4, ['2.6 kb replaced by 2.61 kb']],
    ],
  )
})

test('the same words at two places are two changes', () => {
  assert.deepEqual(
    rowsOf([
      ...many(100, 'REF'),
      ...many(6, 'NEAR', [change(1000, 1600, 0)]),
      ...many(5, 'FAR', [change(9000, 9600, 0)]),
    ]).map(([label, shares]) => [label, shares]),
    [
      ['', 100],
      ['600 bp deletion', 6],
      ['600 bp deletion', 5],
    ],
  )
})

// chr2:242.0 Mb: HG03516#2's 504 bp deletion runs past the window's left
// edge, and the graph called it not aligned where its own 1.86 kb insertion
// lies
test('a haplotype is not aligned only at a place its walk does not cover, outside a change at the floor past the edge', () => {
  const insertion = change(5000, 5000, 1800)
  assert.deepEqual(
    rowsOf([
      ...many(100, 'REF'),
      ...many(10, 'DEL', [change(1000, 1600, 0)]),
      ...many(6, 'INS', [insertion]),
      ...many(5, 'EDGE', [change(-300, 200, 0), insertion]),
      ...many(5, 'SHORT', [insertion], [[0, 4000]]),
    ]).map(([label, shares]) => [label, shares]),
    [
      ['', 100],
      ['1.8 kb insertion', 11],
      ['600 bp deletion', 10],
      ['not aligned', 5],
    ],
  )
})
