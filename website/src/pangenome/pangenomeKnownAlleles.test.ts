import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import {
  ARABIDOPSIS_DATASET,
  BOVINE_DATASET,
  MOUSE_DATASET,
  PANGENOME_DATASETS,
  RICE_DATASET,
} from './pangenomeDataset.ts'
import {
  drawnChangeOf,
  knownAllelesFile,
  knownAllelesGff3,
  knownAllelesTrack,
  leadAllele,
  knownAllelesUrl,
  ownAlleleOf,
} from './pangenomeKnownAlleles.ts'
import { sizedChange } from './pangenomeMarks.ts'

import type { ChangeMark } from './pangenomeMarks.ts'

// Fourteen alleles under 50 bp that a page named until 2026-12-29. The hosted human
// track has them until it is written and uploaded again, and no page opens it for them
const NO_LONGER_NAMED =
  /\tID=(mthfr-(a1298c|c677t)|pcsk9-r46l|cyp2c19-(17|2|3)|hbb-[cs]|apoe-e[24]|ccr5-d32|htt-cag|tnf-308a|fmr1-cgg);/

test('each committed track is what its alleles write', () => {
  for (const d of PANGENOME_DATASETS) {
    assert.equal(
      readFileSync(knownAllelesFile(d), 'utf8')
        .split('\n')
        .filter(line => !NO_LONGER_NAMED.test(line))
        .join('\n'),
      knownAllelesGff3(d.knownAlleles),
      `${knownAllelesFile(d)} is stale: node src/pangenome/build/generatePangenomeKnownAlleles.ts`,
    )
  }
})

