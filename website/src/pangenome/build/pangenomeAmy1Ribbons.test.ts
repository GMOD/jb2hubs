import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { linesDiffer } from './pangenomeAmy1Copies.ts'
import {
  excludedBy,
  lineExcludedBy,
  parseExclusions,
  sameRibbon,
  GRCH38_COPIES,
  PLANT_MIN_INVERTED,
  SWAP_LIMIT,
  anchors,
  blocksOf,
  clipCigar,
  copyBreaks,
  contradicted,
  direction,
  editCost,
  eligible,
  flipPiece,
  flipRibbon,
  geneString,
  judge,
  lift,
  orderRows,
  pafLine,
  pickRows,
  piecesOf,
  plantScore,
  plantVerdict,
  plantsOf,
  planted,
  plantedCopies,
  plantTruth,
  readPaf,
  replacementPlantsOf,
  revcomp,
  ribbonOfLine,
  shortestPath,
  snapshotLines,
  span,
  strictOneWay,
  strictRibbons,
  swapDifference,
  uniqueKmers,
} from './pangenomeAmy1Ribbons.ts'

import type {
  Candidate,
  Plant,
  Ribbon,
  Row,
  RowCopy,
} from './pangenomeAmy1Ribbons.ts'

// deterministic random bases
function bases(n: number, seed: number) {
  let x = seed >>> 0 || 1
  let s = ''
  for (let i = 0; i < n; i++) {
    x ^= x << 13
    x >>>= 0
    x ^= x >>> 17
    x ^= x << 5
    x >>>= 0
    s += 'ACGT'[x & 3]
  }
  return s
}

// a gapless alignment, query [qs, qe) to target [ts, te)
function line(
  qlen: number,
  qs: number,
  qe: number,
  strand: '+' | '-',
  tlen: number,
  ts: number,
  te: number,
  cigar = `${qe - qs}M`,
) {
  return [
    'q',
    qlen,
    qs,
    qe,
    strand,
    't',
    tlen,
    ts,
    te,
    qe - qs,
    qe - qs,
    60,
    'tp:A:P',
    'de:f:0',
    `cg:Z:${cigar}`,
  ].join('\t')
}

const copy = (
  start: number,
  family: RowCopy['family'],
  strand: '+' | '-',
): RowCopy => ({
  start,
  end: start + 100,
  family,
  strand,
})

test('a row reads its genes along its direction, signed against it', () => {
  const fwd = [
    copy(0, 'AMY2B', '+'),
    copy(500, 'AMY1', '-'),
    copy(300, 'AMY2A', '+'),
  ]
  assert.equal(direction(fwd), '+')
  assert.equal(geneString(fwd, '+'), 'B+ A+ 1-')
  const rev = [
    copy(0, 'AMY1', '+'),
    copy(300, 'AMY2A', '-'),
    copy(500, 'AMY2B', '-'),
  ]
  assert.equal(direction(rev), '-')
  assert.equal(geneString(rev, '-'), 'B+ A+ 1-')
  assert.equal(geneString(GRCH38_COPIES, '+'), 'B+ A+ 1+ 1- P+ 1+')
})

const cand = (
  h: string,
  len: number,
  genes: RowCopy[],
  extra: Partial<Candidate> = {},
): Candidate => ({
  haplotype: h,
  contig: 'c',
  start: 0,
  end: len,
  copies: genes,
  contigs: 1,
  nRuns: 0,
  ...extra,
})

test('eligible: one contig, no run of N, not reassembled', () => {
  const re = new Set(['HG00673'])
  assert.ok(eligible(cand('X#1', 1, []), re))
  assert.ok(!eligible(cand('X#1', 1, [], { contigs: 2 }), re))
  assert.ok(!eligible(cand('X#1', 1, [], { nRuns: 1 }), re))
  assert.ok(!eligible(cand('HG00673#2', 1, []), re))
})

test('pick: strings of five carriers or more, the lower median by length then name', () => {
  const a = [copy(0, 'AMY2B', '+'), copy(200, 'AMY1', '+')]
  const b = [copy(0, 'AMY2B', '+'), copy(200, 'AMY1', '-')]
  const cs = [
    cand('E#1', 50, a),
    cand('D#1', 40, a),
    cand('C#1', 40, a),
    cand('B#1', 30, a),
    cand('A#1', 60, a),
    cand('F#1', 10, a, { nRuns: 1 }),
    cand('G#1', 10, b),
    cand('H#1', 10, b),
  ]
  // sorted B30 C40 D40 E50 A60: the lower median of five is the third, D#1
  const rows = pickRows(cs, new Set())
  assert.deepEqual(
    rows.map(r => [r.name, r.genes, r.carriers]),
    [['D#1', 'B+ 1+', 5]],
  )
  // with six the lower median is the third of six
  const six = pickRows([...cs, cand('I#1', 45, a)], new Set())
  assert.equal(six[0]!.name, 'D#1')
  assert.equal(pickRows(cs, new Set(), 2).length, 2)
})

