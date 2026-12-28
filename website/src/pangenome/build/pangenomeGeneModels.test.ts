import assert from 'node:assert'
import { test } from 'node:test'

import {
  MAX_GENE_SPAN,
  bed12,
  bed12Model,
  catGeneModelReader,
  gencodeGeneModelReader,
  liftoffGeneModelReader,
  referenceReader,
} from './pangenomeGeneModels.ts'

import type { Placements, Reference } from './pangenomeGeneModels.ts'

const gencodeRow = (
  id: string,
  start: number,
  end: number,
  tags = 'basic',
  chrom = 'chr1',
) =>
  [
    chrom,
    'HAVANA',
    'transcript',
    start,
    end,
    '.',
    '+',
    '.',
    `ID=${id};transcript_id=${id};tag=${tags}`,
  ].join('\t')

function reference(lines: string[]) {
  const r = referenceReader()
  for (const line of lines) {
    r.add(line)
  }
  return r.transcripts
}

const noReference: Reference = new Map()

function read(lines: string[], ref = noReference, placements?: Placements) {
  const reader = catGeneModelReader(ref)
  for (const line of lines) {
    reader.add(line)
  }
  return reader.finish(placements)
}

const models = (lines: string[], ref = noReference, placements?: Placements) =>
  read(lines, ref, placements).models

const row = (
  type: string,
  start: number,
  end: number,
  attrs: string,
  strand = '+',
  score = '.',
) =>
  ['CM094060.1', 'CAT', type, start, end, score, strand, '.', attrs].join('\t')

// CAT's order: a gene row, its transcripts, then their exons and CDS.
const lines = [
  '##gff-version 3',
  row('gene', 101, 900, 'ID=G1;gene_id=G1;gene_name=CFHR1'),
  row('transcript', 101, 900, 'ID=T1;Parent=G1;gene_id=G1;gene_name=CFHR1'),
  row('transcript', 101, 900, 'ID=T2;Parent=G1;gene_id=G1;gene_name=CFHR1'),
  row('exon', 101, 200, 'Parent=T1;gene_name=CFHR1'),
  row('CDS', 151, 200, 'Parent=T1'),
  row('exon', 801, 900, 'Parent=T1'),
  row('CDS', 801, 850, 'Parent=T1'),
  row('intron', 201, 800, 'Parent=T1'),
  row('exon', 101, 900, 'Parent=T2'),
  row('gene', 1001, 1200, 'ID=G2;gene_id=G2;gene_name=LINC01128', '-'),
  row('transcript', 1001, 1200, 'ID=T3;Parent=G2;gene_id=G2', '-'),
  row('exon', 1001, 1200, 'Parent=T3'),
]

test('a coding transcript stands for its gene over a longer non-coding one', () => {
  assert.deepEqual(
    models(lines).map(t => t.id),
    ['T1', 'T3'],
  )
})

test('a transcript is one BED12 row with its exons as blocks and its CDS as the thick span', () => {
  const [coding, noncoding] = models(lines)
  assert.equal(
    bed12(coding!),
    'CM094060.1\t100\t900\tCFHR1\t0\t+\t150\t850\t0\t2\t100,100\t0,700',
  )
  // no CDS: an empty thick span at the start, which draws as all UTR
  assert.equal(
    bed12(noncoding!),
    'CM094060.1\t1000\t1200\tLINC01128\t0\t-\t1000\t1000\t0\t1\t200\t0',
  )
})

test('a gene longer than any real one is dropped, however short its transcripts', () => {
  assert.deepEqual(
    models([
      row('gene', 1, MAX_GENE_SPAN + 2, 'ID=G9;gene_name=BIG'),
      row('transcript', 1, 1000, 'ID=T9'),
      row('exon', 1, 1000, 'Parent=T9'),
    ]),
    [],
  )
})

