// Alignment ribbons between the AMY1 locus rows (`pangenomeAmy1Ribbons.ts`):
// GRCh38 and one haplotype per gene string five or more eligible haplotypes
// carry, ordered by gene-string edits from GRCh38, every pair aligned both
// ways by minimap2 and drawn by the strict rule. It reads the gene-copy
// build's work directory (`generatePangenomeAmy1Copies.ts`: snapshot.tsv,
// stretches.tsv, seq/) and writes
//   <work>/ribbons.paf          one line per drawn piece, all pairs, PanSN
//                               names (GRCh38 as GRCh38#0#chr1), contig
//                               coordinates, strand '-' for opposite direction
//   <work>/rows.tsv             the rows in order: name, contig, span,
//                               direction, gene string
//   <work>/beds/<name>.amy1.bed each row's copies, BED6 plus `cut`/`whole`
//   <work>/snapshot.tsv         rows and ribbons
// Its standing checks, each failing the run: the copy build's snapshot
// equals the committed one; GRCh38's copies by blastn equal GRCH38_COPIES;
// no written ribbon is contradicted by 31-mers unique in both rows; no
// written ribbon carries a gene copy onto another family, the wrong strand or
// no copy; every opposite-direction line has row-unique 31-mer support; every
// pair gives the same ribbons with its rows swapped (within SWAP_LIMIT); the
// rows and ribbons equal `pangenome-config/amy1/ribbons-snapshot.tsv`. The
// ribbons listed in `pangenome-config/amy1/ribbons-excluded.tsv` are blanked
// by pair and offset, each with its reason; the run fails if a listed ribbon
// is drawn or a list entry matches no ribbon.
// AMY1_RIBBONS_BREAK=strand reverses one written line's strand, =drop drops
// one, =listed draws the listed ribbons, =unmatched adds a list entry naming
// no ribbon, to show the checks fail. --plants also runs the 380 planted flips and
// deletions and the review's 612 replacements (about five minutes), which
// the strict rule must pass and the spike's rule must fail.
//   node src/pangenome/build/generatePangenomeAmy1Ribbons.ts --fasta hg38.fa
//     --copies <copy build work dir> --work <dir> [--plants]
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
  MINIMAP2_ARGS,
  ROWS_HEADER,
  SWAP_LIMIT,
  anchors,
  asStrand,
  contradicted,
  copiesIn,
  copyBreaks,
  describeBreaks,
  lineExcludedBy,
  parseExclusions,
  sameRibbon,
  flipRibbon,
  judge,
  orderRows,
  pafLine,
  pickRows,
  planted,
  plantScore,
  PLANT_COPY_LIMIT,
  PLANT_FALSE_LIMIT,
  plantedCopies,
  plantsOf,
  plantVerdict,
  replacementPlantsOf,
  tally,
  ribbonOfLine,
  rowLine,
  snapshotLines,
  span,
  strictRibbons,
  swapDifference,
  uniqueKmers,
} from './pangenomeAmy1Ribbons.ts'
import {
  ASSEMBLY_INDEX,
  httpsOf,
  indexByHaplotype,
} from './pangenomeHprcIndex.ts'

import type { Family } from './pangenomeAmy1Copies.ts'

const isFamily = (f: string | undefined): f is Family =>
  FAMILIES.some(x => x === f)
function asFamily(f: string | undefined): Family {
  if (!isFamily(f)) {
    throw new Error(`not a family: ${f}`)
  }
  return f
}
import type {
  Candidate,
  Plant,
  Row,
  RowCopy,
  Unique,
} from './pangenomeAmy1Ribbons.ts'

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