test('edit cost: 1 to add or drop, 0.5 to flip, 1.5 to swap', () => {
  assert.equal(editCost('B+ A+ 1+', 'B+ A+ 1+'), 0)
  assert.equal(editCost('B+ A+ 1+', 'B+ A+ 1-'), 0.5)
  assert.equal(editCost('B+ A+ 1+', 'B+ P+ 1+'), 1.5)
  assert.equal(editCost('B+ A+ 1+', 'B+ 1+'), 1)
  assert.equal(editCost('B+ A+ 1+', 'B+ A+ 1+ A+ 1+'), 2)
  assert.equal(editCost('B+ 1- P- 1+', 'B+ A+ 1+ 1- P- 1+'), 2)
})

test('the shortest path is exact, and a tie goes to the earlier row', () => {
  // brute force over a random 7-row distance table
  let seed = 7
  const rnd = () => ((seed = (seed * 48271) % 2147483647) % 9) / 2
  const n = 7
  const d = Array.from({ length: n }, () => Array.from({ length: n }, rnd))
  const cost = (p: number[]) =>
    p.slice(1).reduce((s, k, i) => s + d[p[i]!]![k]!, 0)
  let best = Infinity
  const perm = (p: number[], left: number[]) => {
    if (!left.length) {
      best = Math.min(best, cost(p))
    }
    for (const k of left) {
      perm(
        [...p, k],
        left.filter(x => x !== k),
      )
    }
  }
  perm([0], [1, 2, 3, 4, 5, 6])
  assert.equal(cost(shortestPath(n, (i, j) => d[i]![j]!)), best)
  // all equal: rows in their own order
  assert.deepEqual(
    shortestPath(5, () => 1),
    [0, 1, 2, 3, 4],
  )
  // GRCh38 first, then by edits
  const row = (name: string, genes: string): Row => ({
    name,
    contig: 'c',
    start: 0,
    end: 1,
    direction: '+',
    genes,
    copies: [],
    carriers: 5,
  })
  const order = orderRows(row('GRCh38', 'B+ A+ 1+ 1- P+ 1+'), [
    row('short', 'B+ A+ 1+'),
    row('same', 'B+ A+ 1+ 1- P+ 1+'),
    row('flip', 'B+ A+ 1+ 1- P- 1+'),
  ])
  assert.deepEqual(
    order.map(r => r.name),
    ['GRCh38', 'same', 'flip', 'short'],
  )
})

test('pieces are cut at an indel of 1 kb and kept at 2 kb in both rows', () => {
  const x = line(
    20_000,
    0,
    9500,
    '+',
    20_000,
    0,
    10_500,
    '3000M1000D6500M',
  ).split('\t')
  const tags = { cg: '3000M1000D6500M', tp: 'P' }
  const ps = piecesOf(x, tags)
  assert.deepEqual(
    ps.map(p => [p.qs, p.qe, p.ts, p.te]),
    [
      [0, 3000, 0, 3000],
      [3000, 9500, 4000, 10_500],
    ],
  )
  const y = line(20_000, 1000, 6000, '-', 20_000, 0, 5000).split('\t')
  const [m] = piecesOf(y, { cg: '5000M' })
  assert.deepEqual(m!.samples[0], [5999, 0])
  assert.deepEqual(m!.samples.at(-1), [5999 - 4950, 4950])
  assert.equal(readPaf(line(20_000, 0, 1500, '+', 20_000, 0, 1500)).length, 0)
})

// no gene copies in either row
const none = { qCopies: [] as RowCopy[], tCopies: [] as RowCopy[] }

// a PAF line read with its rows swapped
function swapLine(l: string) {
  const x = l.split('\t')
  return [
    x[5],
    x[6],
    x[7],
    x[8],
    x[4],
    x[0],
    x[1],
    x[2],
    x[3],
    ...x.slice(9),
  ].join('\t')
}
const swapPaf = (paf: string) => paf.split('\n').map(swapLine).join('\n')

