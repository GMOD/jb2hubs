import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  codingSegments,
  copyIds,
  geneLoci,
  geneRow,
  parseGenePred,
  readLinkTable,
  readNcbiTranscripts,
  readSymbolTable,
  structureKey,
  transcriptRows,
} from './genePredToGff.ts'

import type { GenePred, Placement } from './genePredToGff.ts'

function genePred(fields: Partial<Record<string, string>>) {
  return parseGenePred({
    name: 'NM_1.1',
    name2: 'GENEA',
    chrom: 'chr1',
    strand: '+',
    txStart: '100',
    txEnd: '400',
    cdsStart: '110',
    cdsEnd: '390',
    exonStarts: '100,200,300,',
    exonEnds: '150,250,400,',
    ...fields,
  })!
}

function columns(line: string) {
  const f = line.split('\t')
  return { type: f[2], start: f[3], end: f[4], phase: f[7], attrs: f[8] }
}

describe('parseGenePred', () => {
  it('drops a row whose exon ends before it starts', () => {
    assert.equal(
      parseGenePred({
        name: 'NM_017037',
        chrom: 'chr1',
        txStart: '0',
        txEnd: '500',
        exonStarts: '0,300,',
        exonEnds: '100,200,',
      }),
      undefined,
    )
  })

  it('gives a transcript with no gene name a gene of its own', () => {
    assert.equal(genePred({ name2: '' }).gene, 'NM_1.1-gene')
  })
})

describe('codingSegments', () => {
  it('ends the CDS at cdsEnd, stop codon included', () => {
    const cds = codingSegments(genePred({}))
    assert.deepEqual(
      cds.map(c => [c.start, c.end]),
      [
        [110, 150],
        [200, 250],
        [300, 390],
      ],
    )
  })

  it('counts phase from cdsStart on the plus strand without exonFrames', () => {
    // 40 coding bases before the second exon leave it 1 base into a codon
    assert.deepEqual(
      codingSegments(genePred({})).map(c => c.phase),
      [0, 2, 0],
    )
  })

  it('counts phase from cdsEnd on the minus strand', () => {
    // read from the right: 90 bases, then 50, then 40
    assert.deepEqual(
      codingSegments(genePred({ strand: '-' })).map(c => c.phase),
      [1, 0, 0],
    )
  })

  // A ribosomal slippage site: the frames NCBI records differ from what
  // counting bases would give, and the table's frames win.
  it('takes phase from exonFrames when the table has them', () => {
    assert.deepEqual(
      codingSegments(genePred({ exonFrames: '0,0,2,' })).map(c => c.phase),
      [0, 0, 1],
    )
  })

  it('falls back to counting when exonFrames mark a coding exon -1', () => {
    assert.deepEqual(
      codingSegments(genePred({ exonFrames: '0,-1,2,' })).map(c => c.phase),
      [0, 2, 0],
    )
  })

  it('writes no CDS for a non-coding transcript', () => {
    assert.deepEqual(
      codingSegments(genePred({ cdsStart: '400', cdsEnd: '400' })),
      [],
    )
  })
})

describe('transcriptRows', () => {
  const t: GenePred = genePred({})

  it('parents the transcript to its gene and its parts to the transcript', () => {
    const rows = transcriptRows(t, {
      source: 'ncbiRefSeq',
      geneId: 'GENEA',
    }).map(columns)
    assert.equal(rows[0]!.type, 'mRNA')
    assert.equal(
      rows[0]!.attrs,
      'ID=NM_1.1;Parent=GENEA;Name=NM_1.1;gene_id=GENEA;transcript_id=NM_1.1',
    )
    assert.deepEqual(
      rows.slice(1).map(r => [r.type, r.start, r.end, r.attrs]),
      [
        ['exon', '101', '150', 'Parent=NM_1.1'],
        ['exon', '201', '250', 'Parent=NM_1.1'],
        ['exon', '301', '400', 'Parent=NM_1.1'],
        ['CDS', '111', '150', 'Parent=NM_1.1'],
        ['CDS', '201', '250', 'Parent=NM_1.1'],
        ['CDS', '301', '390', 'Parent=NM_1.1'],
      ],
    )
  })

  it('gives a second copy ids of its own and the same name', () => {
    const [transcript, exon] = transcriptRows(genePred({}), {
      source: 's',
      geneId: 'GENEA.copy2',
      transcriptId: 'NM_1.1.copy2',
    })
    assert.equal(
      columns(transcript!).attrs,
      'ID=NM_1.1.copy2;Parent=GENEA.copy2;Name=NM_1.1;gene_id=GENEA;transcript_id=NM_1.1',
    )
    assert.equal(columns(exon!).attrs, 'Parent=NM_1.1.copy2')
  })

  it('takes the type from the Link gbkey', () => {
    const [first] = transcriptRows(
      genePred({ cdsStart: '400', cdsEnd: '400' }),
      {
        source: 's',
        geneId: 'GENEA',
        link: { gbkey: 'precursor_RNA', attributes: '' },
      },
    )
    assert.equal(columns(first!).type, 'primary_transcript')
  })

  it('copies NCBI type, tags and transl_except verbatim', () => {
    const rows = transcriptRows(t, {
      source: 's',
      geneId: 'GENEA',
      ncbi: {
        type: 'mRNA',
        attributes: 'tag=MANE Select',
        translExcept: '(pos:301..303%2Caa:Sec)',
      },
    }).map(columns)
    assert.ok(rows[0]!.attrs!.endsWith(';tag=MANE Select'))
    assert.equal(
      rows.at(-1)!.attrs,
      'Parent=NM_1.1;transl_except=(pos:301..303%2Caa:Sec)',
    )
  })

  // hg16's encodeEgasp tables put a whole GTF attribute in `name`
  it('encodes a name holding GFF3 delimiters', () => {
    const [first] = transcriptRows(
      genePred({ name: 'transcript_id "ENr231_1";' }),
      {
        source: 's',
        geneId: 'GENEA',
      },
    )
    assert.ok(
      columns(first!).attrs!.startsWith('ID=transcript_id "ENr231_1"%3B;'),
    )
  })
})

