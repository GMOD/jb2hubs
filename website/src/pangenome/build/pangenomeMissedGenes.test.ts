import assert from 'node:assert'
import { test } from 'node:test'

import { bed12Model } from './pangenomeGeneModels.ts'
import {
  codingPlace,
  falseCopyReader,
  intronsOf,
  isAnnotated,
  isNearest,
  isWhole,
  lacking,
  missedHere,
  sharing,
} from './pangenomeMissedGenes.ts'

import type { GeneModel } from './pangenomeGeneModels.ts'
import type { WindowHit } from './pangenomeLocusGenes.ts'
import type { CodingPlace } from './pangenomeMissedGenes.ts'

// A gene of two exons, 10 and 20 bases with 30 between, whose coding span is all
// of it unless given
const gene = (
  name: string,
  start: number,
  {
    strand = '+',
    refName = 'ctg',
    coding = [start, start + 60] as [number, number],
  } = {},
) =>
  bed12Model(
    [
      refName,
      start,
      start + 60,
      name,
      0,
      strand,
      ...coding,
      0,
      2,
      '10,20',
      '0,40',
    ].join('\t'),
  )
const pseudogene = (name: string, start: number) =>
  gene(name, start, { coding: [start, start] })

const names = (models: GeneModel[]) => models.map(m => m.name)

test('a file lacks the GRCh38 coding genes it has no coding model of, and chrM and chrY are not asked for', () => {
  const chr1 = { refName: 'chr1' }
  const reference = [
    gene('CDK12', 100, chr1),
    gene('MALL', 200, chr1),
    gene('NPHP1', 300, chr1),
    gene('DAZ1', 100, { refName: 'chrY' }),
    gene('MT-ND1', 100, { refName: 'chrM' }),
    { ...pseudogene('MALLP1', 400), refName: 'chr1' },
  ]
  assert.deepEqual(
    names(lacking(reference, [pseudogene('MALL', 5000), gene('NPHP1', 6000)])),
    ['CDK12', 'MALL'],
  )
})

// 30 coding bases in two exons, on the forward strand of a contig from base 100
const CODING = 'ATGGCTGCTGCTGCTGCTGCTGCTGCTTAA'
const contig = (coding = CODING) =>
  `${coding.slice(0, 10)}${'N'.repeat(30)}${coding.slice(10)}`

const hit = (model: GeneModel, identity = 1, coverage = 1): WindowHit => ({
  gene: model.name,
  identity,
  coverage,
  model: { ...model, source: model.name, goodness: 100 },
})

const CDK12 = gene('CDK12', 5000, { refName: 'chr17' })
const found = ({
  hits = [hit(gene('CDK12', 100))],
  bases = contig(),
  own = [] as GeneModel[],
  sharers = [] as string[],
}) =>
  missedHere(CDK12, hits, bases, 100, own, sharers).map(g => [
    g.model.start,
    g.bases.slice(...g.cds),
  ])

test('a gene that aligns, is drawn as nothing else and is whole is missed', () => {
  assert.deepEqual(found({}), [[100, CODING]])
})

test('test 1: a gene is missed only where it aligns at 95% over 90%', () => {
  const model = gene('CDK12', 100)
  assert.deepEqual(found({ hits: [hit(model, 0.94)] }), [])
  assert.deepEqual(found({ hits: [hit(model, 1, 0.89)] }), [])
})

test('test 2: a gene whose coding bases the file draws as another is not missed', () => {
  assert.deepEqual(found({ own: [gene('CDK13', 140)] }), [])
  // on either strand
  assert.deepEqual(found({ own: [gene('CDK13', 140, { strand: '-' })] }), [])
  // unless the two share coding bases on GRCh38 too
  const own = [gene('UGT1A3', 140)]
  assert.equal(found({ own, sharers: ['UGT1A3'] }).length, 1)
  assert.deepEqual(
    found({ own: [...own, gene('CDK13', 140)], sharers: ['UGT1A3'] }),
    [],
  )
})