// q = F1 + rc(X) + F2 against t = F1 + X + F2, perfect alignments both ways
function flipPair() {
  const f1 = bases(30_000, 1)
  const xx = bases(12_000, 2)
  const f2 = bases(30_000, 3)
  const t = f1 + xx + f2
  const q = f1 + revcomp(xx) + f2
  const L = t.length
  const a = 30_000
  const b = 42_000
  const paf = [
    line(L, 0, a, '+', L, 0, a),
    line(L, a, b, '-', L, a, b),
    line(L, b, L, '+', L, b, L),
  ].join('\n')
  return { q, t, forward: paf, reverse: paf }
}

test('the strict rule draws a planted flip as opposite direction, the flanks forward', () => {
  const { q, t, forward, reverse } = flipPair()
  const r = strictRibbons({ qSeq: q, tSeq: t, forward, reverse, ...none })
  const got = r.ribbons.map(x => [x.kind, x.strand, ...span(x.samples)])
  assert.equal(got.length, 3)
  assert.deepEqual(
    got.map(g => g.slice(0, 2)),
    [
      ['forward', '+'],
      ['forward', '+'],
      ['gap', '-'],
    ],
  )
  const gap = r.ribbons.find(x => x.strand === '-')!
  const [qs, qe] = span(gap.samples)
  assert.ok(qs - 30_000 < 100 && 42_000 - qe < 100)
  const s = plantScore(
    { row: 'x', kind: 'flip', lo: 30_000, size: 12_000 },
    r.ribbons,
  )
  assert.equal(s.falseBp, 0)
  assert.ok(s.invertedBp >= 11_000)
})

test("a gap ribbon its gap's 31-mers pass but the rows' own contradict is vetoed", () => {
  // q = F1 + A + B + F2; t = F1 + C + rc(A) + F2 + B, and an alignment
  // that claims A+B opposite C+rc(A): A's 31-mers lie on its line, B's
  // are unique in t only past F2
  const f1 = bases(30_000, 11)
  const A = bases(4000, 12)
  const B = bases(6000, 13)
  const C = bases(6000, 14)
  const f2 = bases(30_000, 15)
  const q = f1 + A + B + f2
  const t = f1 + C + revcomp(A) + f2 + B
  const g = 30_000
  const h = 40_000
  const forward = [
    line(q.length, 0, g, '+', t.length, 0, g),
    line(q.length, g, h, '-', t.length, g, h),
    line(q.length, h, q.length, '+', t.length, h, h + 30_000),
  ].join('\n')
  const reverse = swapPaf(forward)
  const r = strictRibbons({ qSeq: q, tSeq: t, forward, reverse, ...none })
  assert.ok(
    r.vetoed.length >= 1,
    'the gap ribbon passed its gap test and was vetoed',
  )
  assert.equal(r.ribbons.filter(x => x.strand === '-').length, 0)
  assert.ok(contradicted(r.vetoed[0]!, r.anchors))
  assert.equal(r.ribbons.filter(x => x.strand === '+').length, 2)
})

test('a forward ribbon needs 20 unique 31-mers on its line and 2% or fewer off', () => {
  const s = bases(5000, 21)
  const u = uniqueKmers(s)
  const anc = anchors(u, u)
  const samples = Array.from(
    { length: 80 },
    (_, i) => [i * 50, i * 50] as [number, number],
  )
  assert.ok(judge({ strand: '+', samples }, anc))
  assert.ok(!judge({ strand: '-', samples }, anc))
  assert.ok(contradicted({ strand: '-', samples }, anc))
  const off = samples.map(([a, b]) => [a, b + 5000] as [number, number])
  assert.ok(!judge({ strand: '+', samples: off }, anc))
  // too few 31-mers to judge
  assert.ok(
    !judge({ strand: '+', samples: samples.slice(0, 1) }, anc.slice(0, 10)),
  )
})

