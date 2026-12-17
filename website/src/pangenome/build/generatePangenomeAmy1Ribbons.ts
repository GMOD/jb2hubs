// Alignment ribbons between the AMY1 locus rows (`pangenomeAmy1Ribbons.ts`):
// GRCh38 and one haplotype per gene string five or more eligible haplotypes
// carry, ordered by gene-string edits from GRCh38, every pair drawn by the
// ribbon rule (each pair's upper row the query). A ribbon is an alignment
// between two rows; white means no alignment of 2 kb at 95% was found
// there. It reads the gene-copy build's work directory
// (`generatePangenomeAmy1Copies.ts`: snapshot.tsv, stretches.tsv, seq/) and
// writes
//   <work>/ribbons.paf          one line per drawn run, all pairs, PanSN
//                               names (GRCh38 as GRCh38#0#chr1), contig
//                               coordinates, strand '-' for opposite direction
//   <work>/rows.tsv             the rows in order: name, contig, span,
//                               direction, gene string
//   <work>/beds/<name>.amy1.bed each row's copies, BED6 plus `cut`/`whole`
//   <work>/snapshot.tsv         rows and ribbons
//   <work>/amy1-ribbons.paf.sha256  ribbons.paf's sha256, as sha256sum
//                               writes it under the served name
// Its checks, each failing the run: the copy build's snapshot equals the
// committed one; GRCh38's copies by blastn equal GRCH38_COPIES; every written
// ribbon is a real alignment (its CIGAR's identity recomputed from the two
// rows' bases, 95% or more over 2 kb or more); no white stretch of 2 kb or
// more on either row of an adjacent pair has a 2 kb, 95% match in the other
// row when searched on its own; no gap of any of the 91 pairs' written chains
// (a reader can drag any row next to any other; the adjacent ones reported
// apart) holds an alignment, found afresh by blastn from the two rows' bases,
// that would join the chain and raise its score (2 kb at 95%, a positive
// asm5 score), but for the non-adjacent ones listed by name in
// `pangenome-config/amy1/chain-gap-pieces-not-drawn.tsv`, each as measured;
// forward in place under blue: no blue ribbon has 40% or more of both its
// stretches joined to each other by the best colinear forward chain of its
// pair's full rows (blastn afresh, hits of 2 kb at 95%), with no exemption by
// name; the rows and ribbons equal
// `pangenome-config/amy1/ribbons-snapshot.tsv`, and ribbons.paf's sha256 the
// one committed beside it, `pangenome-config/amy1/amy1-ribbons.paf.sha256`
// (the snapshot keeps no CIGAR; the hash holds every byte, and
// check-pangenome-launches holds the served PAF to it). Reported, not failed: the
// ribbons that differ from `--prototype`'s PAF and from this rule ranked by
// length, what moves when each pair is drawn with its rows swapped, and
// each opposite-direction ribbon on an adjacent pair with the
// same-direction alignments of its stretches (<work>/blue.txt).
// AMY1_RIBBONS_BREAK=shift moves one written ribbon 3 kb along its target,
// =drop drops one, to show the checks fail; --judge <paf> runs the two
// line checks on another build's ribbons over these rows instead.
// --plants also runs the planted flips and extra copies, each planted row
// drawn against itself unchanged: every extra copy must be covered, and the
// flips not drawn opposite at their size must be exactly those named in
// `pangenome-config/amy1/flips-not-drawn.tsv`, each for its listed reason
// (<work>/flips-not-drawn.tsv is the run's own list); AMY1_RIBBONS_BREAK=
// plants draws only their chains, to show the plants' gate fails.
//   node src/pangenome/build/generatePangenomeAmy1Ribbons.ts --fasta hg38.fa
//     --copies <copy build work dir> --work <dir> [--prototype <paf>]
//     [--plants] [--judge <paf>]
import { execFile } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { fileURLToPath } from 'url'
import { parseArgs, promisify } from 'util'

import { mapWithConcurrency, myfetchtextWithRetry } from 'hubtools'

import {
  AMY1_WINDOW,
  BLASTN_ARGS,
  FAMILIES,
  REASSEMBLED,
  callCopies,
  judgeCopies,
  linesDiffer,
} from './pangenomeAmy1Copies.ts'
import { AMY1_PAF_SHA256_FILE, pafSha256Line } from './pangenomeAmy1Expected.ts'
import {
  FLIPS_HEADER,
  GAP_BLASTN_ARGS,
  GAP_MINIMAP2_ARGS,
  GRCH38_COPIES,
  GRCH38_NAME,
  MIN_ID,
  MIN_LEN,
  MINIMAP2_ARGS,
  ROWS_HEADER,
  asStrand,
  boxOfLine,
  boxesDiffer,
  candidatesFor,
  candidatesOf as piecesOf,
  copiesIn,
  coverMoved,
  drawPair,
  extraPlantsOf,
  extraVerdict,
  flipGate,
  flipPlantsOf,
  flipReason,
  flipRun,
  flipVerdict,
  forwardChain,
  forwardHitsOfBlast,
  inPlaceShare,
  BLUE_IN_PLACE_MAX,
  BLUE_IN_PLACE_REVIEW,
  reviewedBlueOf,
  FULL_ROW_BLASTN_ARGS,
  type ForwardHit,
  gapHitsOfBlast,
  lineAlignment,
  orderRows,
  pafLine,
  panSN,
  pickRows,
  planted,
  raisesChain,
  readFlipList,
  readNamedList,
  namedGate,
  rowLine,
  runOfLine,
  searchWhite,
  shiftRun,
  snapshotLines,
  writtenChainGaps,
  adjacentPairs,
  rowPairs,
} from './pangenomeAmy1Ribbons.ts'
import {
  ASSEMBLY_INDEX,
  httpsOf,
  indexByHaplotype,
} from './pangenomeHprcIndex.ts'

import type { Family } from './pangenomeAmy1Copies.ts'
import type {
  Box,
  Candidate,
  Drawn,
  GapSearch,
  Plant,
  Rank,
  Row,
  RowCopy,
  Search,
} from './pangenomeAmy1Ribbons.ts'

const isFamily = (f: string | undefined): f is Family =>
  FAMILIES.some(x => x === f)
function asFamily(f: string | undefined): Family {
  if (!isFamily(f)) {
    throw new Error(`not a family: ${f}`)
  }
  return f
}