test('a pseudogene there, a gene in an intron and one on another contig hide no gene', () => {
  const own = [
    pseudogene('MALLP1', 100),
    gene('INTRON1', 110, { coding: [110, 118] }),
    gene('ELSEWHERE', 100, { refName: 'other' }),
  ]
  assert.equal(found({ own }).length, 1)
})

test('test 3: a gene whose coding sequence is broken here is not missed', () => {
  for (const broken of [
    'ATCGCTGCTGCTGCTGCTGCTGCTGCTTAA',
    'ATGGCTGCTTAAGCTGCTGCTGCTGCTTAA',
    'ATGGCTGCTGCTGCTGCTGCTGCTGCTTCA',
    'ATGGCTGCTGCTGCTGCTGCTGCTGCTAAG',
  ]) {
    assert.deepEqual(found({ bases: contig(broken) }), [], broken)
  }
})

test('the coding sequence is read on the gene’s own strand', () => {
  const flipped = 'TTAAGCAGCAGCAGCAGCAGCAGCAGCCAT'
  const model = gene('CDK12', 100, { strand: '-' })
  assert.deepEqual(found({ hits: [hit(model)], bases: contig(flipped) }), [
    [100, CODING],
  ])
})

test('a whole coding sequence is in frame, stops at its end, and is 98% as long as GRCh38’s', () => {
  const coding = (codons: number, end = 'TGA') =>
    `ATG${'GCT'.repeat(codons - 2)}${end}`
  assert.ok(isWhole(coding(98), 300))
  assert.ok(isWhole(coding(120, 'TAG'), 300))
  assert.ok(!isWhole(coding(97), 300))
  assert.ok(!isWhole(`${coding(100)}G`, 300))
  assert.ok(!isWhole(`${coding(99)}GCT`, 300))
  assert.ok(!isWhole('', 0))
})

test('introns are placed in the transcript from its own start', () => {
  assert.deepEqual(intronsOf(gene('CDK12', 100)), [10])
  assert.deepEqual(intronsOf(gene('CDK12', 100, { strand: '-' })), [20])
  assert.deepEqual(intronsOf({ ...CDK12, exons: [[5000, 5060]] }), [])
})

test('the genes that share coding bases with one are named, on either strand', () => {
  const chr9 = (start: number, strand: string) => ({
    ...gene(`G${start}`, start, { strand }),
    refName: 'chr9',
  })
  assert.deepEqual(
    sharing(chr9(100, '+'), [
      chr9(145, '-'),
      chr9(120, '+'),
      chr9(900, '+'),
      gene('ctg', 100),
    ]),
    ['G145'],
  )
})

// a transcript of 100 bases, 30 to 90 of them coding, aligned from base 1000
const paf = (strand: string, qstart: number, qend: number, cigar: string) =>
  [0, 100, qstart, qend, strand, '17', 9e6, 1000, 2000, 80, 90, 60]
    .concat(`cg:Z:${cigar}`)
    .join('\t')

test('only the coding part of a transcript counts in how it differs from a place', () => {
  // mismatches before and in the coding part, then an intron and the rest
  assert.deepEqual(
    codingPlace(paf('+', 0, 100, '9=1X39=1X10=500N40='), [30, 90]),
    {
      refName: '17',
      start: 1030,
      end: 1590,
      differences: 1,
    },
  )
  // the same alignment read from the other end
  assert.deepEqual(
    codingPlace(paf('-', 0, 100, '9=1X39=1X10=500N40='), [10, 70]),
    {
      refName: '17',
      start: 1030,
      end: 1590,
      differences: 1,
    },
  )
})

test('coding bases that are left out, and bases of the place that are skipped, are differences', () => {
  const differences = (qstart: number, qend: number, cigar: string) =>
    codingPlace(paf('+', qstart, qend, cigar), [30, 90])?.differences
  assert.equal(differences(35, 100, '65='), 5)
  assert.equal(differences(0, 80, '80='), 10)
  assert.equal(differences(0, 100, '40=6D60='), 6)
  assert.equal(differences(0, 100, '40=6I54='), 6)
  assert.equal(differences(0, 100, '20=6D80='), 0)
  assert.equal(differences(0, 20, '20='), undefined)
})

