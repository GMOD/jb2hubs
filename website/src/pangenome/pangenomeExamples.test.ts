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
  TOMATO_DATASET,
} from './pangenomeDataset.ts'
import { pangenomeExamples, unlistedExamples } from './pangenomeExamples.ts'
import { parseRegion } from './pangenomeRegion.ts'
import { MAX_DETAIL_WINDOW_BP } from './pangenomeWindow.ts'

import type { PangenomeDataset } from './pangenomeDataset.ts'

test('a locus is an example under its own name, on its launch window', () => {
  const examples = pangenomeExamples(HPRC_DATASET)
  assert.deepEqual(
    HPRC_DATASET.loci.filter(l => l.unlisted).map(l => l.id),
    [
      'mhc-hla',
      'amy1',
      'lpa',
      'kir',
      'fcgr',
      'mns',
      'nphp1',
      'gstm1',
      'flna',
      'srgap2',
      'defb',
    ],
  )
  assert.equal(examples.length, 11)
  assert.deepEqual(
    examples.find(e => e.id === 'pga'),
    {
      id: 'pga',
      label: 'PGA3/4/5',
      names: ['PGA', 'PGA3', 'PGA4', 'PGA5'],
      description: 'Stomach enzyme genes, one to seven on a chromosome',
      region: 'chr11:61,195,001-61,258,000',
    },
  )
  assert.deepEqual(unlistedExamples(ARABIDOPSIS_DATASET).at(-1), {
    id: 'knob',
    label: 'Chr4 knob',
    names: ['knob'],
    description: 'Chromosome 4 knob inversion',
    region: 'Chr4:1,558,001-2,839,000',
  })
})

test('mouse, cattle and tomato suggest only the examples that show something', () => {
  const labels = (d: PangenomeDataset) => pangenomeExamples(d).map(e => e.label)
  assert.deepEqual(labels(MOUSE_DATASET), [
    'Myo5a',
    'Nnt',
    'Agouti (a)',
    'Pde6b (rd1)',
  ])
  assert.deepEqual(labels(BOVINE_DATASET), ['ASIP', 'POLLED', 'KIT'])
  assert.deepEqual(labels(TOMATO_DATASET), ['CSR / FW11.3'])
})

test('a bare visit opens a clear map, not the noisiest', () => {
  assert.deepEqual(
    Object.fromEntries(
      PANGENOME_DATASETS.map(d => [d.id, pangenomeExamples(d)[0]?.id]),
    ),
    {
      hprc: 'cfhr',
      mouse: 'dilute',
      bovine: 'asip',
      arabidopsis: 'rpm1',
      fly: 'garnet',
      rice: 'gl7',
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

test('no listed example is too wide for the page to map', () => {
  for (const d of PANGENOME_DATASETS) {
    for (const l of d.loci.filter(x => !x.unlisted)) {
      assert.ok(l.end - l.start <= MAX_DETAIL_WINDOW_BP, `${d.id}/${l.id}`)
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
