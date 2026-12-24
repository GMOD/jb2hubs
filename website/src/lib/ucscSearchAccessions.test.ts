import assert from 'node:assert'
import { test } from 'node:test'

import {
  parseCuratedAccessions,
  ucscSearchAccessions,
} from './ucscSearchAccessions.ts'

test('parseCuratedAccessions: skips comments and a db with none', () => {
  const tsv = '# db\taccession\nhs1\tGCF_009914755.1\tT2T\nfoo1\t-\tnone\n'
  assert.deepEqual(
    [...parseCuratedAccessions(tsv)],
    [['hs1', 'GCF_009914755.1']],
  )
})

test('ucscSearchAccessions: joins what each source knows of a db', () => {
  const genome = (description: string, taxId: number, sourceName = '') => ({
    description,
    organism: '',
    scientificName: '',
    sourceName,
    taxId,
  })
  const found = ucscSearchAccessions(
    {
      hg19: genome('Feb. 2009 (GRCh37/hg19)', 9606, 'GRCh37 (GCA_000001405.1)'),
      galGal6: genome('Mar. 2018 (GRCg6a/galGal6)', 9031),
      hg18: genome('Mar. 2006 (NCBI36/hg18)', 9606),
    },
    new Map([['hg19', 'GCF_000001405.25']]),
    [
      {
        accession: 'GCF_000002315.6',
        pairedAccession: 'GCA_000002315.5',
        ncbiAssemblyName: 'GRCg6a',
        taxonId: 9031,
      },
    ],
  )
  assert.deepEqual(Object.fromEntries(found), {
    hg19: ['GCA_000001405.1', 'GCF_000001405.25'],
    galGal6: ['GCF_000002315.6', 'GCA_000002315.5'],
    hg18: [],
  })
})