test('a written line carries its CIGAR and reads back to its ribbon', () => {
  const t = bases(20_000, 31)
  // q: t with 10 bp deleted at 5000 and 5 bp inserted at 8000
  const q = t.slice(0, 5000) + t.slice(5010, 8000) + 'GATTA' + t.slice(8000)
  const cg = '5000M10D2990M5I12000M'
  const x = line(q.length, 0, q.length, '+', t.length, 0, t.length, cg).split(
    '\t',
  )
  const [p] = piecesOf(x, { cg })
  const rb: Ribbon = {
    kind: 'forward',
    strand: '+',
    samples: p!.samples.slice(20, 300),
    piece: p!,
  }
  const c = clipCigar(rb)
  assert.equal(c.cigar, '4000M10D2990M5I6951M')
  const qr = { name: 'Q#1', contig: 'cq', start: 1000, length: 99_999 }
  const tr = { name: 'GRCh38', contig: 'chr1', start: 5000, length: 88_888 }
  const l = pafLine(rb, qr, tr, q, t)
  const f = l.split('\t')
  assert.equal(f[0], 'Q#1#cq')
  assert.equal(f[5], 'GRCh38#0#chr1')
  assert.equal(f[9], String(4000 + 2990 + 6951))
  const back = ribbonOfLine(l, 1000, 5000)
  assert.deepEqual(back.samples.slice(0, 80), rb.samples.slice(0, 80))
  assert.deepEqual(span(back.samples).slice(0, 4), span(rb.samples).slice(0, 4))
  // opposite direction: q is t reverse-complemented
  const qm = revcomp(t)
  const y = line(qm.length, 0, qm.length, '-', t.length, 0, t.length).split(
    '\t',
  )
  const [pm] = piecesOf(y, { cg: `${t.length}M` })
  const rm: Ribbon = {
    kind: 'gap',
    strand: '-',
    samples: pm!.samples.slice(10, 50),
    piece: pm!,
  }
  const lm = pafLine(rm, qr, tr, qm, t).split('\t')
  assert.equal(lm[9], lm[10], 'every base matches')
  assert.deepEqual(ribbonOfLine(lm.join('\t'), 1000, 5000).samples, rm.samples)
})

test('the real-pair checks go red on a line whose strand is reversed', () => {
  const { q, t, forward, reverse } = flipPair()
  const r = strictRibbons({ qSeq: q, tSeq: t, forward, reverse, ...none })
  const swapped = strictRibbons({
    qSeq: t,
    tSeq: q,
    forward: reverse,
    reverse: forward,
    ...none,
  })
  const row = { name: 'A#1', contig: 'c', start: 0, length: q.length }
  const lines = r.ribbons.map(x =>
    pafLine(x, row, { ...row, name: 'B#1' }, q, t),
  )
  const anc = anchors(uniqueKmers(q), uniqueKmers(t))
  const read = (ls: string[]) => ls.map(l => ribbonOfLine(l, 0, 0))
  assert.ok(read(lines).every(x => !contradicted(x, anc)))
  assert.ok(
    swapDifference(read(lines), swapped.ribbons.map(flipRibbon)) <= SWAP_LIMIT,
  )
  const bad = [...lines]
  const x = bad[0]!.split('\t')
  x[4] = x[4] === '+' ? '-' : '+'
  bad[0] = x.join('\t')
  assert.ok(read(bad).some(y => contradicted(y, anc)))
  assert.ok(
    swapDifference(read(bad), swapped.ribbons.map(flipRibbon)) > SWAP_LIMIT,
  )
})

test('plants: positions, the planted sequence, and the verdict', () => {
  const ps = plantsOf([{ name: 'a', length: 156_058 }])
  // from 15 kb every 37 kb while short of length - 50 kb: 15, 52, 89 kb
  assert.equal(ps.length, 3 * 4)
  const s = bases(100, 41)
  assert.equal(
    planted(s, { row: 'a', kind: 'deletion', lo: 10, size: 20 }),
    s.slice(0, 10) + s.slice(30),
  )
  assert.equal(
    planted(s, { row: 'a', kind: 'flip', lo: 10, size: 20 }).slice(10, 30),
    revcomp(s.slice(10, 30)),
  )
  const flip: Plant = { row: 'a', kind: 'flip', lo: 10_000, size: 16_200 }
  // a forward ribbon over the flip is false
  const wrong: Ribbon[] = [
    {
      kind: 'x',
      strand: '+',
      samples: Array.from({ length: 100 }, (_, i) => [
        10_000 + i * 50,
        10_000 + i * 50,
      ]),
      piece: undefined!,
    },
  ]
  assert.equal(plantScore(flip, wrong).falseBp, 5000)
  const res = Array.from({ length: PLANT_MIN_INVERTED }, () => ({
    plant: flip,
    falseBp: 0,
    invertedBp: 8100,
  }))
  assert.ok(plantVerdict(res).pass)
  assert.ok(!plantVerdict(res.slice(1)).pass)
  assert.ok(
    !plantVerdict([...res, { plant: flip, falseBp: 2050, invertedBp: 0 }]).pass,
  )
  // a replacement fails on copies carried wrong, not on false bases alone
  const rep: Plant = {
    ...flip,
    kind: 'replace-inv',
    to: 80_000,
    resume: 96_200,
  }
  assert.ok(
    plantVerdict([
      ...res,
      { plant: rep, falseBp: 9000, invertedBp: 0, copyBp: 0 },
    ]).pass,
  )
  assert.ok(
    !plantVerdict([
      ...res,
      { plant: rep, falseBp: 0, invertedBp: 0, copyBp: 2050 },
    ]).pass,
  )
})

