import assert from 'node:assert'
import { test } from 'node:test'

import {
  exampleShows,
  examplesFor,
  focusFromParams,
  focusToParams,
  furtherExamples,
  showcaseExamples,
} from './geneExamples.ts'

test('focus params: a residue keeps its label through a link', () => {
  const params = new URLSearchParams('gene=HBB')
  focusToParams({ residue: 7, residueLabel: 'E6V (Glu7)' }, params)
  const reread = new URLSearchParams(params.toString())
  assert.deepEqual(focusFromParams(reread), {
    residue: 7,
    residueLabel: 'E6V (Glu7)',
  })
})

test('focus params: an edit rides with its residue, and an unknown one is dropped', () => {
  const params = new URLSearchParams()
  focusToParams({ residue: 213, residueLabel: 'R213*', edit: 'stop' }, params)
  assert.equal(params.get('edit'), 'stop')
  assert.deepEqual(focusFromParams(new URLSearchParams(params)), {
    residue: 213,
    residueLabel: 'R213*',
    edit: 'stop',
  })
  assert.deepEqual(
    focusFromParams(new URLSearchParams('residue=213&edit=delete')),
    { residue: 213 },
  )
  focusToParams({ pfam: 'PF00870' }, params)
  assert.equal(params.get('edit'), null)
})

test('focus params: a bare residue reads back bare, and a new focus clears the label', () => {
  const params = new URLSearchParams('residue=248&label=R248Q')
  focusToParams({ pfam: 'PF00870' }, params)
  assert.equal(params.get('label'), null)
  assert.deepEqual(focusFromParams(new URLSearchParams('residue=248')), {
    residue: 248,
  })
})

test("focus params: a partner reads back under PDBe's name for it, spaces and all", () => {
  for (const focus of [
    { partner: 'IG-heavy chain' },
    { ligand: 'ZN' },
    { interpro: 'IPR020635', start: 712 },
  ]) {
    const params = new URLSearchParams()
    focusToParams(focus, params)
    assert.deepEqual(
      focusFromParams(new URLSearchParams(params.toString())),
      focus,
    )
  }
  assert.equal(focusFromParams(new URLSearchParams('partner=')), undefined)
  assert.equal(
    focusFromParams(new URLSearchParams('interpro=globin&at=3')),
    undefined,
  )
})

test("showcaseExamples: every showcase chip is one of its species' own", () => {
  const showcase = showcaseExamples()
  assert.strictEqual(showcase.length, 8)
  for (const ex of showcase) {
    assert.ok(
      examplesFor(ex.taxId).some(e => e.symbol === ex.symbol && e.focus),
      `${ex.symbol} in ${ex.taxId}`,
    )
  }
})

test("furtherExamples: the species' other chips, and the ones that compare two shapes", () => {
  assert.deepEqual(
    furtherExamples(9606).map(e => [e.symbol, e.tag]),
    [
      ['BRAF', undefined],
      ['ESR1', 'tamoxifen'],
      ['ABL1', 'imatinib'],
      ['SERPINA1', 'sprung trap'],
    ],
  )
  assert.ok(!furtherExamples(83332).some(e => e.symbol === 'rpoB'))
})

test('exampleShows: a chip’s sentence, for its own launch alone', () => {
  const sickle = { residue: 7 }
  assert.match(
    exampleShows(9606, 'HBB', { focus: sickle, structure: '2hbs' }) ?? '',
    /pink/,
  )
  // another entry, another residue, a stop there: another picture
  for (const opens of [
    { focus: sickle },
    { focus: { residue: 8 }, structure: '2hbs' },
    { focus: { residue: 7, edit: 'stop' as const }, structure: '2hbs' },
  ]) {
    assert.equal(exampleShows(9606, 'HBB', opens), undefined)
  }
  // a comparison is its two entries
  assert.equal(exampleShows(9606, 'ESR1', { structure: '1gwr' }), undefined)
  assert.ok(exampleShows(9606, 'ESR1', { structure: '1gwr', compare: '3ert' }))
})
