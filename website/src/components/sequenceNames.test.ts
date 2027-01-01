import assert from 'node:assert'
import { test } from 'node:test'

import {
  mayAdjoin,
  scaffoldPlacement,
  searchPlace,
  sequenceLabel,
  ucscSequenceName,
} from './sequenceNames.ts'

const chr17 = { chromosome: '17', refName: 'NC_000017.11' }
const unplaced = {
  chromosome: 'Unplaced Scaffold',
  refName: 'NW_003613643.1',
}

test('a sequence is named as UCSC names it, or by its accession', () => {
  const name = (chromosome: string, refName = 'NC_1.1') =>
    ucscSequenceName({ chromosome, refName })
  assert.deepEqual(
    ['17', '2L', 'X', 'LG12', 'VIII', 'XIII', 'MT'].map(c => name(c)),
    ['chr17', 'chr2L', 'chrX', 'chrLG12', 'chrVIII', 'chrXIII', 'chrM'],
  )
  assert.equal(ucscSequenceName(unplaced), 'NW_003613643.1')
  assert.equal(name('27 Unlocalized Scaffold', 'NW_2.1'), 'NW_2.1')
  assert.equal(name('Un', 'NW_3.1'), 'NW_3.1')
  assert.equal(name('NW_4.1', 'NW_4.1'), 'NW_4.1')
})

test('an unplaced scaffold is searched by accession alone', () => {
  assert.equal(searchPlace(unplaced), 'NW_003613643.1[All+Fields]')
  assert.equal(
    searchPlace({ chromosome: '27 Unlocalized Scaffold', refName: 'NW_2.1' }),
    'NW_2.1[All+Fields]',
  )
  assert.equal(
    searchPlace(chr17),
    '(17[chromosome]+OR+NC_000017.11[All+Fields])',
  )
})

test('a scaffold or an unnamed sequence is labelled by its accession', () => {
  assert.equal(sequenceLabel('17', 'NC_000017.11'), '17')
  assert.equal(
    sequenceLabel('Unplaced Scaffold', 'NW_026942049.1'),
    'NW_026942049.1',
  )
  assert.equal(sequenceLabel('25 Unlocalized Scaffold', 'NW_1.1'), 'NW_1.1')
  assert.equal(sequenceLabel(undefined, 'NW_2.1'), 'NW_2.1')
})

test('a scaffold may lie beside a row unless both are on known, different chromosomes', () => {
  const unnamed = { refName: 'NW_028112884.1', chromosome: 'NW_028112884.1' }
  const piece5 = { refName: 'NW_1.1', chromosome: '5 Unlocalized Scaffold' }
  const piece27 = { refName: 'NW_2.1', chromosome: '27 Unlocalized Scaffold' }
  const chr5 = { refName: 'NC_5.1', chromosome: '5' }
  const chr27 = { refName: 'NC_27.1', chromosome: '27' }
  const arm = { refName: 'NT_033777.3', chromosome: '3R' }
  assert.equal(scaffoldPlacement(arm).loose, false)
  assert.equal(scaffoldPlacement(unnamed).loose, true)
  assert.equal(scaffoldPlacement(piece5).chromosome, '5')
  assert.equal(mayAdjoin(unplaced, chr5), true)
  assert.equal(mayAdjoin(chr5, unnamed), true)
  assert.equal(mayAdjoin(piece5, chr5), true)
  assert.equal(mayAdjoin(piece5, piece27), false)
  assert.equal(mayAdjoin(piece5, chr27), false)
  assert.equal(mayAdjoin(chr5, chr27), false)
  assert.equal(mayAdjoin(arm, chr5), false)
})
