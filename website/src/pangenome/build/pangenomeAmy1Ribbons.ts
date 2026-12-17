// Alignment ribbons between the AMY1 locus rows: GRCh38 and one haplotype
// for each arrangement of amylase genes that five or more HPRC haplotypes
// carry. These are the pure parts `generatePangenomeAmy1Ribbons.ts` runs: the
// pick and order of the rows from their gene strings, the ribbon rule, the
// checks on what it draws, the plants, and the PAF lines it writes.
//
// A ribbon is an alignment between two rows; white means no alignment of
// MIN_LEN at MIN_ID was found there. It does not say which copy is which.
// The rule, per pair of rows (the upper row the query):
// 1. Candidates: minimap2's alignments of the query to the target, cut at
//    every indel of SPLIT or more, each piece kept at MIN_LEN in both rows
//    and MIN_ID; then each stretch of either row those leave uncovered,
//    searched on its own against the other row, its hits cut and kept alike.
// 2. The best same-direction chain: pieces in order on both rows, each
//    trimmed where it overlaps the one before, ranked by alignment score
//    (minimap2's asm5 scoring recomputed over the piece's bases).
// 3. Then, longest first, each candidate's runs that newly cover either row.
// Every drawn run is held again to MIN_LEN and MIN_ID after its trimming.
import type { Family } from './pangenomeAmy1Copies.ts'

// --------------------------------------------------------------- rows

export type Strand = '+' | '-'

export interface RowCopy {
  start: number
  end: number
  family: Family
  strand: Strand
  // the copy build's `cut` or `whole`
  flag?: string
}

export interface Candidate {
  haplotype: string
  contig: string
  start: number
  end: number
  copies: RowCopy[]
  contigs: number
  nRuns: number
}

export interface Row {
  name: string
  contig: string
  start: number
  end: number
  direction: Strand
  genes: string
  copies: RowCopy[]
  // haplotypes carrying the row's gene string; 1 for GRCh38
  carriers: number
}

// GRCh38's own row: the copy build's window and its self-check's copies
// (generatePangenomeAmy1Copies.ts prints them; the driver checks them again)
export const GRCH38_NAME = 'GRCh38'
export const GRCH38_PANSN = 'GRCh38#0'
export const GRCH38_COPIES: RowCopy[] = [
  { start: 103_571_588, end: 103_579_534, family: 'AMY2B', strand: '+' },
  { start: 103_617_426, end: 103_625_780, family: 'AMY2A', strand: '+' },
  { start: 103_655_759, end: 103_664_554, family: 'AMY1', strand: '+' },
  { start: 103_687_414, end: 103_696_210, family: 'AMY1', strand: '-' },
  { start: 103_713_722, end: 103_719_871, family: 'AMYP1', strand: '+' },
  { start: 103_749_897, end: 103_758_692, family: 'AMY1', strand: '+' },
]

const CODE: Record<Family, string> = {
  AMY1: '1',
  AMY2A: 'A',
  AMYP1: 'P',
  AMY2B: 'B',
}

export const isStrand = (s: string | undefined): s is Strand =>
  s === '+' || s === '-'
export function asStrand(s: string | undefined): Strand {
  if (!isStrand(s)) {
    throw new Error(`not a strand: ${s}`)
  }
  return s
}

// A gene string is held by this many haplotypes or more to be drawn
export const MIN_CARRIERS = 5

// The row's direction relative to GRCh38: GRCh38 has one AMY2B, forward, at
// its left; a row whose every AMY2B lies on '-' runs the other way. Every
// eligible haplotype of the release runs forward.
export function direction(copies: RowCopy[]): Strand {
  const b = copies.filter(c => c.family === 'AMY2B')
  return b.length && b.every(c => c.strand === '-') ? '-' : '+'
}

// The genes in contig order along the row's direction, each signed by its
// strand relative to that direction: GRCh38 is `B+ A+ 1+ 1- P+ 1+`
export function geneString(copies: RowCopy[], dir: Strand) {
  const sorted = copies.toSorted((a, b) => a.start - b.start || a.end - b.end)
  const along = dir === '+' ? sorted : sorted.toReversed()
  return along
    .map(c => {
      const s = dir === '+' ? c.strand : c.strand === '+' ? '-' : '+'
      return CODE[c.family] + s
    })
    .join(' ')
}

// One contig, no run of N, and not a sample Bolognini et al. reassembled
export function eligible(c: Candidate, reassembled: Set<string>) {
  return (
    c.contigs === 1 &&
    c.nRuns === 0 &&
    !reassembled.has(c.haplotype.split('#')[0]!)
  )
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

// One row per gene string held by MIN_CARRIERS or more eligible haplotypes:
// the haplotype of lower-median stretch length, ties by name; the rows in
// order of that length, then name
export function pickRows(
  candidates: Candidate[],
  reassembled: Set<string>,
  minCarriers = MIN_CARRIERS,
): Row[] {
  const by = new Map<string, Candidate[]>()
  for (const c of candidates) {
    if (!eligible(c, reassembled)) {
      continue
    }
    const genes = geneString(c.copies, direction(c.copies))
    by.set(genes, [...(by.get(genes) ?? []), c])
  }
  const rows: Row[] = []
  for (const [genes, cs] of by) {
    if (cs.length < minCarriers) {
      continue
    }
    const sorted = cs.toSorted(
      (a, b) =>
        a.end - a.start - (b.end - b.start) || cmp(a.haplotype, b.haplotype),
    )
    const r = sorted[(sorted.length - 1) >> 1]!
    rows.push({
      name: r.haplotype,
      contig: r.contig,
      start: r.start,
      end: r.end,
      direction: direction(r.copies),
      genes,
      copies: r.copies,
      carriers: cs.length,
    })
  }
  return rows.toSorted(
    (a, b) => a.end - a.start - (b.end - b.start) || cmp(a.name, b.name),
  )
}

// Edits between two gene strings: 1 to add or drop a gene, 0.5 to flip one,
// 1.5 to swap one for another
export function editCost(a: string, b: string) {
  const x = a.split(' ').filter(Boolean)
  const y = b.split(' ').filter(Boolean)
  let d = Array.from({ length: y.length + 1 }, (_, j) => j)
  x.forEach((c, i) => {
    const p = d
    d = [i + 1]
    y.forEach((e, j) => {
      d[j + 1] = Math.min(
        p[j + 1]! + 1,
        d[j]! + 1,
        p[j]! + (c === e ? 0 : c.startsWith(e[0]!) ? 0.5 : 1.5),
      )
    })
  })
  return d[y.length]!
}

const pathLess = (a: number[], b: number[]) => {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] !== b[i]) {
      return a[i]! < b[i]!
    }
  }
  return a.length < b.length
}