const CONFIG = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../pangenome-config/amy1',
)
const exec = promisify(execFile)
const CHAIN_GAP_LIST = 'chain-gap-pieces-not-drawn.tsv'
// the record of blue ribbons reviewed by hand (reviewedBlueOf)
const REVIEWED_BLUE = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../agent-docs/reference/PANGENOME_PAGES.md',
)
const JOBS = Math.max(1, Math.min(10, os.cpus().length - 2))

function writeAtomically(file: string, text: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(`${file}.part`, text)
  fs.renameSync(`${file}.part`, file)
}

async function minimap2(
  target: string,
  query: string,
  out: string,
  args = MINIMAP2_ARGS,
) {
  if (fs.existsSync(out)) {
    return fs.readFileSync(out, 'utf8')
  }
  const { stdout } = await exec(
    'minimap2',
    [...args, '-t', '1', target, query],
    { maxBuffer: 1 << 28 },
  )
  writeAtomically(out, stdout)
  return stdout
}

const bases = (fa: string) =>
  fs
    .readFileSync(fa, 'utf8')
    .split('\n')
    .filter(l => !l.startsWith('>'))
    .join('')
    .toUpperCase()

const fileName = (name: string) => name.replace('#', '.')

// Rows from the copy build's snapshot and stretches
function candidatesOf(snapshot: string, stretches: string): Candidate[] {
  const nRuns = new Map<string, number>()
  for (const l of stretches.trim().split('\n').slice(1)) {
    const x = l.split('\t')
    nRuns.set(
      `${x[0]}#${x[1]}`,
      (nRuns.get(`${x[0]}#${x[1]}`) ?? 0) + (x[5] ? x[5].split(',').length : 0),
    )
  }
  const by = new Map<string, Candidate>()
  const contigs = new Map<string, number>()
  for (const l of snapshot.trim().split('\n').slice(1)) {
    const [h, kind, contig, start, end] = l.split('\t')
    if (kind === 'stretch') {
      contigs.set(h!, (contigs.get(h!) ?? 0) + 1)
      by.set(h!, {
        haplotype: h!,
        contig: contig!,
        start: Number(start),
        end: Number(end),
        copies: [],
        contigs: 0,
        nRuns: nRuns.get(`${h}#${contig}`) ?? 0,
      })
    }
  }
  for (const l of snapshot.trim().split('\n').slice(1)) {
    const [h, kind, , start, end, family, strand, flag] = l.split('\t')
    if (kind === 'copy') {
      by.get(h!)!.copies.push({
        start: Number(start),
        end: Number(end),
        family: asFamily(family),
        strand: asStrand(strand),
        flag,
      })
    }
  }
  const out = [...by.values()].map(c => ({
    ...c,
    contigs: contigs.get(c.haplotype)!,
  }))
  // a several-contig haplotype keeps one Candidate here, but is ineligible
  return out
}

// The minimap2 search of one row's stretch [s, e) on its own against another
// row, its FASTA and PAF kept in `dir` under the stretch's name
function searcher(
  dir: string,
  q: { key: string; seq: string; fa: string },
  t: { key: string; seq: string; fa: string },
): Search {
  return async (side, s, e) => {
    const [from, other] = side === 'q' ? [q, t] : [t, q]
    const name = `${from.key}_${s}_${e}__${other.key}`
    const fa = path.join(dir, `${name}.fa`)
    if (!fs.existsSync(fa)) {
      writeAtomically(fa, `>${from.key}_${s}_${e}\n${from.seq.slice(s, e)}\n`)
    }
    return minimap2(other.fa, fa, path.join(dir, `${name}.paf`))
  }
}

// The minimap2 search (GAP_MINIMAP2_ARGS) of one chain gap: one row's
// stretch of it against the other row's, kept in `dir` under the gap's name
function gapSearcher(
  dir: string,
  q: { key: string; seq: string },
  t: { key: string; seq: string },
): GapSearch {
  return async (g, side) => {
    const name = `${q.key}_${g.qs}_${g.qe}__${t.key}_${g.ts}_${g.te}`
    const qa = path.join(dir, `${name}.q.fa`)
    const ta = path.join(dir, `${name}.t.fa`)
    if (!fs.existsSync(qa)) {
      writeAtomically(qa, `>q_${g.qs}_${g.qe}\n${q.seq.slice(g.qs, g.qe)}\n`)
    }
    if (!fs.existsSync(ta)) {
      writeAtomically(ta, `>t_${g.ts}_${g.te}\n${t.seq.slice(g.ts, g.te)}\n`)
    }
    return side === 'q'
      ? minimap2(ta, qa, path.join(dir, `${name}.q.paf`), GAP_MINIMAP2_ARGS)
      : minimap2(qa, ta, path.join(dir, `${name}.t.paf`), GAP_MINIMAP2_ARGS)
  }
}

const byStart = (x: Drawn, y: Drawn) =>
  x.qs - y.qs || x.ts - y.ts || x.qe - y.qe || x.te - y.te

const sizeOf = (l: string) => {
  const x = l.split('\t')
  return Math.max(Number(x[3]) - Number(x[2]), Number(x[8]) - Number(x[7]))
}

const showMoved = (x: Box) =>
  `${x.strand} ${x.qs}-${x.qe}/${x.ts}-${x.te} (${Math.round(Math.max(x.qe - x.qs, x.te - x.ts) / 100) / 10} kb)`

