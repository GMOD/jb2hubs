import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { genomeFiles } from './genomeConfig.ts'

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
