// Amylase gene copies on each HPRC haplotype, found by aligning GRCh38's gene
// bodies to the haplotype's own sequence over its stretch at the amylase
// locus, and held to Bolognini et al. 2024 Table S3. These are the pure parts
// `generatePangenomeAmy1Copies.ts` runs: the stretch each contig spans, its
// runs of N, the copy rule over blastn's rows, and the comparison with S3.
import type { GraphTables } from '@gmod/gfa-tabix'

// 0-based half-open, GRCh38
export const AMY1_WINDOW = {
  refName: 'chr1',
  start: 103_550_000,
  end: 103_800_000,
}

// GRCh38 gene bodies aligned to each stretch, 0-based half-open
export const BODIES = {
  AMY2B: [103_571_588, 103_579_534],
  AMY2A: [103_617_426, 103_625_780],
  AMY1A: [103_655_759, 103_664_554],
  AMYP1: [103_713_722, 103_719_871],
} as const satisfies Record<string, readonly [number, number]>
export type Body = keyof typeof BODIES
const isBody = (q: string | undefined): q is Body =>
  q !== undefined && Object.hasOwn(BODIES, q)

export const FAMILIES = ['AMY1', 'AMY2A', 'AMYP1', 'AMY2B'] as const
export type Family = (typeof FAMILIES)[number]
const FAMILY_OF: Record<Body, Family> = {
  AMY2B: 'AMY2B',
  AMY2A: 'AMY2A',
  AMY1A: 'AMY1',
  AMYP1: 'AMYP1',
}

// GRCh38's own counts over the window, which the build checks first
export const GRCH38_COUNTS: Record<Family, number> = {
  AMY1: 3,
  AMY2A: 1,
  AMYP1: 1,
  AMY2B: 1,
}

// Fixed before any haplotype result was read: a body is called where its
// HSPs, clustered on one strand with gaps under 3 kb, cover >= 95% of it at
// length-weighted identity >= 97%; a near miss is coverage 80-95% at >= 97%
// or coverage >= 95% at 93-97%.
export const COV = 0.95
export const IDENT = 97
const GAP = 3000

// The blastn the rows come from
export const BLASTN_ARGS = [
  '-outfmt',
  '6 qseqid pident length qstart qend sstart send',
  '-evalue',
  '1e-20',
]

// ---------------------------------------------------------------- stretches

export interface Window {
  start: number
  end: number
}

export interface KeptPiece {
  start: number
  end: number
  keptStart: number
  keptEnd: number
}

export interface Stretch {
  haplotype: string
  contig: string
  start: number
  end: number
  pieces: KeptPiece[]
}

type WalkTables = {
  nodes: Pick<GraphTables['nodes'], 'lengths'>
  walks: Pick<
    GraphTables['walks'],
    'names' | 'starts' | 'ends' | 'offsets' | 'steps' | 'refStarts'
  >
}

const placed = (r: number) => Number.isFinite(r)

// The span of one walk piece kept for the stretch: from the start of its
// first step whose GRCh38 start lies in the window to the end of its last,
// widened to the piece's start where no step before has a GRCh38 start, and
// to its end where none after has one: an own run that ends at a contig end
// or where Minigraph-Cactus clipped the graph. Undefined when no step lies
// in the window.
export function keptSpan(
  piece: { start: number; end: number; lengths: number[]; refStarts: number[] },
  window: Window,
): KeptPiece | undefined {
  const { start, end, lengths, refStarts } = piece
  const at = [start]
  for (const length of lengths) {
    at.push(at.at(-1)! + length)
  }
  if (at.at(-1)! !== end) {
    throw new Error(
      `a piece at ${start}-${end} steps ${at.at(-1)! - start} bp of ${end - start}`,
    )
  }
  const inWindow = refStarts.flatMap((r, i) =>
    r >= window.start && r < window.end ? [i] : [],
  )
  if (!inWindow.length) {
    return undefined
  }
  const first = inWindow[0]!
  const last = inWindow.at(-1)!
  return {
    start,
    end,
    keptStart: refStarts.slice(0, first).some(placed) ? at[first]! : start,
    keptEnd: refStarts.slice(last + 1).some(placed) ? at[last + 1]! : end,
  }
}

const panSN = (name: string) => {
  const [sample, hap, contig] = name.split('#')
  return { haplotype: `${sample}#${hap}`, contig: contig! }
}