test('equal transcripts resolve the same way every run', () => {
  const twins = [
    row('gene', 1, 100, 'ID=G;gene_name=X'),
    row('transcript', 1, 100, 'ID=Tb'),
    row('transcript', 1, 100, 'ID=Ta'),
    row('exon', 1, 100, 'Parent=Tb'),
    row('exon', 1, 100, 'Parent=Ta'),
  ]
  assert.equal(models(twins)[0]!.id, 'Ta')
})

// Holding one gene at a time is what keeps a 3.3 GB annotation in memory, so a
// file that is not in CAT's order has to fail rather than lose exons.
test('a row outside its gene is refused', () => {
  assert.throws(
    () =>
      models([
        row('gene', 1, 100, 'ID=G;gene_name=X'),
        row('exon', 1, 100, 'Parent=T'),
        row('transcript', 1, 100, 'ID=T'),
      ]),
    /outside its gene/,
  )
})

test('a gene CAT names only by an Ensembl or novel-gene id, or not at all, is dropped', () => {
  const result = read([
    row('gene', 1, 100, 'ID=G1;gene_name=ENSG00000309177'),
    row('transcript', 1, 100, 'ID=T1'),
    row('exon', 1, 100, 'Parent=T1'),
    row('gene', 201, 300, 'ID=G2;Name=HG00097_ha_G0082767'),
    row('transcript', 201, 300, 'ID=T2'),
    row('exon', 201, 300, 'Parent=T2'),
    row(
      'gene',
      301,
      400,
      'ID=HG00099_ha_G0007232;gene_name=HG00099_ha_G0007232',
    ),
    row('transcript', 301, 400, 'ID=T4'),
    row('exon', 301, 400, 'Parent=T4'),
    row(
      'gene',
      321,
      360,
      'ID=HG01943_pa_G0041310;gene_name=HG01943_pa_G0041310',
    ),
    row('transcript', 321, 360, 'ID=T6'),
    row('exon', 321, 360, 'Parent=T6'),
    row(
      'gene',
      361,
      399,
      'ID=HG01943_ma_G0000017;gene_name=HG01943_ma_G0000017',
    ),
    row('transcript', 361, 399, 'ID=T7'),
    row('exon', 361, 399, 'Parent=T7'),
    row('gene', 401, 500, 'ID=G3;gene_name=GSTM4'),
    row('transcript', 401, 500, 'ID=T3'),
    row('exon', 401, 500, 'Parent=T3'),
    row('gene', 501, 600, 'ID=G5;gene_name=Y_RNA'),
    row('transcript', 501, 600, 'ID=T5'),
    row('exon', 501, 600, 'Parent=T5'),
  ])
  assert.deepEqual(
    result.models.map(t => t.name),
    ['GSTM4', 'Y_RNA'],
  )
  assert.equal(result.unnamed, 5)
})

test('Ensembl canonical transcript stands for its gene over a longer isoform', () => {
  // GSTM2 in HG00097#1: GSTM2-204, stretched to 23 kb, has the longest CDS
  const ref = reference([
    gencodeRow(
      'ENST00000241337.9',
      109668057,
      109675286,
      'basic,Ensembl_canonical',
    ),
    gencodeRow('ENST00000369831.6', 109668022, 109709039),
  ])
  const gstm2 = [
    row('gene', 1, 23125, 'ID=G;gene_name=GSTM2'),
    row('transcript', 1, 23125, 'ID=T204;source_transcript=ENST00000369831.6'),
    row('transcript', 36, 7311, 'ID=T201;source_transcript=ENST00000241337.9'),
    row('CDS', 1, 900, 'Parent=T204'),
    row('CDS', 36, 700, 'Parent=T201'),
  ]
  assert.equal(models(gstm2, ref)[0]!.id, 'T201')
})

