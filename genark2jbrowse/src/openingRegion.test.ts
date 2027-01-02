import assert from 'node:assert/strict'
import { test } from 'node:test'

import { geneSpans, parseRegion, regionOfNearestGene } from './openingRegion.ts'

const region = { refName: 'NC_1.1', start: 100_000, end: 110_000 }
const gene = (start: number, end: number, coding = true) => ({
  start,
  end,
  coding,
})

test('a default that touches a gene is kept', () => {
  assert.equal(
    regionOfNearestGene(region, [gene(109_999, 120_000), gene(1, 50)]),
    undefined,
  )
})

test('a default with no gene near it is kept', () => {
  assert.equal(regionOfNearestGene(region, []), undefined)
})

test('the nearest gene is shown at no less than the default width', () => {
  assert.equal(
    regionOfNearestGene(region, [gene(150_000, 152_000), gene(90_000, 92_000)]),
    'NC_1.1:86000-96000',
  )
})

test('a wide gene has a tenth of itself either side', () => {
  assert.equal(
    regionOfNearestGene(region, [gene(200_000, 250_000)]),
    'NC_1.1:195000-255000',
  )
})

test('a coding gene goes before a nearer one that is not, and a short before a long', () => {
  assert.equal(
    regionOfNearestGene(region, [
      gene(111_000, 112_000, false),
      gene(112_000, 900_000),
      gene(950_000, 960_000),
    ]),
    'NC_1.1:949000-961000',
  )
})

test('a window never starts before its sequence', () => {
  assert.equal(regionOfNearestGene(region, [gene(200, 1_200)]), 'NC_1.1:1-5700')
})

test('genes are read off a GFF, with or without a biotype', () => {
  const line = (type: string, attributes: string) =>
    ['NC_1.1', 'RefSeq', type, '5', '9', '.', '+', '.', attributes].join('\t')
  assert.deepEqual(
    geneSpans(
      [
        line('gene', 'ID=a;gene_biotype=protein_coding;x=1'),
        line('mRNA', 'ID=b'),
        line('pseudogene', 'ID=c;gene_biotype=pseudogene'),
        '',
      ].join('\n'),
    ),
    [gene(5, 9), gene(5, 9, false)],
  )
})

test('a region is read with or without separators', () => {
  assert.deepEqual(parseRegion('NC_1.1:1,000-2,000'), {
    refName: 'NC_1.1',
    start: 1000,
    end: 2000,
  })
  assert.equal(parseRegion('chr1'), undefined)
})
