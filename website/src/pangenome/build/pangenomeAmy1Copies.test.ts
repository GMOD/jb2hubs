import assert from 'node:assert'
import { test } from 'node:test'

import {
  AMY2A_5P,
  BODIES,
  SEVERAL_CONTIGS,
  againstExpectation,
  amyp1Withheld,
  callCopies,
  compareS3,
  cutFlag,
  familyCounts,
  judgeCopies,
  keptSpan,
  linesDiffer,
  nRuns,
  parseS3,
  round,
  stretchesOf,
  unalignedBases,
} from './pangenomeAmy1Copies.ts'

import type { Body, Copy } from './pangenomeAmy1Copies.ts'

const window = { start: 1000, end: 2000 }
const NAN = Number.NaN

// A walk table of pieces, each a list of [node length, refStart] steps
function tables(
  pieces: { name: string; start: number; steps: [number, number][] }[],
) {
  const lengths: number[] = []
  const steps: number[] = []
  const refStarts: number[] = []
  const offsets = [0]
  const starts: number[] = []
  const ends: number[] = []
  for (const p of pieces) {
    let at = p.start
    for (const [length, ref] of p.steps) {
      steps.push(lengths.length)
      lengths.push(length)
      refStarts.push(ref)
      at += length
    }
    offsets.push(steps.length)
    starts.push(p.start)
    ends.push(at)
  }
  return {
    nodes: { lengths: Int32Array.from(lengths) },
    walks: {
      names: pieces.map(p => p.name),
      starts: Float64Array.from(starts),
      ends: Float64Array.from(ends),
      offsets: Int32Array.from(offsets),
      steps: Int32Array.from(steps),
      refStarts: Float64Array.from(refStarts),
    },
  }
}

test('a flank on the reference past the window edge is trimmed', () => {
  // 100 bp of flank at 900, the window's steps, 100 bp of flank at 2000
  const kept = keptSpan(
    {
      start: 50,
      end: 450,
      lengths: [100, 100, 100, 100],
      refStarts: [900, 1000, 1900, 2000],
    },
    window,
  )
  assert.deepEqual(kept, { start: 50, end: 450, keptStart: 150, keptEnd: 350 })
})

test("an own run at a piece's end is kept whole", () => {
  // the reference at 1500, then 300 bp of the haplotype's own to a clip
  const kept = keptSpan(
    {
      start: 0,
      end: 600,
      lengths: [100, 200, 300],
      refStarts: [900, 1500, NAN],
    },
    window,
  )
  assert.deepEqual(kept, { start: 0, end: 600, keptStart: 100, keptEnd: 600 })
  // and at its start, an own run from the contig's start
  const atStart = keptSpan(
    {
      start: 0,
      end: 600,
      lengths: [300, 200, 100],
      refStarts: [NAN, 1500, 2100],
    },
    window,
  )
  assert.deepEqual(atStart, { start: 0, end: 600, keptStart: 0, keptEnd: 500 })
})

test('an own run between window steps is inside, and a piece off the window is dropped', () => {
  const kept = keptSpan(
    {
      start: 0,
      end: 600,
      lengths: [100, 200, 300],
      refStarts: [1000, NAN, 1100],
    },
    window,
  )
  assert.deepEqual(kept, { start: 0, end: 600, keptStart: 0, keptEnd: 600 })
  assert.equal(
    keptSpan({ start: 0, end: 100, lengths: [100], refStarts: [2500] }, window),
    undefined,
  )
})

test('a piece whose node lengths miss its span is refused', () => {
  assert.throws(() =>
    keptSpan({ start: 0, end: 150, lengths: [100], refStarts: [1000] }, window),
  )
})

test('a reversed piece keeps from its first window step to its last in contig order', () => {
  // the contig runs against the reference: refStarts fall along the steps
  const kept = keptSpan(
    {
      start: 500,
      end: 900,
      lengths: [100, 100, 100, 100],
      refStarts: [2100, 1800, 1200, 800],
    },
    window,
  )
  assert.deepEqual(kept, { start: 500, end: 900, keptStart: 600, keptEnd: 800 })
})

test("a clip between a contig's pieces is inside its stretch", () => {
  const t = tables([
    // GRCh38 first
    { name: 'GRCh38#0#chr1', start: 900, steps: [[1200, 900]] },
    // piece one: flank, window, own run to the clip at 400
    {
      name: 'S1#1#c1',
      start: 0,
      steps: [
        [100, 900],
        [100, 1000],
        [200, NAN],
      ],
    },
    // clipped 400-1000, piece two: window, flank
    {
      name: 'S1#1#c1',
      start: 1000,
      steps: [
        [100, 1600],
        [100, 2100],
      ],
    },
    // another haplotype, and a contig of S1#1 off the window
    { name: 'S2#1#c9', start: 0, steps: [[100, 1500]] },
    { name: 'S1#1#c2', start: 0, steps: [[100, 3000]] },
  ])
  assert.deepEqual(stretchesOf(t, window, new Set(['S1#1'])), [
    {
      haplotype: 'S1#1',
      contig: 'c1',
      start: 100,
      end: 1100,
      pieces: [
        { start: 0, end: 400, keptStart: 100, keptEnd: 400 },
        { start: 1000, end: 1200, keptStart: 1000, keptEnd: 1100 },
      ],
    },
  ])
})