// The exact shortest path from the first row through all the others, by
// `dist` (Held-Karp). `rows` comes first-row first, then in length order; of
// paths equally short, the one whose rows come earlier in that order, row by
// row, wins. Returns indices into `rows`.
const hkKey = (m: number, j: number) => m * 32 + j
export function shortestPath(
  n: number,
  dist: (i: number, j: number) => number,
) {
  if (n > 20) {
    throw new Error(`shortestPath over ${n} rows: too many for Held-Karp`)
  }
  type Entry = { cost: number; path: number[] }
  const better = (v: Entry, w: Entry | undefined) =>
    !w || v.cost < w.cost || (v.cost === w.cost && pathLess(v.path, w.path))
  const dp = new Map<number, Entry>()
  dp.set(hkKey(1, 0), { cost: 0, path: [0] })
  for (let m = 1; m < 1 << n; m += 2) {
    for (let j = 0; j < n; j++) {
      const e = dp.get(hkKey(m, j))
      if (!e) {
        continue
      }
      for (let k = 1; k < n; k++) {
        if ((m >> k) & 1) {
          continue
        }
        const v = { cost: e.cost + dist(j, k), path: [...e.path, k] }
        const kk = hkKey(m | (1 << k), k)
        if (better(v, dp.get(kk))) {
          dp.set(kk, v)
        }
      }
    }
  }
  let best: Entry | undefined
  for (let j = 0; j < n; j++) {
    const e = dp.get(hkKey((1 << n) - 1, j))
    if (e && better(e, best)) {
      best = e
    }
  }
  return best!.path
}

// GRCh38 first, then the picked rows by the shortest path of gene-string
// edits from it
export function orderRows(grch38: Row, picked: Row[]) {
  const all = [grch38, ...picked]
  return shortestPath(all.length, (i, j) =>
    editCost(all[i]!.genes, all[j]!.genes),
  ).map(i => all[i]!)
}

// Every pair of rows as the PAF draws it, the upper row the query: on the
// page a reader can drag any row next to any other, so any pair can be seen
export function rowPairs<T>(rows: T[]) {
  return rows.flatMap((a, i) => rows.slice(i + 1).map(b => [a, b] as const))
}
// The pairs adjacent in the rows' order
export function adjacentPairs<T>(rows: T[]) {
  return rows.slice(1).map((b, i) => [rows[i]!, b] as const)
}

// ------------------------------------------------------------ alignments

// A piece is cut at every indel of SPLIT or more, and kept, as drawn, at
// MIN_LEN in both rows and MIN_ID gap-compressed identity
export const MIN_LEN = 2000
export const MIN_ID = 0.95
export const SPLIT = 1000
// minimap2 as the ribbon builds have run it, target then query; the same
// for the search of an uncovered stretch
export const MINIMAP2_ARGS = [
  '-c',
  '-x',
  'asm5',
  '--secondary=yes',
  '-N',
  '50',
  '-p',
  '0.5',
]
// minimap2's asm5 scoring (-A1 -B19 -O39,81 -E3,1): a gap of k bases costs
// the lesser of 39 + 3k and 81 + k
// The search of a chain gap: the same, but keeping overlapping matches down
// to a tenth of the best one's score. At minimap2's -p 0.5 a long
// opposite-direction match hides a shorter same-direction one in the same
// place, which the chain then never sees.
export const GAP_MINIMAP2_ARGS = [...MINIMAP2_ARGS.slice(0, -2), '-p', '0.1']
export const MATCH = 1
export const MISMATCH = 19
export const gapCost = (k: number) => Math.min(39 + 3 * k, 81 + k)

export type Op = 'M' | 'I' | 'D'
// One CIGAR step; on M, the offsets within it where the two bases differ
// (`annotate` fills them in)
export interface Step {
  n: number
  op: Op
  mm?: number[]
}
// An alignment between a query row and a target row, half-open, in each
// row's own coordinates. Its steps run along the target; on '-' the query
// is read backward from qe, as in minimap2's PAF.
export interface Run {
  strand: Strand
  qs: number
  qe: number
  ts: number
  te: number
  steps: Step[]
}
export interface Scored extends Run {
  score: number
  identity: number
}
export type Kind = 'chain' | 'cover'
export interface Drawn extends Scored {
  kind: Kind
}
export type Iv = [number, number]

const BIG = 1e15
const CIGAR_OP = /(\d+)([MIDX=])/g

export function parseCigar(cg: string): Step[] {
  const out: Step[] = []
  let read = 0
  for (const [all, ns, op0] of cg.matchAll(CIGAR_OP)) {
    read += all.length
    const op: Op = op0 === 'I' ? 'I' : op0 === 'D' ? 'D' : 'M'
    const n = Number(ns)
    const last = out.at(-1)
    if (last?.op === op) {
      last.n += n
    } else if (n > 0) {
      out.push({ n, op })
    }
  }
  if (read !== cg.length) {
    throw new Error(`a CIGAR with ops other than M, I, D, = and X: ${cg}`)
  }
  return out
}

export const cigarOf = (r: Run) => r.steps.map(s => `${s.n}${s.op}`).join('')

// Each step, with the query and target position before it
export function* walk(r: Run) {
  const d = r.strand === '+' ? 1 : -1
  let q = d > 0 ? r.qs : r.qe
  let t = r.ts
  for (const s of r.steps) {
    yield { s, q, t }
    q += s.op === 'D' ? 0 : d * s.n
    t += s.op === 'I' ? 0 : s.n
  }
}

// A run from steps starting at query position q0 (the high end on '-') and
// target position t0, without the indels at either end
function build(
  strand: Strand,
  q0: number,
  t0: number,
  steps0: Step[],
): Run | undefined {
  const d = strand === '+' ? 1 : -1
  let q = q0
  let t = t0
  let i = 0
  while (i < steps0.length && steps0[i]!.op !== 'M') {
    const s = steps0[i]!
    q += s.op === 'I' ? d * s.n : 0
    t += s.op === 'D' ? s.n : 0
    i++
  }
  let j = steps0.length
  while (j > i && steps0[j - 1]!.op !== 'M') {
    j--
  }
  if (i >= j) {
    return undefined
  }
  const steps = steps0.slice(i, j)
  let q1 = q
  let t1 = t
  for (const s of steps) {
    q1 += s.op === 'D' ? 0 : d * s.n
    t1 += s.op === 'I' ? 0 : s.n
  }
  return d > 0
    ? { strand, qs: q, qe: q1, ts: t, te: t1, steps }
    : { strand, qs: q1, qe: q, ts: t, te: t1, steps }
}

const tagOf = (x: string[], tag: string) =>
  x
    .slice(12)
    .find(f => f.startsWith(`${tag}:`))
    ?.slice(5)