// Each contig's stretch over the window, per haplotype: from the least kept
// start of its pieces to the greatest kept end, the sequence between pieces
// (a clip) inside it
export function stretchesOf(
  tables: WalkTables,
  window: Window,
  haplotypes: Set<string>,
): Stretch[] {
  const W = tables.walks
  const refStarts = W.refStarts
  if (!refStarts) {
    throw new Error('the walk tables carry no refStarts')
  }
  const byContig = new Map<string, Stretch>()
  W.names.forEach((name, k) => {
    const { haplotype, contig } = panSN(name)
    if (!haplotypes.has(haplotype)) {
      return
    }
    const from = W.offsets[k]!
    const to = W.offsets[k + 1]!
    const lengths: number[] = []
    const refs: number[] = []
    for (let s = from; s < to; s++) {
      lengths.push(tables.nodes.lengths[W.steps[s]!]!)
      refs.push(refStarts[s]!)
    }
    const kept = keptSpan(
      { start: W.starts[k]!, end: W.ends[k]!, lengths, refStarts: refs },
      window,
    )
    if (!kept) {
      return
    }
    const key = `${haplotype}#${contig}`
    const s = byContig.get(key)
    if (s) {
      s.start = Math.min(s.start, kept.keptStart)
      s.end = Math.max(s.end, kept.keptEnd)
      s.pieces.push(kept)
    } else {
      byContig.set(key, {
        haplotype,
        contig,
        start: kept.keptStart,
        end: kept.keptEnd,
        pieces: [kept],
      })
    }
  })
  const stretches = [...byContig.values()]
  for (const s of stretches) {
    s.pieces = s.pieces.toSorted((a, b) => a.start - b.start)
  }
  return stretches.toSorted(
    (a, b) =>
      cmp(a.haplotype, b.haplotype) ||
      cmp(a.contig, b.contig) ||
      a.start - b.start,
  )
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

// Every run of N (or n) in the bases, 0-based half-open from their start
export function nRuns(bases: string): [number, number][] {
  const runs: [number, number][] = []
  for (const m of bases.matchAll(/[Nn]+/g)) {
    runs.push([m.index, m.index + m[0].length])
  }
  return runs
}

// ---------------------------------------------------------------- copy rule

// Python's round(x, digits) of a finite x: the double's exact value scaled
// by 10^digits, rounded to the nearest integer, ties to even
export function pyRound(x: number, digits: number) {
  const view = new DataView(new ArrayBuffer(8))
  view.setFloat64(0, Math.abs(x))
  const bits = view.getBigUint64(0)
  const biased = Number(bits >> 52n)
  const fraction = bits & ((1n << 52n) - 1n)
  // |x| = mantissa * 2^exponent exactly
  const mantissa = biased ? fraction | (1n << 52n) : fraction
  const exponent = (biased || 1) - 1075
  const scaled = mantissa * 10n ** BigInt(digits)
  let n: bigint
  if (exponent >= 0) {
    n = scaled << BigInt(exponent)
  } else {
    const shift = BigInt(-exponent)
    const floor = scaled >> shift
    const twice = 2n * (scaled - (floor << shift))
    const one = 1n << shift
    n = twice > one || (twice === one && floor % 2n === 1n) ? floor + 1n : floor
  }
  return (Math.sign(x) || 1) * (Number(n) / 10 ** digits)
}

// one blastn row kept: subject span 1-based closed, strand, query span, identity, length
type Hsp = [number, number, '+' | '-', number, number, number, number]

export interface Cluster {
  q: Body
  strand: '+' | '-'
  start: number
  end: number
  hsps: Hsp[]
  cov: number
  ident: number
  // the least and greatest body base its HSPs cover, 1-based
  qFrom: number
  qTo: number
  called: boolean
  near: boolean
}

// A copy over the subject: `start` and `end` 1-based closed, as blastn gives
export interface Copy {
  family: Family
  start: number
  end: number
  strand: '+' | '-'
  cov: number
  ident: number
  // the least and greatest base of the called body its HSPs cover, 1-based
  qFrom: number
  qTo: number
  // the body called and every body called over the locus
  body: Body
  bodies: string
}

const tupleCmp = (a: Hsp, b: Hsp) => {
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!
    const y = b[i]!
    if (x !== y) {
      return x < y ? -1 : 1
    }
  }
  return 0
}

