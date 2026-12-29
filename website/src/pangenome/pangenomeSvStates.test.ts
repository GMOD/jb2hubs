import assert from 'node:assert'
import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'

import { PANGENOME_DATASETS } from './pangenomeDataset.ts'
import { gains, isChange, sizeOf, sizedChange } from './pangenomeMarks.ts'
import {
  changeKind,
  mergeSplitEvents,
  minCarriersFor,
  parseSvStateRow,
  structuralForms,
  withoutHaplotypes,
  HPRC_MIN_CARRIERS,
} from './pangenomeSvStates.ts'

test('a form needs 1% of the haplotypes, and at least one', () => {
  assert.equal(minCarriersFor(462), 5)
  assert.equal(minCarriersFor(11), 1)
})

test('forms group the haplotypes that match at every informative site', () => {
  const haplotypes = ['A#1', 'A#2', 'B#1', 'B#2', 'C#1', 'C#2']
  const row = (genotypes: string) =>
    parseSvStateRow(`chr1\t100\t200\tid\t1:-1700\t${genotypes}`)
  const result = structuralForms(
    // first site splits 3 against 3, second is carried by one haplotype
    [row('111000'), row('100000')],
    haplotypes,
    3,
  )
  assert.equal(result.informative, 1)
  // equal-sized forms tie-break on their states, so the reference-like one leads
  assert.deepEqual(
    result.forms.map(f => f.members),
    [
      ['B#2', 'C#1', 'C#2'],
      ['A#1', 'A#2', 'B#1'],
    ],
  )
  // the one carrying the rare state is still in the form it otherwise matches
  assert.deepEqual(result.rareCarriers, ['A#1'])
})

test('a haplotype left out is in no form, and a form of those alone goes', () => {
  const haplotypes = ['A#1', 'A#2', 'B#1', 'B#2', 'C#1', 'C#2']
  const result = structuralForms(
    [
      parseSvStateRow('chr1\t100\t200\tid\t1:-1700\t111000'),
      parseSvStateRow('chr1\t300\t400\tid\t1:-900\t110000'),
    ],
    haplotypes,
    1,
  )
  assert.equal(result.forms.length, 3)
  const left = withoutHaplotypes(result, new Set(['B#1', 'C#1']))
  assert.deepEqual(
    left.forms.map(f => f.members),
    [
      ['B#2', 'C#2'],
      ['A#1', 'A#2'],
    ],
  )
  assert.equal(withoutHaplotypes(result, new Set()), result)
})

test("a mark's own changes and sizes are of the haplotypes left in", () => {
  const owner = (haplotype: string, refLength: number) => ({
    haplotype,
    start: 100,
    end: 100 + refLength,
    refLength,
    altLength: 0,
    delta: -refLength,
    past: false,
    parts: [],
  })
  const result = structuralForms(
    [parseSvStateRow('chr1\t100\t200\tid\t1:-1700\t1110')],
    ['A#1', 'A#2', 'B#1', 'B#2'],
    1,
  )
  const forms = result.forms.map(f => ({
    ...f,
    marks: f.marks.map(m => ({
      ...m,
      owners: [owner('A#1', 1700), owner('A#2', 1690), owner('B#1', 1900)],
      spread: { refLength: [1690, 1900], altLength: [0, 0] } as const,
    })),
  }))
  const [mark] = withoutHaplotypes({ ...result, forms }, new Set(['B#1']))
    .forms.flatMap(f => f.marks)
    .filter(isChange)
  assert.deepEqual(
    mark?.owners?.map(o => o.haplotype),
    ['A#1', 'A#2'],
  )
  assert.deepEqual(mark?.spread, { refLength: [1690, 1700], altLength: [0, 0] })
})

test('a rare no call is not a rare change', () => {
  const haplotypes = ['A#1', 'A#2', 'B#1', 'B#2', 'C#1', 'C#2']
  const row = (genotypes: string) =>
    parseSvStateRow(`chr1\t100\t200\tid\t1:-1700\t${genotypes}`)
  const result = structuralForms(
    [row('111000'), row('00000.'), row('.00000')],
    haplotypes,
    3,
  )
  assert.deepEqual(result.rareCarriers, [])
})

test('a site where nobody has a call is said to have none', () => {
  const haplotypes = ['A#1', 'A#2', 'B#1', 'B#2', 'C#1', 'C#2']
  const forms = (...genotypes: string[]) =>
    structuralForms(
      genotypes.map(g => parseSvStateRow(`chr1\t100\t200\tid\t1:-1700\t${g}`)),
      haplotypes,
      2,
    ).forms.map(f => [f.key, f.members.length, f.uncalled])
  assert.deepEqual(forms('......', '000000'), [['.', 6, 1]])
  assert.deepEqual(forms('.....0', '110000'), [
    ['.0', 3, 1],
    ['.1', 2, 1],
    ['00', 1, 0],
  ])
  // a rare one still tells nothing
  assert.deepEqual(forms('.00000', '110000'), [
    ['0', 4, 0],
    ['1', 2, 0],
  ])
})