// A PAF line's alignment cut at every indel of `split` or more, in the
// line's own coordinates
export function cutAlignment(line: string, split = SPLIT): Run[] {
  const x = line.split('\t')
  const strand = asStrand(x[4])
  const cg = tagOf(x, 'cg')
  if (cg === undefined) {
    throw new Error(`a PAF line without a CIGAR: ${x.slice(0, 9).join(' ')}`)
  }
  const d = strand === '+' ? 1 : -1
  let q = d > 0 ? Number(x[2]) : Number(x[3])
  let t = Number(x[7])
  let q0 = q
  let t0 = t
  let cur: Step[] = []
  const out: Run[] = []
  const flush = () => {
    const r = build(strand, q0, t0, cur)
    if (r) {
      out.push(r)
    }
    cur = []
  }
  for (const s of parseCigar(cg)) {
    if (s.op !== 'M' && s.n >= split) {
      flush()
      q += s.op === 'I' ? d * s.n : 0
      t += s.op === 'D' ? s.n : 0
      q0 = q
      t0 = t
      continue
    }
    cur.push(s)
    q += s.op === 'D' ? 0 : d * s.n
    t += s.op === 'I' ? 0 : s.n
  }
  flush()
  if (q !== (d > 0 ? Number(x[3]) : Number(x[2])) || t !== Number(x[8])) {
    throw new Error(
      `a CIGAR that does not span its line: ${x.slice(0, 9).join(' ')}`,
    )
  }
  return out
}

export const shiftRun = (r: Run, dq: number, dt: number): Run => ({
  ...r,
  qs: r.qs + dq,
  qe: r.qe + dq,
  ts: r.ts + dt,
  te: r.te + dt,
})

// A run read the other way: query and target swapped, insertions and
// deletions swapped, and on '-' the steps (and each M's offsets) reversed
export function flipRun<T extends Run>(r: T): T {
  const steps = r.steps.map(s => ({
    ...s,
    op: s.op === 'I' ? ('D' as const) : s.op === 'D' ? ('I' as const) : s.op,
    mm:
      s.mm && r.strand === '-' ? s.mm.map(o => s.n - 1 - o).toReversed() : s.mm,
  }))
  return {
    ...r,
    qs: r.ts,
    qe: r.te,
    ts: r.qs,
    te: r.qe,
    steps: r.strand === '-' ? steps.toReversed() : steps,
  }
}

const COMP: Record<string, string> = { A: 'T', C: 'G', G: 'C', T: 'A' }
export function revcomp(s: string) {
  let out = ''
  for (let i = s.length - 1; i >= 0; i--) {
    out += COMP[s[i]!.toUpperCase()] ?? 'N'
  }
  return out
}

// The query base aligned at offset i of an M step at query position q
const queryBase = (qSeq: string, strand: Strand, q: number, i: number) =>
  strand === '+'
    ? qSeq[q + i]!.toUpperCase()
    : (COMP[qSeq[q - 1 - i]!.toUpperCase()] ?? 'N')
const same = (a: string, b: string) => a === b && a !== 'N'

// The run with each M step's differing offsets read off the bases
export function annotate(r: Run, qSeq: string, tSeq: string): Run {
  const steps: Step[] = []
  for (const { s, q, t } of walk(r)) {
    if (s.op !== 'M') {
      steps.push({ n: s.n, op: s.op })
      continue
    }
    const mm: number[] = []
    for (let i = 0; i < s.n; i++) {
      if (!same(queryBase(qSeq, r.strand, q, i), tSeq[t + i]!.toUpperCase())) {
        mm.push(i)
      }
    }
    steps.push({ n: s.n, op: 'M', mm })
  }
  return { ...r, steps }
}

// Score and gap-compressed identity (matches over aligned columns plus
// indel events, as minimap2's `de`) of an annotated run
export function measure(r: Run) {
  let cols = 0
  let diff = 0
  let events = 0
  let gapBases = 0
  let score = 0
  for (const s of r.steps) {
    if (s.op === 'M') {
      if (!s.mm) {
        throw new Error('measure needs an annotated run')
      }
      cols += s.n
      diff += s.mm.length
      score += (s.n - s.mm.length) * MATCH - s.mm.length * MISMATCH
    } else {
      events++
      gapBases += s.n
      score -= gapCost(s.n)
    }
  }
  const matches = cols - diff
  return {
    matches,
    block: cols + gapBases,
    identity: cols ? matches / (cols + events) : 0,
    score,
  }
}

export const scored = (r: Run): Scored => {
  const m = measure(r)
  return { ...r, score: m.score, identity: m.identity }
}

export const passes = (r: Scored) =>
  Math.min(r.qe - r.qs, r.te - r.ts) >= MIN_LEN && r.identity >= MIN_ID

// The pieces of minimap2's alignments kept as candidates: cut, placed in
// the pair's coordinates by `place`, read off the bases, and kept at MIN_LEN
// and MIN_ID
export function candidatesOf(
  paf: string,
  qSeq: string,
  tSeq: string,
  place: (r: Run) => Run = r => r,
): Scored[] {
  return paf
    .split('\n')
    .filter(l => l.trim())
    .flatMap(l => cutAlignment(l))
    .map(r => scored(annotate(place(r), qSeq, tSeq)))
    .filter(passes)
}

// ------------------------------------------------------------- intervals

export function union(v: Iv[]): Iv[] {
  const out: Iv[] = []
  for (const [a, b] of v.toSorted((x, y) => x[0] - y[0] || x[1] - y[1])) {
    if (b <= a) {
      continue
    }
    const last = out.at(-1)
    if (last && a <= last[1]) {
      last[1] = Math.max(last[1], b)
    } else {
      out.push([a, b])
    }
  }
  return out
}

export function subtract(a: Iv[], b: Iv[]): Iv[] {
  const out: Iv[] = []
  const bs = union(b)
  for (const [s0, e] of a) {
    let s = s0
    for (const [x, y] of bs) {
      if (y <= s || x >= e) {
        continue
      }
      if (x > s) {
        out.push([s, x])
      }
      s = Math.max(s, y)
      if (s >= e) {
        break
      }
    }
    if (s < e) {
      out.push([s, e])
    }
  }
  return out
}

export const total = (v: Iv[]) => v.reduce((s, [a, b]) => s + b - a, 0)
const inIv = (v: Iv[], p: number) => v.some(([a, b]) => a <= p && p < b)
export const qSpan = (r: Run): Iv => [r.qs, r.qe]
export const tSpan = (r: Run): Iv => [r.ts, r.te]

const long = (v: Iv[]) => v.filter(([a, b]) => b - a >= MIN_LEN)
// The stretches of MIN_LEN or more of each row `runs` leave uncovered
export function white(runs: Run[], qLen: number, tLen: number) {
  return {
    q: long(subtract([[0, qLen]], runs.map(qSpan))),
    t: long(subtract([[0, tLen]], runs.map(tSpan))),
  }
}

// ------------------------------------------------------------- the rule