test('of two projections of the canonical, the one nearest its GRCh38 span stands', () => {
  const ref = reference([
    gencodeRow('ENST1.1', 1001, 2000, 'Ensembl_canonical'),
  ])
  const projections = [
    row('gene', 1, 30000, 'ID=G;gene_name=X'),
    row('transcript', 1, 30000, 'ID=Ta;source_transcript=ENST1.1'),
    row('transcript', 1, 1000, 'ID=Tb;source_transcript=ENST1.1'),
    row('exon', 1, 500, 'Parent=Ta'),
    row('exon', 29501, 30000, 'Parent=Ta'),
    row('exon', 1, 500, 'Parent=Tb'),
    row('exon', 501, 1000, 'Parent=Tb'),
  ]
  assert.equal(models(projections, ref)[0]!.id, 'Tb')
})

// HG00097#1 lacks GSTM1, and CAT projected GSTM1 onto GSTM2's exons: one
// locus, two genes, with GSTM1's alignment at 93.4% where liftoff placed GSTM2.
const gstm = reference([
  gencodeRow('ENST00000241337.9', 109668057, 109675286, 'Ensembl_canonical'),
  gencodeRow('ENST00000309851.10', 109687817, 109693745, 'Ensembl_canonical'),
])
const phantom = (gstm1Score: string, gstm1Ref = 'ENST00000309851.10') => [
  row('gene', 1001, 8000, 'ID=G2;gene_name=GSTM2'),
  row(
    'transcript',
    1001,
    8000,
    'ID=T2;source_transcript=ENST00000241337.9',
    '+',
    '100',
  ),
  row('CDS', 1101, 1300, 'Parent=T2'),
  row('CDS', 5001, 5400, 'Parent=T2'),
  row('gene', 1003, 8000, 'ID=G1;gene_name=GSTM1'),
  row(
    'transcript',
    1003,
    8000,
    `ID=T1;source_transcript=${gstm1Ref}`,
    '+',
    gstm1Score,
  ),
  row('CDS', 1101, 1300, 'Parent=T1'),
  row('CDS', 5001, 5400, 'Parent=T1'),
]

const placed = (spans: Record<string, [number, number][]>): Placements =>
  new Map(
    Object.entries(spans).map(([source, ranges]) => [
      source,
      ranges.map(([start, end]) => ({ refName: 'CM094060.1', start, end })),
    ]),
  )

test('both stay, named as CAT names them, where the walk places both, neither, or there is no walk data', () => {
  const both = placed({
    'ENST00000241337.9': [[1000, 8010]],
    'ENST00000309851.10': [[1000, 8010]],
  })
  const neither = placed({
    'ENST00000241337.9': [],
    'ENST00000309851.10': [],
  })
  for (const placements of [both, neither, undefined]) {
    const result = read(phantom('9340'), gstm, placements)
    assert.deepEqual(
      result.models.map(t => t.name),
      ['GSTM2', 'GSTM1'],
    )
    assert.equal(result.stacked, 0)
  }
})

test('of stacked GSTM2 and GSTM1, the graph keeps GSTM2 where the haplotype lacks GSTM1, though CAT aligned GSTM1 better', () => {
  const realigned = phantom('9340').map(l =>
    l.includes('ID=T2;') ? l.replace('\t100\t', '\t9200\t') : l,
  )
  const deleted = placed({
    'ENST00000241337.9': [[1000, 8010]],
    'ENST00000309851.10': [],
  })
  assert.deepEqual(
    models(realigned, gstm, deleted).map(t => t.name),
    ['GSTM2'],
  )
})

