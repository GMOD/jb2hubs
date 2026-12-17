import assert from 'node:assert'
import { test } from 'node:test'

import {
  BODIES,
  againstExpectation,
  callCopies,
  compareS3,
  familyCounts,
  keptSpan,
  nRuns,
  parseS3,
  pyRound,
  stretchesOf,
} from './pangenomeAmy1Copies.ts'

import type { Body } from './pangenomeAmy1Copies.ts'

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

test("rounding follows Python's round", () => {
  assert.equal(pyRound(97.125, 2), 97.12)
  assert.equal(pyRound(97.135, 2), 97.14)
  assert.equal(pyRound(0.94996, 4), 0.95)
  assert.equal(pyRound(1, 4), 1)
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
