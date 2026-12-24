import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { geneSearchForm, genomeFiles } from './genomeConfig.ts'

import type { GenomeConfig } from './genomeConfig.ts'

const accession = 'GCF_963455315.2'
const base = 'https://jbrowse.org/hubs/genark/GCF/963/455/315/GCF_963455315.2'

const hub = `/hubs/genark/GCF/963/455/315/${accession}/config.json`

const config = (...tracks: string[]): GenomeConfig => ({
  assemblies: [
    {
      name: accession,
      sequence: {
        adapter: {
          uri: 'https://hgdownload.soe.ucsc.edu/a.2bit',
          chromSizes: 'a.chrom.sizes.txt',
        },
      },
    },
  ],
  tracks: tracks.map(t => ({
    trackId: `${accession}-${t}`,
    adapter: t === 'ncbiGff' ? { gffGzLocation: { uri: 'a.gff.gz' } } : {},
  })),
  aggregateTextSearchAdapters: [{}],
})

const tracksOf = (c: GenomeConfig) => geneSearchForm(hub, c)?.fields.tracks

describe('geneSearchForm', () => {
  it('opens the NCBI GFF, whose names the index holds', () => {
    assert.deepEqual(geneSearchForm(hub, config('xenoRefGene', 'ncbiGff')), {
      action: 'https://jbrowse.org/code/jb2/main/',
      fields: {
        config: hub,
        assembly: accession,
        tracks: `${accession}-ncbiGff`,
      },
    })
  })

  it('opens the indexed xenoRefGene under a hub with no NCBI GFF', () => {
    assert.equal(
      tracksOf(config('xenoRefGene', 'augustus')),
      `${accession}-augustus,${accession}-xenoRefGene`,
    )
    assert.equal(tracksOf(config('xenoRefGene')), `${accession}-xenoRefGene`)
  })

  it('launches a UCSC genome on its own config and gene track', () => {
    const c = config('ncbiRefSeq', 'xenoRefGene')
    assert.deepEqual(geneSearchForm('/ucsc/danRer11/config.json', c)?.fields, {
      config: '/ucsc/danRer11/config.json',
      assembly: accession,
      tracks: `${accession}-ncbiRefSeq`,
    })
  })

  it('is absent with no name index or no gene track', () => {
    const { aggregateTextSearchAdapters: _, ...unindexed } = config('ncbiGff')
    assert.equal(geneSearchForm(hub, unindexed), undefined)
    assert.equal(
      geneSearchForm(hub, { ...unindexed, aggregateTextSearchAdapters: [] }),
      undefined,
    )
    assert.equal(geneSearchForm(hub, config('gc5Base')), undefined)
  })
})

describe('genomeFiles', () => {
  it('resolves what the config names beside itself', () => {
    assert.deepEqual(genomeFiles(hub, config('ncbiGff')), [
      { label: '2bit', href: 'https://hgdownload.soe.ucsc.edu/a.2bit' },
      { label: 'GFF', href: `${base}/a.gff.gz` },
      { label: 'chrom.sizes', href: `${base}/a.chrom.sizes.txt` },
      { label: 'JBrowse config', href: `${base}/config.json` },
    ])
  })

  it('leaves out a GFF the genome does not have', () => {
    assert.deepEqual(
      genomeFiles(hub, config('augustus')).map(f => f.label),
      ['2bit', 'chrom.sizes', 'JBrowse config'],
    )
  })
})
