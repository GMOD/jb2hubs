import assert from 'node:assert'
import { test } from 'node:test'

import {
  ARABIDOPSIS_DATASET,
  BOVINE_DATASET,
  FLY_DATASET,
  RICE_DATASET,
  HPRC_DATASET,
  MOUSE_DATASET,
  PANGENOME_DATASETS,
} from './pangenomeDataset.ts'
import { pangenomeExamples } from './pangenomeExamples.ts'
import { parseRegion } from './pangenomeRegion.ts'
import { MAX_DETAIL_WINDOW_BP } from './pangenomeWindow.ts'

test('a locus is an example under its own name, on its launch window', () => {
  const examples = pangenomeExamples(HPRC_DATASET)
  assert.deepEqual(
    HPRC_DATASET.loci.filter(l => l.unlisted).map(l => l.id),
    [
      'mhc-hla',
      'amy1',
      'lpa',
      'smn',
      'kir',
      'mns',
      'nphp1',
      'flna',
      'srgap2',
      'defb',
    ],
  )
  assert.equal(examples.length, 12)
  assert.ok(!examples.some(e => e.id === 'smn'))
  assert.deepEqual(
    examples.find(e => e.id === 'c4'),
    {
      id: 'c4',
      label: 'C4A / C4B',
      names: ['C4A', 'C4B'],
      description: 'Complement component 4',
      region: 'chr6:31,980,001-32,050,000',
    },
  )
  assert.deepEqual(pangenomeExamples(ARABIDOPSIS_DATASET).at(-1), {
    id: 'knob',
    label: 'Chr4 knob',
    names: ['knob'],
    description: 'Chromosome 4 knob inversion',
    region: 'Chr4:1,558,001-2,839,000',
  })
})

test('a bare visit opens a clear map, not the noisiest', () => {
  assert.deepEqual(
    Object.fromEntries(
      PANGENOME_DATASETS.map(d => [d.id, pangenomeExamples(d)[0]?.id]),
    ),
    {
      hprc: 'cfhr',
      mouse: 'dilute',
      bovine: 'polled',
      arabidopsis: 'flc',
      fly: 'garnet',
      rice: 'sd1',
      tomato: 'csr',
      dog: 'fgf4-cfa18',
    },
  )
})

// FLNA / EMD is off the example list and keeps its allele for a typed window
test('every known allele sits whole inside a locus', () => {
  for (const d of PANGENOME_DATASETS) {
    for (const a of d.knownAlleles) {
      assert.ok(
        d.loci.some(
          l => l.chrom === a.chrom && l.start <= a.start && a.end <= l.end,
        ),
        `${d.id}: ${a.id}`,
      )
    }
  }
})

test('every dataset names its examples once each', () => {
  for (const d of PANGENOME_DATASETS) {
    const examples = pangenomeExamples(d)
    assert.ok(examples.length > 0, `${d.id} has examples`)
    for (const key of ['id', 'label', 'region'] as const) {
      const values = examples.map(e => e[key])
      assert.equal(
        new Set(values).size,
        values.length,
        `${d.id}: ${values.join(',')}`,
      )
    }
    for (const e of examples) {
      assert.ok(e.description, `${d.id}/${e.id} has a description`)
    }
  }
})

test('every example asks for a region the box reads back, inside the graph', () => {
  for (const d of PANGENOME_DATASETS) {
    for (const e of pangenomeExamples(d)) {
      const region = parseRegion(e.region)
      assert.ok(region, `${d.id}: ${e.region}`)
      const sequence = d.graphBrowser.chromosomes.find(
        c => c.name === region.chrom,
      )
      assert.ok(sequence, `${d.id}/${e.id}: ${region.chrom} is in the graph`)
      assert.ok(region.end <= sequence.length, `${d.id}/${e.id} is on it`)
    }
  }
})

// Each of these shows one structure wider than 150 kb, so its window is that
// structure and opens from the coarse tier.
const WIDE_ON_PURPOSE: Record<string, string[]> = {
  bovine: ['defb'],
  arabidopsis: ['knob'],
}

test('a non-human example is drawn at segment level, but for the listed ones', () => {
  for (const d of [
    MOUSE_DATASET,
    BOVINE_DATASET,
    ARABIDOPSIS_DATASET,
    FLY_DATASET,
    RICE_DATASET,
  ]) {
    assert.deepEqual(
      d.loci.filter(l => l.end - l.start > MAX_DETAIL_WINDOW_BP).map(l => l.id),
      WIDE_ON_PURPOSE[d.id] ?? [],
      d.id,
    )
  }
})