test('runs of N are found', () => {
  assert.deepEqual(nRuns('ACNNNGTnnA'), [
    [2, 5],
    [7, 9],
  ])
  assert.deepEqual(nRuns('ACGT'), [])
})

test('coverage and identity are rounded before the thresholds', () => {
  assert.equal(round(0.94996, 4), 0.95)
  assert.equal(round(0.94984, 4), 0.9498)
  assert.equal(round(96.996, 2), 97)
  assert.equal(round(1, 4), 1)
})

const len = (q: Body) => BODIES[q][1] - BODIES[q][0]
// one HSP of the whole body at `pid`, on the subject from `s`
const whole = (q: Body, s: number, pid = 99.9, strand = '+') =>
  [
    q,
    pid,
    len(q),
    1,
    len(q),
    ...(strand === '+' ? [s, s + len(q) - 1] : [s + len(q) - 1, s]),
  ].join('\t')

test("AMYP1's body inside AMY2A's whole body called is AMY2A", () => {
  // AMYP1 is AMY2A's 3' end: both are called over one locus
  const p1 = len('AMYP1')
  const rows = [
    whole('AMY2A', 1000, 99.8),
    [
      'AMYP1',
      99.9,
      p1,
      1,
      p1,
      1000 + len('AMY2A') - p1,
      1000 + len('AMY2A') - 1,
    ].join('\t'),
  ].join('\n')
  const { copies } = callCopies(rows)
  assert.deepEqual(
    copies.map(c => [c.family, c.bodies]),
    [['AMY2A', 'AMY2A+AMYP1']],
  )
  assert.equal(copies[0]!.start, 1000)
})

test("AMYP1's body called where AMY2A's 5' end is missing is AMYP1", () => {
  const p1 = len('AMYP1')
  const rows = [
    // AMY2A's 3' 6.2 kb only: coverage short of 95%
    [
      'AMY2A',
      99.8,
      p1,
      len('AMY2A') - p1 + 1,
      len('AMY2A'),
      5000,
      5000 + p1 - 1,
    ].join('\t'),
    whole('AMYP1', 5000, 99.9),
  ].join('\n')
  const { copies } = callCopies(rows)
  assert.deepEqual(
    copies.map(c => c.family),
    ['AMYP1'],
  )
})

test('other overlapping calls go to the body with the higher identity', () => {
  const rows = [
    whole('AMY2B', 1000, 98.5),
    whole('AMY1A', 1100, 99.2),
    whole('AMY1A', 50000, 99.9, '-'),
  ].join('\n')
  const { copies } = callCopies(rows)
  assert.deepEqual(
    copies.map(c => [c.family, c.strand, c.bodies]),
    [
      ['AMY1', '+', 'AMY1A+AMY2B'],
      ['AMY1', '-', 'AMY1A'],
    ],
  )
})

test('HSPs under 3 kb apart on one strand make one copy; identity and coverage gate the call', () => {
  const l = len('AMY1A')
  const half = Math.floor(l / 2)
  const split = [
    ['AMY1A', 99, half, 1, half, 1000, 1000 + half - 1].join('\t'),
    [
      'AMY1A',
      99,
      l - half,
      half + 1,
      l,
      1000 + half + 2000,
      1000 + l + 1999,
    ].join('\t'),
  ]
  assert.deepEqual(familyCounts(callCopies(split.join('\n')).copies).AMY1, 1)
  const lowIdentity = whole('AMY1A', 1000, 96.9)
  const { copies, near } = callCopies(lowIdentity)
  assert.deepEqual([copies.length, near.length], [0, 1])
})

const S3 = [
  '=== sheet3',
  'haplotype assembly\tPGRTK\tsample_id\tAMY1\tAMY2A\tAMY2Ap\tAMY2B\tID\tconsensus haplotype',
  'HG01#1#JA1.1_1_2_0\tx\tHG01\t3.0\t1.0\t1.0\t1.0\tH3A1Ap1B1\tH3',
  'HG01#2#JA2.1_1_2_0\tx\tHG01\t1.0\t1.0\t0.0\t1.0\tH1A1Ap0B1\tH1',
  'HG02.verkko_filt_mat.fa:haplotype1-1_1_2_0\tx\tHG02\t3.0\t1.0\t1.0\t1.0\tH3A1Ap1B1\tH3',
  'HG02.verkko_filt_pat.fa:haplotype2-2_1_2_0\tx\tHG02\t2.0\t2.0\t0.0\t2.0\tH2A2Ap0B2\tH2',
  'chr1_hg38_1_2_0\tx\tchr1_hg38\t3.0\t1.0\t1.0\t1.0\tH3A1Ap1B1\tH3',
].join('\n')