async function main() {
  const { values } = parseArgs({
    options: {
      fasta: { type: 'string' },
      copies: { type: 'string' },
      work: { type: 'string' },
      prototype: { type: 'string' },
      judge: { type: 'string' },
      plants: { type: 'boolean', default: false },
    },
  })
  const { fasta, copies, work, plants, prototype, judge } = values
  if (!fasta || !copies || !work) {
    throw new Error(
      'usage: node src/pangenome/build/generatePangenomeAmy1Ribbons.ts --fasta <GRCh38.fa> --copies <copy build work dir> --work <dir> [--prototype <paf>] [--plants] [--judge <paf>]',
    )
  }
  let red = false

  // The copy build's output, as committed
  const snapshot = fs.readFileSync(path.join(copies, 'snapshot.tsv'), 'utf8')
  const copyDiffer = linesDiffer(
    snapshot,
    fs.readFileSync(path.join(CONFIG, 'snapshot.tsv'), 'utf8'),
  )
  if (copyDiffer.length) {
    console.error(
      `${copies}/snapshot.tsv DIFFERS FROM THE COMMITTED COPY SNAPSHOT (${copyDiffer.length} lines); rerun the copy build`,
    )
    process.exit(1)
  }
  const candidates = candidatesOf(
    snapshot,
    fs.readFileSync(path.join(copies, 'stretches.tsv'), 'utf8'),
  )
  const picked = pickRows(candidates, REASSEMBLED)
  const reversed = picked.filter(r => r.direction === '-')
  if (reversed.length) {
    throw new Error(
      `rows running opposite GRCh38 are not drawn yet: ${reversed.map(r => r.name).join(' ')}`,
    )
  }
  if (!picked.length) {
    throw new Error(
      'no gene string has enough carriers; refusing an empty answer',
    )
  }

  // GRCh38's row, its copies checked by blastn over the window
  const { start: wStart, end: wEnd, refName } = AMY1_WINDOW
  const grchFa = path.join(work, 'fa', `${GRCH38_NAME}.fa`)
  const { stdout: win } = await exec(
    'samtools',
    ['faidx', fasta, `${refName}:${wStart + 1}-${wEnd}`],
    { maxBuffer: 1 << 28 },
  )
  writeAtomically(grchFa, win)
  const self = callCopies(
    (
      await exec(
        'blastn',
        [
          '-query',
          path.join(copies, 'GRCh38_bodies.fa'),
          '-subject',
          grchFa,
          ...BLASTN_ARGS,
        ],
        { maxBuffer: 1 << 28 },
      )
    ).stdout,
  )
  const selfCopies = judgeCopies(self.copies, {
    length: wEnd - wStart,
    nRuns: [],
  })
    .shown.map(
      c => `${c.family} ${wStart + c.start - 1} ${wStart + c.end} ${c.strand}`,
    )
    .toSorted()
  const constant = GRCH38_COPIES.map(
    c => `${c.family} ${c.start} ${c.end} ${c.strand}`,
  ).toSorted()
  if (selfCopies.join() !== constant.join()) {
    throw new Error(
      `GRCh38's copies by blastn, ${selfCopies.join('; ')}, are not GRCH38_COPIES`,
    )
  }
  const grch38: Row = {
    name: GRCH38_NAME,
    contig: refName,
    start: wStart,
    end: wEnd,
    direction: '+',
    genes: 'B+ A+ 1+ 1- P+ 1+',
    copies: GRCH38_COPIES,
    carriers: 1,
  }
  const rows = orderRows(grch38, picked)
  console.error(
    `rows: ${candidates.length} haplotypes; ${picked.length} gene strings held by 5 or more eligible haplotypes, carrying ${picked.reduce((s, r) => s + r.carriers, 0)}`,
  )
  for (const [i, r] of rows.entries()) {
    console.error(
      `  ${i} ${r.name} ${r.contig}:${r.start}-${r.end} ${r.end - r.start} bp ${r.genes} (${r.carriers})`,
    )
  }

  // each row's bases, and its contig's length for the PAF
  const faOf = new Map<string, string>([[GRCH38_NAME, grchFa]])
  for (const r of rows.slice(1)) {
    const src = path.join(
      copies,
      'seq',
      fileName(r.name),
      `${r.contig}_${r.start}_${r.end}.fa`,
    )
    const fa = path.join(work, 'fa', `${fileName(r.name)}.fa`)
    writeAtomically(fa, fs.readFileSync(src, 'utf8'))
    faOf.set(r.name, fa)
  }
  const seq = new Map(rows.map(r => [r.name, bases(faOf.get(r.name)!)]))
  for (const r of rows) {
    if (seq.get(r.name)!.length !== r.end - r.start) {
      throw new Error(
        `${faOf.get(r.name)} holds ${seq.get(r.name)!.length} bases, not ${r.end - r.start}`,
      )
    }
  }
  const lengths = new Map<string, number>()
  const chr1 = fs
    .readFileSync(`${fasta}.fai`, 'utf8')
    .split('\n')
    .find(l => l.startsWith(`${refName}\t`))
  lengths.set(GRCH38_NAME, Number(chr1!.split('\t')[1]))
  const index = await indexByHaplotype(ASSEMBLY_INDEX)
  await mapWithConcurrency(rows.slice(1), 4, async r => {
    const fai = await myfetchtextWithRetry(
      httpsOf(index.get(r.name)!.assembly_fai!),
    )
    const line = fai
      .split('\n')
      .find(l => l.startsWith(`${r.name}#${r.contig}\t`))
    if (!line) {
      throw new Error(`${r.name}'s index has no ${r.contig}`)
    }
    lengths.set(r.name, Number(line.split('\t')[1]))
  })

  // every ordered pair aligned
  const pafOf = (a: string, b: string) =>
    path.join(work, 'paf', `${fileName(a)}__${fileName(b)}.paf`)
  const ordered = rows.flatMap(a =>
    rows.filter(b => b !== a).map(b => [a, b] as const),
  )
  const paf = new Map<string, string>()
  await mapWithConcurrency(ordered, JOBS, async ([a, b]) => {
    paf.set(
      `${a.name} ${b.name}`,
      await minimap2(
        faOf.get(b.name)!,
        faOf.get(a.name)!,
        pafOf(a.name, b.name),
      ),
    )
  })

  const pafRow = (r: Row) => ({
    name: r.name,
    contig: r.contig,
    start: r.start,
    length: lengths.get(r.name)!,
  })
  const searchDir = path.join(work, 'search')
  const searchOf = (q: Row, t: Row) =>
    searcher(
      searchDir,
      { key: fileName(q.name), seq: seq.get(q.name)!, fa: faOf.get(q.name)! },
      { key: fileName(t.name), seq: seq.get(t.name)!, fa: faOf.get(t.name)! },
    )
  const gapsOf = (q: Row, t: Row) =>
    gapSearcher(
      path.join(work, 'gaps'),
      { key: fileName(q.name), seq: seq.get(q.name)! },
      { key: fileName(t.name), seq: seq.get(t.name)! },
    )
  const checkDir = path.join(work, 'gapcheck')
  const nameOf = new Map(rows.map(r => [panSN(r), r]))
  const adjacent = adjacentPairs(rows)
  // the chain-gap check over all 91 pairs, as a reader can drag any row next
  // to any other; the 13 adjacent ones reported apart
  const gapPairs = rowPairs(rows)

  // --judge: only the two line checks, on another build's ribbons
  if (judge) {
    const judged = fs
      .readFileSync(judge, 'utf8')
      .split('\n')
      .filter(l => l.trim())
    const bad = await lineChecks(
      judged,
      adjacent,
      gapPairs,
      nameOf,
      seq,
      searchOf,
      checkDir,
    )
    console.error(`${judge}: ${bad ? 'FAILS' : 'passes'} the line checks`)
    process.exit(bad ? 1 : 0)
  }

  // the rule over every pair, each way, and ranked by length
  type PairResult = {
    a: Row
    b: Row
    ab: Drawn[]
    ba: Drawn[]
    byLength: Drawn[]
    aligned: number
    found: number
    inGaps: number
    gapRounds: number
  }
  const results: PairResult[] = []
  const pairList = rows.flatMap((a, i) =>
    rows.slice(i + 1).map(b => [a, b] as const),
  )
  const rule = async (q: Row, t: Row) => {
    const c = await candidatesFor(
      paf.get(`${q.name} ${t.name}`)!,
      seq.get(q.name)!,
      seq.get(t.name)!,
      searchOf(q, t),
      gapsOf(q, t),
    )
    return {
      ...c,
      drawn: (rank: Rank) =>
        drawPair(c.all, q.end - q.start, t.end - t.start, rank),
    }
  }
  await mapWithConcurrency(pairList, JOBS, async ([a, b]) => {
    const ab = await rule(a, b)
    const ba = await rule(b, a)
    results.push({
      a,
      b,
      ab: ab.drawn('score'),
      ba: ba.drawn('score').map(flipRun),
      byLength: ab.drawn('length'),
      aligned: ab.aligned.length,
      found: ab.found.length,
      inGaps: ab.inGaps.length,
      gapRounds: ab.gapRounds,
    })
  })
  const order = new Map(rows.map((r, i) => [r.name, i]))
  results.sort(
    (x, y) =>
      order.get(x.a.name)! - order.get(y.a.name)! ||
      order.get(x.b.name)! - order.get(y.b.name)!,
  )
  const lines = results.flatMap(({ a, b, ab }) =>
    ab.toSorted(byStart).map(r => pafLine(r, pafRow(a), pafRow(b))),
  )
  if (!lines.length) {
    throw new Error('no ribbon over any pair; refusing an empty answer')
  }
  const isAdjacent = (l: string) => {
    const x = l.split('\t')
    const gap =
      order.get(nameOf.get(x[5]!)!.name)! - order.get(nameOf.get(x[0]!)!.name)!
    return gap === 1
  }
  const brk = process.env.AMY1_RIBBONS_BREAK
  if (brk === 'shift' || brk === 'drop') {
    const k = lines.findIndex(
      l =>
        isAdjacent(l) &&
        l.split('\t')[4] === '+' &&
        Number(l.split('\t')[3]) - Number(l.split('\t')[2]) > 20_000 &&
        // room to move along the target, so the shift reads other bases
        Number(l.split('\t')[8]) + 3000 <= nameOf.get(l.split('\t')[5]!)!.end,
    )
    console.error(
      `planted break: ${brk === 'shift' ? 'moving 3 kb along its target' : 'dropping'} ${lines[k]!.split('\t').slice(0, 9).join(' ')}`,
    )
    if (brk === 'shift') {
      const x = lines[k]!.split('\t')
      x[7] = String(Number(x[7]) + 3000)
      x[8] = String(Number(x[8]) + 3000)
      lines[k] = x.join('\t')
    } else {
      lines.splice(k, 1)
    }
  }
  console.error(
    `ribbons ${lines.length} over ${results.length} pairs, ${lines.filter(l => l.split('\t')[4] === '-').length} opposite direction; ${lines.filter(l => l.includes('rk:Z:chain')).length} in chains, ${lines.filter(l => l.includes('rk:Z:cover')).length} covering; candidates ${results.reduce((s, r) => s + r.aligned, 0)} aligned, ${results.reduce((s, r) => s + r.found, 0)} found by searching uncovered stretches, ${results.reduce((s, r) => s + r.inGaps, 0)} by searching chain gaps (most rounds in a pair ${Math.max(...results.map(r => r.gapRounds))})`,
  )
  for (const { a, b, ab } of results.filter(r =>
    adjacent.some(([x, y]) => x === r.a && y === r.b),
  )) {
    const w = (span: (r: Drawn) => [number, number], len: number) =>
      len - unionLength(ab.map(span))
    console.error(
      `  ${a.name} -> ${b.name}: ${ab.length} ribbons, ${ab.filter(r => r.strand === '-').length} opposite (${Math.round(ab.filter(r => r.strand === '-').reduce((s, r) => s + r.qe - r.qs, 0) / 1000)} kb above, ${Math.round(ab.filter(r => r.strand === '-').reduce((s, r) => s + r.te - r.ts, 0) / 1000)} kb below); white ${Math.round(w(r => [r.qs, r.qe], a.end - a.start) / 1000)} kb above, ${Math.round(w(r => [r.ts, r.te], b.end - b.start) / 1000)} kb below`,
    )
  }

  // the two line checks
  red =
    (await lineChecks(
      lines,
      adjacent,
      gapPairs,
      nameOf,
      seq,
      searchOf,
      checkDir,
    )) || red

  // reported: each opposite-direction ribbon left on an adjacent pair, with
  // every same-direction alignment of either of its stretches (searched on
  // its own against the other row, GAP_MINIMAP2_ARGS)
  const blue = await blueReport(lines, adjacent, nameOf, seq, faOf, work)
  writeAtomically(path.join(work, 'blue.txt'), blue)

  // reported: the prototype's ribbons, and this rule ranked by length
  const show = (b: Box) =>
    `${nameOf.get(b.q)!.name} ${b.qs}-${b.qe} ${b.strand} ${nameOf.get(b.t)!.name} ${b.ts}-${b.te} (${Math.round((b.qe - b.qs) / 100) / 10} by ${Math.round((b.te - b.ts) / 100) / 10} kb)`
  const report = (
    scope: string,
    mine: string[],
    label: string,
    other: string[],
  ) => {
    const d = boxesDiffer(mine.map(boxOfLine), other.map(boxOfLine), 0)
    console.error(
      `ribbons of ${scope} differing from ${label} (not the same at all four ends): ${d.onlyA.length} of ${mine.length} only here, ${d.onlyB.length} of ${other.length} only there`,
    )
    for (const b of d.onlyA) {
      console.error(`  only here:  ${show(b)}`)
    }
    for (const b of d.onlyB) {
      console.error(`  only there: ${show(b)}`)
    }
  }
  if (prototype) {
    report(
      'the 13 adjacent pairs',
      lines.filter(isAdjacent),
      prototype,
      fs
        .readFileSync(prototype, 'utf8')
        .split('\n')
        .filter(l => l.trim()),
    )
  }
  report(
    `all ${results.length} pairs`,
    lines,
    'this rule with its chain ranked by length',
    results.flatMap(({ a, b, byLength }) =>
      byLength.toSorted(byStart).map(r => pafLine(r, pafRow(a), pafRow(b))),
    ),
  )

  // reported: what moves with rows swapped
  let movedPairs = 0
  let movedBp = 0
  for (const { a, b, ab, ba } of results) {
    const m = coverMoved(ab, ba)
    const box = (r: Drawn): Box => ({
      q: a.name,
      t: b.name,
      strand: r.strand,
      qs: r.qs,
      qe: r.qe,
      ts: r.ts,
      te: r.te,
    })
    const d = boxesDiffer(ab.map(box), ba.map(box))
    if (!m.q && !m.t && !d.onlyA.length && !d.onlyB.length) {
      continue
    }
    movedPairs++
    movedBp += m.q + m.t
    console.error(
      `  rows swapped, ${a.name} ${b.name}: cover moves ${m.q} bp on ${a.name}, ${m.t} bp on ${b.name}; ribbons only one way ${d.onlyA.map(showMoved).join(', ') || 'none'}; only swapped ${d.onlyB.map(showMoved).join(', ') || 'none'}`,
    )
  }
  console.error(
    `rows swapped: ${movedPairs} of ${results.length} pairs move, ${Math.round(movedBp / 1000)} kb of cover in all`,
  )

  // outputs
  fs.rmSync(path.join(work, 'beds'), { recursive: true, force: true })
  for (const r of rows) {
    writeAtomically(
      path.join(work, 'beds', `${fileName(r.name)}.amy1.bed`),
      r.copies
        .toSorted((x: RowCopy, y: RowCopy) => x.start - y.start)
        .map(
          c =>
            `${r.contig}\t${c.start}\t${c.end}\t${c.family}\t0\t${c.strand}\t${c.flag ?? 'whole'}\n`,
        )
        .join(''),
    )
  }
  writeAtomically(path.join(work, 'ribbons.paf'), lines.join('\n') + '\n')
  writeAtomically(
    path.join(work, 'rows.tsv'),
    [ROWS_HEADER.join('\t'), ...rows.map(rowLine)].join('\n') + '\n',
  )
  // the PAF's bytes, CIGARs included, held as the snapshot is
  const sha = pafSha256Line(lines.join('\n') + '\n')
  writeAtomically(path.join(work, AMY1_PAF_SHA256_FILE), sha)
  const committedSha = path.join(CONFIG, AMY1_PAF_SHA256_FILE)
  if (
    !fs.existsSync(committedSha) ||
    fs.readFileSync(committedSha, 'utf8') !== sha
  ) {
    console.error(
      `ribbons.paf's sha256 DIFFERS FROM ${committedSha} (this run's: ${sha.trimEnd()})`,
    )
    red = true
  } else {
    console.error(`ribbons.paf's sha256 equals the committed one`)
  }
  const snap = snapshotLines(rows, lines)
  writeAtomically(path.join(work, 'snapshot.tsv'), snap)
  const committed = path.join(CONFIG, 'ribbons-snapshot.tsv')
  const differ = linesDiffer(
    snap,
    fs.existsSync(committed) ? fs.readFileSync(committed, 'utf8') : '',
  )
  if (differ.length) {
    console.error(
      `THE ROWS AND RIBBONS DIFFER FROM ${committed} (${differ.length} lines; ${path.join(work, 'snapshot.tsv')} is this run's):\n${differ.slice(0, 40).join('\n')}`,
    )
    red = true
  } else {
    console.error('the rows and ribbons equal the committed snapshot')
  }
  console.error(`largest ribbon ${Math.max(...lines.map(sizeOf))} bp`)

  if (plants) {
    red = (await runPlants(rows.slice(1), seq, work)) || red
  }
  if (red) {
    process.exit(1)
  }
}