async function main() {
  const { values } = parseArgs({
    options: {
      fasta: { type: 'string' },
      copies: { type: 'string' },
      work: { type: 'string' },
      plants: { type: 'boolean', default: false },
    },
  })
  const { fasta, copies, work, plants } = values
  if (!fasta || !copies || !work) {
    throw new Error(
      'usage: node src/pangenome/build/generatePangenomeAmy1Ribbons.ts --fasta <GRCh38.fa> --copies <copy build work dir> --work <dir> [--plants]',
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
  const unique = new Map<string, Unique>(
    rows.map(r => [r.name, uniqueKmers(seq.get(r.name)!)]),
  )

  // ribbons over every pair, the upper row the query
  const pafRow = (r: Row) => ({
    name: r.name,
    contig: r.contig,
    start: r.start,
    length: lengths.get(r.name)!,
  })
  const lines: string[] = []
  const pairs: {
    a: Row
    b: Row
    swapped: ReturnType<typeof strictRibbons>['ribbons']
  }[] = []
  let inverted = 0
  let vetoed = 0
  const blankedBy = new Map<string, number>()
  const exclusions = parseExclusions(
    fs.readFileSync(path.join(CONFIG, 'ribbons-excluded.tsv'), 'utf8'),
  )
  if (process.env.AMY1_RIBBONS_BREAK === 'unmatched') {
    exclusions.push({
      first: rows[1]!.name,
      second: rows[2]!.name,
      offset: 1,
      length: 1,
      reason: 'planted break',
    })
  }
  const blanking = process.env.AMY1_RIBBONS_BREAK === 'listed' ? [] : exclusions
  const matched = new Set<(typeof exclusions)[number]>()
  for (let i = 0; i < rows.length; i++) {
    for (let j = i + 1; j < rows.length; j++) {
      const a = rows[i]!
      const b = rows[j]!
      const pair = (q: Row, t: Row) =>
        strictRibbons({
          qSeq: seq.get(q.name)!,
          tSeq: seq.get(t.name)!,
          forward: paf.get(`${q.name} ${t.name}`)!,
          reverse: paf.get(`${t.name} ${q.name}`)!,
          qUnique: unique.get(q.name),
          tUnique: unique.get(t.name),
          qCopies: copiesIn(q),
          tCopies: copiesIn(t),
        })
      const ab = pair(a, b)
      vetoed += ab.vetoed.length
      for (const v of ab.vetoed) {
        console.error(
          `  vetoed by the rows' 31-mers: ${a.name} ${b.name} ${span(v.samples).join(' ')}`,
        )
      }
      for (const x of ab.blanked) {
        const [qs, qe, ts, te] = span(x.ribbon.samples)
        blankedBy.set(x.why, (blankedBy.get(x.why) ?? 0) + 1)
        console.error(
          `  blanked (${x.why}): ${a.name} ${a.start + qs}-${a.start + qe} ${x.ribbon.strand} ${b.name} ${b.start + ts}-${b.start + te} (${qe - qs} bp): ${x.detail}`,
        )
      }
      // the listed ribbons, blanked here and in the run with rows swapped
      const listed: typeof ab.ribbons = []
      const kept = ab.ribbons.filter(rb => {
        const l = pafLine(
          rb,
          pafRow(a),
          pafRow(b),
          seq.get(a.name)!,
          seq.get(b.name)!,
        )
        const e = lineExcludedBy(blanking, l, a, b)
        if (!e) {
          return true
        }
        const x = l.split('\t')
        matched.add(e)
        listed.push(rb)
        blankedBy.set('listed', (blankedBy.get('listed') ?? 0) + 1)
        console.error(
          `  blanked (listed): ${a.name} ${x[2]}-${x[3]} ${x[4]} ${b.name} ${x[7]}-${x[8]} (${Number(x[3]) - Number(x[2])} bp): ${e.reason}`,
        )
        return false
      })
      inverted += kept.filter(x => x.strand === '-').length
      for (const rb of kept.toSorted(
        (x, y) => x.samples[0]![0] - y.samples[0]![0],
      )) {
        lines.push(
          pafLine(rb, pafRow(a), pafRow(b), seq.get(a.name)!, seq.get(b.name)!),
        )
      }
      pairs.push({
        a,
        b,
        swapped: pair(b, a)
          .ribbons.map(flipRibbon)
          .filter(rb => !listed.some(x => sameRibbon(x, rb))),
      })
    }
  }
  if (!lines.length) {
    throw new Error('no ribbon over any pair; refusing an empty answer')
  }
  const brk = process.env.AMY1_RIBBONS_BREAK
  if (brk === 'strand' || brk === 'drop') {
    const k = lines.findIndex(
      l =>
        l.split('\t')[4] === '+' &&
        l.split('\t')[0] !== l.split('\t')[5] &&
        Number(l.split('\t')[3]) - Number(l.split('\t')[2]) > 20_000,
    )
    console.error(
      `planted break: ${brk === 'strand' ? 'reversing the strand of' : 'dropping'} ${lines[k]!.split('\t').slice(0, 9).join(' ')}`,
    )
    if (brk === 'strand') {
      const x = lines[k]!.split('\t')
      x[4] = '-'
      lines[k] = x.join('\t')
    } else {
      lines.splice(k, 1)
    }
  }

  // the exclusion list: every entry blanks a ribbon
  const unmatched = blanking.filter(e => !matched.has(e))
  for (const e of unmatched) {
    console.error(
      `A LISTED RIBBON MATCHES NOTHING: ${e.first} ${e.second} at ${e.offset}`,
    )
  }
  red ||= unmatched.length > 0

  // the checks, on the lines as written
  const nameOf = new Map(
    rows.map(r => [
      `${r.name === GRCH38_NAME ? 'GRCh38#0' : r.name}#${r.contig}`,
      r,
    ]),
  )
  const byPair = new Map<string, ReturnType<typeof ribbonOfLine>[]>()
  let against = 0
  let copyBroken = 0
  let unsupported = 0
  let listedDrawn = 0
  for (const l of lines) {
    const x = l.split('\t')
    const q = nameOf.get(x[0]!)!
    const t = nameOf.get(x[5]!)!
    const e = lineExcludedBy(exclusions, l, q, t)
    if (e) {
      listedDrawn++
      console.error(
        `A LISTED RIBBON IS DRAWN: ${x.slice(0, 9).join(' ')}: ${e.reason}`,
      )
    }
    const rb = ribbonOfLine(l, q.start, t.start)
    const anc = anchors(unique.get(q.name)!, unique.get(t.name)!)
    if (contradicted(rb, anc)) {
      against++
      console.error(
        `CONTRADICTED by unique 31-mers: ${x.slice(0, 9).join(' ')}`,
      )
    }
    const br = copyBreaks(rb, copiesIn(q), copiesIn(t))
    if (br.length) {
      copyBroken++
      console.error(
        `CARRIES A COPY ONTO ANOTHER FAMILY, THE WRONG STRAND OR NO COPY: ${x.slice(0, 9).join(' ')}: ${describeBreaks(br)}`,
      )
    }
    if (rb.strand === '-' && !judge(rb, anc)) {
      unsupported++
      const { good, bad } = tally(rb, anc)
      console.error(
        `OPPOSITE DIRECTION WITHOUT 31-MER SUPPORT (${good} for, ${bad} against): ${x.slice(0, 9).join(' ')}`,
      )
    }
    const key = `${q.name} ${t.name}`
    byPair.set(key, [...(byPair.get(key) ?? []), rb])
  }
  let asym = 0
  let worst = 0
  for (const { a, b, swapped } of pairs) {
    const d = swapDifference(byPair.get(`${a.name} ${b.name}`) ?? [], swapped)
    worst = Math.max(worst, d)
    if (d > SWAP_LIMIT) {
      asym++
      console.error(`ROWS SWAPPED DIFFER by ${d} bp: ${a.name} ${b.name}`)
    }
  }
  console.error(
    `ribbons ${lines.length} over ${pairs.length} pairs (${pairs.filter(p => byPair.has(`${p.a.name} ${p.b.name}`)).length} with any), ${lines.filter(l => l.split('\t')[4] === '-').length} opposite direction (${inverted} drawn by the rule); gap ribbons vetoed by the rows' 31-mers ${vetoed}; blanked ${[...blankedBy].map(([k, n]) => `${n} (${k})`).join(', ') || 'none'}; contradicted by unique 31-mers ${against}; carrying a copy wrong ${copyBroken}; opposite direction without 31-mer support ${unsupported}; listed ribbons drawn ${listedDrawn} (list ${exclusions.length}, matched ${matched.size}); pairs differing with rows swapped ${asym} (most ${worst} bp, limit ${SWAP_LIMIT})`,
  )
  for (let i = 0; i + 1 < rows.length; i++) {
    const a = rows[i]!
    const b = rows[i + 1]!
    const rbs = byPair.get(`${a.name} ${b.name}`) ?? []
    const covered = rbs.reduce((s, r) => {
      const [qs, qe, ts, te] = span(r.samples)
      return s + qe - qs + te - ts
    }, 0)
    console.error(
      `  ${a.name} -> ${b.name}: ${rbs.length} ribbons, ${rbs.filter(r => r.strand === '-').length} opposite, joined ${(covered / (a.end - a.start + b.end - b.start)).toFixed(2)}`,
    )
  }
  red ||=
    against > 0 ||
    asym > 0 ||
    copyBroken > 0 ||
    unsupported > 0 ||
    listedDrawn > 0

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

  if (plants) {
    red =
      (await runPlants(
        rows.slice(1),
        seq,
        unique,
        path.join(work, 'plants'),
      )) || red
  }
  if (red) {
    process.exit(1)
  }
}

type PlantResult = { plant: Plant } & ReturnType<typeof plantScore>
const plantName = (p: Plant) =>
  `${p.row} ${p.kind} ${p.lo} +${p.size}${p.to === undefined ? '' : ` to ${p.to}`}`

// The planted flips and deletions, and the review's replacements: each
// picked row, changed, against itself
async function runPlants(
  rows: Row[],
  seq: Map<string, string>,
  unique: Map<string, Unique>,
  dir: string,
) {
  const lengths = rows.map(r => ({ name: r.name, length: r.end - r.start }))
  const all = [...plantsOf(lengths), ...replacementPlantsOf(lengths)]
  const copiesOf = new Map(rows.map(r => [r.name, copiesIn(r)]))
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  const spike: PlantResult[] = []
  const strict: PlantResult[] = []
  const onePool: PlantResult[] = []
  let vetoed = 0
  await mapWithConcurrency(all, JOBS, async (p, n) => {
    const s = seq.get(p.row)!
    const q = planted(s, p)
    const qa = path.join(dir, `q${n}.fa`)
    const ta = path.join(dir, `t${n}.fa`)
    fs.writeFileSync(qa, `>q\n${q}\n`)
    fs.writeFileSync(ta, `>t\n${s}\n`)
    const forward = await minimap2(ta, qa, path.join(dir, `f${n}.paf`))
    const reverse = await minimap2(qa, ta, path.join(dir, `r${n}.paf`))
    const copies = copiesOf.get(p.row)!
    const input = {
      qSeq: q,
      tSeq: s,
      forward,
      reverse,
      tUnique: unique.get(p.row),
      qCopies: plantedCopies(copies, p, s.length),
      tCopies: copies,
    }
    const r = strictRibbons(input)
    vetoed += r.vetoed.length
    for (const v of r.vetoed) {
      console.error(
        `  plant ${plantName(p)}: vetoed by the rows' 31-mers ${span(v.samples).join(' ')}`,
      )
    }
    spike.push({ plant: p, ...plantScore(p, r.spike, s.length, copies) })
    strict.push({ plant: p, ...plantScore(p, r.ribbons, s.length, copies) })
    if (p.kind.startsWith('replace')) {
      const one = strictRibbons({ ...input, gapPool: 'one' })
      onePool.push({
        plant: p,
        ...plantScore(p, one.ribbons, s.length, copies),
      })
    }
    for (const f of [
      qa,
      ta,
      path.join(dir, `f${n}.paf`),
      path.join(dir, `r${n}.paf`),
    ]) {
      fs.rmSync(f)
    }
  })
  fs.rmSync(dir, { recursive: true, force: true })
  let red = false
  for (const [name, res] of [
    ['spike rule', spike],
    ['strict rule', strict],
  ] as const) {
    const v = plantVerdict(res)
    for (const kind of ['flip', 'deletion', 'replace-fwd', 'replace-inv']) {
      const x = res.filter(r => r.plant.kind === kind)
      console.error(
        `plants, ${name}: ${x.length} ${kind}s, ${x.filter(r => r.falseBp > PLANT_FALSE_LIMIT).length} with over 2 kb false ribbon (${x.filter(r => r.falseInvertedBp > PLANT_FALSE_LIMIT).length} inverted), ${Math.round(x.reduce((s, r) => s + r.falseBp, 0) / 1000)} kb false in all, ${x.filter(r => r.copyBp > PLANT_COPY_LIMIT).length} carrying over 2 kb of copy wrong${kind === 'flip' ? `; drawn inverted over half or more ${v.flipsDrawn}` : ''}`,
      )
    }
    for (const r of [...v.overFalse, ...v.overCopy]
      .toSorted((a, b) => b.falseBp - a.falseBp)
      .slice(0, 8)) {
      console.error(
        `  ${name} false ${r.falseBp} bp, copies carried wrong ${r.copyBp} bp (${r.copyKinds}): ${plantName(r.plant)}`,
      )
    }
    if (name === 'strict rule') {
      // replacements false by origin but within one family: reported
      for (const r of res.filter(
        x =>
          x.plant.kind.startsWith('replace') &&
          x.falseBp > PLANT_FALSE_LIMIT &&
          x.copyBp <= PLANT_COPY_LIMIT,
      )) {
        console.error(
          `  reported, not failed: ${plantName(r.plant)} false by origin ${r.falseBp} bp (${r.falseInvertedBp} inverted), no copy carried wrong`,
        )
      }
      if (!v.pass) {
        console.error('THE STRICT RULE FAILS THE PLANTS')
        red = true
      }
    }
    if (name === 'spike rule' && v.pass) {
      console.error(
        'THE SPIKE RULE PASSES THE PLANTS: the test cannot tell the rules apart',
      )
      red = true
    }
  }
  const falseInv = (res: PlantResult[]) =>
    res.filter(
      r =>
        r.plant.kind.startsWith('replace') &&
        r.falseInvertedBp > PLANT_FALSE_LIMIT,
    ).length
  console.error(
    `replacement plants with over 2 kb false inverted ribbon: gap pool both ${falseInv(strict)}, one ${falseInv(onePool)}; one pool carrying over 2 kb of copy wrong ${onePool.filter(r => r.copyBp > PLANT_COPY_LIMIT).length}; gap ribbons vetoed by the rows' 31-mers on all plants ${vetoed}`,
  )
  if (!red) {
    console.error('the plants pass the strict rule and fail the spike rule')
  }
  return red
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main()
}
