import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { addRelativeUris } from '@jbrowse/core/util/addRelativeUris'

import { lanesConfig } from './lanesConfig.ts'

const CONFIG_URL = 'https://jbrowse.org/pangenome/hprc-grch38/config.json'

const served = () => {
  const json: unknown = JSON.parse(
    readFileSync(
      new URL('../../pangenome-config/hprc-grch38.json', import.meta.url),
      'utf8',
    ),
  )
  addRelativeUris(
    typeof json === 'object' && json !== null ? { config: json } : null,
    new URL(CONFIG_URL),
  )
  return json
}

const query = {
  config: CONFIG_URL,
  trackId: 'hprc_v2_1_walk_lanes',
  loc: 'chr1:196740001-196850000',
  lanes: [
    { haplotype: 'HG00126#2', label: '6.4 kb deletion · HG00126#2 · 1 of 217' },
    { haplotype: 'HG002#1', label: 'GRCh38 · HG002#1' },
  ],
  first: 'HG002#1',
}

test('the trimmed config holds the reference and the lanes asked for, each with its genes', () => {
  const config = lanesConfig(served(), query)
  assert.deepEqual(
    config.assemblies.map(a => a.name),
    ['hg38', 'HG00126.2', 'HG002.1'],
  )
  const ids = config.tracks.map(t => t.trackId)
  for (const id of [
    'hg38_ncbiRefSeq_ucsc',
    'HG00126.2_cat_genes',
    'HG002.1_liftoff_genes',
    query.trackId,
  ]) {
    assert.ok(ids.includes(id), id)
  }
  assert.ok(!ids.includes('HG00097.1_cat_genes'))
  assert.deepEqual(
    config.plugins.map(p => p.name),
    ['GraphGenomeView'],
  )
})

test('the lane track opens only its lanes display, set to the lanes, labels and pick', () => {
  const lanes = lanesConfig(served(), query).tracks.at(-1)
  assert.ok(lanes)
  assert.deepEqual(lanes.assemblyNames, ['hg38', 'HG00126.2', 'HG002.1'])
  assert.equal(lanes.displays?.length, 1)
  const [display] = lanes.displays ?? []
  assert.deepEqual(display && 'rows' in display ? display.rows : undefined, {
    kept: ['HG00126#2', 'HG002#1'],
    labels: {
      'HG00126#2': '6.4 kb deletion · HG00126#2 · 1 of 217',
      'HG002#1': 'GRCh38 · HG002#1',
    },
    sort: ['HG002#1'],
  })
})

test('a gene file named relative to the config reads from beside it', () => {
  const genes = lanesConfig(served(), query).tracks.find(
    t => t.trackId === 'HG00126.2_cat_genes',
  )
  assert.deepEqual(genes && 'adapter' in genes ? genes.adapter : undefined, {
    type: 'BedTabixAdapter',
    uri: 'genes/HG00126.2.genes.bed.gz',
    baseUri: CONFIG_URL,
    csi: true,
  })
})

test('a track the config lacks is refused', () => {
  assert.throws(() => lanesConfig(served(), { ...query, trackId: 'nope' }))
})

test('a plugin loads only from under the plugin bucket', () => {
  const plugin = (name: string, esmUrl: string) => ({ name, esmUrl })
  const base = {
    assemblies: [{ name: 'hg38' }],
    tracks: [
      {
        trackId: query.trackId,
        assemblyNames: ['hg38'],
        displays: [{ type: 'MultiWaySyntenyDisplay' }],
      },
    ],
  }
  const config = lanesConfig(
    {
      ...base,
      plugins: [
        plugin('Kept', 'https://jbrowse.org/plugins/graph/index.js'),
        plugin('Climbs', 'https://jbrowse.org/plugins/../code/evil.js'),
        plugin('Encoded', 'https://jbrowse.org/plugins/%2e%2e/code/evil.js'),
        plugin('Subdomain', 'https://jbrowse.org.evil.test/plugins/a.js'),
        plugin('Userinfo', 'https://jbrowse.org@evil.test/plugins/a.js'),
        plugin('Plain', 'http://jbrowse.org/plugins/a.js'),
      ],
    },
    query,
  )
  assert.deepEqual(
    config.plugins.map(p => p.name),
    ['Kept'],
  )
})