const gapCheckSaid = (scope: string, g: number, u: number) =>
  `chain-gap check, ${scope}: ${g} chain gaps of ${MIN_LEN} bp or more aligned afresh by blastn, ${u} alignments in them of ${MIN_LEN} bp at ${MIN_ID * 100}% or more that would raise the chain's score`

function unionLength(v: [number, number][]) {
  let n = 0
  let end = -Infinity
  for (const [a, b] of v.toSorted((x, y) => x[0] - y[0])) {
    if (b > end) {
      n += b - Math.max(a, end)
      end = b
    }
  }
  return n
}

// Every line a real alignment, and no white stretch of an adjacent pair
// with a match when searched on its own; true when either fails
async function lineChecks(
  lines: string[],
  adjacent: (readonly [Row, Row])[],
  gapPairs: (readonly [Row, Row])[],
  nameOf: Map<string, Row>,
  seq: Map<string, string>,
  searchOf: (q: Row, t: Row) => Search,
  checkDir: string,
) {
  let notReal = 0
  for (const l of lines) {
    const x = l.split('\t')
    const q = nameOf.get(x[0]!)
    const t = nameOf.get(x[5]!)
    if (!q || !t) {
      throw new Error(`a ribbon naming no row: ${x.slice(0, 9).join(' ')}`)
    }
    const a = lineAlignment(
      l,
      seq.get(q.name)!,
      seq.get(t.name)!,
      q.start,
      t.start,
    )
    if (a.why) {
      notReal++
      console.error(
        `NOT A REAL ALIGNMENT (${a.why}): ${x.slice(0, 9).join(' ')}`,
      )
    }
  }
  let whiteHits = 0
  let searched = 0
  let whiteKb = 0
  for (const [a, b] of adjacent) {
    const runs = lines
      .filter(
        l => l.split('\t')[0] === panSN(a) && l.split('\t')[5] === panSN(b),
      )
      .map(l => runOfLine(l, a.start, b.start))
    const w = await searchWhite(
      runs,
      seq.get(a.name)!,
      seq.get(b.name)!,
      searchOf(a, b),
    )
    searched += w.searched
    whiteKb +=
      [...w.white.q, ...w.white.t].reduce((s, [x, y]) => s + y - x, 0) / 1000
    for (const h of w.hits) {
      whiteHits++
      console.error(
        `WHITE THAT ALIGNS: ${a.name} ${a.start + h.qs}-${a.start + h.qe} ${h.strand} ${b.name} ${b.start + h.ts}-${b.start + h.te} (${Math.max(h.qe - h.qs, h.te - h.ts)} bp at ${(h.identity * 100).toFixed(1)}%)`,
      )
    }
  }
  console.error(
    `line checks: ${lines.length} ribbons, ${notReal} not a real alignment of 2 kb at 95%; ${searched} white stretches of 2 kb or more on adjacent pairs (${Math.round(whiteKb)} kb), ${whiteHits} matches found searching them on their own`,
  )

  // the chain-gap check: each gap of each pair's written chain aligned
  // afresh by blastn, over every pair, as
  // a reader can drag any row next to any other; the adjacent pairs are
  // counted apart
  const isAdjacent = (a: Row, b: Row) =>
    adjacent.some(([x, y]) => x === a && y === b)
  const gapsSearched = { adjacent: 0, all: 0 }
  const undrawn = { adjacent: 0, all: 0 }
  fs.rmSync(checkDir, { recursive: true, force: true })
  fs.mkdirSync(checkDir, { recursive: true })
  const found: {
    adjacent: boolean
    pieces: { name: string; measured: string }[]
  }[] = []
  await mapWithConcurrency(gapPairs, JOBS, async ([a, b], n) => {
    const qSeq = seq.get(a.name)!
    const tSeq = seq.get(b.name)!
    const chain = lines
      .filter(
        l =>
          l.split('\t')[0] === panSN(a) &&
          l.split('\t')[5] === panSN(b) &&
          l.split('\t').includes('rk:Z:chain'),
      )
      .map(l => {
        const x = l.split('\t')
        return {
          strand: asStrand(x[4]),
          qs: Number(x[2]) - a.start,
          qe: Number(x[3]) - a.start,
          ts: Number(x[7]) - b.start,
          te: Number(x[8]) - b.start,
        }
      })
    const { strand, gaps } = writtenChainGaps(chain, qSeq.length, tSeq.length)
    const out: { name: string; measured: string }[] = []
    const adj = isAdjacent(a, b)
    for (const [k, g] of gaps.entries()) {
      gapsSearched.all++
      if (adj) {
        gapsSearched.adjacent++
      }
      const qa = path.join(checkDir, `${n}_${k}.q.fa`)
      const ta = path.join(checkDir, `${n}_${k}.t.fa`)
      fs.writeFileSync(qa, `>q\n${qSeq.slice(g.qs, g.qe)}\n`)
      fs.writeFileSync(ta, `>t\n${tSeq.slice(g.ts, g.te)}\n`)
      const { stdout } = await exec(
        'blastn',
        ['-query', qa, '-subject', ta, ...GAP_BLASTN_ARGS],
        { maxBuffer: 1 << 28 },
      )
      for (const h of gapHitsOfBlast(stdout, g)) {
        if (raisesChain(h, strand)) {
          out.push({
            name: `${a.name} ${a.start + h.qs}-${a.start + h.qe} ${h.strand} ${b.name} ${b.start + h.ts}-${b.start + h.te}`,
            measured: `${Math.max(h.qe - h.qs, h.te - h.ts)} bp at ${(h.identity * 100).toFixed(2)}%, asm5 score ${h.score}, in the chain gap ${a.start + g.qs}-${a.start + g.qe} / ${b.start + g.ts}-${b.start + g.te}`,
          })
        }
      }
    }
    found[n] = { adjacent: adj, pieces: out }
  })
  const pieces = found.flatMap(f => f.pieces)
  const listedPieces = readNamedList(
    fs.readFileSync(path.join(CONFIG, CHAIN_GAP_LIST), 'utf8'),
    CHAIN_GAP_LIST,
  )
  for (const f of found) {
    for (const p of f.pieces) {
      undrawn.all++
      if (f.adjacent) {
        undrawn.adjacent++
      }
      console.error(
        `${listedPieces.has(p.name) ? 'undrawn chain piece, listed' : 'UNDRAWN CHAIN PIECE'}${f.adjacent ? '' : ' (not adjacent)'}: ${p.name} (${p.measured})`,
      )
    }
  }
  const pieceProblems = namedGate(pieces, listedPieces)
  for (const p of pieceProblems) {
    console.error(`CHAIN-GAP GATE: ${p}`)
  }
  console.error(
    gapCheckSaid(
      `the ${adjacent.length} adjacent pairs`,
      gapsSearched.adjacent,
      undrawn.adjacent,
    ),
  )
  if (gapPairs.length > adjacent.length) {
    console.error(
      gapCheckSaid(
        `all ${gapPairs.length} pairs`,
        gapsSearched.all,
        undrawn.all,
      ),
    )
  }
  console.error(
    `chain-gap gate, all ${gapPairs.length} pairs: ${undrawn.all} pieces, ${listedPieces.size} listed by name in ${CHAIN_GAP_LIST}; ${pieceProblems.length} problems`,
  )

  const blueProblems = await forwardUnderBlue(lines, nameOf, seq, checkDir)
  return (
    notReal > 0 ||
    whiteHits > 0 ||
    undrawn.adjacent > 0 ||
    pieceProblems.length > 0 ||
    blueProblems > 0
  )
}