// The parts of a run where `keep` holds of (query base free, target base
// free), cut at the ends of the free intervals; a run is broken where a base
// is dropped, and keeps the indels between the bases it keeps
export function clip(
  r: Run,
  qFree: Iv[],
  tFree: Iv[],
  keep: (inQ: boolean, inT: boolean) => boolean,
): Run[] {
  const d = r.strand === '+' ? 1 : -1
  const out: Run[] = []
  let cur: Step[] = []
  let q0 = 0
  let t0 = 0
  const flush = () => {
    const b = build(r.strand, q0, t0, cur)
    if (b) {
      out.push(b)
    }
    cur = []
  }
  for (const { s, q, t } of walk(r)) {
    if (s.op !== 'M') {
      if (cur.length) {
        cur.push({ n: s.n, op: s.op })
      }
      continue
    }
    const cuts = new Set([0, s.n])
    for (const [a, b] of qFree) {
      for (const p of [a, b]) {
        const i = d > 0 ? p - q : q - p
        if (i > 0 && i < s.n) {
          cuts.add(i)
        }
      }
    }
    for (const [a, b] of tFree) {
      for (const p of [a, b]) {
        if (p - t > 0 && p - t < s.n) {
          cuts.add(p - t)
        }
      }
    }
    const cs = [...cuts].toSorted((x, y) => x - y)
    for (let k = 0; k + 1 < cs.length; k++) {
      const x = cs[k]!
      const y = cs[k + 1]!
      const qBase = d > 0 ? q + x : q - 1 - x
      if (!keep(inIv(qFree, qBase), inIv(tFree, t + x))) {
        flush()
        continue
      }
      if (!cur.length) {
        q0 = d > 0 ? q + x : q - x
        t0 = t + x
      }
      const mm = s.mm?.filter(o => o >= x && o < y).map(o => o - x)
      const last = cur.at(-1)
      if (last?.op === 'M') {
        last.n += y - x
        if (last.mm && mm) {
          last.mm.push(...mm.map(o => o + last.n - (y - x)))
        }
      } else {
        cur.push(mm ? { n: y - x, op: 'M', mm } : { n: y - x, op: 'M' })
      }
    }
  }
  flush()
  return out
}

const both = (a: boolean, b: boolean) => a && b
const either = (a: boolean, b: boolean) => a || b

// `b` after `a` in order on both rows, the same direction: on '+' both rows
// run up, on '-' the query runs down
const follows = (a: Run, b: Run) =>
  b.ts > a.ts &&
  b.te > a.te &&
  (a.strand === '+' ? b.qs > a.qs && b.qe > a.qe : b.qs < a.qs && b.qe < a.qe)

// What of `b` lies past `a` on both rows, if it still passes
function tail(a: Run, b: Scored): Scored | undefined {
  const q: Iv = a.strand === '+' ? [a.qe, BIG] : [-BIG, a.qs]
  const [r] = clip(b, [q], [[a.te, BIG]], both)
  const s = r && scored(r)
  return s && passes(s) ? s : undefined
}

export type Rank = 'score' | 'length'
const worth = (r: Scored, rank: Rank) =>
  rank === 'score' ? r.score : Math.min(r.qe - r.qs, r.te - r.ts)

// The best chain of one direction's candidates, in order on both rows, each
// trimmed past the one before, by the sum of `rank` over what is drawn; of
// chains equally good, the one ending earliest in sort order
export function bestChain(cands: Scored[], strand: Strand, rank: Rank) {
  const F = cands
    .filter(c => c.strand === strand)
    .toSorted((a, b) =>
      strand === '+'
        ? a.qs - b.qs || a.ts - b.ts || a.qe - b.qe || a.te - b.te
        : a.ts - b.ts || b.qe - a.qe || a.te - b.te || b.qs - a.qs,
    )
  const best: { v: number; prev: number; run: Scored }[] = []
  for (const [k, c] of F.entries()) {
    let b = { v: worth(c, rank), prev: -1, run: c }
    for (let j = 0; j < k; j++) {
      if (!follows(F[j]!, c)) {
        continue
      }
      const tl = tail(F[j]!, c)
      if (tl && best[j]!.v + worth(tl, rank) > b.v) {
        b = { v: best[j]!.v + worth(tl, rank), prev: j, run: tl }
      }
    }
    best.push(b)
  }
  let k = -1
  for (const [i, b] of best.entries()) {
    if (k < 0 || b.v > best[k]!.v) {
      k = i
    }
  }
  const runs: Scored[] = []
  const value = k < 0 ? 0 : best[k]!.v
  while (k >= 0) {
    runs.push(best[k]!.run)
    k = best[k]!.prev
  }
  return { runs: runs.toReversed(), value }
}

// The main chain: the better of each direction's best chain
export function mainChain(cands: Scored[], rank: Rank = 'score') {
  const plus = bestChain(cands, '+', rank)
  const minus = bestChain(cands, '-', rank)
  return minus.value > plus.value ? minus : plus
}

const extent = (r: Run) => r.qe - r.qs + r.te - r.ts
// Steps 2 and 3 of the rule over a pair's candidates
export function drawPair(
  cands: Scored[],
  qLen: number,
  tLen: number,
  rank: Rank = 'score',
): Drawn[] {
  const chain = mainChain(cands, rank)
  let qFree: Iv[] = [[0, qLen]]
  let tFree: Iv[] = [[0, tLen]]
  const out: Drawn[] = []
  const put = (r: Scored, kind: Kind) => {
    out.push({ ...r, kind })
    qFree = subtract(qFree, [qSpan(r)])
    tFree = subtract(tFree, [tSpan(r)])
  }
  for (const r of chain.runs) {
    put(r, 'chain')
  }
  for (const c of cands.toSorted(
    (a, b) =>
      extent(b) - extent(a) ||
      b.score - a.score ||
      a.qs - b.qs ||
      a.ts - b.ts ||
      cmp(a.strand, b.strand),
  )) {
    for (const r of clip(c, qFree, tFree, either)) {
      const s = scored(r)
      if (passes(s)) {
        put(s, 'cover')
      }
    }
  }
  return out
}

// A pair's candidates (step 1): the alignments' pieces, and the hits of
// each stretch of either row they leave uncovered, searched on its own.
// `search(side, s, e)` returns minimap2's PAF of that row's [s, e) (the
// query) against the other row (the target).
export type Search = (side: 'q' | 't', s: number, e: number) => Promise<string>
export async function searchWhite(
  cover: Run[],
  qSeq: string,
  tSeq: string,
  search: Search,
) {
  const w = white(cover, qSeq.length, tSeq.length)
  const hits: Scored[] = []
  let searched = 0
  for (const side of ['q', 't'] as const) {
    for (const [s, e] of w[side]) {
      searched++
      const paf = await search(side, s, e)
      hits.push(
        ...candidatesOf(paf, qSeq, tSeq, r =>
          side === 'q' ? shiftRun(r, s, 0) : flipRun(shiftRun(r, s, 0)),
        ),
      )
    }
  }
  return { hits, searched, white: w }
}

