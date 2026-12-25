import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  MAX_GENOMES,
  parseAlso,
  planMultiLaunch,
} from './multiSyntenyLaunch.ts'
import { createStore } from './orthologDb.ts'

import type { NcbiGene } from './geneSearch.ts'

const store = createStore({
  schema: 'ortholog-index/2',
  accessions: ['GCF_000001405.40', 'GCF_016699485.2'],
  ucscDb: { 'GCF_000001405.40': 'hg38' },
})

const gene = (
  symbol: string,
  tax_id: string,
  assembly_accession: string,
  genomic_accession_version: string,
  begin: string,
  end: string,
): NcbiGene => ({
  gene_id: symbol,
  symbol,
  tax_id,
  annotations: [
    {
      assembly_accession,
      genomic_locations: [
        {
          genomic_accession_version,
          genomic_range: { begin, end, orientation: 'minus' },
        },
      ],
    },
  ],
})
const human = gene(
  'TP53',
  '9606',
  'GCF_000001405.40',
  'NC_000017.11',
  '7668421',
  '7687490',
)
const chicken = gene(
  'TP53',
  '9031',
  'GCF_016699485.2',
  'NW_024096016.1',
  '2000',
  '9000',
)
const anchor = { id: 'hg38', taxonId: 9606, geneTrack: 'hg38-ncbiRefSeqGff' }
const mouse = { id: 'mm39', taxonId: 10090 }
const dog = { id: 'canFam4', taxonId: 9615 }
const galGal6 = { id: 'galGal6', taxonId: 9031 }
const chains = {
  'GCF_016699485.2': 'liftOver/hg38ToGCF_016699485.2.over.pif.gz',
  mm39: 'liftOver/hg38ToMm39.over.pif.gz',
  galGal6: 'liftOver/hg38ToGalGal6.over.pif.gz',
}

interface Session {
  views: [
    {
      loc: string
      tracks: [{ trackId: string; height: number; rows: { kept: string[] } }]
    },
  ]
  sessionTracks?: { adapter: { subadapters: { type: string }[] } }[]
}
function opened(url: string) {
  const parsed = new URL(url)
  const params = new URLSearchParams(parsed.search || parsed.hash.slice(1))
  const { views, sessionTracks = [] } = JSON.parse(
    (params.get('session') ?? '').replace(/^spec-/, ''),
  ) as Session
  const [view] = views
  const [track] = view.tracks
  return { config: params.get('config'), view, track, sessionTracks }
}

test("a gene opens the anchor config's own star, a lane per genome", () => {
  const plan = planMultiLaunch({
    anchor,
    lanes: [mouse, dog],
    chains,
    genes: [human],
    store,
  })
  assert.ok(plan)
  const { config, view, track } = opened(plan.url)
  assert.equal(config, '/ucsc/hg38/config-staging.json')
  assert.equal(view.loc, 'NC_000017.11:7663421-7692490')
  assert.equal(track.trackId, 'hg38_liftOver_multiway')
  assert.deepEqual(track.rows.kept, ['mm39', 'canFam4'])
  // three lanes of 50 px and the key row: one lane short turns every mate's
  // genes off
  assert.equal(track.height, 116)
  assert.deepEqual(plan.moved, [])
})

test('a lane whose chain misses the gene is drawn where NCBI places it', () => {
  const plan = planMultiLaunch({
    anchor,
    lanes: [mouse, galGal6],
    chains,
    genes: [human, chicken],
    store,
  })
  assert.ok(plan)
  assert.deepEqual(plan.moved, [
    { picked: 'galGal6', drawn: 'GCF_016699485.2' },
  ])
  const [star] = opened(plan.url).sessionTracks
  assert.deepEqual(
    star?.adapter.subadapters.map(a => a.type),
    ['PairwiseIndexedPAFAdapter', 'PAFAdapter'],
  )
})

test('two builds of a species NCBI places the gene in are one lane', () => {
  const grcg7b = { id: 'GCF_016699485.2', taxonId: 9031 }
  const plan = planMultiLaunch({
    anchor,
    lanes: [mouse, galGal6, grcg7b],
    chains,
    genes: [human, chicken],
    store,
  })
  assert.ok(plan)
  assert.deepEqual(
    opened(plan.url).sessionTracks[0]?.adapter.subadapters.map(a => a.type),
    ['PairwiseIndexedPAFAdapter', 'PAFAdapter'],
  )
  assert.deepEqual(plan.moved, [
    { picked: 'galGal6', drawn: 'GCF_016699485.2' },
  ])
})

test('a region opens as typed, and only on its own assembly', () => {
  const at = (assembly: string) =>
    planMultiLaunch({
      anchor,
      lanes: [mouse, galGal6],
      chains,
      region: { assembly, loc: 'chr17:1-2000' },
    })
  const own = at('hg38')
  assert.ok(own)
  assert.equal(opened(own.url).view.loc, 'chr17:1-2000')
  assert.equal(at('mm39'), undefined)
})

test('nothing to center on is no launch', () => {
  assert.equal(
    planMultiLaunch({ anchor, lanes: [mouse, dog], chains }),
    undefined,
  )
})

test('a link keeps the genomes the star holds, once each, up to the most', () => {
  const lanes = Array.from({ length: 12 }, (_, i) => `g${i}`)
  assert.deepEqual(parseAlso('g1,nope,g1,g2,hg38', ['hg38', 'g0'], lanes), {
    kept: ['g1', 'g2'],
    ignored: ['nope'],
  })
  const all = parseAlso(lanes.join(','), ['hg38', 'g0'], lanes)
  assert.equal(all.kept.length, MAX_GENOMES - 2)
  assert.equal(all.ignored.length, 3)
})