const pct = (v: number) => `${(100 * v).toFixed(1)}%`

// The gate "forward in place under blue" (inPlaceShare): for each pair with
// a blue ribbon, its two full rows aligned afresh by blastn (not minimap2,
// not the build's candidates) and their best colinear forward chain taken;
// each blue ribbon fails where that chain joins BLUE_IN_PLACE_MAX or more of
// its upper and of its lower stretch to each other. No ribbon is exempt by
// name. Returns the number failed.
async function forwardUnderBlue(
  lines: string[],
  nameOf: Map<string, Row>,
  seq: Map<string, string>,
  checkDir: string,
) {
  const dir = path.join(checkDir, 'blue')
  fs.mkdirSync(dir, { recursive: true })
  const blues = lines.map(l => l.split('\t')).filter(x => x[4] === '-')
  if (!blues.length) {
    throw new Error('no blue ribbon to check; refusing an empty answer')
  }
  const pairs = [...new Set(blues.map(x => `${x[0]}\t${x[5]}`))].map(k =>
    k.split('\t').map(n => nameOf.get(n)!),
  )
  const chains = new Map<string, ForwardHit[]>()
  await mapWithConcurrency(pairs, JOBS, async ([a, b], n) => {
    const fa = path.join(dir, `${n}.upper.fa`)
    const fb = path.join(dir, `${n}.lower.fa`)
    fs.writeFileSync(fa, `>u\n${seq.get(a!.name)!}\n`)
    fs.writeFileSync(fb, `>l\n${seq.get(b!.name)!}\n`)
    const { stdout } = await exec(
      'blastn',
      ['-query', fa, '-subject', fb, ...FULL_ROW_BLASTN_ARGS],
      { maxBuffer: 1 << 28 },
    )
    chains.set(
      `${panSN(a!)}\t${panSN(b!)}`,
      forwardChain(forwardHitsOfBlast(stdout)),
    )
  })
  const measured = blues.map(x => {
    const a = nameOf.get(x[0]!)!
    const b = nameOf.get(x[5]!)!
    const share = inPlaceShare(chains.get(`${x[0]}\t${x[5]}`)!, {
      qs: Number(x[2]) - a.start,
      qe: Number(x[3]) - a.start,
      ts: Number(x[7]) - b.start,
      te: Number(x[8]) - b.start,
    })
    return {
      name: `${a.name} ${x[2]}-${x[3]} - ${b.name} ${x[7]}-${x[8]}`,
      share,
    }
  })
  measured.sort((p, q) => q.share - p.share || p.name.localeCompare(q.name))
  const failed = measured.filter(m => m.share >= BLUE_IN_PLACE_MAX)
  for (const m of failed) {
    console.error(
      `FORWARD IN PLACE UNDER BLUE: ${m.name}: the pair's forward chain joins ${pct(m.share)} of its stretches in place`,
    )
  }
  for (const m of measured
    .filter(x => x.share < BLUE_IN_PLACE_MAX)
    .slice(0, 3)) {
    console.error(
      `forward in place under blue, highest passing: ${m.name}: ${pct(m.share)}`,
    )
  }
  // every blue ribbon at BLUE_IN_PLACE_REVIEW or more, failing or not, and
  // whether the reviewed record holds it: one that is not needs a person
  const reviewed = reviewedBlueOf(fs.readFileSync(REVIEWED_BLUE, 'utf8'))
  if (!reviewed.size) {
    throw new Error(
      `no reviewed blue ribbon read from ${REVIEWED_BLUE}; refusing an empty record`,
    )
  }
  const high = measured.filter(m => m.share >= BLUE_IN_PLACE_REVIEW)
  for (const m of high) {
    console.error(
      `blue at ${BLUE_IN_PLACE_REVIEW * 100}% or more: ${m.name}: ${pct(m.share)}; ${reviewed.has(m.name) ? 'in the reviewed record' : 'NOT IN THE REVIEWED RECORD, a person must look at it'}`,
    )
  }
  const unreviewed = high.filter(m => !reviewed.has(m.name)).length
  console.error(
    `blue at ${BLUE_IN_PLACE_REVIEW * 100}% or more: ${high.length} ribbons, ${high.length - unreviewed} in the reviewed record (${reviewed.size} there), ${unreviewed} not`,
  )
  console.error(
    `forward in place under blue, all pairs: ${blues.length} blue ribbons on ${pairs.length} pairs, each pair's full rows aligned afresh by blastn and chained forward (${MIN_LEN} bp at ${MIN_ID * 100}%); the most any ribbon's stretches are joined in place: ${pct(measured[0]!.share)}; ${failed.length} at ${BLUE_IN_PLACE_MAX * 100}% or more`,
  )
  return failed.length
}