// A chain gap: the stretch of each row between two consecutive pieces of a
// chain, or between a row's end and the piece nearest it
export interface Gap {
  qs: number
  qe: number
  ts: number
  te: number
}
// The gaps of a chain of one direction, in order along the target, kept
// where both rows hold MIN_LEN or more (no smaller gap holds a candidate)
export function chainGaps(chain: Run[], qLen: number, tLen: number): Gap[] {
  const runs = chain.toSorted((a, b) => a.ts - b.ts)
  const minus = runs[0]?.strand === '-'
  const out: Gap[] = []
  let q = minus ? qLen : 0
  let t = 0
  for (const r of runs) {
    out.push(
      minus
        ? { qs: r.qe, qe: q, ts: t, te: r.ts }
        : { qs: q, qe: r.qs, ts: t, te: r.ts },
    )
    q = minus ? r.qs : r.qe
    t = r.te
  }
  out.push(
    minus
      ? { qs: 0, qe: q, ts: t, te: tLen }
      : { qs: q, qe: qLen, ts: t, te: tLen },
  )
  return out.filter(g => g.qe - g.qs >= MIN_LEN && g.te - g.ts >= MIN_LEN)
}

// `search(g, side)` returns minimap2's PAF (GAP_MINIMAP2_ARGS) of one row's
// stretch of the gap (the query) against the other row's (the target)
export type GapSearch = (g: Gap, side: 'q' | 't') => Promise<string>
export const GAP_ROUNDS_MAX = 50
const runKey = (r: Run) =>
  `${r.strand} ${r.qs} ${r.qe} ${r.ts} ${r.te} ${cigarOf(r)}`
const gapKey = (g: Gap) => `${g.qs} ${g.qe} ${g.ts} ${g.te}`

// Step 1's last part: each gap of the main chain searched on both rows; a
// new piece joining the chain leaves smaller gaps, which are searched in
// turn, until every gap of the chain has been searched. The chain is then
// the best over every candidate, and no gap of it holds a candidate.
export async function searchGaps(
  cands: Scored[],
  qSeq: string,
  tSeq: string,
  search: GapSearch,
) {
  const all = [...cands]
  const seen = new Set(all.map(runKey))
  const searched = new Set<string>()
  const found: Scored[] = []
  let rounds = 0
  for (;;) {
    const gaps = chainGaps(
      mainChain(all).runs,
      qSeq.length,
      tSeq.length,
    ).filter(g => !searched.has(gapKey(g)))
    if (!gaps.length) {
      break
    }
    if (++rounds > GAP_ROUNDS_MAX) {
      throw new Error(
        `the chain gaps did not settle in ${GAP_ROUNDS_MAX} rounds`,
      )
    }
    for (const g of gaps) {
      searched.add(gapKey(g))
      for (const side of ['q', 't'] as const) {
        const paf = await search(g, side)
        for (const r of candidatesOf(paf, qSeq, tSeq, x =>
          side === 'q'
            ? shiftRun(x, g.qs, g.ts)
            : flipRun(shiftRun(x, g.ts, g.qs)),
        )) {
          if (!seen.has(runKey(r))) {
            seen.add(runKey(r))
            all.push(r)
            found.push(r)
          }
        }
      }
    }
  }
  return { all, found, rounds, searched: searched.size }
}

export async function candidatesFor(
  paf: string,
  qSeq: string,
  tSeq: string,
  search: Search,
  gapSearch: GapSearch,
) {
  const aligned = candidatesOf(paf, qSeq, tSeq)
  const found = await searchWhite(aligned, qSeq, tSeq, search)
  const gaps = await searchGaps(
    [...aligned, ...found.hits],
    qSeq,
    tSeq,
    gapSearch,
  )
  return {
    aligned,
    found: found.hits,
    inGaps: gaps.found,
    gapRounds: gaps.rounds,
    gapsSearched: gaps.searched,
    all: gaps.all,
  }
}

// --------------------------------------------------------------- checks

// A written line's alignment recomputed from the two rows' bases, apart
// from the rule's own bookkeeping: its CIGAR must span its coordinates,
// and its gap-compressed identity is read base by base. `qStart` and
// `tStart` are the rows' contig starts.
export function lineAlignment(
  line: string,
  qSeq: string,
  tSeq: string,
  qStart: number,
  tStart: number,
) {
  const x = line.split('\t')
  const strand = asStrand(x[4])
  const qs = Number(x[2]) - qStart
  const qe = Number(x[3]) - qStart
  const ts = Number(x[7]) - tStart
  const te = Number(x[8]) - tStart
  const cg = tagOf(x, 'cg') ?? ''
  const problem =
    qs < 0 || ts < 0 || qe > qSeq.length || te > tSeq.length
      ? 'lies outside its rows'
      : undefined
  let q = strand === '+' ? qs : qe
  let t = ts
  let cols = 0
  let matches = 0
  let events = 0
  for (const [, ns, op] of cg.matchAll(CIGAR_OP)) {
    const n = Number(ns)
    if (op === 'I') {
      events++
      q += strand === '+' ? n : -n
    } else if (op === 'D') {
      events++
      t += n
    } else {
      for (let i = 0; i < (problem ? 0 : n); i++) {
        const a =
          strand === '+'
            ? (qSeq[q + i] ?? 'N').toUpperCase()
            : (COMP[(qSeq[q - 1 - i] ?? 'N').toUpperCase()] ?? 'N')
        matches += same(a, (tSeq[t + i] ?? 'N').toUpperCase()) ? 1 : 0
      }
      cols += n
      q += strand === '+' ? n : -n
      t += n
    }
  }
  const spans = (strand === '+' ? q === qe : q === qs) && t === te
  const identity = cols ? matches / (cols + events) : 0
  const length = Math.min(qe - qs, te - ts)
  const why =
    problem ??
    (!spans
      ? 'its CIGAR does not span its coordinates'
      : identity < MIN_ID
        ? `identity ${identity.toFixed(4)} below ${MIN_ID}`
        : length < MIN_LEN
          ? `${length} bp, below ${MIN_LEN}`
          : undefined)
  return { identity, length, why }
}

