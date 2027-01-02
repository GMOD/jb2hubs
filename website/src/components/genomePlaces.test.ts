import assert from 'node:assert/strict'
import { test } from 'node:test'

import { findGene, findVariant } from './genomePlaces.ts'

// Records as the hosted indexes hold them (hg19, hg38, dm6; 2026-12-25)
const record = (loc: string, trackId: string, ...names: string[]) =>
  `["${encodeURIComponent(loc)}"|"${trackId}"|${names
    .map(name => `"${encodeURIComponent(name)}"`)
    .join('|')}]`

const searchOf =
  (...records: string[]) =>
  (term: string) =>
    Promise.resolve(records.map(r => [term, r] as const))

test('a gene is placed on a main sequence, by the track the genome opens', async () => {
  const hit = await findGene(
    searchOf(
      record('NT_113891.2:1421998..1425413', 'hg19-ncbiRefSeqGff', 'HLA-A'),
      record('chr6_apd_hap1:1..900', 'hg19-ncbiRefSeq', 'HLA-A'),
      record('NC_000006.11:29910309..29913647', 'hg19-ncbiRefSeqGff', 'HLA-A'),
      record('chr6:29910309..29913647', 'hg19-ncbiRefSeq', 'HLA-A'),
    ),
    'HLA-A',
    ['hg19-ncbiRefSeq'],
  )
  assert.deepEqual(hit, {
    name: 'HLA-A',
    loc: 'chr6:29909309-29914647',
    trackId: 'hg19-ncbiRefSeq',
  })
})

test('a symbol as typed goes before one in another case, and both before a synonym', async () => {
  const search = searchOf(
    record('chr3R:8344400..8347465', 'dm6-ncbiRefSeq', 'DppIII', 'DPP'),
    record('chr2L:2428372..2459823', 'dm6-ncbiRefSeq', 'dpp', 'blk', 'DPP'),
  )
  assert.equal((await findGene(search, 'dpp', []))?.name, 'dpp')
  assert.equal((await findGene(search, 'Dpp', []))?.name, 'dpp')
  assert.equal((await findGene(search, 'blk', []))?.name, 'dpp')
})

test('a record that only starts with the word is not the gene', async () => {
  const search = searchOf(
    record('chr17:43168070..43169954', 'hg38-ncbiRefSeq', 'BRCA1P1', 'LBRCA1'),
    record(
      'chr17:43044295..43125364',
      'hg38-ncbiRefSeq',
      'NM_007294.4',
      'brca',
    ),
  )
  assert.equal(await findGene(search, 'BRCA', []), undefined)
  assert.equal(await findGene(search, 'BRCA1', []), undefined)
})

test('an id is found with its version or without', async () => {
  const search = searchOf(
    record(
      'chr17:43044292..43170245',
      'hg38-gencodeComp',
      'ENSG00000012048.28',
    ),
    record('chr17:43044295..43125364', 'hg38-ncbiRefSeq', 'NM_007294.4'),
    record('chr1:1..9', 'hg38-ncbiRefSeq', 'NM_0072941.1'),
  )
  for (const [id, name] of [
    ['ensg00000012048', 'ENSG00000012048'],
    ['ENSG00000012048.28', 'ENSG00000012048.28'],
    ['NM_007294', 'NM_007294'],
  ] as const) {
    assert.equal((await findGene(search, id, []))?.name, name)
  }
  assert.equal(await findGene(search, 'ENSG00000012048.27', []), undefined)
})

test('a gene at the start of its sequence opens from base 1', async () => {
  const hit = await findGene(
    searchOf(record('chrM:100..400', 'x', 'ND1')),
    'ND1',
    [],
  )
  assert.equal(hit?.loc, 'chrM:1-1400')
})

test("a dbSNP id is placed on the two builds NCBI gives, at the variant's own base", async () => {
  const original = globalThis.fetch
  const snp = {
    chrpos: '11:5227002',
    chrpos_prev_assm: '11:5248232',
    genes: [{ name: 'HBB' }],
    global_mafs: [
      { study: 'ExAC', freq: 'A=0.004384/532' },
      { study: '1000Genomes', freq: 'A=0.027356/137' },
    ],
  }
  const rare = { ...snp, global_mafs: [{ study: 'ExAC', freq: 'T=0.00002/2' }] }
  globalThis.fetch = () =>
    Promise.resolve(Response.json({ result: { 334: snp, 335: rare } }))
  try {
    assert.deepEqual(await findVariant('rs334', 'hg38'), {
      name: 'HBB',
      loc: 'chr11:5226952-5227052',
      trackId: 'hg38-dbSnp155Common',
      highlight: 'chr11:5227002-5227002',
    })
    const hg19 = await findVariant('rs334', 'hg19')
    assert.equal(hg19?.highlight, 'chr11:5248232-5248232')
    assert.equal((await findVariant('rs335', 'hg38'))?.trackId, 'hg38-dbSnp155')
    assert.equal(await findVariant('rs334', 'mm39'), undefined)
  } finally {
    globalThis.fetch = original
  }
})