// Each opposite-direction ribbon on an adjacent pair, and the same-direction
// alignments of its stretch of either row, searched on its own against the
// other row
async function blueReport(
  lines: string[],
  adjacent: (readonly [Row, Row])[],
  nameOf: Map<string, Row>,
  seq: Map<string, string>,
  faOf: Map<string, string>,
  work: string,
) {
  const dir = path.join(work, 'blue')
  fs.mkdirSync(dir, { recursive: true })
  const isAdj = (x: string[]) =>
    adjacent.some(([a, b]) => panSN(a) === x[0] && panSN(b) === x[5])
  const placed = lines
    .map(l => l.split('\t'))
    .filter(isAdj)
    .map(x => {
      const a = nameOf.get(x[0]!)!
      const b = nameOf.get(x[5]!)!
      return {
        x,
        a,
        b,
        strand: x[4],
        qs: Number(x[2]) - a.start,
        qe: Number(x[3]) - a.start,
        ts: Number(x[7]) - b.start,
        te: Number(x[8]) - b.start,
      }
    })
  const out: string[] = []
  let withForward = 0
  let inPlaceN = 0
  const blues = placed.filter(r => r.strand === '-')
  for (const { x, a, b, qs, qe, ts, te } of blues) {
    out.push(
      `${a.name} ${x[2]}-${x[3]} - ${b.name} ${x[7]}-${x[8]} (${Math.round((qe - qs) / 100) / 10} kb, ${x[12]!.slice(5)})`,
    )
    let fwd = 0
    let inPlaceHere = false
    for (const [side, from, other, s, e, oS, oE] of [
      ['upper', a, b, qs, qe, ts, te],
      ['lower', b, a, ts, te, qs, qe],
    ] as const) {
      const pink = unionLength(
        placed
          .filter(r => r.a === a && r.b === b && r.strand === '+')
          .map(r =>
            side === 'upper'
              ? ([Math.max(r.qs, s), Math.min(r.qe, e)] as [number, number])
              : ([Math.max(r.ts, s), Math.min(r.te, e)] as [number, number]),
          )
          .filter(([y, z]) => z > y),
      )
      out.push(
        `    ${side} row's stretch, already drawn pink: ${Math.round((100 * pink) / (e - s))}%`,
      )
      const key = `${fileName(from.name)}_${s}_${e}__${fileName(other.name)}`
      const fa = path.join(dir, `${key}.fa`)
      writeAtomically(fa, `>s\n${seq.get(from.name)!.slice(s, e)}\n`)
      const paf = await minimap2(
        faOf.get(other.name)!,
        fa,
        path.join(dir, `${key}.paf`),
        GAP_MINIMAP2_ARGS,
      )
      const hits = piecesOf(paf, seq.get(from.name)!, seq.get(other.name)!, r =>
        shiftRun(r, s, 0),
      ).filter(r => r.strand === '+')
      for (const r of hits.toSorted((p, q) => q.qe - q.qs - (p.qe - p.qs))) {
        const over = Math.min(r.te, oE) - Math.max(r.ts, oS)
        const inPlace = over >= MIN_LEN
        fwd++
        inPlaceHere ||= inPlace
        out.push(
          `    ${side} row's stretch, forward: ${from.name} ${from.start + r.qs}-${from.start + r.qe} to ${other.name} ${other.start + r.ts}-${other.start + r.te}, ${Math.round((r.qe - r.qs) / 100) / 10} kb (${Math.round((100 * (r.qe - r.qs)) / (e - s))}% of the stretch) at ${(r.identity * 100).toFixed(2)}%${inPlace ? `, IN PLACE (${Math.round(over / 100) / 10} kb of it on the ribbon's other stretch)` : ', elsewhere'}`,
        )
      }
    }
    withForward += fwd ? 1 : 0
    inPlaceN += inPlaceHere ? 1 : 0
    if (!fwd) {
      out.push('    no forward alignment of either stretch')
    }
  }
  const summary = `blue ribbons on adjacent pairs: ${blues.length}, ${withForward} with a forward alignment of the same stretch somewhere, ${inPlaceN} of them in place (2 kb or more of it on the ribbon's other stretch)`
  console.error(summary)
  return [summary, ...out].join('\n') + '\n'
}

const byName = (a: { plant: Plant }, b: { plant: Plant }) =>
  a.plant.row.localeCompare(b.plant.row) ||
  a.plant.lo - b.plant.lo ||
  a.plant.size - b.plant.size

const plantName = (p: Plant) => `${p.row} ${p.kind} ${p.lo} +${p.size}`

// The planted flips and extra copies: each picked row, changed, drawn as
// the query against itself unchanged. Flips are gated on the committed list
// of those not drawn opposite at their size (`flipGate`); every extra copy
// must be covered. `<work>/flips-not-drawn.tsv` is this run's list.
async function runPlants(rows: Row[], seq: Map<string, string>, work: string) {
  const dir = path.join(work, 'plants')
  const lengths = rows.map(r => ({ name: r.name, length: r.end - r.start }))
  const all = [
    ...flipPlantsOf(lengths),
    ...extraPlantsOf(rows.map(r => ({ name: r.name, copies: copiesIn(r) }))),
  ]
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  const chainOnly = process.env.AMY1_RIBBONS_BREAK === 'plants'
  const res: {
    plant: Plant
    pass: boolean
    detail: string
    reason?: string
    inPlace?: boolean
  }[] = []
  await mapWithConcurrency(all, JOBS, async (p, n) => {
    const s = seq.get(p.row)!
    const q = planted(s, p)
    const sub = path.join(dir, String(n))
    fs.mkdirSync(sub)
    const qa = path.join(sub, 'q.fa')
    const ta = path.join(sub, 't.fa')
    fs.writeFileSync(qa, `>q\n${q}\n`)
    fs.writeFileSync(ta, `>t\n${s}\n`)
    const paf = await minimap2(ta, qa, path.join(sub, 'f.paf'))
    const c = await candidatesFor(
      paf,
      q,
      s,
      searcher(sub, { key: 'q', seq: q, fa: qa }, { key: 't', seq: s, fa: ta }),
      gapSearcher(sub, { key: 'q', seq: q }, { key: 't', seq: s }),
    )
    const drawn = drawPair(c.all, q.length, s.length).filter(
      r => !chainOnly || r.kind === 'chain',
    )
    if (p.kind === 'flip') {
      const v = flipVerdict(p, drawn)
      const hi = p.lo + p.size
      const over = (st: '+' | '-') =>
        drawn
          .filter(
            r =>
              r.strand === st && Math.min(r.qe, hi) - Math.max(r.qs, p.lo) > 0,
          )
          .map(
            r =>
              `${r.qs}-${r.qe}/${r.ts}-${r.te} (${Math.round((r.qe - r.qs) / 100) / 10} kb ${r.kind})`,
          )
          .join(', ') || 'none'
      res.push({
        plant: p,
        pass: v.pass,
        reason: flipReason(p, drawn),
        inPlace: v.pass && v.inPlace,
        detail: `forward over it: ${over('+')}; opposite over it: ${over('-')}`,
      })
    } else {
      const v = extraVerdict(p, drawn)
      res.push({
        plant: p,
        pass: v.pass,
        detail: `${v.whiteBp} bp of it white`,
      })
    }
    fs.rmSync(sub, { recursive: true, force: true })
  })
  fs.rmSync(dir, { recursive: true, force: true })
  let red = false

  const flips = res.filter(r => r.plant.kind === 'flip').toSorted(byName)
  const notDrawn = flips.filter(r => r.reason !== undefined)
  writeAtomically(
    path.join(work, 'flips-not-drawn.tsv'),
    [
      FLIPS_HEADER.join('\t'),
      ...notDrawn.map(r =>
        [r.plant.row, r.plant.lo, r.plant.size, r.reason, r.detail].join('\t'),
      ),
    ].join('\n') + '\n',
  )
  const reasons = new Map<string, number>()
  for (const r of notDrawn) {
    reasons.set(r.reason!, (reasons.get(r.reason!) ?? 0) + 1)
  }
  console.error(
    `plants: ${flips.length} flips; drawn opposite at their size ${flips.length - notDrawn.length}, of them in their own place ${flips.filter(r => r.inPlace).length} and elsewhere ${flips.filter(r => r.pass && !r.inPlace).length}; not ${notDrawn.length} (${[...reasons].map(([k, v]) => `${v} ${k}`).join(', ')})`,
  )
  for (const r of flips.filter(x => x.pass && !x.inPlace)) {
    console.error(`  drawn elsewhere: ${plantName(r.plant)}: ${r.detail}`)
  }
  for (const r of notDrawn) {
    console.error(
      `  not drawn at its size: ${plantName(r.plant)}: ${r.reason}; ${r.detail}`,
    )
  }
  const listFile = path.join(CONFIG, 'flips-not-drawn.tsv')
  const problems = flipGate(
    flips,
    readFlipList(
      fs.existsSync(listFile)
        ? fs.readFileSync(listFile, 'utf8')
        : FLIPS_HEADER.join('\t'),
    ),
  )
  for (const p of problems) {
    console.error(`FLIP GATE: ${p}`)
  }
  if (!flips.length || problems.length) {
    console.error(`THE FLIP PLANTS FAIL against ${listFile}`)
    red = true
  }

  const extras = res.filter(r => r.plant.kind === 'extra').toSorted(byName)
  const failed = extras.filter(r => !r.pass)
  console.error(
    `plants: ${extras.length} extra copies, ${extras.length - failed.length} covered`,
  )
  for (const r of failed) {
    console.error(`  fails: ${plantName(r.plant)}: ${r.detail}`)
  }
  if (!extras.length || failed.length) {
    console.error('THE EXTRA-COPY PLANTS FAIL')
    red = true
  }
  if (!red) {
    console.error('the plants pass')
  }
  return red
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main()
}