// The chain-gap check, apart from the rule: the chain is read from the
// written lines (`rk:Z:chain`), each of its gaps is aligned afresh by blastn
// (which the rule does not use) from the two rows' bases, and each hit is
// measured from blastn's own aligned strings. A hit in a gap, in the chain's
// direction, of MIN_LEN at MIN_ID with a positive score under minimap2's
// asm5 scoring would join the chain and raise its score, so the drawn chain
// is not the best one.
export const GAP_BLASTN_ARGS = [
  '-outfmt',
  '6 qstart qend sstart send sstrand qseq sseq',
  '-evalue',
  '1e-20',
]
export interface Span {
  strand: Strand
  qs: number
  qe: number
  ts: number
  te: number
}
// The written chain of one pair (its lines over the rows' own coordinates)
// and the gaps it leaves: between pieces taken in target order, and at the
// ends, both rows MIN_LEN or more. No chain is one gap over both rows.
export function writtenChainGaps(chain: Span[], qLen: number, tLen: number) {
  const strands = new Set(chain.map(r => r.strand))
  if (strands.size > 1) {
    throw new Error('a written chain running both ways')
  }
  const strand: Strand = chain[0]?.strand ?? '+'
  const byT = chain.toSorted((a, b) => a.ts - b.ts)
  const tCuts = [0, ...byT.flatMap(r => [r.ts, r.te]), tLen]
  // on '-' the query runs down as the target runs up
  const qCuts =
    strand === '+'
      ? [0, ...byT.flatMap(r => [r.qs, r.qe]), qLen]
      : [qLen, ...byT.flatMap(r => [r.qe, r.qs]), 0]
  const gaps: Gap[] = []
  for (let i = 0; i < tCuts.length; i += 2) {
    const [qa, qb] = [qCuts[i]!, qCuts[i + 1]!].toSorted((x, y) => x - y)
    const g = { qs: qa!, qe: qb!, ts: tCuts[i]!, te: tCuts[i + 1]! }
    if (g.qe - g.qs >= MIN_LEN && g.te - g.ts >= MIN_LEN) {
      gaps.push(g)
    }
  }
  return { strand, gaps }
}
export interface GapHit extends Span {
  identity: number
  score: number
}
// blastn's rows (GAP_BLASTN_ARGS) for a gap's query stretch against its
// target stretch, placed on the pair, each measured from its aligned strings
export function gapHitsOfBlast(out: string, g: Gap): GapHit[] {
  const hits: GapHit[] = []
  for (const l of out.split('\n')) {
    if (!l.trim()) {
      continue
    }
    const [qa, qb, sa, sb, ss, qAl, sAl] = l.split('\t')
    if (!qAl || !sAl || qAl.length !== sAl.length) {
      throw new Error(`a blastn row without its aligned strings: ${l}`)
    }
    let cols = 0
    let matches = 0
    let events = 0
    let score = 0
    let gapRun = 0
    const endGap = () => {
      if (gapRun) {
        events++
        score -= gapCost(gapRun)
        gapRun = 0
      }
    }
    for (let i = 0; i < qAl.length; i++) {
      const a = qAl[i]!.toUpperCase()
      const b = sAl[i]!.toUpperCase()
      if (a === '-' || b === '-') {
        // a run of gaps on one side; a switch of side starts another event
        if (gapRun && (qAl[i - 1] === '-') !== (a === '-')) {
          endGap()
        }
        gapRun++
        continue
      }
      endGap()
      cols++
      if (a === b && a !== 'N') {
        matches++
        score += MATCH
      } else {
        score -= MISMATCH
      }
    }
    endGap()
    const s1 = Number(sa)
    const s2 = Number(sb)
    hits.push({
      strand: ss === 'minus' ? '-' : '+',
      qs: g.qs + Number(qa) - 1,
      qe: g.qs + Number(qb),
      ts: g.ts + Math.min(s1, s2) - 1,
      te: g.ts + Math.max(s1, s2),
      identity: cols ? matches / (cols + events) : 0,
      score,
    })
  }
  return hits
}
// A hit that would join the chain and raise its score
export const raisesChain = (h: GapHit, strand: Strand) =>
  h.strand === strand &&
  Math.min(h.qe - h.qs, h.te - h.ts) >= MIN_LEN &&
  h.identity >= MIN_ID &&
  h.score > 0

// A written line back to a run over its rows (contig starts `qStart`,
// `tStart`)
export function runOfLine(line: string, qStart: number, tStart: number) {
  const [r] = cutAlignment(line, Infinity)
  return shiftRun(r!, -qStart, -tStart)
}

// Ribbons as boxes, to compare two drawings of the same rows
export interface Box {
  q: string
  t: string
  strand: Strand
  qs: number
  qe: number
  ts: number
  te: number
}
export function boxOfLine(line: string): Box {
  const x = line.split('\t')
  return {
    q: x[0]!,
    t: x[5]!,
    strand: asStrand(x[4]),
    qs: Number(x[2]),
    qe: Number(x[3]),
    ts: Number(x[7]),
    te: Number(x[8]),
  }
}
const near = (a: Box, b: Box, tol: number) =>
  a.q === b.q &&
  a.t === b.t &&
  a.strand === b.strand &&
  Math.abs(a.qs - b.qs) <= tol &&
  Math.abs(a.qe - b.qe) <= tol &&
  Math.abs(a.ts - b.ts) <= tol &&
  Math.abs(a.te - b.te) <= tol
// The boxes of each drawing with no box of the other within `tol` at all
// four ends
export function boxesDiffer(a: Box[], b: Box[], tol = 1000) {
  return {
    onlyA: a.filter(x => !b.some(y => near(x, y, tol))),
    onlyB: b.filter(y => !a.some(x => near(x, y, tol))),
  }
}

// The bp of each row two drawings of one pair cover differently, by strand
export function coverMoved(a: Run[], b: Run[]) {
  const moved = (span: (r: Run) => Iv) => {
    let n = 0
    for (const st of ['+', '-'] as const) {
      const x = union(a.filter(r => r.strand === st).map(span))
      const y = union(b.filter(r => r.strand === st).map(span))
      n += total(subtract(x, y)) + total(subtract(y, x))
    }
    return n
  }
  return { q: moved(qSpan), t: moved(tSpan) }
}

// ------------------------------------------------------------- PAF out

export interface PafRow {
  name: string
  contig: string
  start: number
  length: number
}

export const panSN = (row: { name: string; contig: string }) =>
  `${row.name === GRCH38_NAME ? GRCH38_PANSN : row.name}#${row.contig}`

// One PAF line for a drawn run, in contig coordinates and PanSN names; its
// matches, block and score from the bases
export function pafLine(r: Drawn, q: PafRow, t: PafRow) {
  const m = measure(r)
  return [
    panSN(q),
    q.length,
    q.start + r.qs,
    q.start + r.qe,
    r.strand,
    panSN(t),
    t.length,
    t.start + r.ts,
    t.start + r.te,
    m.matches,
    m.block,
    255,
    `rk:Z:${r.kind}`,
    `AS:i:${m.score}`,
    `cg:Z:${cigarOf(r)}`,
  ].join('\t')
}

// ------------------------------------------------------------- plants

// A planted flip (a stretch read backward in place) or extra copy (one
// repeat unit [lo, lo + size) repeated right after itself), the planted
// row drawn as the query against the row unchanged
export type PlantKind = 'flip' | 'extra'
export interface Plant {
  row: string
  kind: PlantKind
  lo: number
  size: number
}

// A row's copies moved to its own coordinates
export const copiesIn = (r: { start: number; copies: RowCopy[] }) =>
  r.copies.map(c => ({ ...c, start: c.start - r.start, end: c.end - r.start }))

// The planner's flips: in each picked haplotype, from 15 kb every 37 kb to
// 50 kb short of its end, one of 16.2 kb and one of 30 kb
export function flipPlantsOf(
  rows: { name: string; length: number }[],
): Plant[] {
  const out: Plant[] = []
  for (const r of rows) {
    for (let lo = 15_000; lo < r.length - 50_000; lo += 37_000) {
      for (const size of [16_200, 30_000]) {
        out.push({ row: r.name, kind: 'flip', lo, size })
      }
    }
  }
  return out
}