// The copies blastn's rows (BLASTN_ARGS) call over one subject, and its near
// misses. AMY2A versus AMYP1: AMYP1's body is the 3' 6.2 kb of AMY2A's at
// 99.7%, so a locus where AMYP1's body is called is AMY2A when AMY2A's whole
// body (its 5' 2.1 kb included) is also called over it, else AMYP1. Other
// overlapping calls go to the body with the higher identity.
export function callCopies(blastRows: string) {
  const qlen = (q: Body) => BODIES[q][1] - BODIES[q][0]
  const hits = new Map<Body, Hsp[]>()
  for (const line of blastRows.trim().split('\n')) {
    if (!line) {
      continue
    }
    const [q, ...numbers] = line.split('\t')
    if (!isBody(q) || numbers.length !== 6) {
      throw new Error(`blastn row not of a body: ${line}`)
    }
    const [pid = 0, ln = 0, qs = 0, qe = 0, ss = 0, se = 0] =
      numbers.map(Number)
    if (pid >= 85 && ln >= 100) {
      const list = hits.get(q) ?? []
      list.push([
        Math.min(ss, se),
        Math.max(ss, se),
        se > ss ? '+' : '-',
        qs,
        qe,
        pid,
        ln,
      ])
      hits.set(q, list)
    }
  }
  const clusters: Cluster[] = []
  for (const [q, hs] of hits) {
    for (const strand of ['+', '-'] as const) {
      let cur: Cluster | undefined
      for (const h of hs.filter(x => x[2] === strand).toSorted(tupleCmp)) {
        if (cur && h[0] - cur.end < GAP) {
          cur.end = Math.max(cur.end, h[1])
          cur.hsps.push(h)
        } else {
          cur = {
            q,
            strand,
            start: h[0],
            end: h[1],
            hsps: [h],
            cov: 0,
            ident: 0,
            qFrom: 0,
            qTo: 0,
            called: false,
            near: false,
          }
          clusters.push(cur)
        }
      }
    }
  }
  for (const c of clusters) {
    const covered = new Uint8Array(qlen(c.q) + 2)
    let n = 0
    c.qFrom = Math.min(...c.hsps.map(h => h[3]))
    c.qTo = Math.max(...c.hsps.map(h => h[4]))
    for (const h of c.hsps) {
      for (let p = h[3]; p <= h[4]; p++) {
        if (!covered[p]) {
          covered[p] = 1
          n++
        }
      }
    }
    c.cov = pyRound(n / qlen(c.q), 4)
    c.ident = pyRound(
      c.hsps.reduce((a, h) => a + h[5] * h[6], 0) /
        c.hsps.reduce((a, h) => a + h[6], 0),
      2,
    )
    c.called = c.cov >= COV && c.ident >= IDENT
    c.near =
      !c.called &&
      ((0.8 <= c.cov && c.cov < COV && c.ident >= IDENT) ||
        (c.cov >= COV && 93 <= c.ident && c.ident < IDENT))
  }
  const overlaps = (a: Cluster, b: Cluster) =>
    a.start < b.end && b.start < a.end
  const loci: Cluster[][] = []
  for (const c of clusters
    .filter(k => k.called)
    .toSorted((a, b) => a.start - b.start)) {
    const hit = loci.find(l => l.some(m => overlaps(c, m)))
    if (hit) {
      hit.push(c)
    } else {
      loci.push([c])
    }
  }
  const copies: Copy[] = loci.map(l => {
    const qs = new Set(l.map(c => c.q))
    let family: Family
    let rep: Cluster
    if (qs.has('AMYP1') && [...qs].every(q => q === 'AMYP1' || q === 'AMY2A')) {
      family = qs.has('AMY2A') ? 'AMY2A' : 'AMYP1'
      rep = l.find(c => c.q === (family === 'AMY2A' ? 'AMY2A' : 'AMYP1'))!
    } else {
      // Python's max: the first of the highest (identity, coverage)
      rep = l.reduce((best, c) =>
        c.ident > best.ident || (c.ident === best.ident && c.cov > best.cov)
          ? c
          : best,
      )
      family = FAMILY_OF[rep.q]
    }
    return {
      family,
      start: rep.start,
      end: rep.end,
      strand: rep.strand,
      cov: rep.cov,
      ident: rep.ident,
      qFrom: rep.qFrom,
      qTo: rep.qTo,
      body: rep.q,
      bodies: [...qs].toSorted().join('+'),
    }
  })
  return { copies, near: clusters.filter(c => c.near) }
}