const placement = (
  name: string,
  start: number,
  end: number,
  strand = '+',
): Placement => ({ name, start, end, strand })

const spans = (placements: Placement[]) =>
  geneLoci(placements).map(locus => locus.map(p => p.name).join())

describe('geneLoci', () => {
  it('splits a transcript aligned twice, however near the copies are', () => {
    assert.deepEqual(
      spans([
        placement('NM_1', 20_000_000, 20_001_000),
        placement('NM_1', 0, 9),
      ]),
      ['NM_1', 'NM_1'],
    )
    assert.deepEqual(
      spans([placement('NM_1', 0, 9), placement('NM_1', 20, 30)]),
      ['NM_1', 'NM_1'],
    )
  })

  it('keeps isoforms that do not overlap in one gene while they are near', () => {
    // BAZ2B in hg38: 77 kb between the two
    const near = [placement('NM_1', 0, 1000), placement('NR_2', 77_000, 90_000)]
    assert.deepEqual(spans(near), ['NM_1,NR_2'])
    const far = [
      placement('NM_1', 0, 1000),
      placement('NR_2', 5_000_000, 5e6 + 9),
    ]
    assert.deepEqual(spans(far), ['NM_1', 'NR_2'])
  })

  it('takes the other strand for another copy', () => {
    assert.deepEqual(
      spans([placement('NM_1', 0, 100), placement('NM_2', 50, 150, '-')]),
      ['NM_1', 'NM_2'],
    )
  })

  it('keeps overlapping transcripts together past a nested one', () => {
    assert.deepEqual(
      spans([
        placement('NM_1', 0, 1000),
        placement('NM_2', 10, 20),
        placement('NM_1', 900, 1100),
      ]),
      ['NM_1,NM_2,NM_1'],
    )
  })
})

describe('copyIds', () => {
  it('gives no ids where nothing is there twice', () => {
    const placements = [placement('NM_1', 0, 9), placement('NM_2', 5, 20)]
    assert.equal(copyIds('X', placements, geneLoci(placements)), undefined)
  })

  it('numbers copies by position and answers in the order asked', () => {
    const placements = [
      placement('NM_1', 5_000_000, 5_000_100),
      placement('NM_1', 0, 100),
      placement('NM_2', 50, 150),
    ]
    assert.deepEqual(copyIds('X', placements, geneLoci(placements)), [
      { geneId: 'X.copy2', transcriptId: 'NM_1.copy2' },
      { geneId: 'X', transcriptId: 'NM_1' },
      { geneId: 'X', transcriptId: 'NM_2' },
    ])
  })
})