test('the snapshot goes red on one line dropped', () => {
  const row: Row = {
    name: 'GRCh38',
    contig: 'chr1',
    start: 0,
    end: 10,
    direction: '+',
    genes: 'B+',
    copies: [],
    carriers: 1,
  }
  const paf = [
    'a\t1\t0\t1\t+\tb\t1\t0\t1\t1\t1\t255\trk:Z:forward\tcg:Z:1M',
    'a\t1\t0\t1\t-\tc\t1\t0\t1\t1\t1\t255\trk:Z:gap\tcg:Z:1M',
  ]
  const snap = snapshotLines([row], paf)
  assert.deepEqual(linesDiffer(snap, snap), [])
  assert.equal(linesDiffer(snapshotLines([row], paf.slice(1)), snap).length, 1)
})

test("a piece read the other way equals the reverse alignment's piece", () => {
  const pick = (p: ReturnType<typeof piecesOf>[number]) => [
    p.qs,
    p.qe,
    p.ts,
    p.te,
    p.strand,
    p.cigar,
    p.lineQ,
    p.lineT,
  ]
  const L = 20_000
  const one = (x: string, cg: string) => piecesOf(x.split('\t'), { cg })
  // '+': q has 10 bp fewer at 5000 and 5 more at 8000
  const fp = one(
    line(L - 5, 0, L - 5, '+', L, 0, L, '5000M10D2990M5I12000M'),
    '5000M10D2990M5I12000M',
  )
  const rp = one(
    line(L, 0, L, '+', L - 5, 0, L - 5, '5000M10I2990M5D12000M'),
    '5000M10I2990M5D12000M',
  )
  assert.deepEqual(pick(flipPiece(fp[0]!)), pick(rp[0]!))
  // '-': the same alignment with q reverse-complemented, in a longer row
  const fm = one(
    line(L + 95, 100, L - 5 + 100, '-', L, 0, L, '5000M10D2990M5I12000M'),
    '5000M10D2990M5I12000M',
  )
  const rm = one(
    line(L, 0, L, '-', L + 95, 100, L - 5 + 100, '12000M5D2990M10I5000M'),
    '12000M5D2990M10I5000M',
  )
  assert.deepEqual(pick(flipPiece(fm[0]!)), pick(rm[0]!))
  const flipped = flipPiece(fm[0]!)
  // the same samples clip the flipped piece's CIGAR as the native one's
  const some = rm[0]!.samples.slice(30, 250)
  const c = clipCigar({
    kind: 'gap',
    strand: '-',
    samples: some,
    piece: flipped,
  })
  const native = clipCigar({
    kind: 'gap',
    strand: '-',
    samples: some,
    piece: rm[0]!,
  })
  assert.deepEqual(c, native)
})

// ------------------------------------------------ one test per strict step

const inverted = (rbs: Ribbon[]) => rbs.filter(x => x.strand === '-')

test('2% limit: a forward ribbon with 2% or more of its unique 31-mers off its line is blank', () => {
  // anchors as judged: 100 on the line, then 3 off it
  const samples = Array.from(
    { length: 200 },
    (_, i) => [i * 50, i * 50] as [number, number],
  )
  const on = Array.from(
    { length: 100 },
    (_, i) => [i * 90, i * 90, 1] as [number, number, number],
  )
  const off = [1, 2, 3].map(
    i => [i * 1000, 9000, 1] as [number, number, number],
  )
  assert.ok(judge({ strand: '+', samples }, on))
  assert.ok(
    judge(
      { strand: '+', samples },
      [...on, off[0]!, off[1]!].toSorted((a, b) => a[0] - b[0]),
    ),
  )
  assert.ok(
    !judge(
      { strand: '+', samples },
      [...on, ...off].toSorted((a, b) => a[0] - b[0]),
    ),
  )
  // in the rule: q is t with 1.5 kb from t's end set into its middle, and an
  // alignment claims q on t forward end to end
  const x = bases(25_000, 51)
  const z = bases(1500, 52)
  const t = x + z
  const q = x.slice(0, 12_000) + z + x.slice(13_500)
  const forward = line(q.length, 0, q.length, '+', t.length, 0, q.length)
  const r = strictRibbons({
    qSeq: q,
    tSeq: t,
    forward,
    reverse: swapPaf(forward),
    ...none,
  })
  assert.equal(r.ribbons.length, 0, '6% of its 31-mers lie off its line')
  // the same claim with z where it belongs is drawn
  const ok = strictRibbons({
    qSeq: x,
    tSeq: t,
    forward,
    reverse: swapPaf(forward),
    ...none,
  })
  assert.equal(ok.ribbons.length, 1)
})