test('every allele is on a graph sequence and cites a paper', () => {
  for (const d of PANGENOME_DATASETS) {
    const ids = d.knownAlleles.map(a => a.id)
    assert.equal(new Set(ids).size, ids.length, d.id)
    for (const a of d.knownAlleles) {
      assert.ok(
        d.graphBrowser.chromosomes.some(c => c.name === a.chrom),
        `${a.id}: ${a.chrom}`,
      )
      assert.ok(a.start < a.end, a.id)
      assert.ok(a.citations.length > 0, a.id)
      for (const c of a.citations) {
        assert.match(c.url, /^https:\/\//, a.id)
      }
    }
  }
})

test('the track sits beside the graph config, and only where an allele is', () => {
  assert.equal(
    knownAllelesUrl(BOVINE_DATASET),
    'https://jbrowse.org/pangenome/bovine-arsucd12/known-alleles.gff3',
  )
  assert.equal(
    knownAllelesFile(BOVINE_DATASET),
    'pangenome-config/bovine-arsucd12/known-alleles.gff3',
  )
  assert.equal(
    knownAllelesTrack(BOVINE_DATASET, {
      chrom: 'chr1',
      start: 2_428_400,
      end: 2_430_300,
    })?.adapter.uri,
    knownAllelesUrl(BOVINE_DATASET),
  )
  assert.equal(
    knownAllelesTrack(BOVINE_DATASET, { chrom: 'chr2', start: 0, end: 1000 }),
    undefined,
  )
})

const mark = ({
  kind = 'insertion',
  start = 0,
  end = 0,
  delta = 0,
}: {
  kind?: ChangeMark['kind']
  start?: number
  end?: number
  delta?: number
}) => sizedChange(kind, { site: 0, start, end }, delta)

test('a mark is a known allele by place, direction and size', () => {
  const alleles = BOVINE_DATASET.knownAlleles
  const label = (m: ChangeMark) => drawnChangeOf(m, alleles)?.drawn.label
  // the sidecar's Celtic polled record
  assert.equal(
    label(mark({ start: 2_429_328, end: 2_429_335, delta: 200 })),
    'Celtic polled',
  )
  // KIT's long and intermediate alleles stay apart
  const kit = { start: 70_052_678, end: 70_052_679 }
  assert.equal(label(mark({ ...kit, delta: 6900 })), 'KIT long (ancestral)')
  assert.equal(label(mark({ ...kit, delta: 6000 })), 'KIT intermediate')
  assert.equal(label(mark({ ...kit, delta: 4000 })), undefined)
  assert.equal(
    label(mark({ ...kit, kind: 'deletion', delta: -6900 })),
    undefined,
  )
  assert.equal(
    label(
      mark({
        start: 63_639_811,
        end: 63_648_215,
        kind: 'replacement',
        delta: -8350,
      }),
    ),
    'no L1-BT at ASIP',
  )
  assert.equal(
    label(mark({ start: 2_000_000, end: 2_000_001, delta: 200 })),
    undefined,
  )
})

// Sidecar records on 2026-12-11: KIT's alleles at a 1 bp REF and its repeats
// over 20,622 bp, nonagouti's site over 14,705 bp
test('a net change off a sidecar is a known allele by its direction', () => {
  const label = (dataset: typeof BOVINE_DATASET, m: ChangeMark) =>
    drawnChangeOf(m, dataset.knownAlleles)?.drawn.label
  const kit = { kind: 'net' as const, start: 70_052_678, end: 70_052_679 }
  assert.equal(
    label(BOVINE_DATASET, mark({ ...kit, delta: 6900 })),
    'KIT long (ancestral)',
  )
  assert.equal(
    label(BOVINE_DATASET, mark({ ...kit, delta: 6000 })),
    'KIT intermediate',
  )
  const repeats = { kind: 'net' as const, start: 70_099_507, end: 70_120_129 }
  assert.equal(
    label(BOVINE_DATASET, mark({ ...repeats, delta: -21_000 })),
    'fewer KIT repeats',
  )
  assert.equal(
    label(BOVINE_DATASET, mark({ ...repeats, delta: 17_000 })),
    'more KIT repeats',
  )
  const nonagouti = {
    kind: 'net' as const,
    start: 154_856_868,
    end: 154_871_573,
  }
  assert.equal(
    label(MOUSE_DATASET, mark({ ...nonagouti, delta: -15_000 })),
    'no a insertion',
  )
  assert.equal(
    label(MOUSE_DATASET, mark({ ...nonagouti, delta: 15_000 })),
    undefined,
  )
})

// Rice's sidecar on 2026-12-11: qSW5's site is 5,379,833-5,380,337, +1200 on
// Kasalath's allele and +260 on the 950 bp one, and a +240 insertion at
// 5,379,567 is another record, carried with either
test("a sidecar mark outside an allele's span is not the allele", () => {
  const label = (m: ChangeMark) =>
    drawnChangeOf(m, RICE_DATASET.knownAlleles)?.drawn.label
  assert.equal(
    label(mark({ kind: 'net', start: 5_379_833, end: 5_380_337, delta: 260 })),
    'qSW5, 950 bp deletion',
  )
  assert.equal(
    label(mark({ start: 5_379_567, end: 5_379_567, delta: 240 })),
    undefined,
  )
  assert.equal(
    label({
      ...mark({ start: 5_379_567, end: 5_379_567, delta: 240 }),
      state: '240',
    }),
    'qSW5, 950 bp deletion',
  )
})

test('a comma inside a value stays inside it', () => {
  const [, feature] = knownAllelesGff3([
    {
      id: 'a',
      name: 'A, B',
      chrom: 'chr1',
      start: 9,
      end: 20,
      about: 'x=1; y',
      inPanel: 'one',
      drawn: [],
      citations: [{ label: 'P', url: 'https://doi.org/1' }],
    },
  ]).split('\n')
  assert.equal(
    feature,
    'chr1\tjb2hubs\tsequence_alteration\t10\t20\t.\t.\t.\tID=a;Name=A%2C B;Note=x%3D1%3B y;in_panel=one;citation=P https://doi.org/1',
  )
})

test("each dataset's first example tells of a known allele, which the index names it by", () => {
  for (const d of PANGENOME_DATASETS) {
    assert.ok(
      leadAllele(d),
      `${d.id}: its first example overlaps no known allele`,
    )
  }
  assert.equal(leadAllele(BOVINE_DATASET)?.id, 'asip-l1bt')
  assert.equal(leadAllele(ARABIDOPSIS_DATASET)?.id, 'rpm1-null')
})

// Read off Arabidopsis' walks: 3,870 bp with RPM1 give way to 186 bp
test('a replacement is an allele only where its entry states what is left', () => {
  const own = (refLength: number, altLength: number) =>
    ownAlleleOf(
      {
        haplotype: 'Elh-2#1',
        start: 2_225_728,
        end: 2_225_728 + refLength,
        refLength,
        altLength,
        delta: altLength - refLength,
        past: false,
        parts: [],
      },
      ARABIDOPSIS_DATASET.knownAlleles,
    )?.drawn.label
  assert.equal(own(3870, 186), 'RPM1 missing')
  assert.equal(own(3870, 0), undefined)
  assert.equal(own(3870, 1200), undefined)
  assert.equal(own(2100, 186), undefined)
  const label = (delta: number) =>
    drawnChangeOf(
      mark({ kind: 'replacement', start: 2_225_728, end: 2_229_598, delta }),
      ARABIDOPSIS_DATASET.knownAlleles,
    )?.drawn.label
  assert.equal(label(-3684), 'RPM1 missing')
  assert.equal(label(-1900), undefined)
})
