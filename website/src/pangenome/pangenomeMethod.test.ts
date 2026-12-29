import assert from 'node:assert'
import { test } from 'node:test'

import {
  BOVINE_DATASET,
  DOG_DATASET,
  HPRC_DATASET,
  PANGENOME_DATASETS,
  RICE_DATASET,
  TOMATO_DATASET,
} from './pangenomeDataset.ts'
import { FOLD_BELOW_BP } from './pangenomeGraphLayout.ts'
import { haplotypeCounts } from './pangenomeHaplotypeCounts.ts'
import { methodLines } from './pangenomeMethod.ts'
import { bp, foldCaption } from './pangenomeProse.ts'
import { STRUCTURAL_BP } from './pangenomeSvStates.ts'

const said = (lines: { term: string; text: string }[]) =>
  Object.fromEntries(lines.map(l => [l.term, l.text]))

test('a walk header groups haplotypes by sample and sets CHM13 apart', () => {
  assert.deepEqual(
    haplotypeCounts(['A#1', 'A#2', 'B#1', 'CHM13#0', 'C#1', 'C#2']),
    {
      haplotypes: 5,
      samples: [
        [2, 2],
        [1, 1],
      ],
      excluded: ['CHM13'],
    },
  )
})

test('a sidecar header is one haplotype per assembly', () => {
  assert.deepEqual(haplotypeCounts(['ANG', 'BIS', 'YAK']), {
    haplotypes: 3,
    samples: [[1, 3]],
    excluded: [],
  })
})

test("each panel description's leading count is the header's", () => {
  for (const d of PANGENOME_DATASETS) {
    const lead = /^\d+/.exec(d.panelDescription)?.[0]
    const { haplotypes, samples } = d.haplotypeCounts
    const sampleCount = samples.reduce((n, [, s]) => n + s, 0)
    assert.ok(
      lead === undefined || [haplotypes, sampleCount].includes(Number(lead)),
      `${d.id}: "${d.panelDescription}" against ${haplotypes} haplotypes of ${sampleCount} samples`,
    )
  }
})

test('HPRC states its haplotypes, CHM13, the row rule and what its lanes draw', () => {
  assert.deepEqual(said(methodLines(HPRC_DATASET)), {
    Graph:
      'Minigraph-Cactus release 2 (v2.1), built by the Human Pangenome Reference Consortium',
    Reference: 'GRCh38',
    Panel:
      '231 phased diploid assemblies from diverse human populations; 462 haplotypes, two per sample',
    Forms: "Read from each haplotype's walk through the graph",
    'Left out':
      'CHM13, a second reference; at CFH / CFHR, 11 haplotypes the graph draws wrongly and 2 whose assembly is misjoined there; at HP, 8 haplotypes the graph draws wrongly; at PGA3/4/5, 5 haplotypes the graph draws wrongly',
    Rows: 'A form fewer than 5 haplotypes share has no row of its own',
    'Without rows':
      'How many haplotypes differ from GRCh38 at each base; one with other sequence in place of a stretch skips if that is shorter, adds if it is longer, and is unknown if it is about as long, since a walk has lengths and no bases',
    Lanes:
      "One canonical coding model per gene: GENCODE v48's on GRCh38, CAT's by the same rules on each haplotype, and JHU's Liftoff of RefSeq on HG002; a gene that CAT left out is added only where the haplotype's own sequence has it whole",
    Terms:
      'A haplotype is one assembled copy of a genome; unknown means its walk covers that stretch of GRCh38 twice or not at all, or crosses a gap in the assembly, a gap in GRCh38 or a part of the assembly that the graph left out, or skips a stretch that the assembly has near by',
  })
})

test('unknown is a stretch that the assembly has near by where the graph has a list of those, hosted or built in', () => {
  const near = / left out, or skips a stretch that the assembly has near by$/
  assert.match(said(methodLines(DOG_DATASET)).Terms!, near)
  assert.match(said(methodLines(RICE_DATASET)).Terms!, / left out$/)
})

test('a mixed panel counts its samples by haplotypes, and a small one has no row rule', () => {
  const lines = said(methodLines(DOG_DATASET))
  assert.equal(
    lines.Panel,
    '25 NCBI assemblies of 16 dogs, two wolves and two dingoes; 25 haplotypes: two from each of 5 samples, one from each of 15',
  )
  assert.equal(lines.Rows, undefined)
  assert.match(lines['Without rows']!, /differ from canFam4 at each base/)
  // a page that reads no walks has no strip
  assert.equal(said(methodLines(TOMATO_DATASET))['Without rows'], undefined)
})

test('a sidecar says which caller read its assemblies, and whether each call was checked', () => {
  const tomato = said(methodLines(TOMATO_DATASET))
  assert.match(tomato.Forms!, /minigraph --call, .*own sequence$/)
  assert.equal(
    tomato.Terms,
    'A haplotype is one assembly; unknown means it does not align well across that site, there is a gap in the assembly or in Micro-Tom there, or another change lies too close to tell the two apart',
  )
  const cattle = said(methodLines(BOVINE_DATASET))
  assert.match(cattle.Forms!, /vg deconstruct/)
  assert.doesNotMatch(cattle.Forms!, /own sequence/)
  assert.equal(
    cattle.Terms,
    'A haplotype is one assembly; unknown means it does not align across that site',
  )
})

test("a GenArk reference names its accession, a UCSC one its README's only", () => {
  assert.equal(
    said(methodLines(TOMATO_DATASET)).Reference,
    'Micro-Tom, GCF_036512215.1',
  )
  assert.equal(said(methodLines(DOG_DATASET)).Reference, 'canFam4')
})

test('the fold repeats none of the thresholds the page already states', () => {
  for (const d of PANGENOME_DATASETS) {
    const text = methodLines(d)
      .map(l => l.text)
      .join(' ')
    assert.ok(!text.includes(foldCaption(FOLD_BELOW_BP) ?? '-'), d.id)
    assert.ok(!text.includes(bp(STRUCTURAL_BP)), d.id)
  }
})