export function familyCounts(copies: { family: Family }[]) {
  const counts: Record<Family, number> = {
    AMY1: 0,
    AMY2A: 0,
    AMYP1: 0,
    AMY2B: 0,
  }
  for (const c of copies) {
    counts[c.family]++
  }
  return counts
}

// ------------------------------------------------- what the sequence shows

// AMYP1's body is AMY2A's from AMY2A body base 2128 on (blastn of the two
// bodies; the driver checks it): AMY2A's 5' 2,127 bp are the part of its
// body AMYP1's lacks
export const AMY2A_5P = 2127

// The bases a stretch holds, as the copy rule's subject: its length, its
// runs of N (0-based half-open), and where it starts on its contig
export interface Subject {
  length: number
  nRuns: [number, number][]
  at?: number
}

// Whether 1-based closed [a, b] runs off the subject or meets a run of N
const unseen = (subject: Subject, a: number, b: number) =>
  a < 1 ||
  b > subject.length ||
  subject.nRuns.some(([s, e]) => s < b && a - 1 < e)

// Where a copy's body bases short of `qFrom` (5') and past `qTo` (3') would
// lie on the subject, 1-based closed; empty where none is missing
function missingFlanks(c: Copy, qlen: number) {
  const lead = c.qFrom - 1
  const trail = qlen - c.qTo
  const before = (n: number): [number, number] => [c.start - n, c.start - 1]
  const after = (n: number): [number, number] => [c.end + 1, c.end + n]
  return {
    lead: c.strand === '+' ? before(lead) : after(lead),
    trail: c.strand === '+' ? after(trail) : before(trail),
  }
}

export type CopyFlag = 'cut' | 'whole'

// A called copy is cut where part of its body is missing (coverage under 1)
// and that part would lie past the stretch's end or in a run of N, or a run
// of N lies inside it: the view marks it. Else whole.
export function cutFlag(c: Copy, subject: Subject): CopyFlag {
  if (c.cov >= 1) {
    return 'whole'
  }
  const qlen = BODIES[c.body][1] - BODIES[c.body][0]
  const { lead, trail } = missingFlanks(c, qlen)
  return (lead[0] <= lead[1] && unseen(subject, ...lead)) ||
    (trail[0] <= trail[1] && unseen(subject, ...trail)) ||
    subject.nRuns.some(([s, e]) => s < c.end && c.start - 1 < e)
    ? 'cut'
    : 'whole'
}

// An AMYP1 call stands only where AMY2A's 5' part could have been seen: the
// subject holds, without N, the bases where it would lie given the call's
// strand (before the body's first base on +, after it on -). Else AMY2A cut
// by an end or a gap cannot be told from AMYP1, and the call is withheld.
export function amyp1Withheld(c: Copy, subject: Subject) {
  if (c.family !== 'AMYP1') {
    return undefined
  }
  // the subject base AMYP1's body base 1 lies on, from the bases covered
  const first =
    c.strand === '+' ? c.start - (c.qFrom - 1) : c.end + (c.qFrom - 1)
  const [a, b] =
    c.strand === '+'
      ? [first - AMY2A_5P, first - 1]
      : [first + 1, first + AMY2A_5P]
  // reported 0-based half-open on the contig
  const at = subject.at ?? 0
  const where = `AMY2A's 5' ${AMY2A_5P} bp would lie at ${at + a - 1}-${at + b}`
  if (a < 1 || b > subject.length) {
    return `${where}, past the stretch's end (${at}-${at + subject.length})`
  }
  const gap = subject.nRuns.find(([s, e]) => s < b && a - 1 < e)
  return gap
    ? `${where}, in a run of N (${at + gap[0]}-${at + gap[1]})`
    : undefined
}