test('test 4: a gene is missed only where it fits its own transcript best, and a tie is no fit', () => {
  const at = (refName: string, start: number, differences: number) => ({
    refName,
    start,
    end: start + 60,
    differences,
  })
  const own = { ...at('chr17', 5000, 3), gene: 'CDK12' }
  const nearest = (...places: CodingPlace[]) =>
    isNearest(
      'CDK12',
      places,
      [CDK12, { ...CDK12, refName: 'chrY' }],
      [{ refName: 'chr21', start: 0, end: 9000 }],
    )
  assert.ok(nearest(own))
  assert.ok(nearest(own, at('chr17', 100, 4)))
  // another place is nearer, or as near, with a gene on it or none
  assert.ok(!nearest(own, at('chr17', 100, 2)))
  assert.ok(!nearest(own, at('chr2', 5000, 3)))
  assert.ok(!nearest(own, { ...at('chr17', 100, 3), gene: 'CDK13' }))
  // it aligns to no transcript of the gene
  assert.ok(!nearest(at('chr17', 5000, 0)))
  assert.ok(!nearest())
  // so does a readthrough of the gene, which has the same bases
  assert.ok(!nearest(own, { ...at('chr17', 4990, 3), gene: 'CDK12-NEUROD2' }))
  // the gene's own place, and one that runs on past it
  assert.ok(nearest(own, at('chr17', 5000, 0), at('chr17', 5050, 0)))
  // its copy on chrY, and a false copy
  assert.ok(nearest(own, at('chrY', 5000, 3), at('chr21', 8950, 0)))
})

test('test 5: a gene is missed only where Liftoff has it, by name, strand and half its coding bases', () => {
  const model = gene('CDK12', 100)
  const annotated = (...liftoff: GeneModel[]) =>
    isAnnotated(model, liftoff, ['CDK12', 'CDK12-AS1'], new Set(['SIK1']))
  assert.ok(annotated(gene('CDK13', 900), gene('CDK12', 100)))
  assert.ok(annotated(gene('CDK12', 100, { coding: [100, 145] })))
  assert.ok(!annotated())
  assert.ok(!annotated(gene('CDK13', 100)))
  assert.ok(!annotated(gene('CDK12-AS1', 100)))
  assert.ok(!annotated(gene('CDK12', 100, { strand: '-' })))
  assert.ok(!annotated(gene('CDK12', 100, { refName: 'other' })))
  assert.ok(!annotated(gene('CDK12', 100, { coding: [100, 144] })))
  assert.ok(!annotated(pseudogene('CDK12', 100)))
  // some of its coding bases are another gene's
  assert.ok(!annotated(gene('CDK12', 100), gene('CDK13', 90)))
  assert.ok(annotated(gene('CDK12', 100), gene('CDK12-AS1', 90)))
})

test('Liftoff is not asked for a gene that GRCh38 has twice by mistake', () => {
  assert.ok(isAnnotated(gene('SIK1', 100), [], ['SIK1'], new Set(['SIK1'])))
})

test('the false copies and the genes they double are read from GENCODE', () => {
  const row = (type: string, start: number, attributes: string) =>
    ['chr21', 'HAVANA', type, start, start + 9, '.', '-', '.', attributes].join(
      '\t',
    )
  const reader = falseCopyReader()
  for (const line of [
    '##gff-version 3',
    row(
      'gene',
      1,
      'gene_id=ENSG1.6;gene_type=artifact;gene_name=ENSG1;artif_dupl=real_copy_is_ENSG2',
    ),
    row('exon', 1, 'gene_id=ENSG1.6;gene_type=artifact;gene_name=ENSG1'),
    row('gene', 101, 'gene_id=ENSG2.3;gene_type=protein_coding;gene_name=CBS'),
    row('gene', 201, 'gene_id=ENSG3.1;gene_type=lncRNA;gene_name=ENSG3'),
  ]) {
    reader.add(line)
  }
  assert.deepEqual(reader.copies, [{ refName: 'chr21', start: 0, end: 10 }])
  assert.deepEqual(reader.doubled(), new Set(['CBS']))
})
