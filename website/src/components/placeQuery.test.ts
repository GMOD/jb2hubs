import assert from 'node:assert/strict'
import { test } from 'node:test'

import { searchTerms } from '../lib/searchTerms.ts'
import { parsePlaceQuery, placeTarget } from './placeQuery.ts'
import { searchGenomes } from './searchScoring.ts'

import type { IndexEntry } from '../lib/searchIndex.ts'

const region = (genome: string, loc: string) => ({
  kind: 'region',
  genome,
  loc,
})

test('a region is read however it is written, on either side of its genome', () => {
  const brca1 = region('hg38', 'chr17:43044295-43125483')
  for (const text of [
    'hg38 chr17:43,044,295-43,125,483',
    'hg38 chr17:43044295..43125483',
    'hg38 chr17: 43,044,295 - 43,125,483',
    'hg38:chr17:43044295-43125483',
    'chr17:43044295-43125483 hg38',
    'chr17:43044295-43125483 in hg38',
    'hg38 chr17 43044295 43125483',
    '  hg38\tchr17\t43044295\t43125483 ',
  ]) {
    assert.deepEqual(parsePlaceQuery(text), brca1, text)
  }
})

test('a region may name its sequence by accession or bare number', () => {
  assert.deepEqual(
    parsePlaceQuery('human NC_000017.11:43044295-43125483'),
    region('human', 'NC_000017.11:43044295-43125483'),
  )
  assert.deepEqual(
    parsePlaceQuery('house mouse 11:69471173-69482698'),
    region('house mouse', '11:69471173-69482698'),
  )
  assert.deepEqual(
    parsePlaceQuery('hg19 chr7:117120017'),
    region('hg19', 'chr7:117120017'),
  )
})

test('a region with no genome says so', () => {
  assert.deepEqual(
    parsePlaceQuery('chr17:43044295-43125483'),
    region('', 'chr17:43044295-43125483'),
  )
})

test('a UCSC link is its genome and position', () => {
  assert.deepEqual(
    parsePlaceQuery(
      'https://genome.ucsc.edu/cgi-bin/hgTracks?db=hg38&lastVirtModeType=default&position=chr7%3A155799529%2D155812871&hgsid=1_x',
    ),
    region('hg38', 'chr7:155799529-155812871'),
  )
  assert.deepEqual(
    parsePlaceQuery(
      'genome-euro.ucsc.edu/cgi-bin/hgTracks?db=hub_3671779_GCF_016699485.2&position=chr1:1-1000',
    ),
    region('GCF_016699485.2', 'chr1:1-1000'),
  )
  assert.deepEqual(
    parsePlaceQuery(
      'https://genome.ucsc.edu/cgi-bin/hgTracks?db=mm39&position=Trp53',
    ),
    { kind: 'gene', readings: [{ genome: 'mm39', symbol: 'Trp53' }] },
  )
})

test('a link with an accession and no place is that genome', () => {
  for (const text of [
    'https://genome.ucsc.edu/h/GCF_002263795.3',
    'https://www.ncbi.nlm.nih.gov/datasets/genome/GCF_002263795.3/',
  ]) {
    assert.deepEqual(parsePlaceQuery(text), {
      kind: 'genome',
      genome: 'GCF_002263795.3',
    })
  }
  assert.equal(parsePlaceQuery('https://example.com/page'), undefined)
})

test('a gene may be at either end, in the case it was typed', () => {
  assert.deepEqual(parsePlaceQuery('human BRCA1'), {
    kind: 'gene',
    readings: [
      { genome: 'human', symbol: 'BRCA1' },
      { genome: 'BRCA1', symbol: 'human' },
    ],
  })
  assert.deepEqual(parsePlaceQuery('Trp53 in house mouse'), {
    kind: 'gene',
    readings: [
      { genome: 'Trp53 house', symbol: 'mouse' },
      { genome: 'house mouse', symbol: 'Trp53' },
    ],
  })
})

test('one word, an accession or a taxon id is no place', () => {
  for (const text of [
    '',
    'BRCA1',
    'GCF_000001405.40',
    '9606',
    'taxid:9606',
    'taxid 9606',
  ]) {
    const place = parsePlaceQuery(text)
    assert.ok(
      place === undefined ||
        (place.kind === 'gene' &&
          place.readings.every(r => r.symbol === 'taxid')),
      `${text} read as ${JSON.stringify(place)}`,
    )
  }
})

const row = (
  accession: string,
  commonName: string,
  scientificName: string,
  taxonId: number,
  source = 'ucsc',
  accessions = '',
): IndexEntry => [
  accession,
  commonName,
  scientificName,
  `${accession}-name`,
  '',
  source,
  taxonId,
  0,
  2020,
  0,
  '',
  [],
  accessions,
  [],
]

const index = [
  row('hg38', 'Human', 'Homo sapiens', 9606, 'ucsc', 'GCF_000001405.40'),
  row('hg19', 'Human', 'Homo sapiens', 9606),
  row('GCF_000001405.40', 'human (p14)', 'Homo sapiens', 9606, 'uncategorized'),
  row('mm39', 'Mouse', 'Mus musculus', 10090),
  row('GCF_002826025.1', 'human gemycircularvirus', 'virus', 1, 'viral'),
  row('GCF_000000002.1', 'human herpesvirus', 'virus', 2, 'viral'),
]
const found = (text: string) =>
  searchGenomes(index, searchTerms(text)).entries.length > 0
const target = (text: string) => {
  const t = placeTarget(index, parsePlaceQuery(text), found(text))
  return (
    t && [t.kind === 'gene' ? t.symbol : t.loc, ...t.genomes.map(g => g[0])]
  )
}

test('a place is looked for in every build the words name, each assembly once', () => {
  assert.deepEqual(target('human BRCA1'), ['BRCA1', 'hg38', 'hg19'])
  assert.deepEqual(target('BRCA1 in human'), ['BRCA1', 'hg38', 'hg19'])
  assert.deepEqual(target('hg19 BRCA1'), ['BRCA1', 'hg19'])
  assert.deepEqual(target('mouse chr1:5-9'), ['chr1:5-9', 'mm39'])
  assert.deepEqual(target('chr1:5-9'), ['chr1:5-9'])
})

test('a search with results is a place only where a name and a symbol are left', () => {
  assert.ok(found('human myc'))
  assert.deepEqual(target('human myc'), ['myc', 'hg38', 'hg19'])
  assert.ok(found('human herpesvirus'))
  assert.equal(target('human herpesvirus'), undefined)
  assert.equal(target('mus musculus'), undefined)
  assert.equal(target('human'), undefined)
})

test('a genome nothing is named after has no place', () => {
  assert.equal(target('unicorn BRCA1'), undefined)
})

test('a dbSNP id alone is a place in human', () => {
  assert.deepEqual(target('rs334'), ['rs334', 'hg38', 'hg19'])
  assert.deepEqual(target('hg19 rs334'), ['rs334', 'hg19'])
})

test('a gene target says whether the other words name a genome whole', () => {
  const named = (text: string) => {
    const t = placeTarget(index, parsePlaceQuery(text), false)
    return t?.kind === 'gene' ? t.named : undefined
  }
  assert.equal(named('human titin'), true)
  assert.equal(named('musculus cobra'), false)
})