// The copies a subject shows, each flagged cut or whole, and the AMYP1 calls
// withheld with their reason
export function judgeCopies(copies: Copy[], subject: Subject) {
  const shown: (Copy & { flag: CopyFlag })[] = []
  const withheld: { copy: Copy; reason: string }[] = []
  for (const c of copies) {
    const reason = amyp1Withheld(c, subject)
    if (reason) {
      withheld.push({ copy: c, reason })
    } else {
      shown.push({ ...c, flag: cutFlag(c, subject) })
    }
  }
  return { shown, withheld }
}

// The non-N bases of a subject that no alignment covers. `aligned` are
// 0-based half-open spans on the subject.
export function unalignedBases(subject: Subject, aligned: [number, number][]) {
  const covered = new Uint8Array(subject.length)
  for (const [a, b] of [...aligned, ...subject.nRuns]) {
    covered.fill(1, Math.max(0, a), Math.min(subject.length, b))
  }
  return covered.reduce((n, x) => n + (x ? 0 : 1), 0)
}

export const countsText = (c: Record<Family, number>) =>
  FAMILIES.map(f => c[f]).join('/')

// ---------------------------------------------------------------- Table S3

export interface PaperRow {
  name: string
  src: 'AV' | 'verkko' | 'hprc'
  sample: string
  label: string
  counts: Record<Family, number>
  id: string
}

// Table S3's assembly rows; the reference rows (chr1_...) and headers aside
export function parseS3(text: string): PaperRow[] {
  const rows: PaperRow[] = []
  for (const line of text.split('\n')) {
    const l = line.replace(/\r$/, '').split('\t')
    const name = l[0]
    if (
      l.length < 9 ||
      !name ||
      name === 'haplotype assembly' ||
      name.startsWith('===') ||
      name.startsWith('Table') ||
      name.startsWith('chr1_')
    ) {
      continue
    }
    const src = name.startsWith('AV_')
      ? 'AV'
      : name.includes('verkko')
        ? 'verkko'
        : 'hprc'
    const sample = name.replace('AV_', '').split('#')[0]!.split('.')[0]!
    const m = /#(\d)#/.exec(name) ?? /#haplotype(\d)#/.exec(name)
    const label =
      src === 'verkko' ? (name.includes('_mat') ? 'mat' : 'pat') : m![1]!
    rows.push({
      name,
      src,
      sample,
      label,
      counts: {
        AMY1: Number(l[3]),
        AMY2A: Number(l[4]),
        AMYP1: Number(l[5]),
        AMY2B: Number(l[6]),
      },
      id: l[7]!,
    })
  }
  return rows
}

// The samples Bolognini et al. reassembled: their S3 rows are of assemblies
// other than HPRC's
export const REASSEMBLED = new Set([
  'HG00673',
  'HG01106',
  'HG01361',
  'HG01175',
  'HG02148',
  'HG02257',
])

export interface ComparisonRow {
  sample: string
  paperRow: string
  paperSource: string
  paperId: string
  paper: string
  haplotype: string
  pairing: 'direct' | 'swapped' | 'absent from walk file'
  ours: string
  match: boolean | undefined
  group:
    | 'compared'
    | 'assembly differs (paper reassembled)'
    | typeof SEVERAL_CONTIGS
    | ''
}

// A haplotype whose stretches lie on more than one contig has no total: its
// contigs may overlap, and are drawn apart
export const SEVERAL_CONTIGS = 'several contigs, no total'