// A repeat unit: from a copy's start to the start of the next copy of its
// family on its strand, within UNIT_MAX; one extra-copy plant for each
export const UNIT_MAX = 150_000
export function extraPlantsOf(
  rows: {
    name: string
    copies: { start: number; family: string; strand: Strand }[]
  }[],
): Plant[] {
  const out: Plant[] = []
  for (const r of rows) {
    const cs = r.copies.toSorted((a, b) => a.start - b.start)
    for (const [i, c] of cs.entries()) {
      const next = cs
        .slice(i + 1)
        .find(x => x.family === c.family && x.strand === c.strand)
      if (next && next.start - c.start <= UNIT_MAX) {
        out.push({
          row: r.name,
          kind: 'extra',
          lo: c.start,
          size: next.start - c.start,
        })
      }
    }
  }
  return out
}

export function planted(seq: string, p: Plant) {
  const hi = p.lo + p.size
  return p.kind === 'flip'
    ? seq.slice(0, p.lo) + revcomp(seq.slice(p.lo, hi)) + seq.slice(hi)
    : seq.slice(0, hi) + seq.slice(p.lo, hi) + seq.slice(hi)
}

// Within END_SLACK at each end on both rows; covering more than
// FORWARD_SLACK of a flip is a forward ribbon over it
export const END_SLACK = 1000
export const FORWARD_SLACK = 1000

// A flip is drawn as one opposite-direction ribbon at its own size: its
// ends within END_SLACK of the flip's on the planted row, and as long within
// 2 END_SLACK on the other, which need not be the flip's own place there
// (the row's copies are alike, and a ribbon does not say which copy is
// which; `inPlace` says whether it is); and no forward ribbon covers more
// than FORWARD_SLACK of it on the planted row
const close = (a: number, b: number) => Math.abs(a - b) <= END_SLACK
export function flipVerdict(p: Plant, drawn: Run[]) {
  const hi = p.lo + p.size
  const sized = drawn.filter(
    r =>
      r.strand === '-' &&
      close(r.qs, p.lo) &&
      close(r.qe, hi) &&
      Math.abs(r.te - r.ts - p.size) <= 2 * END_SLACK,
  )
  const forwardBp = Math.max(
    0,
    ...drawn
      .filter(r => r.strand === '+')
      .map(r => Math.max(0, Math.min(r.qe, hi) - Math.max(r.qs, p.lo))),
  )
  return {
    atSize: sized.length > 0,
    inPlace: sized.some(r => close(r.ts, p.lo) && close(r.te, hi)),
    forwardBp,
    pass: sized.length > 0 && forwardBp <= FORWARD_SLACK,
  }
}

// Why a flip is not drawn opposite at its size, from what is drawn over it;
// undefined when it is. One forward ribbon over all of it but 2 END_SLACK
// ('all of it forward': the stretch read backward is itself a copy facing
// the other way, matched forward elsewhere), or over more than
// FORWARD_SLACK of it ('part of it forward': a stretch inside it reads the
// same both ways, or matches forward nearby); else no opposite ribbon over more than FORWARD_SLACK
// of it ('not drawn opposite'), or two or more and none at its size
// ('split'), or one, off by more than END_SLACK at an end or in its span
// on the other row ('ends off').
export function flipReason(p: Plant, drawn: Run[]) {
  const v = flipVerdict(p, drawn)
  if (v.pass) {
    return undefined
  }
  if (v.forwardBp >= p.size - 2 * END_SLACK) {
    return 'all of it forward'
  }
  if (v.forwardBp > FORWARD_SLACK) {
    return 'part of it forward'
  }
  const hi = p.lo + p.size
  const opposite = drawn.filter(
    r =>
      r.strand === '-' &&
      Math.min(r.qe, hi) - Math.max(r.qs, p.lo) > FORWARD_SLACK,
  )
  return !opposite.length
    ? 'not drawn opposite'
    : opposite.length > 1
      ? 'split'
      : 'ends off'
}

// The committed list of flips not drawn opposite at their size
// (`pangenome-config/amy1/flips-not-drawn.tsv`: row, lo, size, reason,
// note), each with the reason `flipReason` gives. The gate: every flip off
// the list passes, every listed flip fails for its listed reason, and every
// entry names a planted flip.
export const FLIPS_HEADER = ['row', 'lo', 'size', 'reason', 'note']
export const flipKey = (p: { row: string; lo: number; size: number }) =>
  `${p.row} ${p.lo} +${p.size}`
export function readFlipList(text: string) {
  const lines = text.trim().split('\n')
  if (lines[0] !== FLIPS_HEADER.join('\t')) {
    throw new Error(`the flip list's header is not ${FLIPS_HEADER.join(' ')}`)
  }
  const out = new Map<string, string>()
  for (const l of lines.slice(1)) {
    const [row, lo, size, reason] = l.split('\t')
    const k = flipKey({ row: row!, lo: Number(lo), size: Number(size) })
    if (!reason || out.has(k)) {
      throw new Error(`a flip list line without a reason, or twice: ${l}`)
    }
    out.set(k, reason)
  }
  return out
}
export function flipGate(
  results: { plant: Plant; reason?: string }[],
  listed: Map<string, string>,
) {
  const problems: string[] = []
  const keys = new Set(results.map(r => flipKey(r.plant)))
  for (const { plant, reason } of results) {
    const k = flipKey(plant)
    const want = listed.get(k)
    if (want === undefined && reason !== undefined) {
      problems.push(`${k}: not drawn at its size (${reason}) and not listed`)
    } else if (want !== undefined && reason !== want) {
      problems.push(
        `${k}: listed as '${want}', now ${reason === undefined ? 'drawn at its size' : `'${reason}'`}`,
      )
    }
  }
  for (const k of listed.keys()) {
    if (!keys.has(k)) {
      problems.push(`${k}: listed, but no such flip is planted`)
    }
  }
  return problems
}

// A committed list of findings allowed by name (`name`, what was measured,
// why it is allowed): the chain-gap pieces not drawn. The gate: every finding is listed with the same
// measurement, and every listed one is found.
export const NAMED_HEADER = ['name', 'measured', 'reason']
export function readNamedList(text: string, what: string) {
  const lines = text.trim().split('\n')
  if (lines[0] !== NAMED_HEADER.join('\t')) {
    throw new Error(`${what}: the header is not ${NAMED_HEADER.join(' ')}`)
  }
  const out = new Map<string, string>()
  for (const l of lines.slice(1)) {
    const [name, measured, reason] = l.split('\t')
    if (!name || !measured || !reason || out.has(name)) {
      throw new Error(`${what}: a line without a reason, or twice: ${l}`)
    }
    out.set(name, measured)
  }
  return out
}
export function namedGate(
  found: { name: string; measured: string }[],
  listed: Map<string, string>,
) {
  const problems: string[] = []
  const names = new Set(found.map(f => f.name))
  for (const { name, measured } of found) {
    const want = listed.get(name)
    if (want === undefined) {
      problems.push(`${name}: ${measured}, not listed`)
    } else if (want !== measured) {
      problems.push(`${name}: listed as ${want}, now ${measured}`)
    }
  }
  for (const name of listed.keys()) {
    if (!names.has(name)) {
      problems.push(`${name}: listed, but no longer found`)
    }
  }
  return problems
}

