import assert from 'node:assert'
import { test } from 'node:test'

import { bed12 } from './pangenomeGeneModels.ts'
import {
  GENE_LOCI,
  altTranscriptReader,
  mergeLocusModels,
  nameHits,
  spliced,
  windowHit,
} from './pangenomeLocusGenes.ts'

import type { CatTranscript, GeneModel } from './pangenomeGeneModels.ts'
import type { AltTranscript, WindowHit } from './pangenomeLocusGenes.ts'

const gffRow = (type: string, start: number, end: number, id: string) =>
  [
    'KI270879.1',
    'HAVANA',
    type,
    start,
    end,
    '.',
    '-',
    '.',
    `Parent=${id};transcript_id=${id}`,
  ].join('\t')

test('the exons and CDS of the named alt-contig transcripts are read', () => {
  const r = altTranscriptReader(new Set(['ENST1.1']))
  for (const line of [
    gffRow('transcript', 11, 26, 'ENST1.1'),
    gffRow('exon', 21, 26, 'ENST1.1'),
    gffRow('CDS', 21, 23, 'ENST1.1'),
    gffRow('exon', 11, 14, 'ENST1.1'),
    gffRow('exon', 11, 26, 'ENST2.1'),
  ]) {
    r.add(line)
  }
  assert.deepEqual(
    [...r.transcripts.values()],
    [
      {
        id: 'ENST1.1',
        refName: 'KI270879.1',
        strand: '-',
        exons: [
          [20, 26],
          [10, 14],
        ],
        cds: [[20, 23]],
      },
    ],
  )
})

// a minus-strand transcript whose CDS spans its one intron
const alt: AltTranscript = {
  id: 'ENST1.1',
  refName: 'KI270879.1',
  strand: '-',
  exons: [
    [20, 26],
    [10, 14],
  ],
  cds: [
    [20, 23],
    [12, 14],
  ],
}

// KI270879.1 from base 10
const basesOf = (start: number, end: number) =>
  'ACGTNNNNNNGGATCC'.slice(start - 10, end - 10)

test('a minus-strand transcript reads 5′ to 3′, with its CDS in transcript coordinates', () => {
  assert.deepEqual(spliced(alt, basesOf), {
    bases: 'GGATCCACGT',
    cds: [3, 8],
  })
})

// that transcript spliced onto a window at CM094073.1:1000, reverse strand
const paf = [
  'ENST1.1',
  10,
  0,
  10,
  '-',
  'CM094073.1:1000-2000',
  1000,
  100,
  160,
  10,
  10,
  60,
  'NM:i:0',
  'cg:Z:4M50N6M',
].join('\t')

test('a spliced hit becomes a model in contig coordinates, its exons split at the introns and its CDS mapped through the cigar', () => {
  const hit = windowHit(paf, 'GSTT1', [3, 8])
  assert.equal(
    bed12(hit.model),
    'CM094073.1\t1100\t1160\tGSTT1\t0\t-\t1102\t1157\t0\t2\t4,6\t0,54',
  )
  assert.deepEqual(hit.model.cds, [
    [1102, 1104],
    [1154, 1157],
  ])
  assert.equal(hit.identity, 1)
  assert.equal(hit.coverage, 1)
})

test('given the transcript’s introns, a gap elsewhere is part of its exon', () => {
  // a gap 4 bases before the transcript's end, and one 7 before it
  const line = paf.replace('4M50N6M', '4M50N3M20N3M')
  const exons = (introns?: number[]) =>
    windowHit(line, 'GSTT1', [3, 8], introns).model.exons
  assert.equal(exons().length, 3)
  assert.deepEqual(exons([6]), [
    [1100, 1104],
    [1154, 1180],
  ])
  assert.deepEqual(exons([4]), [
    [1100, 1157],
    [1177, 1180],
  ])
  assert.deepEqual(exons([]), [[1100, 1180]])
  // its bases count as coding
  assert.deepEqual(windowHit(line, 'GSTT1', [3, 8], []).model.cds, [
    [1102, 1157],
  ])
})

test('bases that an alignment skips beside an intron are intron', () => {
  // FGFR1 has an intron that starts with GA. minimap2 skips four bases to start
  // it at a GT, and the exon before it would end four bases late
  for (const cigar of ['4M4D46N6M', '4M46N4D6M', '4M2D44N4D6M']) {
    const { model } = windowHit(
      paf.replace('4M50N6M', cigar),
      'FGFR1',
      [3, 8],
      [6],
    )
    assert.deepEqual(model.exons, windowHit(paf, 'FGFR1', [3, 8]).model.exons)
    assert.deepEqual(model.cds, [
      [1102, 1104],
      [1154, 1157],
    ])
  }
  // and inside an exon they are not
  assert.deepEqual(
    windowHit(paf.replace('4M50N6M', '4M46N3M4D3M'), 'FGFR1', [3, 8], [6]).model
      .exons,
    [
      [1100, 1104],
      [1150, 1160],
    ],
  )
})

test('a pseudogene, with no CDS, gives a model with none', () => {
  const { cds } = spliced({ ...alt, cds: [] }, basesOf)
  assert.deepEqual(windowHit(paf, 'KIR2DP1', cds).model.cds, [])
})