// HG01's haplotypes as S3 has them, HG02's mat as our #1 and pat as #2
const ourCopies = (dropAmy2b: boolean) => {
  const c = (AMY1: number, AMY2A: number, AMYP1: number, AMY2B: number) => ({
    AMY1,
    AMY2A,
    AMYP1,
    AMY2B,
  })
  return new Map([
    ['HG01#1', c(3, 1, 1, 1)],
    ['HG01#2', c(1, 1, 0, 1)],
    ['HG02#1', c(3, 1, 1, 1)],
    ['HG02#2', c(2, 2, 0, dropAmy2b ? 1 : 2)],
  ])
}

test("S3's rows pair with our haplotypes, swapped where that matches more", () => {
  const paper = parseS3(S3)
  assert.equal(paper.length, 4)
  const rows = compareS3(paper, ourCopies(false))
  assert.deepEqual(
    rows.map(r => [r.haplotype, r.pairing, r.match]),
    [
      ['HG01#1', 'direct', true],
      ['HG01#2', 'direct', true],
      ['HG02#1', 'swapped', true],
      ['HG02#2', 'swapped', true],
    ],
  )
})

test('the comparison goes red when one AMY2B copy is dropped', () => {
  const paper = parseS3(S3)
  const expectation = [
    '# comment',
    'paper_row\tour_haplotype\tpairing\tours\tmatch\texpected',
    ...compareS3(paper, ourCopies(false)).map(r =>
      [
        r.paperRow,
        r.haplotype,
        r.pairing,
        r.ours,
        r.match ? 'True' : 'False',
        'match',
      ].join('\t'),
    ),
  ].join('\n')
  assert.deepEqual(
    againstExpectation(compareS3(paper, ourCopies(false)), expectation),
    [],
  )
  const broken = againstExpectation(
    compareS3(paper, ourCopies(true)),
    expectation,
  )
  assert.equal(broken.length, 2)
  assert.match(broken[1]!, /HG02#2\tswapped\t2\/2\/0\/1\tFalse$/)
})

// one HSP over body bases 1..n of AMY1A from subject base 1000
const firstBases = (n: number, pid = 99.5) =>
  ['AMY1A', pid, n, 1, n, 1000, 1000 + n - 1].join('\t')

test('coverage is called at 0.95 and not under it', () => {
  // 8,355 of AMY1A's 8,795 bases is 0.94997, 0.95 rounded: called
  assert.equal(len('AMY1A'), 8795)
  assert.equal(callCopies(firstBases(8355)).copies.length, 1)
  // 8,354 is 0.9499: a near miss, not a copy
  const under = callCopies(firstBases(8354))
  assert.deepEqual([under.copies.length, under.near.length], [0, 1])
  // well either side: 0.96 called, 0.94 and 0.81 near misses
  assert.equal(callCopies(firstBases(8443)).copies[0]!.cov, 0.96)
  assert.equal(callCopies(firstBases(8267)).copies.length, 0)
  assert.equal(callCopies(firstBases(7124)).near[0]!.cov, 0.81)
  // under 0.80 neither
  assert.deepEqual(
    [
      callCopies(firstBases(7000)).copies.length,
      callCopies(firstBases(7000)).near.length,
    ],
    [0, 0],
  )
})

// an AMYP1 call over subject [start, start + len - 1] on `strand`, its whole body
const amyp1 = (start: number, strand: '+' | '-'): Copy => ({
  family: 'AMYP1',
  body: 'AMYP1',
  start,
  end: start + len('AMYP1') - 1,
  strand,
  cov: 1,
  ident: 99.9,
  qFrom: 1,
  qTo: len('AMYP1'),
  bodies: 'AMYP1',
})

test("an AMYP1 call is withheld where AMY2A's 5' part could not be seen", () => {
  const p = amyp1(5000, '+')
  // on +, AMY2A's 5' part would lie at 5000 - 2127 .. 4999
  assert.equal(amyp1Withheld(p, { length: 20000, nRuns: [] }), undefined)
  assert.equal(
    amyp1Withheld(amyp1(AMY2A_5P + 1, '+'), { length: 20000, nRuns: [] }),
    undefined,
  )
  assert.match(
    amyp1Withheld(amyp1(AMY2A_5P, '+'), { length: 20000, nRuns: [] })!,
    /past the stretch's end/,
  )
  assert.match(
    amyp1Withheld(p, { length: 20000, nRuns: [[4000, 4100]] })!,
    /in a run of N \(4000-4100\)/,
  )
  // a run of N clear of it does not matter
  assert.equal(
    amyp1Withheld(p, { length: 20000, nRuns: [[1000, 2000]] }),
    undefined,
  )
  // on -, it would lie past the body's end: HG02055#2's AMYP1 ends 827 bp
  // before its stretch does, and is withheld
  const m = amyp1(1000, '-')
  assert.match(
    amyp1Withheld(m, { length: m.end + 827, nRuns: [], at: 100 })!,
    new RegExp(
      `lie at ${100 + m.end}-${100 + m.end + AMY2A_5P}, past the stretch's end \\(100-${100 + m.end + 827}\\)`,
    ),
  )
  assert.equal(
    amyp1Withheld(m, { length: m.end + AMY2A_5P, nRuns: [] }),
    undefined,
  )
  // other families are never withheld
  assert.equal(
    amyp1Withheld(
      { ...p, family: 'AMY1', body: 'AMY1A' },
      { length: 1, nRuns: [] },
    ),
    undefined,
  )
  const judged = judgeCopies([p, m], { length: m.end + 827, nRuns: [] })
  assert.deepEqual(
    [judged.shown.map(c => c.strand), judged.withheld.map(w => w.copy.strand)],
    [['+'], ['-']],
  )
})

test('a copy missing part of its body at a stretch end or a run of N is cut', () => {
  const l = len('AMY1A')
  // body bases 300 onward on +: its first 299 would lie at 701-999
  const c: Copy = {
    family: 'AMY1',
    body: 'AMY1A',
    start: 1000,
    end: 1000 + l - 300,
    strand: '+',
    cov: 0.966,
    ident: 99.5,
    qFrom: 300,
    qTo: l,
    bodies: 'AMY1A',
  }
  assert.equal(cutFlag(c, { length: 20000, nRuns: [] }), 'whole')
  assert.equal(cutFlag(c, { length: 20000, nRuns: [[900, 950]] }), 'cut')
  assert.equal(cutFlag(c, { length: 20000, nRuns: [[100, 600]] }), 'whole')
  // a short run of N inside a copy blastn covered whole still cuts it
  assert.equal(
    cutFlag(
      { ...c, cov: 1, qFrom: 1 },
      { length: 20000, nRuns: [[2000, 2020]] },
    ),
    'cut',
  )
  // the stretch starts within the missing part
  assert.equal(
    cutFlag(
      { ...c, start: 200, end: 200 + l - 300 },
      { length: 20000, nRuns: [] },
    ),
    'cut',
  )
  // on -, the missing 5' part lies past the copy's end
  const m = { ...c, strand: '-' as const }
  assert.equal(cutFlag(m, { length: c.end + 299, nRuns: [] }), 'whole')
  assert.equal(cutFlag(m, { length: c.end + 100, nRuns: [] }), 'cut')
  // a run of N inside the copy
  assert.equal(
    cutFlag(
      { ...c, qFrom: 1, qTo: l },
      { length: 20000, nRuns: [[3000, 3300]] },
    ),
    'cut',
  )
  // the whole body is never cut
  assert.equal(
    cutFlag({ ...c, cov: 1, qFrom: 1 }, { length: c.end, nRuns: [[900, 950]] }),
    'whole',
  )
})

test('a haplotype on several contigs has no total and is not compared', () => {
  const paper = parseS3(S3)
  const ours = ourCopies(false)
  ours.delete('HG01#2')
  const rows = compareS3(paper, ours, new Set(['HG01#2']))
  assert.deepEqual(
    rows.map(r => [r.haplotype, r.ours, r.match, r.group]),
    [
      ['HG01#1', '3/1/1/1', true, 'compared'],
      ['HG01#2', '', undefined, SEVERAL_CONTIGS],
      ['HG02#1', '3/1/1/1', true, 'compared'],
      ['HG02#2', '2/2/0/2', true, 'compared'],
    ],
  )
})

test('the homology guard counts non-N bases no alignment covers', () => {
  const subject = { length: 1000, nRuns: [[100, 300]] as [number, number][] }
  assert.equal(
    unalignedBases(subject, [
      [0, 100],
      [300, 1000],
    ]),
    0,
  )
  assert.equal(
    unalignedBases(subject, [
      [0, 50],
      [300, 900],
    ]),
    150,
  )
  assert.equal(unalignedBases(subject, []), 800)
})

test('the snapshot check goes red on any changed line', () => {
  const head = '# c\nhaplotype\tkind\n'
  assert.deepEqual(linesDiffer(`${head}a\nb\n`, `${head}b\na\n`), [])
  assert.deepEqual(linesDiffer(`${head}a\nc\n`, `${head}a\nb\n`), [
    'expected: b',
    'got:      c',
  ])
})
