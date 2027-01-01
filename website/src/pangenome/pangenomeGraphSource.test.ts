import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  BOVINE_DATASET,
  HPRC_DATASET,
  MOUSE_DATASET,
  PANGENOME_DATASETS,
} from './pangenomeDataset.ts'
import {
  graphSourceOf,
  inRowNames,
  inWalkNames,
} from './pangenomeGraphSource.ts'

import type { Drawn, GraphRequest } from './pangenomeGraphLayout.ts'

test('every dataset has a graph source, and one beside a sidecar names its haplotypes', () => {
  for (const d of PANGENOME_DATASETS) {
    const source = graphSourceOf(d)
    assert.ok(source, d.id)
    assert.ok(source.eventsUrl.startsWith(`${source.walksUrl}.`), d.id)
    assert.equal(source.haplotype === '', d.walksUrl !== undefined, d.id)
  }
})

test("a request goes out in the walks' names and its drawing comes back in the rows'", () => {
  const source = graphSourceOf(MOUSE_DATASET)!
  const request = {
    haplotype: 'AKR_J',
    haplotypes: ['AKR_J', 'A_J'],
    placed: ['AKR_J'],
    expand: ['A_J'],
    lit: [{ haplotype: 'AKR_J', members: ['AKR_J', 'A_J'], inverted: false }],
  } as unknown as GraphRequest
  const asked = inWalkNames(source, request)
  assert.deepEqual(asked.haplotypes, ['AKR_J#1', 'A_J#1'])
  assert.equal(asked.haplotype, 'AKR_J#1')
  assert.deepEqual(asked.lit[0]!.members, ['AKR_J#1', 'A_J#1'])
  const drawn = inRowNames(source, {
    held: asked.haplotypes,
    abridged: [{ haplotype: 'A_J#1' }],
    lit: [{ haplotype: 'AKR_J#1', swatch: 'red', haplotypes: asked.placed }],
  } as unknown as Drawn)
  assert.deepEqual(drawn.held, request.haplotypes)
  assert.equal(drawn.lit[0]!.haplotype, 'AKR_J')
  assert.deepEqual(drawn.lit[0]!.haplotypes, ['AKR_J'])
  assert.equal(
    inWalkNames(graphSourceOf(BOVINE_DATASET)!, request).haplotype,
    'AKR_J#0',
  )
  // where the rows are the walks', nothing is renamed
  assert.equal(inWalkNames(graphSourceOf(HPRC_DATASET)!, request), request)
})