// A haplotype's DRB1 copy that CAT also called DRB5, at its default of 100
// where DRB1 scores 92%; the graph puts GRCh38's DRB5 onto the haplotype's
// other DRB gene, 60 kb away.
const drb = reference([
  gencodeRow(
    'ENST00000360004.6',
    32578775,
    32589848,
    'Ensembl_canonical',
    'chr6',
  ),
  gencodeRow(
    'ENST00000374975.4',
    32517353,
    32530287,
    'Ensembl_canonical',
    'chr6',
  ),
])
const drbCopy = [
  row('gene', 70001, 81000, 'ID=G5;gene_name=HLA-DRB5', '-'),
  row(
    'transcript',
    70001,
    81000,
    'ID=T5;source_transcript=ENST00000374975.4',
    '-',
    '100',
  ),
  row('CDS', 71001, 71300, 'Parent=T5', '-'),
  row('CDS', 78001, 78300, 'Parent=T5', '-'),
  row('gene', 70003, 81000, 'ID=G1;gene_name=HLA-DRB1', '-'),
  row(
    'transcript',
    70003,
    81000,
    'ID=T1;source_transcript=ENST00000360004.6',
    '-',
    '9200',
  ),
  row('CDS', 71001, 71300, 'Parent=T1', '-'),
  row('CDS', 78001, 78300, 'Parent=T1', '-'),
]

test('of stacked DRB1 and DRB5, the gene the graph places on the copy keeps it, though CAT scored DRB5 higher', () => {
  const graph = placed({
    'ENST00000360004.6': [[70010, 81020]],
    'ENST00000374975.4': [[10000, 23000]],
  })
  assert.deepEqual(
    models(drbCopy, drb, graph).map(t => t.name),
    ['HLA-DRB1'],
  )
})

test('a walk stretch much wider than the model, as across an insertion beside it, does not place the gene there', () => {
  const graph = placed({
    'ENST00000360004.6': [[70010, 81020]],
    'ENST00000374975.4': [[10000, 81000]],
  })
  assert.deepEqual(
    models(drbCopy, drb, graph).map(t => t.name),
    ['HLA-DRB1'],
  )
})

test('only the sources of stacked genes are asked of the graph', () => {
  const reader = catGeneModelReader(drb)
  for (const line of [
    ...drbCopy,
    row('gene', 90001, 91000, 'ID=G9;gene_name=HLA-DQA1'),
    row('transcript', 90001, 91000, 'ID=T9;source_transcript=ENST9.1'),
    row('CDS', 90101, 90900, 'Parent=T9'),
  ]) {
    reader.add(line)
  }
  assert.deepEqual(reader.stackedSources().toSorted(), [
    'ENST00000360004.6',
    'ENST00000374975.4',
  ])
})

test('genes that share coding exons in GRCh38 too, as a readthrough does, are both kept', () => {
  const readthrough = reference([
    gencodeRow('ENST00000241337.9', 109668057, 109675286, 'Ensembl_canonical'),
    gencodeRow('ENSTRT.1', 109668057, 109693745, 'Ensembl_canonical'),
  ])
  assert.deepEqual(
    models(phantom('9340', 'ENSTRT.1'), readthrough).map(t => t.name),
    ['GSTM2', 'GSTM1'],
  )
})

test('GENCODE transcripts are read with their span and canonical tag', () => {
  const ref = reference([
    '##gff-version 3',
    gencodeRow(
      'ENST00000241337.9',
      109668057,
      109675286,
      'basic,Ensembl_canonical,MANE_Select',
    ),
    gencodeRow('ENST00000369831.6', 109668022, 109709039, 'basic'),
  ])
  assert.deepEqual(ref.get('ENST00000241337.9'), {
    refName: 'chr1',
    start: 109668056,
    end: 109675286,
    canonical: true,
  })
  assert.equal(ref.get('ENST00000369831.6')?.canonical, false)
})

const gencode = (
  type: string,
  start: number,
  end: number,
  attrs: string,
  strand = '+',
) => ['chr6', 'HAVANA', type, start, end, '.', strand, '.', attrs].join('\t')