test('a form says what it changes against the reference, largest first', () => {
  const haplotypes = ['A#1', 'A#2', 'B#1', 'B#2', 'C#1', 'C#2']
  const row = (states: string, genotypes: string) =>
    parseSvStateRow(`chr1\t100\t200\tid\t${states}\t${genotypes}`)
  const result = structuralForms(
    [
      row('1:-1700', '110000'),
      row('1:+65000', '110011'),
      row('v:inv', '00vv..'),
    ],
    haplotypes,
    2,
  )
  assert.deepEqual(
    result.forms.map(f => [f.key, f.deltas, f.inversions, f.uncalled]),
    [
      ['00v', [], 1, 0],
      ['01.', [65_000], 0, 1],
      ['110', [65_000, -1700], 0, 0],
    ],
  )
})

test('a form marks each site where it is not the reference, in order', () => {
  const haplotypes = ['A#1', 'A#2', 'B#1', 'B#2']
  const result = structuralForms(
    [
      parseSvStateRow('chr1\t100\t200\tdel\t1:-1700\t1100'),
      parseSvStateRow('chr1\t300\t300\tins\t1:+6400\t0011'),
      parseSvStateRow('chr1\t400\t900\tinv\tv:inv\t..vv'),
    ],
    haplotypes,
    2,
  )
  assert.deepEqual(
    result.forms.map(f => f.marks),
    [
      [
        sizedChange('insertion', { site: 1, start: 300, end: 300 }, 6400),
        sizedChange('inversion', { site: 2, start: 400, end: 900 }, 0),
      ],
      [
        sizedChange('net', { site: 0, start: 100, end: 200 }, -1700),
        { site: 2, start: 400, end: 900, kind: 'uncalled' },
      ],
    ],
  )
})

// C4: vcfwave anchors the extra 26 kb module at a dozen bases of one snarl.
test('one size change split over records of one snarl is one record', () => {
  const merged = mergeSplitEvents([
    parseSvStateRow('chr6\t100\t100\t>1>9_1\t1:+26000\t10..0'),
    parseSvStateRow('chr6\t500\t500\t>1>9_2;chr6:501_0\t1:+26000\t01..0'),
    parseSvStateRow('chr6\t600\t601\t>1>9_3\t1:+33000\t00..1'),
    parseSvStateRow('chr6\t700\t900\t>5>6\t1:-1700\t11000'),
  ])
  assert.deepEqual(merged, [
    {
      chrom: 'chr6',
      start: 100,
      end: 500,
      id: '>1>9',
      states: '1:26000',
      genotypes: '11..0',
      kinds: new Map([['1', 'insertion']]),
    },
    {
      chrom: 'chr6',
      start: 600,
      end: 601,
      id: '>1>9',
      states: '1:33000',
      genotypes: '00..1',
      kinds: new Map([['1', 'net']]),
    },
    {
      chrom: 'chr6',
      start: 700,
      end: 900,
      id: '>5>6',
      states: '1:-1700',
      genotypes: '11000',
    },
  ])
})

// Mouse's sidecar on 2026-12-11: Mx1's exons are +3400 at a REF of 0 bp, the
// nonagouti site -15000 over 14,705 bp, Nnt's exons +16000 over 13 bp.
test('a state inserts only at a REF of 0 bp, and otherwise is net', () => {
  assert.equal(changeKind(0, 3400), 'insertion')
  assert.equal(changeKind(14_705, -15_000), 'net')
  assert.equal(changeKind(13, 16_000), 'net')
  assert.equal(changeKind(1, 6900), 'net')
  assert.equal(changeKind(20_622, 17_000), 'net')
})

test('split records merge into an insertion only where every one inserts', () => {
  const [merged] = mergeSplitEvents([
    parseSvStateRow('chr6\t100\t100\t>1>9_1\t1:+5000\t10..0'),
    parseSvStateRow('chr6\t500\t900\t>1>9_2\t1:+5000\t01..0'),
  ])
  assert.deepEqual(merged!.kinds, new Map([['1', 'net']]))
})

test('a change at a site with reference bases is net', () => {
  const result = structuralForms(
    [
      parseSvStateRow(
        `chr6\t1000\t31000\tkiv\t1:+78000,2:-20000\t${'1'.repeat(6)}${'2'.repeat(6)}${'0'.repeat(8)}`,
      ),
    ],
    Array.from({ length: 20 }, (_, i) => `HG${i}#1`),
    HPRC_MIN_CARRIERS,
  )
  assert.deepEqual(
    result.forms.map(f => f.marks.map(m => [m.kind, sizeOf(m), gains(m)])),
    [[], [['net', 78_000, true]], [['net', 20_000, false]]],
  )
  assert.deepEqual(
    result.forms.map(f => f.deltas),
    [[], [78_000], [-20_000]],
  )
})

test('a window with nothing informative is one form', () => {
  const haplotypes = ['A#1', 'A#2']
  const result = structuralForms([], haplotypes, HPRC_MIN_CARRIERS)
  assert.equal(result.sites, 0)
  assert.deepEqual(result.forms, [
    {
      key: '',
      members: haplotypes,
      deltas: [],
      inversions: 0,
      uncalled: 0,
      marks: [],
    },
  ])
  assert.deepEqual(result.unplaced, [])
})

