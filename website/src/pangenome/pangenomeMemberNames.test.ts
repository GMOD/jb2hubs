import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  BOVINE_DATASET,
  DOG_DATASET,
  FLY_DATASET,
  HPRC_DATASET,
  MOUSE_DATASET,
  PANGENOME_DATASETS,
} from './pangenomeDataset.ts'
import { rowMembers } from './pangenomeMemberNames.ts'

test('a row is called by its animals, each name once, and a long row by its first two', () => {
  assert.equal(
    rowMembers(DOG_DATASET, ['MixedBreed_N25-0066#1', 'Whippet_Lino#1']),
    'Mixed breed, Whippet',
  )
  assert.equal(rowMembers(DOG_DATASET, ['Cairn_CA611#1']), 'Cairn terrier')
  // three Labradors and both haplotypes of one are one name
  assert.equal(
    rowMembers(DOG_DATASET, [
      'Alfie#1',
      'Alfie#2',
      'Labrador_ROS1#1',
      'Basenji_China#1',
      'Husky_Sorin#1',
    ]),
    'Labrador, Basenji and 1 more',
  )
  assert.equal(
    rowMembers(MOUSE_DATASET, ['C57BL_6J_T2T', 'A_J']),
    'C57BL/6J T2T, A/J',
  )
  assert.equal(
    rowMembers(FLY_DATASET, ['A4_HiFi#1', 'BDSC_1349#1']),
    'A4, BDSC 1349',
  )
  assert.equal(rowMembers(BOVINE_DATASET, ['ANG']), 'Angus')
})

test('the names reach the page, which gets its dataset as data', () => {
  for (const d of PANGENOME_DATASETS) {
    const { memberNames } = d
    assert.deepEqual(
      JSON.parse(JSON.stringify({ memberNames })),
      memberNames === undefined ? {} : { memberNames },
      d.id,
    )
  }
})

test('human rows keep their group, and every other dataset names its rows', () => {
  assert.equal(rowMembers(HPRC_DATASET, ['HG00097#1']), undefined)
  for (const d of PANGENOME_DATASETS.filter(x => x.id !== 'hprc')) {
    assert.ok(rowMembers(d, ['X#1']), d.id)
  }
})