// Each S3 row against our counts over its haplotype's whole stretch. A
// verkko row's pat is #1 and mat #2; a sample with two rows and two of our
// haplotypes is swapped where swapping matches more rows. A haplotype in
// `severalContigs` has no count: its rows are in a group of their own.
export function compareS3(
  paper: PaperRow[],
  ours: Map<string, Record<Family, number>>,
  severalContigs = new Set<string>(),
): ComparisonRow[] {
  const same = (a: Record<Family, number>, b: Record<Family, number>) =>
    FAMILIES.every(f => a[f] === b[f])
  const rows: ComparisonRow[] = []
  for (const s of [...new Set(paper.map(p => p.sample))].toSorted()) {
    const theirs = paper.filter(p => p.sample === s)
    const mine = ['1', '2'].filter(
      k => ours.has(`${s}#${k}`) || severalContigs.has(`${s}#${k}`),
    )
    const toOurs = (p: PaperRow, swap: boolean) => {
      const direct: Record<string, string> = { pat: '1', mat: '2' }
      const swapped: Record<string, string> = {
        pat: '2',
        mat: '1',
        1: '2',
        2: '1',
      }
      return `${s}#${swap ? swapped[p.label] : (direct[p.label] ?? p.label)}`
    }
    const score = (swap: boolean) =>
      theirs.filter(p => {
        const counted = ours.get(toOurs(p, swap))
        return counted && same(counted, p.counts)
      }).length
    const swap =
      theirs.length === 2 && mine.length === 2 && score(true) > score(false)
    for (const p of theirs) {
      const h = toOurs(p, swap)
      const c = ours.get(h)
      const base = {
        sample: s,
        paperRow: p.name.slice(0, 70),
        paperSource: p.src,
        paperId: p.id,
        paper: countsText(p.counts),
        haplotype: h,
      }
      rows.push(
        severalContigs.has(h)
          ? {
              ...base,
              pairing: swap ? 'swapped' : 'direct',
              ours: '',
              match: undefined,
              group: SEVERAL_CONTIGS,
            }
          : c
            ? {
                ...base,
                pairing: swap ? 'swapped' : 'direct',
                ours: countsText(c),
                match: same(c, p.counts),
                group: REASSEMBLED.has(s)
                  ? 'assembly differs (paper reassembled)'
                  : 'compared',
              }
            : {
                ...base,
                pairing: 'absent from walk file',
                ours: '',
                match: undefined,
                group: '',
              },
      )
    }
  }
  return rows
}

export const COMPARISON_HEADER = [
  'sample',
  'paper_row',
  'paper_source',
  'paper_ID',
  'paper_AMY1/AMY2A/AMY2Ap/AMY2B',
  'our_haplotype',
  'pairing',
  'ours_over_whole_stretch_AMY1/AMY2A/AMYP1/AMY2B',
  'match',
  'group',
]

export const comparisonLine = (r: ComparisonRow) =>
  [
    r.sample,
    r.paperRow,
    r.paperSource,
    r.paperId,
    r.paper,
    r.haplotype,
    r.pairing,
    r.ours,
    r.match === undefined ? '' : r.match ? 'True' : 'False',
    r.group,
  ].join('\t')

// The committed expectation: per S3 row, our haplotype, pairing, counts and
// whether they match, then the miss's named cause. The comparison holds when
// every row's first five columns are the same.
export const EXPECTATION_HEADER = [
  'paper_row',
  'our_haplotype',
  'pairing',
  'ours_over_whole_stretch_AMY1/AMY2A/AMYP1/AMY2B',
  'match',
  'expected',
]

const expectationKey = (r: ComparisonRow) =>
  [
    r.paperRow,
    r.haplotype,
    r.pairing,
    r.ours,
    r.match === undefined ? '' : r.match ? 'True' : 'False',
  ].join('\t')

// The rows where the comparison and the expectation differ, as text
export function againstExpectation(rows: ComparisonRow[], expectation: string) {
  const expected = expectation
    .trim()
    .split('\n')
    .filter(l => l && !l.startsWith('#'))
    .slice(1)
    .map(l => l.split('\t').slice(0, 5).join('\t'))
  const got = rows.map(expectationKey)
  const missing = expected.filter(e => !got.includes(e))
  const extra = got.filter(g => !expected.includes(g))
  return [
    ...missing.map(m => `expected: ${m}`),
    ...extra.map(e => `got:      ${e}`),
  ]
}

// ---------------------------------------------------------------- snapshot

// Every haplotype's stretches and copies, one line each, as committed in
// `pangenome-config/amy1/snapshot.tsv`: the standing check holds the
// driver's output to it
export const SNAPSHOT_HEADER = [
  'haplotype',
  'kind',
  'contig',
  'start',
  'end',
  'family',
  'strand',
  'flag',
]

const bodyLines = (t: string) =>
  t
    .trim()
    .split('\n')
    .filter(l => l && !l.startsWith('#'))
    .slice(1)

// The lines in one text and not the other, comments and header aside
export function linesDiffer(got: string, committed: string) {
  const g = bodyLines(got)
  const c = bodyLines(committed)
  const gs = new Set(g)
  const cs = new Set(c)
  return [
    ...c.filter(l => !gs.has(l)).map(l => `expected: ${l}`),
    ...g.filter(l => !cs.has(l)).map(l => `got:      ${l}`),
  ]
}