// GENCODE's order at C4A: the gene, each transcript, then its exons, CDS,
// UTRs and codons
const c4 = [
  '##gff-version 3',
  gencode('gene', 31982057, 32002681, 'ID=ENSG00000244731.10;gene_name=C4A'),
  gencode(
    'transcript',
    31982057,
    32002681,
    'ID=ENST00000428956.7;Parent=ENSG00000244731.10;transcript_id=ENST00000428956.7;tag=basic,Ensembl_canonical,MANE_Select',
  ),
  gencode('exon', 31982057, 31982200, 'Parent=ENST00000428956.7'),
  gencode('CDS', 31982100, 31982200, 'Parent=ENST00000428956.7'),
  gencode('five_prime_UTR', 31982057, 31982099, 'Parent=ENST00000428956.7'),
  gencode('exon', 32002000, 32002681, 'Parent=ENST00000428956.7'),
  gencode('CDS', 32002000, 32002500, 'Parent=ENST00000428956.7'),
  gencode('stop_codon', 32002498, 32002500, 'Parent=ENST00000428956.7'),
  gencode(
    'transcript',
    31982057,
    32002681,
    'ID=ENST00000498271.1;Parent=ENSG00000244731.10;transcript_id=ENST00000498271.1;tag=basic',
  ),
  gencode('exon', 31982057, 32002681, 'Parent=ENST00000498271.1'),
  gencode('CDS', 31982057, 32002681, 'Parent=ENST00000498271.1'),
  gencode(
    'gene',
    31999976,
    32003521,
    'ID=ENSG00000233627.2;gene_name=C4A-AS1',
    '-',
  ),
  gencode(
    'transcript',
    31999976,
    32003521,
    'ID=ENST00000418368.2;Parent=ENSG00000233627.2;transcript_id=ENST00000418368.2;tag=basic,Ensembl_canonical',
    '-',
  ),
  gencode('exon', 31999976, 32003521, 'Parent=ENST00000418368.2', '-'),
  gencode(
    'gene',
    32003600,
    32003900,
    'ID=ENSG00000290825.1;gene_name=ENSG00000290825',
  ),
  gencode(
    'transcript',
    32003600,
    32003900,
    'ID=ENST00000456328.2;Parent=ENSG00000290825.1;transcript_id=ENST00000456328.2;tag=basic,Ensembl_canonical',
  ),
  gencode('exon', 32003600, 32003900, 'Parent=ENST00000456328.2'),
]

function readGencode(gff: string[]) {
  const reader = gencodeGeneModelReader()
  for (const line of gff) {
    reader.add(line)
  }
  return reader.finish()
}

test('GRCh38 takes each named gene’s Ensembl canonical transcript, as a haplotype’s CAT projection of it does', () => {
  const { models: genes, unnamed, canonical } = readGencode(c4)
  assert.deepEqual(
    genes.map(t => [t.name, t.id]),
    [
      ['C4A', 'ENST00000428956.7'],
      ['C4A-AS1', 'ENST00000418368.2'],
    ],
  )
  assert.equal(unnamed, 1)
  assert.equal(canonical, true)
  assert.deepEqual(
    genes.map(t => bed12(t)),
    [
      'chr6\t31982056\t32002681\tC4A\t0\t+\t31982099\t32002500\t0\t2\t144,682\t0,19943',
      'chr6\t31999975\t32003521\tC4A-AS1\t0\t-\t31999975\t31999975\t0\t1\t3546\t0',
    ],
  )
})

test('GRCh38 and a haplotype keep the same transcript of a gene', () => {
  const projected = models(
    [
      row('gene', 101, 9000, 'ID=G;gene_name=C4A'),
      row(
        'transcript',
        101,
        9000,
        'ID=T1;Parent=G;source_transcript=ENST00000498271.1',
      ),
      row(
        'transcript',
        101,
        9000,
        'ID=T2;Parent=G;source_transcript=ENST00000428956.7',
      ),
      row('exon', 101, 9000, 'Parent=T1'),
      row('CDS', 101, 9000, 'Parent=T1'),
      row('exon', 101, 300, 'Parent=T2'),
      row('CDS', 151, 300, 'Parent=T2'),
    ],
    reference(c4),
  )
  assert.deepEqual(
    [projected[0]!.source, readGencode(c4).models[0]!.source],
    ['ENST00000428956.7', 'ENST00000428956.7'],
  )
})