test('both-direction agreement: a ribbon only one alignment direction draws is blank', () => {
  const { q, t, forward } = flipPair()
  // the target-to-query alignment lacks F2
  const reverse = forward.split('\n').slice(0, 2).join('\n')
  const r = strictOneWay({ qSeq: q, tSeq: t, forward, reverse, ...none })
  assert.equal(r.ribbons.length, 1, 'F1 alone')
  assert.ok(
    r.ribbons[0]!.strand === '+' && span(r.ribbons[0]!.samples)[1] <= 30_000,
  )
})

test('rows-swapped agreement: a gap ribbon only one way finds is blank', () => {
  const { q, t, forward } = flipPair()
  // the target-to-query alignment lacks the flip, and the gap step takes
  // its piece from the leading direction only: run one way, the query leads
  // and finds it, run swapped, the target leads and does not
  const reverse = [forward.split('\n')[0], forward.split('\n')[2]].join('\n')
  const one = strictRibbons({
    qSeq: q,
    tSeq: t,
    forward,
    reverse,
    gapPool: 'one',
    ...none,
  })
  assert.equal(inverted(one.oneWay).length, 1, 'one way draws it')
  assert.equal(inverted(one.ribbons).length, 0, 'swapped does not')
  // the both-direction pool finds it from either side
  const both = strictRibbons({ qSeq: q, tSeq: t, forward, reverse, ...none })
  assert.equal(inverted(both.ribbons).length, 1)
})

test("gap 31-mer test: a gap ribbon off the line of the gap's own 31-mers is blank", () => {
  // the gap holds rc(X) + W in q and W + X in t, and an alignment claims
  // it all opposite: X fits, W reads the same way in both rows. W also lies
  // in both rows' left flank, so only the gap's own 31-mers see it.
  const w = bases(2000, 61)
  const f1 = bases(28_000, 62) + w
  const X = bases(10_000, 63)
  const f2 = bases(30_000, 64)
  const q = f1 + revcomp(X) + w + f2
  const t = f1 + w + X + f2
  const L = q.length
  const forward = [
    line(L, 0, 30_000, '+', L, 0, 30_000),
    line(L, 30_000, 42_000, '-', L, 30_000, 42_000),
    line(L, 42_000, L, '+', L, 42_000, L),
  ].join('\n')
  const r = strictRibbons({
    qSeq: q,
    tSeq: t,
    forward,
    reverse: swapPaf(forward),
    ...none,
  })
  assert.equal(r.ribbons.length, 2)
  assert.equal(inverted(r.ribbons).length, 0)
})

test('copy rule: a ribbon carrying a copy onto another family, the wrong strand or no copy is blank', () => {
  const { q, t, forward, reverse } = flipPair()
  // the flip maps q 32-38 kb onto t 34-40 kb, read backward
  const run = (qCopies: RowCopy[], tCopies: RowCopy[]) =>
    strictRibbons({ qSeq: q, tSeq: t, forward, reverse, qCopies, tCopies })
  const c = (
    start: number,
    family: RowCopy['family'],
    strand: '+' | '-',
  ): RowCopy => ({
    start,
    end: start + 6000,
    family,
    strand,
  })
  const same = run([c(32_000, 'AMY1', '-')], [c(34_000, 'AMY1', '+')])
  assert.equal(
    inverted(same.ribbons).length,
    1,
    'same family, opposite strand: drawn',
  )
  for (const [qc, tc, kind] of [
    [c(32_000, 'AMYP1', '-'), c(34_000, 'AMY2A', '+'), 'family'],
    [c(32_000, 'AMY1', '+'), c(34_000, 'AMY1', '+'), 'strand'],
    [c(32_000, 'AMY1', '-'), undefined, 'non-copy'],
  ] as const) {
    const r = run([qc], tc ? [tc] : [])
    assert.equal(inverted(r.ribbons).length, 0, kind)
    assert.ok(
      r.blanked.some(b => b.why === 'copy' && b.detail.includes(kind)),
      kind,
    )
    assert.equal(r.ribbons.length, 2, 'the flanks stay')
  }
  // and the lift itself: q 32-38 kb onto t 34-40 kb
  const rb = inverted(same.ribbons)[0]!
  assert.deepEqual(
    lift(blocksOf(rb), '-', 32_000, 38_000, 0).reduce<[number, number]>(
      (s, [a, b]) => [Math.min(s[0], a), Math.max(s[1], b)],
      [Infinity, -Infinity],
    ),
    [34_000, 40_000],
  )
  assert.equal(
    copyBreaks(rb, [c(32_000, 'AMY1', '-')], [c(34_000, 'AMY1', '+')]).length,
    0,
  )
})

