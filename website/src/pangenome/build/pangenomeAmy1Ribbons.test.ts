import assert from 'node:assert'
import { test } from 'node:test'

import { linesDiffer } from './pangenomeAmy1Copies.ts'
import {
  GRCH38_COPIES,
  annotate,
  bestChain,
  boxesDiffer,
  candidatesFor,
  candidatesOf,
  chainGaps,
  cigarOf,
  clip,
  coverMoved,
  cutAlignment,
  direction,
  drawPair,
  editCost,
  eligible,
  extraPlantsOf,
  extraVerdict,
  flipGate,
  flipPlantsOf,
  flipReason,
  flipRun,
  flipVerdict,
  BLUE_IN_PLACE_MAX,
  forwardChain,
  forwardHitsOfBlast,
  inPlaceShare,
  reviewedBlueOf,
  gapHitsOfBlast,
  geneString,
  lineAlignment,
  measure,
  namedGate,
  orderRows,
  pafLine,
  pickRows,
  planted,
  raisesChain,
  readFlipList,
  readNamedList,
  revcomp,
  runOfLine,
  scored,
  searchGaps,
  searchWhite,
  shortestPath,
  snapshotLines,
  adjacentPairs,
  rowPairs,
  white,
  writtenChainGaps,
} from './pangenomeAmy1Ribbons.ts'

import type {
  Candidate,
  Drawn,
  GapSearch,
  Plant,
  Row,
  RowCopy,
  Run,
  Scored,
  Search,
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

// a PAF line, query [qs, qe) to target [ts, te), gapless unless given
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
    `cg:Z:${cigar}`,
  ].join('\t')
}

// a gapless run with `nmm` differing bases spread evenly
function run(
  qs: number,
  qe: number,
  ts: number,
  te: number,
  strand: '+' | '-' = '+',
  nmm = 0,
): Scored {
  const n = qe - qs
  const mm = Array.from({ length: nmm }, (_, i) =>
    Math.floor(((i + 0.5) * n) / nmm),
  )
  return scored({ strand, qs, qe, ts, te, steps: [{ n, op: 'M', mm }] })
}