const loff = (
  type: string,
  start: number,
  end: number,
  attrs: string,
  strand = '+',
) =>
  ['chr1_PATERNAL', 'Liftoff', type, start, end, '.', strand, '.', attrs].join(
    '\t',
  )

function readLiftoff(gff: string[]) {
  const reader = liftoffGeneModelReader()
  for (const line of gff) {
    reader.add(line)
  }
  return reader.finish()
}

test('a Liftoff gene’s MANE Select transcript stands for it over a longer isoform', () => {
  const { models: lifted } = readLiftoff([
    loff('gene', 101, 9000, 'ID=g1;gene_name=CFH;gene_biotype=protein_coding'),
    loff('transcript', 101, 9000, 'ID=g1.1;Parent=g1;origin_ID=NM_2.1'),
    loff('exon', 101, 9000, 'Parent=g1.1'),
    loff('CDS', 101, 9000, 'Parent=g1.1'),
    loff(
      'transcript',
      101,
      900,
      'ID=g1.2;Parent=g1;origin_ID=NM_1.1;tag=MANE Select',
    ),
    loff('exon', 101, 900, 'Parent=g1.2'),
    loff('CDS', 151, 850, 'Parent=g1.2'),
  ])
  assert.deepEqual(
    lifted.map(t => [t.id, t.name, t.refName]),
    [['g1.2', 'CFH', 'chr1']],
  )
})

test('without MANE Select, a Liftoff gene’s longest coding transcript stands for it, then its longest spliced one', () => {
  const { models: lifted } = readLiftoff([
    loff('gene', 1, 1000, 'ID=g1;gene_name=A'),
    loff('transcript', 1, 1000, 'ID=g1.1;Parent=g1'),
    loff('transcript', 1, 1000, 'ID=g1.2;Parent=g1'),
    loff('transcript', 1, 1000, 'ID=g1.3;Parent=g1'),
    loff('exon', 1, 1000, 'Parent=g1.1'),
    loff('exon', 1, 500, 'Parent=g1.2'),
    loff('CDS', 1, 400, 'Parent=g1.2'),
    loff('exon', 1, 600, 'Parent=g1.3'),
    loff('CDS', 1, 400, 'Parent=g1.3'),
  ])
  assert.equal(lifted[0]!.id, 'g1.3')
})

// Liftoff's GFF3 is in transcript order, so a gene's second transcript can
// follow the next gene's row
test('a Liftoff transcript after the next gene’s row still belongs to its own gene', () => {
  const { models: lifted } = readLiftoff([
    loff('gene', 1, 5000, 'ID=g1;gene_name=A'),
    loff('transcript', 1, 1000, 'ID=g1.1;Parent=g1'),
    loff('exon', 1, 1000, 'Parent=g1.1'),
    loff('gene', 2001, 2500, 'ID=g2;gene_name=B'),
    loff('transcript', 2001, 2500, 'ID=g2.1;Parent=g2'),
    loff('exon', 2001, 2500, 'Parent=g2.1'),
    loff('transcript', 3001, 5000, 'ID=g1.2;Parent=g1'),
    loff('exon', 3001, 5000, 'Parent=g1.2'),
  ])
  assert.deepEqual(
    lifted.map(t => [t.name, t.id]),
    [
      ['A', 'g1.2'],
      ['B', 'g2.1'],
    ],
  )
})

test('a Liftoff pseudogene without transcripts is one non-coding block over the gene', () => {
  const { models: lifted } = readLiftoff([
    loff(
      'gene',
      60894,
      61517,
      'ID=g6;gene_name=MTCO1P40;gene_biotype=pseudogene',
      '-',
    ),
  ])
  assert.equal(
    bed12(lifted[0]!),
    'chr1\t60893\t61517\tMTCO1P40\t0\t-\t60893\t60893\t0\t1\t624\t0',
  )
})