test('the KIR locus replaces every KIR gene of the cluster and not KIR3DX1 beside it', () => {
  const { genes, replaces } = GENE_LOCI.find(locus => locus.id === 'kir')!
  assert.ok(replaces)
  for (const gene of Object.keys(genes)) {
    assert.match(gene, replaces)
  }
  assert.doesNotMatch('KIR3DX1', replaces)
})

const hit = (
  gene: string,
  start: number,
  end: number,
  identity: number,
  coverage = 1,
): WindowHit => ({
  gene,
  identity,
  coverage,
  model: {
    id: `${gene}@${start}`,
    name: gene,
    refName: 'CM094070.1',
    start,
    end,
    strand: '-',
    exons: [[start, end]],
    cds: [],
    source: gene,
    goodness: identity * 100,
  },
})

test('the best-aligned candidate names a copy, and a copy aligned short or poorly gets no model', () => {
  const named = nameHits([
    hit('KIR2DL3', 105, 195, 0.97),
    hit('KIR2DL2', 100, 200, 0.99),
    hit('KIR2DL2', 500, 600, 0.99, 0.5),
    hit('KIR2DL2', 800, 900, 0.93),
  ])
  assert.deepEqual(
    named.map(h => [h.gene, h.model.start]),
    [['KIR2DL2', 100]],
  )
})

const cat = (name: string, start: number, end: number): CatTranscript => ({
  ...hit(name, start, end, 1).model,
  goodness: 100,
})

test('a locus model replaces the CAT models of its family it overlaps, and no others', () => {
  const merged = mergeLocusModels(
    [
      cat('GSTT2', 2000, 3000),
      cat('LINC01', 2500, 2600),
      cat('GSTT4', 20000, 27000),
    ],
    [{ ...cat('GSTT1', 1000, 9000), locus: 'gstt1' }],
    [
      {
        id: 'gstt1',
        window: { refName: 'chr22', start: 0, end: 1 },
        genes: {},
        replaces: /^GSTT/,
      },
    ],
  )
  assert.deepEqual(
    merged.map(t => t.name),
    ['LINC01', 'GSTT4', 'GSTT1'],
  )
})

const coding = (name: string, start: number, end: number, strand = '-') => ({
  ...cat(name, start, end),
  strand,
  cds: [[start, end]] as [number, number][],
})

test('a locus that replaces nothing adds a copy only where CAT has no coding gene', () => {
  const merged = mergeLocusModels(
    [coding('CYP2D6', 1000, 5000), cat('NDUFA6-DT', 14000, 16000)],
    [
      { ...coding('CYP2D7', 1000, 5000), locus: 'cyp2d6' },
      { ...coding('CYP2D6', 13000, 17000), locus: 'cyp2d6' },
    ],
    [
      {
        id: 'cyp2d6',
        window: { refName: 'chr22', start: 0, end: 1 },
        genes: {},
      },
    ],
  )
  assert.deepEqual(
    merged.map(t => [t.name, t.start]),
    [
      ['CYP2D6', 1000],
      ['NDUFA6-DT', 14000],
      ['CYP2D6', 13000],
    ],
  )
})

test('two genes whose ends overlap on opposite strands are both kept, and each replaces its own', () => {
  const ddt = GENE_LOCI.find(locus => locus.id === 'ddt')!
  // HG01243#1, where CAT's one DDTL is DDT
  const hits = [
    coding('DDT', 18_718_264, 18_721_336, '+'),
    coding('DDTL', 18_720_149, 18_725_799, '-'),
  ].map(model => ({ ...hit(model.name, 0, 1, 0.99), model }))
  assert.deepEqual(
    nameHits(hits).map(h => h.gene),
    ['DDT', 'DDTL'],
  )
  const merged = (annotated: GeneModel[], found: CatTranscript[]) =>
    mergeLocusModels(
      annotated,
      found.map(model => ({ ...model, locus: 'ddt' })),
      [ddt],
    ).map(t => `${t.name} ${t.start} ${t.strand}`)
  assert.deepEqual(
    merged(
      [coding('DDTL', 18_718_264, 18_723_914, '+')],
      hits.map(h => h.model),
    ),
    ['DDT 18718264 +', 'DDTL 18720149 -'],
  )
  // HG00097#1, whose DDTL is too short to be found again
  assert.deepEqual(
    merged(
      [coding('DDTL', 21_895_305, 21_896_709, '+')],
      [coding('DDT', 21_895_522, 21_898_583, '-')],
    ),
    ['DDTL 21895305 +', 'DDT 21895522 -'],
  )
})

test('a coding gene on the other strand does not keep a locus from adding a copy', () => {
  const merged = mergeLocusModels(
    [coding('TNXB', 1000, 5000, '-')],
    [{ ...coding('C4B', 1000, 5000, '+'), locus: 'c4' }],
  )
  assert.deepEqual(
    merged.map(t => t.name),
    ['TNXB', 'C4B'],
  )
})

test('a hybrid that a published file names for both genes is replaced, not added again', () => {
  const merged = mergeLocusModels(
    [coding('CYP2D6/CYP2D7', 1000, 5000), coding('CYP2D8P', 6000, 9000)],
    [{ ...coding('CYP2D7', 1000, 5000), locus: 'cyp2d6' }],
  )
  assert.deepEqual(
    merged.map(t => t.name),
    ['CYP2D8P', 'CYP2D7'],
  )
})