// Forward in place under blue. A blue ribbon is false where its two
// stretches are joined forward, in place, by the best forward reading of the
// whole pair, and an inverted middle splits that forward match into arms, so
// no single forward hit shows it. The measure: the two full rows aligned by
// blastn (FULL_ROW_BLASTN_ARGS); the forward hits of MIN_LEN at MIN_ID; the
// highest-scoring chain of them colinear on both rows, overlaps subtracted
// (forwardChain); for each blue ribbon, the share of its upper stretch and of
// its lower stretch that the chain joins to each other, the smaller of the
// two (inPlaceShare). The gate fails at BLUE_IN_PLACE_MAX or more, with no
// exemption by name.
export const FULL_ROW_BLASTN_ARGS = [
  '-dust',
  'no',
  '-soft_masking',
  'false',
  '-evalue',
  '1e-20',
  '-outfmt',
  '6 qstart qend sstart send sstrand pident',
]
// 40% was chosen on the data it passes: the highest true band is 33.4% (rib5,
// all 248 blue ribbons) and the lowest faulty one 48% (rib4's HG00438#1 ->
// NA18943#2). That is a gap between two sets of measurements, not a proof
// that every true band sits under 40% and every faulty one over it. After
// any data change, a blue ribbon at BLUE_IN_PLACE_REVIEW or more that is not
// in the reviewed record (reviewedBlueOf, the table in PANGENOME_PAGES.md)
// needs a person to look at it; the run prints each one and says whether it
// is in the record.
export const BLUE_IN_PLACE_MAX = 0.4
export const BLUE_IN_PLACE_REVIEW = 0.25
// The reviewed blue ribbons, as "<upper> <start>-<end> - <lower> <start>-<end>",
// read from the table in agent-docs/reference/PANGENOME_PAGES.md whose rows
// start "| <n> | <ribbon>"; a trailing "(adjacent)" is dropped
export function reviewedBlueOf(md: string) {
  const out = new Set<string>()
  for (const line of md.split('\n')) {
    const m =
      /^\|\s*\d+\s*\|\s*(\S+ \d+-\d+ - \S+ \d+-\d+)(?:\s*\(adjacent\))?\s*\|/.exec(
        line,
      )
    if (m) {
      out.add(m[1]!)
    }
  }
  return out
}
export interface ForwardHit {
  qs: number
  qe: number
  ts: number
  te: number
  identity: number
}
// blastn's rows (FULL_ROW_BLASTN_ARGS) for one full row against another,
// the forward hits of MIN_LEN at MIN_ID kept, over the rows' own coordinates
export function forwardHitsOfBlast(out: string): ForwardHit[] {
  const hits: ForwardHit[] = []
  for (const l of out.split('\n')) {
    if (!l.trim()) {
      continue
    }
    const [qa, qb, sa, sb, ss, pid] = l.split('\t')
    if (pid === undefined) {
      throw new Error(`a blastn row without its identity: ${l}`)
    }
    const h = {
      qs: Number(qa) - 1,
      qe: Number(qb),
      ts: Math.min(Number(sa), Number(sb)) - 1,
      te: Math.max(Number(sa), Number(sb)),
      identity: Number(pid) / 100,
    }
    if (
      ss === 'plus' &&
      Math.min(h.qe - h.qs, h.te - h.ts) >= MIN_LEN &&
      h.identity >= MIN_ID
    ) {
      hits.push(h)
    }
  }
  return hits
}
// The highest-scoring chain of forward hits colinear on both rows: each
// hit scores its length times its identity; a hit follows another that
// starts and ends before it on both rows, less their overlap on either row,
// which must be less than the shorter of the two
export function forwardChain(hits: ForwardHit[]): ForwardHit[] {
  const h = hits.toSorted((a, b) => a.qs - b.qs || a.ts - b.ts)
  const best: number[] = []
  const prev: number[] = []
  for (const [i, x] of h.entries()) {
    const len = x.qe - x.qs
    const s = len * x.identity
    best.push(s)
    prev.push(-1)
    for (let j = 0; j < i; j++) {
      const y = h[j]!
      if (y.qs < x.qs && y.ts < x.ts && y.qe < x.qe && y.te < x.te) {
        const ov = Math.max(0, y.qe - x.qs, y.te - x.ts)
        if (ov < Math.min(len, y.qe - y.qs) && best[j]! + s - ov > best[i]!) {
          best[i] = best[j]! + s - ov
          prev[i] = j
        }
      }
    }
  }
  if (!h.length) {
    return []
  }
  let i = best.indexOf(Math.max(...best))
  const out: ForwardHit[] = []
  while (i >= 0) {
    out.push(h[i]!)
    i = prev[i]!
  }
  return out.toReversed()
}
// The share of a blue ribbon's upper stretch (g.qs-g.qe) and of its lower
// one (g.ts-g.te) that the forward chain joins to each other, the smaller of
// the two: each chain hit cut along its diagonal to the part with both ends
// inside the ribbon
export function inPlaceShare(chain: ForwardHit[], g: Gap) {
  const up: Iv[] = []
  const lo: Iv[] = []
  for (const h of chain) {
    const r = (h.te - h.ts) / (h.qe - h.qs)
    const s = Math.max(h.qs, g.qs, h.qs + (g.ts - h.ts) / r)
    const e = Math.min(h.qe, g.qe, h.qs + (g.te - h.ts) / r)
    if (e > s) {
      up.push([s, e])
      lo.push([h.ts + (s - h.qs) * r, h.ts + (e - h.qs) * r])
    }
  }
  return Math.min(
    total(union(up)) / (g.qe - g.qs),
    total(union(lo)) / (g.te - g.ts),
  )
}

export function extraVerdict(p: Plant, drawn: Run[]) {
  const s = p.lo + p.size
  const whiteBp = total(subtract([[s, s + p.size]], drawn.map(qSpan)))
  return { whiteBp, pass: whiteBp <= END_SLACK }
}

// ------------------------------------------------------------ snapshot

export const ROWS_HEADER = [
  'order',
  'name',
  'contig',
  'start',
  'end',
  'direction',
  'genes',
  'haplotypes_with_genes',
]
export const rowLine = (r: Row, i: number) =>
  [i, r.name, r.contig, r.start, r.end, r.direction, r.genes, r.carriers].join(
    '\t',
  )

// rows and ribbons, one line each, as committed in
// `pangenome-config/amy1/ribbons-snapshot.tsv`
export function snapshotLines(rows: Row[], paf: string[]) {
  return (
    [
      'kind\tfields',
      ...rows.map((r, i) => `row\t${rowLine(r, i)}`),
      ...paf.map(
        l =>
          `ribbon\t${l.split('\t').slice(0, 9).join('\t')}\t${l.split('\t')[12]}`,
      ),
    ].join('\n') + '\n'
  )
}