test('a Liftoff gene without a symbol, a gene cluster and a gene over 5 Mb are dropped', () => {
  const result = readLiftoff([
    loff('gene', 1, 100, 'ID=g1;gene_name=LOC124900618'),
    loff('gene', 101, 200, 'ID=g2;gene_name=XLOC_007697'),
    loff('gene', 201, 300, 'ID=g3;gene_name=TCONS_00068220'),
    loff('gene', 301, 400, 'ID=g4;gene_biotype=lncRNA'),
    loff('gene', 401, 210000, 'ID=g5;gene_name=PCDHA@;gene_biotype=other'),
    loff('gene', 1, MAX_GENE_SPAN + 2, 'ID=g6;gene_name=BIG'),
    loff('gene', 501, 600, 'ID=g7;gene_name=LOC84773-CYHR1'),
  ])
  assert.deepEqual(
    result.models.map(t => t.name),
    ['LOC84773-CYHR1'],
  )
  assert.deepEqual([result.unnamed, result.clusters, result.tooLong], [4, 1, 1])
})

// KLRC2 on HG002#1: two tandem gene rows, and one transcript of the second
// spans both
test('a Liftoff transcript past its gene row is passed over for one inside it, else the gene row', () => {
  const { models: lifted } = readLiftoff([
    loff('gene', 1001, 5000, 'ID=g1;gene_name=KLRC2'),
    loff('gene', 16001, 20000, 'ID=g2;gene_name=KLRC2'),
    loff('transcript', 1001, 20000, 'ID=g2.2;Parent=g2;tag=MANE Select'),
    loff('exon', 1001, 2000, 'Parent=g2.2'),
    loff('exon', 16001, 20000, 'Parent=g2.2'),
    loff('CDS', 1001, 2000, 'Parent=g2.2'),
    loff('CDS', 16001, 20000, 'Parent=g2.2'),
    loff('transcript', 16001, 20000, 'ID=g2.1;Parent=g2'),
    loff('exon', 16001, 20000, 'Parent=g2.1'),
    loff('gene', 30001, 31000, 'ID=g3;gene_name=X'),
    loff('transcript', 29001, 31000, 'ID=g3.1;Parent=g3'),
    loff('exon', 29001, 31000, 'Parent=g3.1'),
  ])
  assert.deepEqual(
    lifted.map(t => [t.id, t.start, t.end]),
    [
      ['g1', 1000, 5000],
      ['g2.1', 16000, 20000],
      ['g3', 30000, 31000],
    ],
  )
})

test('a Liftoff exon before its transcript is refused', () => {
  assert.throws(
    () =>
      readLiftoff([
        loff('gene', 1, 100, 'ID=g1;gene_name=A'),
        loff('exon', 1, 100, 'Parent=g1.1'),
        loff('transcript', 1, 100, 'ID=g1.1;Parent=g1'),
      ]),
    /precedes its transcript/,
  )
})

test('a published row read back prints the row it was', () => {
  for (const published of [
    'CM1.1\t100\t900\tCYP2D6\t0\t-\t150\t410\t0\t3\t60,10,40\t0,300,760',
    'CM1.1\t950\t990\tNDUFA6-DT\t0\t+\t950\t950\t0\t1\t40\t0',
    'CM1.1\t950\t990\tDDT\t1\t+\t950\t990\t0\t1\t40\t0',
  ]) {
    assert.equal(bed12(bed12Model(published)), published)
  }
  assert.deepEqual(
    bed12Model(
      'CM1.1\t100\t900\tCYP2D6\t0\t-\t150\t410\t0\t3\t60,10,40\t0,300,760',
    ).cds,
    [
      [150, 160],
      [400, 410],
    ],
  )
  assert.throws(() => bed12Model('CM1.1\t100\t900\tCYP2D6'))
})

test('a score of 1 says that the annotation missed the gene', () => {
  const missed = (score: number) =>
    bed12Model(`CM1.1\t950\t990\tDDT\t${score}\t+\t950\t990\t0\t1\t40\t0`)
      .missed
  assert.equal(missed(1), true)
  assert.equal(missed(0), undefined)
})