test('competing forward: a gap ribbon a forward run of equal identity overlaps by 25% is blank', () => {
  // the gap holds rc(A + Y + rc(Y)) = Y + rc(Y) + rc(A) in q and A + Y +
  // rc(Y) in t: all of it aligns opposite, 8 of its 12 kb forward as well
  const A = bases(4000, 71)
  const Y = bases(4000, 72)
  const G = A + Y + revcomp(Y)
  const f1 = bases(30_000, 73)
  const f2 = bases(30_000, 74)
  const q = f1 + revcomp(G) + f2
  const t = f1 + G + f2
  const L = q.length
  const flanks = [
    line(L, 0, 30_000, '+', L, 0, 30_000),
    line(L, 42_000, L, '+', L, 42_000, L),
  ]
  const opposite = line(L, 30_000, 42_000, '-', L, 30_000, 42_000)
  const rival = line(L, 30_000, 38_000, '+', L, 34_000, 42_000)
  const run = (ls: string[]) => {
    const forward = ls.join('\n')
    return strictRibbons({
      qSeq: q,
      tSeq: t,
      forward,
      reverse: swapPaf(forward),
      ...none,
    })
  }
  assert.equal(
    inverted(run([...flanks, opposite]).ribbons).length,
    1,
    'alone: drawn',
  )
  const r = run([...flanks, opposite, rival])
  assert.equal(inverted(r.ribbons).length, 0)
  assert.ok(r.blanked.some(b => b.why === 'competing forward'))
})

test('no evidence: an opposite ribbon no row-unique 31-mer supports is blank', () => {
  // the flipped X lies again, forward, past F2 in both rows: unique within
  // the gap, so the gap test passes, but not within either row
  const f1 = bases(30_000, 81)
  const X = bases(12_000, 84)
  const f2 = bases(30_000, 83)
  const q = f1 + revcomp(X) + f2 + X
  const t = f1 + X + f2 + X
  const L = q.length
  const forward = [
    line(L, 0, 30_000, '+', L, 0, 30_000),
    line(L, 30_000, 42_000, '-', L, 30_000, 42_000),
    line(L, 42_000, 72_000, '+', L, 42_000, 72_000),
    line(L, 72_000, L, '+', L, 72_000, L),
  ].join('\n')
  const r = strictRibbons({
    qSeq: q,
    tSeq: t,
    forward,
    reverse: swapPaf(forward),
    ...none,
  })
  assert.equal(inverted(r.ribbons).length, 0)
  assert.ok(
    r.blanked.some(
      b => b.why === 'no evidence' && b.detail.includes('0 for, 0 against'),
    ),
  )
  assert.equal(inverted(r.oneWay).length, 1, 'the gap step drew it')
})

test('replacement plants: places, planted copies, and truth', () => {
  const ps = replacementPlantsOf([{ name: 'a', length: 200_000 }])
  // lo 15, 52, 89, 126 kb (< 150 kb); to lo + 60 or + 100 kb, < 180 kb
  assert.deepEqual(
    [...new Set(ps.map(p => `${p.lo}>${p.to}`))],
    [
      '15000>75000',
      '15000>115000',
      '52000>112000',
      '52000>152000',
      '89000>149000',
    ],
  )
  assert.equal(ps.length, 5 * 2 * 2)
  const p: Plant = {
    row: 'a',
    kind: 'replace-inv',
    lo: 10,
    size: 20,
    to: 50,
    resume: 70,
  }
  const s = bases(100, 91)
  const q = planted(s, p)
  assert.equal(q, s.slice(0, 50) + revcomp(s.slice(10, 30)) + s.slice(70))
  const copies: RowCopy[] = [
    { start: 12, end: 18, family: 'AMY1', strand: '+' },
    { start: 60, end: 66, family: 'AMY2A', strand: '+' },
    { start: 80, end: 90, family: 'AMYP1', strand: '-' },
  ]
  assert.deepEqual(
    plantedCopies(copies, p, 100).map(c => [
      c.start,
      c.end,
      c.family,
      c.strand,
    ]),
    [
      [12, 18, 'AMY1', '+'],
      [62, 68, 'AMY1', '-'],
      [80, 90, 'AMYP1', '-'],
    ],
  )
  const truth = plantTruth(p, 100)
  assert.deepEqual(truth(5), [5, '+'])
  assert.deepEqual(truth(50), [29, '-'])
  assert.deepEqual(truth(75), [75, '+'])
})

