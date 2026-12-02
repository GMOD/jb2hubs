import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { deriveSequenceReport } from './sequenceRoles.ts'

const ncbiReport = [
  {
    genbank_accession: 'CM000663.2',
    refseq_accession: 'NC_000001.11',
    ucsc_style_name: 'chr1',
    sequence_name: '1',
    role: 'assembled-molecule',
    assigned_molecule_location_type: 'Chromosome',
  },
  {
    genbank_accession: 'J01415.2',
    refseq_accession: 'NC_012920.1',
    ucsc_style_name: 'na',
    sequence_name: 'MT',
    role: 'assembled-molecule',
    assigned_molecule_location_type: 'Mitochondrion',
  },
  {
    genbank_accession: 'KI270721.1',
    refseq_accession: 'na',
    ucsc_style_name: 'chr11_KI270721v1_random',
    sequence_name: 'HSCHR11_CTG1_UNLOCALIZED',
    role: 'unlocalized-scaffold',
    assigned_molecule_location_type: 'Chromosome',
  },
]
  .map(s => JSON.stringify(s))
  .join('\n')

const rows = (text: string | undefined) =>
  text
    ?.split('\n')
    .filter(line => line !== '')
    .slice(1)
    .map(line => line.split('\t'))

describe('deriveSequenceReport', () => {
  it('joins roles onto the chromAlias rows and keeps every alias', () => {
    const report = deriveSequenceReport({
      chromAlias: [
        '# sequenceName\talias names\tUCSC database: hg38',
        'chr1\t1\tCM000663.2\tNC_000001.11',
        'chrM\tJ01415.2\tMT\tNC_012920.1',
        'chr11_KI270721v1_random\tHSCHR11_CTG1_UNLOCALIZED\tKI270721.1\tNT_187376.1',
      ].join('\n'),
      ncbiReport,
    })
    assert.deepEqual(rows(report), [
      [
        'chr1',
        '1',
        'CM000663.2',
        'NC_000001.11',
        'assembled-molecule',
        'Chromosome',
      ],
      [
        'chrM',
        'MT',
        'J01415.2',
        'NC_012920.1',
        'assembled-molecule',
        'Mitochondrion',
      ],
      [
        'chr11_KI270721v1_random',
        'HSCHR11_CTG1_UNLOCALIZED',
        'KI270721.1',
        'NT_187376.1',
        'unlocalized-scaffold',
        'Chromosome',
      ],
    ])
  })

  it('joins on the NCBI sequence name when that is the only shared name', () => {
    const report = deriveSequenceReport({
      chromAlias: 'chr1\t1\nchrM\tMT\n',
      ncbiReport,
    })
    assert.deepEqual(rows(report)?.[1], [
      'chrM',
      'MT',
      '',
      '',
      'assembled-molecule',
      'Mitochondrion',
    ])
  })

  it('merges an alias repeated across columns', () => {
    const report = deriveSequenceReport({
      chromAlias:
        '# ucsc\tassembly\tensembl\tgenbank\trefseq\nchr1\t1\t1\tCM000663.2\tNC_000001.11\n',
      ncbiReport,
    })
    assert.deepEqual(rows(report), [
      [
        'chr1',
        '1',
        'CM000663.2',
        'NC_000001.11',
        'assembled-molecule',
        'Chromosome',
      ],
    ])
  })

  it('puts aliases past the three name columns on extra rows without a role', () => {
    const report = deriveSequenceReport({
      chromAlias: 'chr1\t1\tCM000663.2\tNC_000001.11\tLG1\n',
      ncbiReport,
    })
    assert.deepEqual(rows(report), [
      [
        'chr1',
        '1',
        'CM000663.2',
        'NC_000001.11',
        'assembled-molecule',
        'Chromosome',
      ],
      ['chr1', 'LG1', '', '', '', ''],
    ])
  })

  it('refuses when the only assembled molecule is an organelle', () => {
    const report = deriveSequenceReport({
      chromAlias: 'chrM\tMT\nchrUn_1\tX1\n',
      ncbiReport,
    })
    assert.equal(report, undefined)
  })

  it('refuses a report line without a role', () => {
    assert.throws(() =>
      deriveSequenceReport({
        chromAlias: 'chr1\t1\n',
        ncbiReport: JSON.stringify({ ucsc_style_name: 'chr1' }),
      }),
    )
  })
})