describe('geneRow', () => {
  const row = (locus: Placement[], id = 'X', gene = 'X') =>
    columns(geneRow({ id, gene, chrom: 'chr1', source: 's', locus }))

  it('spans every transcript of the locus, in GFF3 coordinates', () => {
    const { start, end, attrs } = row([
      placement('NM_1', 10, 500),
      placement('NM_2', 20, 90),
    ])
    assert.deepEqual([start, end], ['11', '500'])
    assert.equal(attrs, 'ID=X;Name=X;gene_id=X')
  })

  it('names a gene by its symbol and keeps the id it came with', () => {
    const id = 'ENSMUSG00000051951'
    assert.equal(
      row([{ ...placement('T', 0, 9), symbol: 'Xkr4' }], id, id).attrs,
      `ID=${id};Name=Xkr4;gene_id=${id}`,
    )
  })

  it('writes the description its transcripts matched, still encoded', () => {
    assert.equal(
      row([
        placement('NM_1', 0, 9),
        { ...placement('NM_2', 0, 9), description: 'gene X%2C long form' },
      ]).attrs,
      'ID=X;Name=X;gene_id=X;description=gene X%2C long form',
    )
  })
})

describe('readLinkTable', () => {
  it('renames the gene name column and splits only gene_synonym', async () => {
    const link = await readLinkTable(
      ['id', 'name', 'product', 'gene_synonym', 'gbkey'],
      ['NM_1.1\tGENEA\tvariant 1, long\tA1,A2\tmRNA'],
    )
    assert.deepEqual(link.get('NM_1.1'), {
      gbkey: 'mRNA',
      attributes:
        'gene_name=GENEA;product=variant 1%2C long;gene_synonym=A1,A2;gbkey=mRNA',
    })
  })
})

describe('readSymbolTable', () => {
  it('reads the symbol column of each table UCSC names genes in', async () => {
    const ensembl = await readSymbolTable(
      ['name', 'value'],
      ['ENSMUST00000162897\tXkr4', 'ENSMUST00000000001\t'],
    )
    assert.deepEqual([...ensembl], [['ENSMUST00000162897', 'Xkr4']])
    const flyBase = await readSymbolTable(
      ['name', 'symbol', 'synonyms'],
      ['CG11023-RA\tCG11023\tfoo'],
    )
    assert.equal(flyBase.get('CG11023-RA'), 'CG11023')
    const knownGene = await readSymbolTable(
      ['kgID', 'mRNA', 'geneSymbol'],
      ['uc007aeu.1\tAK139026\tXkr4'],
    )
    assert.equal(knownGene.get('uc007aeu.1'), 'Xkr4')
  })

  it('refuses a table with no symbol column', async () => {
    await assert.rejects(
      readSymbolTable(['id', 'text'], []),
      /no symbol column/,
    )
  })
})

describe('readNcbiTranscripts', () => {
  const gff = [
    '##gff-version 3',
    'NC_1\tRefSeq\tgene\t101\t400\t.\t+\t.\tID=gene-GENEA;Name=GENEA;description=gene A%2C long form',
    'NC_1\tRefSeq\tgene\t901\t990\t.\t+\t.\tID=gene-GENEA-2;Name=GENEA;description=another locus',
    'NC_1\tBestRefSeq\tmRNA\t101\t400\t.\t+\t.\tID=rna-NM_1.1;Parent=gene-GENEA;transcript_id=NM_1.1;tag=MANE Select;exception=annotated by transcript or proteomic data',
    'NC_1\tBestRefSeq\texon\t301\t400\t.\t+\t.\tID=exon-1;Parent=rna-NM_1.1',
    'NC_1\tBestRefSeq\texon\t101\t150\t.\t+\t.\tID=exon-2;Parent=rna-NM_1.1',
    'NC_1\tBestRefSeq\texon\t201\t250\t.\t+\t.\tID=exon-3;Parent=rna-NM_1.1',
    'NC_1\tBestRefSeq\tCDS\t111\t150\t.\t+\t0\tID=cds-1;Parent=rna-NM_1.1;transl_except=(pos:301..303%2Caa:Sec)',
    'NC_1\tRefSeq\tcDNA_match\t101\t400\t.\t+\t.\tID=abc;Target=NM_1.1 1 200 +',
  ]

  it('keys each transcript by its exact structure', async () => {
    const ncbi = await readNcbiTranscripts(gff)
    const t = genePred({})
    assert.deepEqual(
      ncbi.get(structureKey(t.name, t.txStart, t.txEnd, t.exons)),
      {
        type: 'mRNA',
        attributes:
          'tag=MANE Select;exception=annotated by transcript or proteomic data',
        translExcept: '(pos:301..303%2Caa:Sec)',
        geneDescription: 'gene A%2C long form',
      },
    )
  })

  it('matches nothing when the same accession has other exons', async () => {
    const ncbi = await readNcbiTranscripts(gff)
    const t = genePred({ exonEnds: '150,260,400,' })
    assert.equal(
      ncbi.get(structureKey(t.name, t.txStart, t.txEnd, t.exons)),
      undefined,
    )
  })
})