// All 18 mouse assemblies are 6.6 kb shorter than GRCm39 at chr1:7,260,450,
// and the row that held them read "Same length as GRCm39 (within 50 bp)"
test('a change that every haplotype has is in each form', () => {
  const haplotypes = ['A#1', 'A#2', 'B#1', 'B#2']
  const read = (minCarriers: number, ...genotypes: string[]) =>
    structuralForms(
      genotypes.map((g, i) =>
        parseSvStateRow(`chr1\t${i}000\t${i}900\tid${i}\t1:-${i + 1}00\t${g}`),
      ),
      haplotypes,
      minCarriers,
    )
  const forms = (...genotypes: string[]) =>
    read(1, ...genotypes).forms.map(f => [f.key, f.members.length, f.deltas])
  assert.deepEqual(forms('1111'), [['1', 4, [-100]]])
  assert.deepEqual(forms('1111', '0110'), [
    ['10', 2, [-100]],
    ['11', 2, [-200, -100]],
  ])
  assert.deepEqual(forms('vvvv'), [['v', 4, []]])
  // where all but one have it that one is as the reference, or has no call
  assert.deepEqual(forms('1110'), [
    ['1', 3, [-100]],
    ['0', 1, []],
  ])
  assert.deepEqual(forms('111.', '0000'), [
    ['1', 3, [-100]],
    ['.', 1, []],
  ])
  // too few for a form of their own make the site say nothing only where most
  // are as the reference
  assert.equal(read(3, '1110').informative, 1)
  assert.equal(read(3, '1000').informative, 0)
  assert.equal(read(3, '0000').informative, 0)
})

test('a state too few share for a row is a form of its own, its carriers counted rare', () => {
  const haplotypes = Array.from({ length: 12 }, (_, i) => `HG${i}#1`)
  const row = (genotypes: string) =>
    parseSvStateRow(`chr8\t100\t200\tid\t1:-310\t${genotypes}`)
  const result = structuralForms([row('.......00001')], haplotypes, 4)
  assert.deepEqual(
    result.forms.map(f => [f.key, f.members.length]),
    [
      ['0', 4],
      ['1', 1],
    ],
  )
  assert.equal(result.unplaced.length, 7)
  assert.deepEqual(result.rareCarriers, ['HG11#1'])
})

// AMY1's 12: missing at the parent and everything under it, called in the flank.
test('a haplotype with a call at one site is in a form, one with none is not', () => {
  const haplotypes = ['A#1', 'A#2', 'B#1', 'B#2']
  const row = (genotypes: string) =>
    parseSvStateRow(`chr1\t100\t200\tid\t1:-1700\t${genotypes}`)
  const result = structuralForms([row('01..'), row('000.')], haplotypes, 1)
  assert.equal(result.informative, 2)
  assert.deepEqual(
    result.forms.map(f => [f.key, f.members, f.uncalled]),
    [
      ['.0', ['B#1'], 1],
      ['00', ['A#1'], 0],
      ['10', ['A#2'], 0],
    ],
  )
  assert.deepEqual(result.unplaced, ['B#2'])
})

// CFHR: +330 bp at 196,792,226 on 112 haplotypes and at 196,770,973 on 2, in
// one bubble. One span over both drew the first as net over 21 kb.
test('one size change merges only across records near each other', () => {
  const merged = mergeSplitEvents([
    parseSvStateRow('chr1\t1000\t1001\t>1>9_1\t1:+330\t1000'),
    parseSvStateRow('chr1\t22000\t22001\t>1>9_2\t1:+330\t01.0'),
  ])
  assert.deepEqual(
    merged.map(r => [r.start, r.end, r.genotypes]),
    [
      [1000, 1001, '1000'],
      [22000, 22001, '0100'],
    ],
  )
})

test('each sidecar build writes the format its dataset reads', () => {
  const dir = new URL('../../pangenome-config/', import.meta.url)
  const builds = readdirSync(dir).filter(f => /^build\w+\.sh$/.test(f))
  const checked = builds.flatMap(file => {
    const script = readFileSync(new URL(file, dir), 'utf8')
    const format = /^FORMAT=(\S+)$/m.exec(script)?.[1]
    const dest = /^DEST=\S+\/pangenome\/([^/\s]+)\/([^/\s]+)$/m.exec(script)
    const dataset = PANGENOME_DATASETS.find(
      d => d.graphBrowser.bucketDir === dest?.[1],
    )
    const url = [dataset?.svStatesUrl, dataset?.graphVcf?.url].find(u =>
      u?.includes(`/${dest?.[1]}/${dest?.[2]}/`),
    )
    return format && dest ? [{ file, format, url }] : []
  })
  assert.ok(checked.length >= 5, checked.map(c => c.file).join(', '))
  for (const { file, format, url } of checked) {
    assert.ok(url?.includes(`.${format}.`), `${file}: FORMAT=${format}, ${url}`)
  }
})
