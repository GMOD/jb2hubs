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
// Its checks, each failing the run: the copy build's snapshot equals the
// committed one; GRCh38's copies by blastn equal GRCH38_COPIES; every written
// ribbon is a real alignment (its CIGAR's identity recomputed from the two
// rows' bases, 95% or more over 2 kb or more); no white stretch of 2 kb or
// more on either row of an adjacent pair has a 2 kb, 95% match in the other
// row when searched on its own; the rows and ribbons equal
// `pangenome-config/amy1/ribbons-snapshot.tsv`. Reported, not failed: the
// ribbons that differ from `--prototype`'s PAF and from this rule ranked by
// length, and what moves when each pair is drawn with its rows swapped.
// AMY1_RIBBONS_BREAK=shift moves one written ribbon 3 kb along its target,
// =drop drops one, to show the checks fail; --judge <paf> runs the two
// line checks on another build's ribbons over these rows instead.
// --plants also runs the planted flips and extra copies, each planted row
// drawn against itself unchanged; AMY1_RIBBONS_BREAK=plants draws only
// their chains, to show the plants' gate fails.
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
import {
  GRCH38_COPIES,
  GRCH38_NAME,
  FORWARD_SLACK,
  MINIMAP2_ARGS,
  PLANT_MIN_PASS,
  ROWS_HEADER,
  asStrand,
  boxOfLine,
  boxesDiffer,
  candidatesFor,
  copiesIn,
  coverMoved,
  drawPair,
  extraPlantsOf,
  extraVerdict,
  flipPlantsOf,
  flipRun,
  flipVerdict,
  lineAlignment,
  orderRows,
  pafLine,
  panSN,
  pickRows,
  planted,
  rowLine,
  runOfLine,
  searchWhite,
  snapshotLines,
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
const JOBS = Math.max(1, Math.min(10, os.cpus().length - 2))

function writeAtomically(file: string, text: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(`${file}.part`, text)
  fs.renameSync(`${file}.part`, file)
}

async function minimap2(target: string, query: string, out: string) {
  if (fs.existsSync(out)) {
    return fs.readFileSync(out, 'utf8')
  }
  const { stdout } = await exec(
    'minimap2',
    [...MINIMAP2_ARGS, '-t', '1', target, query],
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
  const nameOf = new Map(rows.map(r => [panSN(r), r]))
  const adjacent = rows.slice(1).map((b, i) => [rows[i]!, b] as const)

  // --judge: only the two line checks, on another build's ribbons
  if (judge) {
    const judged = fs
      .readFileSync(judge, 'utf8')
      .split('\n')
      .filter(l => l.trim())
    const bad = await lineChecks(judged, adjacent, nameOf, seq, searchOf)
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
    `ribbons ${lines.length} over ${results.length} pairs, ${lines.filter(l => l.split('\t')[4] === '-').length} opposite direction; ${lines.filter(l => l.includes('rk:Z:chain')).length} in chains, ${lines.filter(l => l.includes('rk:Z:cover')).length} covering; candidates ${results.reduce((s, r) => s + r.aligned, 0)} aligned, ${results.reduce((s, r) => s + r.found, 0)} found by searching uncovered stretches`,
  )
  for (const { a, b, ab } of results.filter(r =>
    adjacent.some(([x, y]) => x === r.a && y === r.b),
  )) {
    const w = (span: (r: Drawn) => [number, number], len: number) =>
      len - unionLength(ab.map(span))
    console.error(
      `  ${a.name} -> ${b.name}: ${ab.length} ribbons, ${ab.filter(r => r.strand === '-').length} opposite; white ${Math.round(w(r => [r.qs, r.qe], a.end - a.start) / 1000)} kb above, ${Math.round(w(r => [r.ts, r.te], b.end - b.start) / 1000)} kb below`,
    )
  }

  // the two line checks
  red = (await lineChecks(lines, adjacent, nameOf, seq, searchOf)) || red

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
    red =
      (await runPlants(rows.slice(1), seq, path.join(work, 'plants'))) || red
  }
  if (red) {
    process.exit(1)
  }
}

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
  nameOf: Map<string, Row>,
  seq: Map<string, string>,
  searchOf: (q: Row, t: Row) => Search,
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
  return notReal > 0 || whiteHits > 0
}

const plantName = (p: Plant) => `${p.row} ${p.kind} ${p.lo} +${p.size}`

// The planted flips and extra copies: each picked row, changed, drawn as
// the query against itself unchanged
async function runPlants(rows: Row[], seq: Map<string, string>, dir: string) {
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
    inPlace?: boolean
    forward?: boolean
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
    )
    const drawn = drawPair(c.all, q.length, s.length).filter(
      r => !chainOnly || r.kind === 'chain',
    )
    if (p.kind === 'flip') {
      const v = flipVerdict(p, drawn)
      res.push({
        plant: p,
        pass: v.pass,
        inPlace: v.inPlace,
        forward: v.forwardBp > FORWARD_SLACK,
        detail: `${v.atSize ? `drawn opposite at its size${v.inPlace ? ' in its own place' : ' elsewhere'}` : 'NOT drawn opposite at its size'}; most forward over it ${v.forwardBp} bp; opposite ribbons over it ${
          drawn
            .filter(
              r => r.strand === '-' && r.qe > p.lo && r.qs < p.lo + p.size,
            )
            .map(r => `${r.qs}-${r.qe}/${r.ts}-${r.te} ${r.kind}`)
            .join(', ') || 'none'
        }`,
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
  for (const kind of ['flip', 'extra'] as const) {
    const x = res.filter(r => r.plant.kind === kind)
    const passed = x.filter(r => r.pass).length
    const floor = PLANT_MIN_PASS[kind]
    console.error(
      `plants: ${x.length} ${kind === 'flip' ? 'flips' : 'extra copies'}, ${passed} pass (gate ${floor})${kind === 'flip' ? `; drawn at its size in its own place ${x.filter(r => r.inPlace).length}; under a forward ribbon over more than ${FORWARD_SLACK} bp ${x.filter(r => r.forward).length}` : ''}`,
    )
    for (const r of x
      .filter(y => !y.pass)
      .toSorted((a, b) =>
        plantName(a.plant).localeCompare(plantName(b.plant)),
      )) {
      console.error(`  fails: ${plantName(r.plant)}: ${r.detail}`)
    }
    if (!x.length || passed < floor) {
      console.error(`THE ${kind.toUpperCase()} PLANTS FAIL`)
      red = true
    }
  }
  if (!red) {
    console.error('the plants pass')
  }
  return red
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main()
}