// ---------------------------------------------------------- exclusions

const EXCLUDED = readFileSync(
  new URL(
    '../../../pangenome-config/amy1/ribbons-excluded.tsv',
    import.meta.url,
  ),
  'utf8',
)

test('the committed exclusion list names the three reviewed ribbons, each with its reason', () => {
  const list = parseExclusions(EXCLUDED)
  assert.deepEqual(
    list.map(e => `${e.first} ${e.second} ${e.offset} ${e.length}`),
    [
      'HG00544#2 HG01969#1 111730 15428',
      'HG00639#2 NA18943#2 78304 22948',
      'HG00639#2 NA19036#2 98593 7401',
    ],
  )
  for (const e of list) {
    assert.ok(e.reason.length > 20, e.first)
  }
  assert.throws(() => parseExclusions('a\tb\n'), /header/)
  assert.throws(
    () =>
      parseExclusions('first\tsecond\toffset\tlength\treason\nA\tB\t1\t2\t\n'),
    /malformed/,
  )
})

test('an exclusion matches by pair and offset, in either row order', () => {
  const list = parseExclusions(EXCLUDED)
  const [e] = list
  // as written: the first-named row the query
  assert.equal(
    excludedBy(
      list,
      { name: 'HG00544#2', offset: 111_730 },
      { name: 'HG01969#1', offset: 205_859 },
    ),
    e,
  )
  // rows the other way round: the offset read on the target
  assert.equal(
    excludedBy(
      list,
      { name: 'HG01969#1', offset: 205_859 },
      { name: 'HG00544#2', offset: 111_730 },
    ),
    e,
  )
  // another offset, or another pair, is not listed
  assert.equal(
    excludedBy(
      list,
      { name: 'HG00544#2', offset: 111_731 },
      { name: 'HG01969#1', offset: 205_859 },
    ),
    undefined,
  )
  assert.equal(
    excludedBy(
      list,
      { name: 'HG00544#2', offset: 111_730 },
      { name: 'HG00329#1', offset: 0 },
    ),
    undefined,
  )
  // read off a PAF line in contig coordinates
  const paf = [
    'HG00544#2#CM089383.1',
    242187752,
    103971160,
    103986588,
    '+',
    'HG01969#1#CM088683.1',
    240464641,
    103893478,
    103908908,
    15423,
    15430,
    255,
  ].join('\t')
  assert.equal(
    lineExcludedBy(
      list,
      paf,
      { name: 'HG00544#2', start: 103_859_430 },
      { name: 'HG01969#1', start: 103_687_619 },
    ),
    e,
  )
  assert.equal(
    lineExcludedBy(
      list,
      paf,
      { name: 'HG00544#2', start: 103_859_431 },
      { name: 'HG01969#1', start: 103_687_619 },
    ),
    undefined,
  )
})

test('a listed ribbon found again with rows swapped is the same ribbon; a neighbour is not', () => {
  const rb = (
    q0: number,
    t0: number,
    n: number,
    strand: '+' | '-' = '+',
  ): Ribbon => ({
    kind: 'forward',
    strand,
    samples: Array.from({ length: n }, (_, i) => [q0 + i * 50, t0 + i * 50]),
    piece: undefined!,
  })
  const listed = rb(10_000, 200_000, 300)
  assert.ok(sameRibbon(listed, rb(10_100, 200_100, 298)))
  assert.ok(!sameRibbon(listed, rb(10_100, 200_100, 298, '-')))
  assert.ok(!sameRibbon(listed, rb(30_000, 220_000, 300)))
  assert.ok(!sameRibbon(listed, rb(10_000, 100_000, 300)))
})