// a base changed at each of `at`
function mutate(s: string, at: number[]) {
  const a = s.split('')
  for (const i of at) {
    a[i] = a[i] === 'A' ? 'C' : 'A'
  }
  return a.join('')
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

const span = (r: Run) => [r.qs, r.qe, r.ts, r.te]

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

// ------------------------------------------------------ step 1: candidates

test('an alignment is cut at an indel of 1 kb, its ends kept to matches', () => {
  // 3 kb, a 999 bp insertion kept, 3 kb, a 1 kb deletion cut, 3 kb
  const l = line(
    20_000,
    100,
    100 + 3000 + 999 + 3000 + 3000,
    '+',
    20_000,
    200,
    200 + 3000 + 3000 + 1000 + 3000,
    '3000M999I3000M1000D3000M',
  )
  const rs = cutAlignment(l)
  assert.deepEqual(rs.map(span), [
    [100, 7099, 200, 6200],
    [7099, 10_099, 7200, 10_200],
  ])
  assert.equal(cigarOf(rs[0]!), '3000M999I3000M')
  // on '-' the query runs down from qe
  const r = cutAlignment(
    line(20_000, 0, 7000, '-', 20_000, 0, 8000, '3000M1000D4000M'),
  )
  assert.deepEqual(r.map(span), [
    [4000, 7000, 0, 3000],
    [0, 4000, 4000, 8000],
  ])
  assert.throws(() =>
    cutAlignment(line(20_000, 0, 7000, '+', 20_000, 0, 7000, '6000M')),
  )
})

test('candidates are kept at 2 kb in both rows and 95% identity, from the bases', () => {
  const t = bases(10_000, 7)
  // 4% of the first 5 kb differs, 6% of the next 5 kb
  const q = mutate(t, [
    ...Array.from({ length: 200 }, (_, i) => i * 25),
    ...Array.from({ length: 300 }, (_, i) => 5000 + Math.floor(i * 16.6)),
  ])
  const paf = [
    line(10_000, 0, 5000, '+', 10_000, 0, 5000),
    line(10_000, 5000, 10_000, '+', 10_000, 5000, 10_000),
    line(10_000, 0, 1999, '+', 10_000, 0, 1999),
  ].join('\n')
  const c = candidatesOf(paf, q, t)
  assert.deepEqual(c.map(span), [[0, 5000, 0, 5000]])
  assert.equal(c[0]!.identity, 0.96)
  // score: asm5's +1 a match, -19 a mismatch
  assert.equal(c[0]!.score, 4800 - 200 * 19)
  // a gap costs min(39 + 3k, 81 + k)
  const g = annotate(
    cutAlignment(line(3000, 0, 2010, '+', 3000, 0, 2000, '1000M10I1000M'))[0]!,
    t.slice(0, 1000) + 'A'.repeat(10) + t.slice(1000, 2000),
    t,
  )
  assert.equal(measure(g).score, 2000 - 69)
  assert.equal(measure(g).identity, 2000 / 2001)
})

test('a run read the other way is the reverse alignment, its bases too', () => {
  const t = bases(6000, 3)
  const q = mutate(revcomp(t), [10, 3000])
  const fwd = annotate(
    cutAlignment(line(6000, 0, 6000, '-', 6000, 0, 6000))[0]!,
    q,
    t,
  )
  const back = annotate(
    cutAlignment(line(6000, 0, 6000, '-', 6000, 0, 6000))[0]!,
    t,
    q,
  )
  assert.deepEqual(flipRun(fwd), back)
  assert.equal(measure(fwd).identity, 5998 / 6000)
  // with indels: ops swapped and, on '-', reversed
  const r = cutAlignment(
    line(9000, 0, 6010, '-', 9000, 0, 6000, '2000M10I4000M'),
  )[0]!
  assert.equal(cigarOf(flipRun(r)), '4000M10D2000M')
  assert.deepEqual(span(flipRun(r)), [0, 6000, 0, 6010])
})

test('the uncovered stretches of each row are searched on their own and placed on the pair', async () => {
  const A = bases(10_000, 11)
  const C = bases(5000, 12)
  const D = bases(3000, 13)
  const q = A + C
  const t = A + D + C
  const asked: string[] = []
  const search: Search = (side, s, e) => {
    asked.push(`${side} ${s} ${e}`)
    // the stretch of q finds C in t; the stretch of t finds C in q
    return Promise.resolve(
      side === 'q'
        ? line(e - s, 0, 5000, '+', t.length, 13_000, 18_000)
        : line(e - s, 3000, 8000, '+', q.length, 10_000, 15_000),
    )
  }
  const c = await candidatesFor(
    line(q.length, 0, 10_000, '+', t.length, 0, 10_000),
    q,
    t,
    search,
    () => Promise.resolve(''),
  )
  assert.deepEqual(asked, ['q 10000 15000', 't 10000 18000'])
  assert.deepEqual(c.aligned.map(span), [[0, 10_000, 0, 10_000]])
  assert.deepEqual(c.found.map(span), [
    [10_000, 15_000, 13_000, 18_000],
    [10_000, 15_000, 13_000, 18_000],
  ])
  assert.ok(c.found.every(r => r.identity === 1))
})

test('a chain leaves gaps between its pieces and at each end, both rows 2 kb or more', () => {
  const plus = [run(0, 10_000, 0, 10_000), run(20_000, 30_000, 15_000, 25_000)]
  assert.deepEqual(
    chainGaps(plus, 40_000, 26_000),
    [
      { qs: 10_000, qe: 20_000, ts: 10_000, te: 15_000 },
      { qs: 30_000, qe: 40_000, ts: 25_000, te: 26_000 },
    ].filter(g => g.te - g.ts >= 2000),
  )
  // on '-' the query runs down as the target runs up
  const minus = [
    run(30_000, 40_000, 0, 10_000, '-'),
    run(5000, 20_000, 14_000, 29_000, '-'),
  ]
  assert.deepEqual(chainGaps(minus, 40_000, 32_000), [
    { qs: 20_000, qe: 30_000, ts: 10_000, te: 14_000 },
    { qs: 0, qe: 5000, ts: 29_000, te: 32_000 },
  ])
  assert.deepEqual(chainGaps([], 5000, 6000), [
    { qs: 0, qe: 5000, ts: 0, te: 6000 },
  ])
})

test('each chain gap is searched on both rows, and the smaller gaps a new piece leaves in turn', async () => {
  // q = A X Y B, t = A X Y B; the candidates hold only A and B, so the
  // chain's one gap is X Y; its search finds X only, leaving Y's gap, whose
  // own search finds Y
  const A = bases(10_000, 51)
  const X = bases(6000, 52)
  const Y = bases(4000, 53)
  const B = bases(10_000, 54)
  const q = A + X + Y + B
  const t = q
  const asked: string[] = []
  const search: GapSearch = (g, side) => {
    asked.push(`${side} ${g.qs}-${g.qe}/${g.ts}-${g.te}`)
    if (side !== 'q') {
      return Promise.resolve('')
    }
    const L = g.qe - g.qs
    // in the gap's own coordinates
    return Promise.resolve(
      g.qs === 10_000 && g.qe === 20_000
        ? line(L, 0, 6000, '+', g.te - g.ts, 0, 6000)
        : g.qs === 16_000 && g.qe === 20_000
          ? line(L, 0, 4000, '+', g.te - g.ts, 0, 4000)
          : '',
    )
  }
  const cands = candidatesOf(
    [
      line(q.length, 0, 10_000, '+', t.length, 0, 10_000),
      line(q.length, 20_000, 30_000, '+', t.length, 20_000, 30_000),
    ].join('\n'),
    q,
    t,
  )
  const g = await searchGaps(cands, q, t, search)
  assert.deepEqual(asked, [
    'q 10000-20000/10000-20000',
    't 10000-20000/10000-20000',
    'q 16000-20000/16000-20000',
    't 16000-20000/16000-20000',
  ])
  assert.deepEqual(g.found.map(span), [
    [10_000, 16_000, 10_000, 16_000],
    [16_000, 20_000, 16_000, 20_000],
  ])
  assert.equal(g.rounds, 2)
  assert.deepEqual(
    drawPair(g.all, q.length, t.length)
      .filter(r => r.kind === 'chain')
      .map(span),
    [
      [0, 10_000, 0, 10_000],
      [10_000, 16_000, 10_000, 16_000],
      [16_000, 20_000, 16_000, 20_000],
      [20_000, 30_000, 20_000, 30_000],
    ],
  )
  // the target row's side is placed on the pair too
  const tSide: GapSearch = (gap, side) =>
    Promise.resolve(
      side === 't' && gap.qs === 10_000
        ? line(gap.te - gap.ts, 0, 10_000, '+', gap.qe - gap.qs, 0, 10_000)
        : '',
    )
  const g2 = await searchGaps(cands, q, t, tSide)
  assert.deepEqual(g2.found.map(span), [[10_000, 20_000, 10_000, 20_000]])
})

test('a long opposite match hiding a forward one in place: the gap search puts it in the chain', async () => {
  // q = A X B, t = A X B, but X also matches backward over a longer stretch;
  // the pair's own candidates hold A, B and the backward X only
  const A = bases(10_000, 61)
  const X = bases(8000, 62)
  const B = bases(10_000, 63)
  const q = A + X + B
  const t = A + X + revcomp(X) + B
  const cands = candidatesOf(
    [
      line(q.length, 0, 10_000, '+', t.length, 0, 10_000),
      line(q.length, 10_000, 18_000, '-', t.length, 18_000, 26_000),
      line(q.length, 18_000, 28_000, '+', t.length, 26_000, 36_000),
    ].join('\n'),
    q,
    t,
  )
  const before = drawPair(cands, q.length, t.length)
  assert.ok(before.some(r => r.strand === '-' && r.kind === 'cover'))
  const search: GapSearch = (g, side) =>
    Promise.resolve(
      side === 'q' && g.qs === 10_000 && g.qe === 18_000
        ? line(8000, 0, 8000, '+', g.te - g.ts, 0, 8000)
        : '',
    )
  const g = await searchGaps(cands, q, t, search)
  const after = drawPair(g.all, q.length, t.length)
  assert.deepEqual(after.filter(r => r.kind === 'chain').map(span), [
    [0, 10_000, 0, 10_000],
    [10_000, 18_000, 10_000, 18_000],
    [18_000, 28_000, 26_000, 36_000],
  ])
  // the backward match still covers t's 18-26 kb, which nothing else does
  assert.deepEqual(after.filter(r => r.kind === 'cover').map(span), [
    [10_000, 18_000, 18_000, 26_000],
  ])
})

// ------------------------------------------------ steps 2 and 3: drawing

test('clip keeps the bases a test of free rows holds, cut at their ends', () => {
  const r = run(0, 10_000, 0, 10_000, '+', 10)
  assert.deepEqual(
    clip(
      r,
      [
        [0, 3000],
        [5000, 10_000],
      ],
      [[0, 10_000]],
      (a, b) => a && b,
    ).map(span),
    [
      [0, 3000, 0, 3000],
      [5000, 10_000, 5000, 10_000],
    ],
  )
  assert.deepEqual(
    clip(r, [[0, 3000]], [[8000, 10_000]], (a, b) => a || b).map(span),
    [
      [0, 3000, 0, 3000],
      [8000, 10_000, 8000, 10_000],
    ],
  )
  // the differing bases go with their halves
  const [a, b] = clip(r, [[0, 5000]], [], (x, y) => x || y).concat(
    clip(r, [[5000, 10_000]], [], (x, y) => x || y),
  )
  assert.equal(measure(a!).score + measure(b!).score, measure(r).score)
  // on '-' the query runs down: its low end lies on the target's high end
  const m = run(0, 10_000, 0, 10_000, '-')
  assert.deepEqual(
    clip(m, [[0, 3000]], [[0, 10_000]], (x, y) => x && y).map(span),
    [[0, 3000, 7000, 10_000]],
  )
})

test('the chain is in order on both rows, each piece trimmed past the one before', () => {
  const c = bestChain(
    [
      run(0, 10_000, 0, 10_000),
      run(9000, 20_000, 9500, 20_500),
      // out of order on the target: not with the others
      run(20_000, 30_000, 0, 10_000),
      run(0, 5000, 0, 5000, '-'),
    ],
    '+',
    'score',
  )
  assert.deepEqual(c.runs.map(span), [
    [0, 10_000, 0, 10_000],
    [10_000, 20_000, 10_500, 20_500],
  ])
  // on '-': the target runs up, the query down
  const m = bestChain(
    [run(10_000, 20_000, 0, 10_000, '-'), run(0, 10_000, 10_000, 20_000, '-')],
    '-',
    'score',
  )
  assert.equal(m.runs.length, 2)
})

test('the chain is ranked by alignment score, not length', () => {
  // one 10 kb piece at 95.5% against two 4.5 kb pieces at 100% it overlaps
  const cands = [
    run(0, 10_000, 0, 10_000, '+', 450),
    run(0, 4500, 0, 4500),
    run(5500, 10_000, 5500, 10_000),
  ]
  assert.deepEqual(drawPair(cands, 10_000, 10_000, 'score').map(span), [
    [0, 4500, 0, 4500],
    [5500, 10_000, 5500, 10_000],
  ])
  assert.deepEqual(drawPair(cands, 10_000, 10_000, 'length').map(span), [
    [0, 10_000, 0, 10_000],
  ])
})

test('after the chain, longest first, only runs newly covering either row are drawn', () => {
  const drawn = drawPair(
    [
      run(0, 10_000, 0, 10_000),
      // covers nothing new
      run(2000, 8000, 2000, 8000, '-'),
      // new on the target only: drawn, overlapping the chain on the query
      run(0, 6000, 20_000, 26_000),
      // new on neither once the one above is drawn
      run(1000, 5000, 21_000, 25_000),
      // new on the query for 1.5 kb only: under 2 kb, not drawn
      run(8500, 11_500, 6000, 9000),
    ],
    11_500,
    40_000,
  )
  assert.deepEqual(
    drawn.map(r => [...span(r), r.kind]),
    [
      [0, 10_000, 0, 10_000, 'chain'],
      [0, 6000, 20_000, 26_000, 'cover'],
    ],
  )
})

test('a flip is drawn opposite at its size and an extra copy fans out', () => {
  const s = bases(40_000, 21)
  const flip: Plant = { row: 'r', kind: 'flip', lo: 10_000, size: 5000 }
  const q = planted(s, flip)
  const paf = [
    line(40_000, 0, 10_000, '+', 40_000, 0, 10_000),
    line(40_000, 10_000, 15_000, '-', 40_000, 10_000, 15_000),
    line(40_000, 15_000, 40_000, '+', 40_000, 15_000, 40_000),
  ].join('\n')
  const drawn = drawPair(candidatesOf(paf, q, s), 40_000, 40_000)
  assert.deepEqual(flipVerdict(flip, drawn), {
    atSize: true,
    inPlace: true,
    forwardBp: 0,
    pass: true,
  })
  // drawn by its chain alone, the flip is not
  assert.ok(
    !flipVerdict(
      flip,
      drawn.filter(r => r.kind === 'chain'),
    ).pass,
  )

  const u = bases(18_000, 22)
  const extra: Plant = { row: 'r', kind: 'extra', lo: 5000, size: 8000 }
  const e = planted(u, extra)
  assert.equal(e, u.slice(0, 13_000) + u.slice(5000, 13_000) + u.slice(13_000))
  const epaf = [
    line(26_000, 0, 13_000, '+', 18_000, 0, 13_000),
    line(26_000, 13_000, 26_000, '+', 18_000, 5000, 18_000),
  ].join('\n')
  const ed = drawPair(candidatesOf(epaf, e, u), 26_000, 18_000)
  assert.deepEqual(
    ed.map(r => [...span(r), r.kind]),
    [
      [0, 13_000, 0, 13_000, 'chain'],
      [21_000, 26_000, 13_000, 18_000, 'chain'],
      [13_000, 21_000, 5000, 13_000, 'cover'],
    ],
  )
  assert.deepEqual(extraVerdict(extra, ed), { whiteBp: 0, pass: true })
  assert.deepEqual(
    extraVerdict(
      extra,
      ed.filter(r => r.kind === 'chain'),
    ),
    { whiteBp: 8000, pass: false },
  )
})

// ------------------------------------------------------------- checks

const pafRow = (name: string, contig: string, start: number) => ({
  name,
  contig,
  start,
  length: 1e9,
})

test('a written ribbon is a real alignment, recomputed from the bases; moved or short, it is not', () => {
  const t = bases(12_000, 31)
  const q = mutate(t, [100, 5000])
  const [r] = candidatesOf(
    line(12_000, 0, 12_000, '+', 12_000, 0, 12_000),
    q,
    t,
  )
  const l = pafLine(
    { ...r!, kind: 'chain' },
    pafRow('a', 'c1', 1000),
    pafRow('b', 'c2', 50),
  )
  const ok = lineAlignment(l, q, t, 1000, 50)
  assert.equal(ok.why, undefined)
  assert.equal(ok.identity, 11_998 / 12_000)
  assert.deepEqual(span(runOfLine(l, 1000, 50)), [0, 12_000, 0, 12_000])
  // moved 3 kb along its target: its CIGAR no longer fits the bases
  const x = l.split('\t')
  x[7] = String(Number(x[7]) + 3000)
  x[8] = String(Number(x[8]) + 3000)
  assert.match(lineAlignment(x.join('\t'), q, t, 1000, 50).why ?? '', /outside/)
  // or placed where its CIGAR runs over other bases
  const z = l.split('\t')
  z[2] = String(1000 + 1000)
  z[3] = String(1000 + 1000 + 12_000 - 3000)
  z[7] = String(50 + 3000)
  z[8] = String(50 + 12_000)
  z[14] = 'cg:Z:9000M'
  assert.match(
    lineAlignment(z.join('\t'), q, t, 1000, 50).why ?? '',
    /identity/,
  )
  // under 2 kb
  const w = l.split('\t')
  w[3] = String(1000 + 1999)
  w[8] = String(50 + 1999)
  w[14] = 'cg:Z:1999M'
  assert.match(
    lineAlignment(w.join('\t'), q, t, 1000, 50).why ?? '',
    /below 2000/,
  )
  // a CIGAR not spanning its coordinates
  const v = l.split('\t')
  v[14] = 'cg:Z:11000M'
  assert.match(lineAlignment(v.join('\t'), q, t, 1000, 50).why ?? '', /span/)
})

test('white that aligns when searched on its own fails the white check', async () => {
  const A = bases(10_000, 41)
  const C = bases(5000, 42)
  const q = A + C
  const t = A + C
  const search: Search = (side, s, e) =>
    Promise.resolve(
      side === 'q' && s === 10_000 && e === 15_000
        ? line(5000, 0, 5000, '+', t.length, 10_000, 15_000)
        : '',
    )
  const both: Drawn[] = [
    { ...run(0, 10_000, 0, 10_000), kind: 'chain' },
    { ...run(10_000, 15_000, 10_000, 15_000), kind: 'chain' },
  ]
  const ann = (r: Drawn) => ({ ...r, ...annotate(r, q, t) })
  const pass = await searchWhite(both.map(ann), q, t, search)
  assert.equal(pass.hits.length, 0)
  assert.equal(pass.searched, 0)
  const dropped = await searchWhite(both.slice(0, 1).map(ann), q, t, search)
  assert.equal(dropped.searched, 2)
  assert.deepEqual(dropped.hits.map(span), [[10_000, 15_000, 10_000, 15_000]])
  assert.deepEqual(white(both.slice(0, 1), 15_000, 16_000), {
    q: [[10_000, 15_000]],
    t: [[10_000, 16_000]],
  })
})

test('the chain-gap check reads the written chain, and blastn hits that would join it fail it', () => {
  const chain = [
    { strand: '+' as const, qs: 0, qe: 10_000, ts: 0, te: 10_000 },
    { strand: '+' as const, qs: 20_000, qe: 30_000, ts: 22_000, te: 32_000 },
  ]
  const { strand, gaps } = writtenChainGaps(chain, 31_000, 40_000)
  assert.equal(strand, '+')
  assert.deepEqual(gaps, [{ qs: 10_000, qe: 20_000, ts: 10_000, te: 22_000 }])
  const m = writtenChainGaps(
    [{ strand: '-' as const, qs: 5000, qe: 15_000, ts: 3000, te: 13_000 }],
    20_000,
    16_000,
  )
  assert.deepEqual(m.gaps, [
    { qs: 15_000, qe: 20_000, ts: 0, te: 3000 },
    { qs: 0, qe: 5000, ts: 13_000, te: 16_000 },
  ])
  assert.deepEqual(writtenChainGaps([], 3000, 4000).gaps, [
    { qs: 0, qe: 3000, ts: 0, te: 4000 },
  ])
  assert.throws(() =>
    writtenChainGaps(
      [chain[0]!, { ...chain[1]!, strand: '-' as const }],
      31_000,
      40_000,
    ),
  )

  // blastn rows: 3000 columns, 30 differing, one 2-base gap in the subject
  const qa = 'A'.repeat(1500) + 'CC' + 'A'.repeat(1500)
  const sa = 'A'.repeat(1500) + '--' + 'T'.repeat(30) + 'A'.repeat(1470)
  const [h] = gapHitsOfBlast(
    `1\t3002\t101\t3100\tplus\t${qa}\t${sa}\n`,
    gaps[0]!,
  )
  assert.deepEqual(
    { ...h!, identity: Math.round(h!.identity * 1e6) / 1e6 },
    {
      strand: '+',
      qs: 10_000,
      qe: 13_002,
      ts: 10_100,
      te: 13_100,
      identity: Math.round((2970 / 3001) * 1e6) / 1e6,
      score: 2970 - 30 * 19 - 45,
    },
  )
  assert.ok(raisesChain(h!, '+'))
  assert.ok(!raisesChain(h!, '-'))
  // the minus strand, placed by the subject's low end
  const [mh] = gapHitsOfBlast(
    `1\t2500\t2600\t101\tminus\t${'G'.repeat(2500)}\t${'G'.repeat(2500)}\n`,
    gaps[0]!,
  )
  assert.deepEqual([mh!.strand, mh!.ts, mh!.te], ['-', 10_100, 12_600])
  // short, or under 95%, or scoring nothing: not a chain piece
  const short = gapHitsOfBlast(
    `1\t1900\t1\t1900\tplus\t${'A'.repeat(1900)}\t${'A'.repeat(1900)}\n`,
    gaps[0]!,
  )[0]!
  assert.ok(!raisesChain(short, '+'))
  const at95 = gapHitsOfBlast(
    `1\t2000\t1\t2000\tplus\t${'A'.repeat(2000)}\t${'A'.repeat(1900) + 'C'.repeat(100)}\n`,
    gaps[0]!,
  )[0]!
  assert.equal(at95.identity, 0.95)
  assert.equal(at95.score, 1900 - 1900)
  assert.ok(!raisesChain(at95, '+'))
  assert.throws(() => gapHitsOfBlast('1\t10\t1\t10\tplus\n', gaps[0]!))
})

test('the chain-gap check can cover every pair, each with its upper row the query', () => {
  const rows = Array.from({ length: 14 }, (_, i) => i)
  const all = rowPairs(rows)
  const adjacent = adjacentPairs(rows)
  assert.equal(all.length, 91)
  assert.equal(adjacent.length, 13)
  assert.ok(all.every(([a, b]) => a < b))
  assert.equal(new Set(all.map(([a, b]) => `${a} ${b}`)).size, 91)
  assert.ok(
    adjacent.every(([a, b]) => all.some(([x, y]) => x === a && y === b)),
  )
  assert.deepEqual(rowPairs(['a', 'b', 'c']), [
    ['a', 'b'],
    ['a', 'c'],
    ['b', 'c'],
  ])
  assert.deepEqual(adjacentPairs(['a', 'b', 'c']), [
    ['a', 'b'],
    ['b', 'c'],
  ])
  assert.deepEqual(rowPairs(['a']), [])
})

test('the flip list: a flip off it must pass, a listed one must fail for its reason', () => {
  const p = (lo: number): Plant => ({
    row: 'a',
    kind: 'flip',
    lo,
    size: 16_200,
  })
  const hi = (x: Plant) => x.lo + x.size
  const at = p(10_000)
  assert.equal(
    flipReason(at, [run(10_000, hi(at), 10_000, hi(at), '-')]),
    undefined,
  )
  assert.equal(
    flipReason(at, [
      run(10_000, hi(at), 10_000, hi(at), '-'),
      run(0, 12_000, 0, 12_000),
    ]),
    'part of it forward',
  )
  assert.equal(
    flipReason(at, [run(10_500, hi(at) - 1000, 60_000, 74_700)]),
    'all of it forward',
  )
  assert.equal(flipReason(at, []), 'not drawn opposite')
  assert.equal(
    flipReason(at, [
      run(10_000, 17_000, 10_000, 17_000, '-'),
      run(17_000, hi(at), 30_000, 39_200, '-'),
    ]),
    'split',
  )
  assert.equal(
    flipReason(at, [run(12_000, hi(at), 12_000, hi(at), '-')]),
    'ends off',
  )

  const listed = readFlipList(
    'row\tlo\tsize\treason\tnote\na\t10000\t16200\tsplit\twhy\n',
  )
  assert.deepEqual([...listed], [['a 10000 +16200', 'split']])
  assert.deepEqual(
    flipGate(
      [
        { plant: p(10_000), reason: 'split' },
        { plant: p(50_000), reason: undefined },
      ],
      listed,
    ),
    [],
  )
  assert.deepEqual(
    flipGate(
      [
        { plant: p(10_000), reason: 'part of it forward' },
        { plant: p(50_000), reason: 'ends off' },
      ],
      listed,
    ),
    [
      "a 10000 +16200: listed as 'split', now 'part of it forward'",
      'a 50000 +16200: not drawn at its size (ends off) and not listed',
    ],
  )
  assert.deepEqual(flipGate([{ plant: p(10_000) }], listed), [
    "a 10000 +16200: listed as 'split', now drawn at its size",
  ])
  assert.deepEqual(flipGate([{ plant: p(50_000) }], listed), [
    'a 10000 +16200: listed, but no such flip is planted',
  ])
  assert.throws(() => readFlipList('row\tlo\n'))
  assert.throws(() =>
    readFlipList('row\tlo\tsize\treason\tnote\na\t1\t2\t\t\n'),
  )
})

test('two drawings differ by ribbon and by cover moved, by strand', () => {
  const box = (qs: number, ts: number, strand: '+' | '-' = '+') => ({
    q: 'a',
    t: 'b',
    strand,
    qs,
    qe: qs + 5000,
    ts,
    te: ts + 5000,
  })
  const d = boxesDiffer(
    [box(0, 0), box(10_000, 10_000)],
    [box(500, 0), box(10_000, 20_000)],
    1000,
  )
  assert.deepEqual(d.onlyA, [box(10_000, 10_000)])
  assert.deepEqual(d.onlyB, [box(10_000, 20_000)])
  assert.equal(boxesDiffer([box(0, 0)], [box(1, 0)], 0).onlyA.length, 1)
  assert.deepEqual(
    coverMoved(
      [run(0, 5000, 0, 5000), run(10_000, 15_000, 10_000, 15_000)],
      [run(0, 5000, 0, 5000), run(10_000, 15_000, 10_000, 15_000, '-')],
    ),
    { q: 10_000, t: 10_000 },
  )
  assert.deepEqual(
    coverMoved([run(0, 5000, 0, 5000)], [run(0, 5000, 0, 5000)]),
    {
      q: 0,
      t: 0,
    },
  )
})

test('plants: flips every 37 kb, extra copies one repeat unit each, and their verdicts', () => {
  const ps = flipPlantsOf([{ name: 'a', length: 156_058 }])
  // from 15 kb every 37 kb while short of length - 50 kb: 15, 52, 89 kb
  assert.deepEqual(
    ps.map(p => `${p.lo}+${p.size}`),
    [
      '15000+16200',
      '15000+30000',
      '52000+16200',
      '52000+30000',
      '89000+16200',
      '89000+30000',
    ],
  )
  const ex = extraPlantsOf([
    {
      name: 'a',
      copies: [
        copy(9000, 'AMY1', '+'),
        copy(1000, 'AMY1', '+'),
        copy(5000, 'AMY1', '-'),
        copy(200_000, 'AMY1', '+'),
      ],
    },
  ])
  assert.deepEqual(ex, [{ row: 'a', kind: 'extra', lo: 1000, size: 8000 }])
  const s = bases(100, 41)
  assert.equal(
    planted(s, { row: 'a', kind: 'flip', lo: 10, size: 20 }),
    s.slice(0, 10) + revcomp(s.slice(10, 30)) + s.slice(30),
  )
  const flip: Plant = { row: 'a', kind: 'flip', lo: 10_000, size: 16_200 }
  // at its size elsewhere on the other row passes, but is not in place
  assert.deepEqual(
    flipVerdict(flip, [run(10_500, 26_000, 50_000, 65_700, '-')]),
    {
      atSize: true,
      inPlace: false,
      forwardBp: 0,
      pass: true,
    },
  )
  // an end 1.5 kb off: not at its size
  assert.ok(!flipVerdict(flip, [run(11_500, 26_200, 10_000, 24_700, '-')]).pass)
  // under a forward ribbon over 1 kb of it
  const fwd = flipVerdict(flip, [
    run(10_000, 26_200, 10_000, 26_200, '-'),
    run(0, 11_001, 0, 11_001),
  ])
  assert.equal(fwd.forwardBp, 1001)
  assert.ok(fwd.atSize && fwd.inPlace && !fwd.pass)
  const extra: Plant = { row: 'a', kind: 'extra', lo: 1000, size: 8000 }
  assert.ok(extraVerdict(extra, [run(9000, 16_000, 0, 7000)]).pass)
  assert.deepEqual(extraVerdict(extra, [run(9000, 15_000, 0, 6000)]), {
    whiteBp: 2000,
    pass: false,
  })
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

test('a list of findings allowed by name fails on one not listed, one gone, or one measured differently', () => {
  const listed = readNamedList(
    'name\tmeasured\treason\na 1-2\t2161 bp at 95.24%\tclipped by minimap2\nb 3-4\t28 kb\tarms\n',
    'test',
  )
  assert.deepEqual(
    namedGate(
      [
        { name: 'a 1-2', measured: '2161 bp at 95.24%' },
        { name: 'b 3-4', measured: '28 kb' },
      ],
      listed,
    ),
    [],
  )
  assert.deepEqual(
    namedGate(
      [
        { name: 'a 1-2', measured: '2161 bp at 95.25%' },
        { name: 'c 5-6', measured: '3 kb' },
      ],
      listed,
    ),
    [
      'a 1-2: listed as 2161 bp at 95.24%, now 2161 bp at 95.25%',
      'c 5-6: 3 kb, not listed',
      'b 3-4: listed, but no longer found',
    ],
  )
  assert.throws(() => readNamedList('name\tmeasured\na\tb\n', 'test'))
  assert.throws(() =>
    readNamedList('name\tmeasured\treason\na\t1 kb\t\n', 'test'),
  )
  assert.throws(() =>
    readNamedList('name\tmeasured\treason\na\t1 kb\tx\na\t1 kb\tx\n', 'test'),
  )
})

// blastn rows (FULL_ROW_BLASTN_ARGS) from 0-based half-open hits
const blastRow = (
  qs: number,
  qe: number,
  ts: number,
  te: number,
  strand = 'plus',
  pid = 99.9,
) =>
  strand === 'plus'
    ? `${qs + 1}\t${qe}\t${ts + 1}\t${te}\tplus\t${pid}`
    : `${qs + 1}\t${qe}\t${te}\t${ts + 1}\tminus\t${pid}`

test('the full rows keep forward hits of 2 kb at 95%, and chain the best colinear ones, overlaps subtracted', () => {
  const hits = forwardHitsOfBlast(
    [
      blastRow(0, 10_000, 0, 10_000),
      blastRow(9000, 30_000, 9000, 30_000),
      // crosses the first two: not colinear
      blastRow(20_000, 25_000, 2000, 7000),
      // dropped: reverse, short, under 95%
      blastRow(30_000, 40_000, 30_000, 40_000, 'minus'),
      blastRow(40_000, 41_900, 40_000, 41_900),
      blastRow(40_000, 50_000, 40_000, 50_000, 'plus', 94.9),
    ].join('\n'),
  )
  assert.equal(hits.length, 3)
  assert.deepEqual(
    forwardChain(hits).map(h => [h.qs, h.qe, h.ts, h.te]),
    [
      [0, 10_000, 0, 10_000],
      [9000, 30_000, 9000, 30_000],
    ],
  )
  assert.deepEqual(forwardChain([]), [])
})

test('forward in place under blue: a reversed middle that splits a forward in-place match fails', () => {
  // the upper and lower rows match forward in place but for a reversed
  // 6 kb middle at 22-28 kb, drawn blue over 10-40 kb on both rows
  const chain = forwardChain(
    forwardHitsOfBlast(
      [
        blastRow(0, 22_000, 0, 22_000),
        blastRow(22_000, 28_000, 22_000, 28_000, 'minus'),
        blastRow(28_000, 60_000, 28_000, 60_000),
      ].join('\n'),
    ),
  )
  const g = { qs: 10_000, qe: 40_000, ts: 10_000, te: 40_000 }
  const share = inPlaceShare(chain, g)
  assert.equal(share, 0.8)
  assert.ok(share >= BLUE_IN_PLACE_MAX)
  // the largest single forward hit under the blue is 40% of it: the old
  // measure's "most" never fired here
  assert.ok(
    Math.max(...chain.map(h => Math.min(h.qe, g.qe) - Math.max(h.qs, g.qs))) /
      30_000 <
      0.5,
  )
})

test('forward in place under blue: an extra unit with no in-place partner passes', () => {
  // upper row: unit U at 0-20 kb, then a tail at 20-40 kb; lower row: U at
  // 0-20 kb, an extra unit at 20-40 kb (U with its middle reversed), the
  // tail at 40-60 kb. Blue: upper U on the lower extra unit. U's arms match
  // the extra unit forward, but the chain pairs U with the lower U.
  const chain = forwardChain(
    forwardHitsOfBlast(
      [
        blastRow(0, 20_000, 0, 20_000),
        blastRow(0, 8000, 20_000, 28_000),
        blastRow(8000, 12_000, 28_000, 32_000, 'minus'),
        blastRow(12_000, 20_000, 32_000, 40_000),
        blastRow(20_000, 40_000, 40_000, 60_000),
      ].join('\n'),
    ),
  )
  assert.deepEqual(
    chain.map(h => [h.qs, h.ts]),
    [
      [0, 0],
      [20_000, 40_000],
    ],
  )
  assert.equal(
    inPlaceShare(chain, { qs: 0, qe: 20_000, ts: 20_000, te: 40_000 }),
    0,
  )
  // the smaller share is taken: a chain hit that joins all of the upper
  // stretch to half of the lower one is 50%
  assert.equal(
    inPlaceShare([{ qs: 0, qe: 10_000, ts: 0, te: 10_000, identity: 1 }], {
      qs: 0,
      qe: 10_000,
      ts: 0,
      te: 20_000,
    }),
    0.5,
  )
})

test('the reviewed blue record is read from the doc table, the adjacent mark dropped', () => {
  const md = [
    '| #   | Ribbon (upper - lower) | Verdict |',
    '| --- | --- | --- |',
    '| 1   | GRCh38 103654606-103748744 - NA18960#1 104645536-104739667               | A. x |',
    '| 24  | HG02922#2 104097373-104173733 - HG01969#1 104010026-104086390 (adjacent) | A. y |',
    'HG00097#1 1-2 - HG00329#1 3-4 in prose is not a record',
  ].join('\n')
  assert.deepStrictEqual(
    [...reviewedBlueOf(md)],
    [
      'GRCh38 103654606-103748744 - NA18960#1 104645536-104739667',
      'HG02922#2 104097373-104173733 - HG01969#1 104010026-104086390',
    ],
  )
})
