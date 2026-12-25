// Amylase gene copies on every HPRC haplotype the walk file carries, by
// blastn of GRCh38's four gene bodies (AMY2B, AMY2A, AMY1A, AMYP1) over each
// contig's stretch at chr1:103,550,000-103,800,000 (`pangenomeAmy1Copies.ts`).
// It checks the rule on GRCh38 first, reads each stretch by range from HPRC's
// bgzipped assembly, stops if a stretch holds over 1 kb of non-N sequence
// that aligns nowhere in GRCh38 chr1:103,450,000-103,900,000, and writes
//   <work>/beds/<sample>.<hap>.amy1.bed  BED6 plus `cut` or `whole`, contig
//                                        coordinates, sorted, each contig apart
//   <work>/stretches.tsv                 each contig's stretch, pieces, N runs
//   <work>/near-misses.tsv               near misses, and AMYP1 calls withheld
//   <work>/snapshot.tsv                  every stretch and copy
//   <work>/vs-bolognini.tsv              each S3 row against our counts
// A haplotype on several contigs gets no total: its contigs may overlap. It
// exits non-zero when the snapshot differs from
// `pangenome-config/amy1/snapshot.tsv` or the S3 comparison from
// `pangenome-config/amy1/expected.tsv`. AMY1_DROP_AMY2B=<haplotype> drops that
// haplotype's first AMY2B copy before comparing with S3, to show that check
// fail.
//   node src/pangenome/build/generatePangenomeAmy1Copies.ts --fasta hg38.fa
//     --work <dir> [--walks <GRCh38.walks.gz url>]
import { execFile } from 'child_process'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { parseArgs, promisify } from 'util'

import { BgzfFilehandle } from '@gmod/bgzf-filehandle'
import { WalkFile } from '@gmod/gfa-tabix'
import { RemoteFile } from 'generic-filehandle2'
import {
  FETCH_TIMEOUT_MS,
  mapWithConcurrency,
  myfetchtextWithRetry,
} from 'hubtools'

import { EXCLUDED_SAMPLES } from '../pangenomeSvStates.ts'
import {
  AMY1_WINDOW,
  AMY2A_5P,
  BLASTN_ARGS,
  BODIES,
  COMPARISON_HEADER,
  COV,
  IDENT,
  SEVERAL_CONTIGS,
  SNAPSHOT_HEADER,
  FAMILIES,
  GRCH38_COUNTS,
  againstExpectation,
  callCopies,
  compareS3,
  comparisonLine,
  countsText,
  familyCounts,
  judgeCopies,
  linesDiffer,
  nRuns,
  parseS3,
  stretchesOf,
  unalignedBases,
} from './pangenomeAmy1Copies.ts'
import {
  ASSEMBLY_INDEX,
  httpsOf,
  indexByHaplotype,
} from './pangenomeHprcIndex.ts'

import type { Copy, CopyFlag, Family, Stretch } from './pangenomeAmy1Copies.ts'

const WALKS =
  'https://jbrowse.org/demos/hprc/hprc-v2.1-mc-grch38.gapmarks.GRCh38.walks.gz'
const CONFIG = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../pangenome-config/amy1',
)
// enough that an own run at a piece's end comes back whole: at 0 a contained
// read trims HG00097#1's piece to 104,117,700, at 1 Mb it runs to the clip at
// 104,147,595
const CONTEXT = 1_000_000
const BATCH = 20
// The homology guard's reference and limit: a stretch fails with more non-N
// bases than this that align nowhere in GRCh38 around the window
const LOCUS = { start: 103_450_000, end: 103_900_000 }
const UNALIGNED_LIMIT = 1000
// blastn as the review ran it; minimap2 -x asm5 left 951 bp of HG02257#2's
// stretch unaligned, too near the limit to guard by
const HOMOLOGY_ARGS = [
  '-outfmt',
  '6 qstart qend length',
  '-evalue',
  '1e-20',
  '-perc_identity',
  '85',
  '-dust',
  'no',
]
const HOMOLOGY_MIN_LENGTH = 200
const READERS = 12

const exec = promisify(execFile)

const nameOf = (s: Stretch) => `${s.haplotype}#${s.contig}`

function writeAtomically(file: string, text: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(`${file}.part`, text)
  fs.renameSync(`${file}.part`, file)
}

async function fetchRetrying(input: RequestInfo, init?: RequestInit) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(input, {
        ...init,
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      })
      if (res.status < 500 || attempt === 3) {
        return res
      }
      await res.body?.cancel()
    } catch (error) {
      if (attempt === 3) {
        throw error
      }
    }
    await new Promise(r => setTimeout(r, 2000 * attempt))
  }
}

async function blastn(subject: string, query: string) {
  const { stdout } = await exec(
    'blastn',
    ['-query', query, '-subject', subject, ...BLASTN_ARGS],
    { maxBuffer: 1 << 28 },
  )
  return callCopies(stdout)
}

async function samtoolsFaidx(fasta: string, region: string, name: string) {
  const { stdout } = await exec('samtools', ['faidx', fasta, region], {
    maxBuffer: 1 << 28,
  })
  return stdout.replace(`>${region}`, `>${name}`)
}

async function main() {
  const { values } = parseArgs({
    options: {
      walks: { type: 'string', default: WALKS },
      fasta: { type: 'string' },
      work: { type: 'string' },
    },
  })
  const { walks: walksUrl, fasta, work } = values
  if (!fasta || !work) {
    throw new Error(
      'usage: node src/pangenome/build/generatePangenomeAmy1Copies.ts --fasta <GRCh38.fa> --work <dir> [--walks <url>]',
    )
  }
  const { start: wStart, end: wEnd } = AMY1_WINDOW

  // GRCh38's bodies, and the self-check over its window before any haplotype
  const query = path.join(work, 'GRCh38_bodies.fa')
  let bodies = ''
  for (const [body, [a, b]] of Object.entries(BODIES)) {
    bodies += await samtoolsFaidx(fasta, `chr1:${a + 1}-${b}`, body)
  }
  writeAtomically(query, bodies)
  const ref = path.join(work, 'GRCh38_window.fa')
  writeAtomically(
    ref,
    await samtoolsFaidx(fasta, `chr1:${wStart + 1}-${wEnd}`, 'GRCh38_window'),
  )
  // AMYP1's body against AMY2A's: where AMY2A_5P comes from
  const amyp1Fa = path.join(work, 'AMYP1.fa')
  const amy2aFa = path.join(work, 'AMY2A.fa')
  writeAtomically(
    amyp1Fa,
    await samtoolsFaidx(
      fasta,
      `chr1:${BODIES.AMYP1[0] + 1}-${BODIES.AMYP1[1]}`,
      'AMYP1',
    ),
  )
  writeAtomically(
    amy2aFa,
    await samtoolsFaidx(
      fasta,
      `chr1:${BODIES.AMY2A[0] + 1}-${BODIES.AMY2A[1]}`,
      'AMY2A',
    ),
  )
  const { stdout: p1 } = await exec('blastn', [
    '-query',
    amyp1Fa,
    '-subject',
    amy2aFa,
    ...BLASTN_ARGS,
  ])
  const firstBase = p1
    .trim()
    .split('\n')
    .map(l => l.split('\t').map(Number))
    .find(r => r[3] === 1)
  if (firstBase?.[5] !== AMY2A_5P + 1) {
    throw new Error(
      `AMYP1's body base 1 aligns to AMY2A's ${firstBase?.[5]}, not ${AMY2A_5P + 1}`,
    )
  }
  const self = await blastn(ref, query)
  const selfShown = judgeCopies(self.copies, {
    length: wEnd - wStart,
    nRuns: [],
  }).shown
  const selfCounts = familyCounts(selfShown)
  console.error(
    `GRCh38 self-check: ${countsText(selfCounts)} (AMY1/AMY2A/AMYP1/AMY2B), expected ${countsText(GRCH38_COUNTS)}`,
  )
  for (const c of selfShown) {
    console.error(
      `  GRCh38 ${c.family} ${wStart + c.start - 1}-${wStart + c.end} ${c.strand} ${c.cov} ${c.ident} ${c.bodies}`,
    )
  }
  if (FAMILIES.some(f => selfCounts[f] !== GRCH38_COUNTS[f])) {
    console.error('SELF-CHECK FAILED: stopping before any haplotype')
    process.exit(1)
  }

  // Each haplotype's contig stretches, read contained with a wide context
  const walks = new WalkFile({
    walksUrl,
    idxUrl: `${walksUrl}.idx`,
  })
  const refName = await walks.getSequenceName('GRCh38', AMY1_WINDOW.refName)
  if (!refName) {
    throw new Error(`${walksUrl} has no ${AMY1_WINDOW.refName}`)
  }
  const forms = await walks.getWholeFormsForRange(refName, wStart, wEnd, {
    maxBp: 10_000_000,
    exclude: EXCLUDED_SAMPLES,
  })
  const haplotypes = forms.haplotypes
    .map(h => h.haplotype)
    .filter(h => !h.startsWith('GRCh38') && !h.startsWith('CHM13'))
  if (!haplotypes.length) {
    throw new Error(`${walksUrl} carries no haplotype over the window`)
  }
  const stretches: Stretch[] = []
  for (let i = 0; i < haplotypes.length; i += BATCH) {
    const batch = haplotypes.slice(i, i + BATCH)
    const { tables } = await walks.getGraphForRange(refName, wStart, wEnd, {
      context: CONTEXT,
      contained: true,
      unabridged: { only: batch },
      haplotypes: batch,
    })
    stretches.push(...stretchesOf(tables, AMY1_WINDOW, new Set(batch)))
  }
  const read = new Set(stretches.map(s => s.haplotype))
  const unplaced = haplotypes.filter(h => !read.has(h))
  console.error(
    `${haplotypes.length} haplotypes, ${stretches.length} contig stretches${unplaced.length ? `; no step in the window: ${unplaced.join(' ')}` : ''}`,
  )

  // Each stretch's bases, by range from HPRC's assembly
  const assemblies = new Map(
    [...(await indexByHaplotype(ASSEMBLY_INDEX))].map(([haplotype, r]) => [
      haplotype,
      {
        fasta: httpsOf(r.assembly!),
        fai: httpsOf(r.assembly_fai!),
        gzi: httpsOf(r.assembly_gzi!),
      },
    ]),
  )
  const seqFile = (s: Stretch) =>
    path.join(
      work,
      'seq',
      s.haplotype.replace('#', '.'),
      `${s.contig}_${s.start}_${s.end}.fa`,
    )
  const byHaplotype = Map.groupBy(stretches, s => s.haplotype)
  await mapWithConcurrency([...byHaplotype], READERS, async ([h, ss]) => {
    const missing = ss.filter(s => !fs.existsSync(seqFile(s)))
    if (!missing.length) {
      return
    }
    const urls = assemblies.get(h)
    if (!urls) {
      throw new Error(`${ASSEMBLY_INDEX} lists no assembly of ${h}`)
    }
    const fai = new Map(
      (await myfetchtextWithRetry(urls.fai))
        .trim()
        .split('\n')
        .map(line => {
          const [name, ...numbers] = line.split('\t')
          return [name!, numbers.map(Number)]
        }),
    )
    const bgzf = new BgzfFilehandle({
      filehandle: new RemoteFile(urls.fasta, { fetch: fetchRetrying }),
      gziFilehandle: new RemoteFile(urls.gzi, { fetch: fetchRetrying }),
    })
    for (const s of missing) {
      const [length, offset, lineBases, lineWidth] =
        fai.get(`${h}#${s.contig}`) ?? []
      if (!length || offset === undefined || !lineBases || !lineWidth) {
        throw new Error(`${urls.fai} has no ${h}#${s.contig}`)
      }
      if (s.end > length) {
        throw new Error(`${h}#${s.contig} is ${length} bp, short of ${s.end}`)
      }
      const at = (p: number) =>
        offset + Math.floor(p / lineBases) * lineWidth + (p % lineBases)
      const bytes = await bgzf.read(at(s.end) - at(s.start), at(s.start))
      const bases = new TextDecoder().decode(bytes).replaceAll('\n', '')
      if (bases.length !== s.end - s.start) {
        throw new Error(
          `${urls.fasta} gave ${bases.length} bases of ${s.contig}:${s.start}-${s.end}`,
        )
      }
      writeAtomically(
        seqFile(s),
        `>${s.contig}:${s.start}-${s.end}\n${bases}\n`,
      )
    }
  })

  // The homology guard: every stretch's non-N bases align to GRCh38 around
  // the window, or the stretch rule took in sequence from elsewhere
  const bases = new Map(
    stretches.map(s => [
      s,
      fs.readFileSync(seqFile(s), 'utf8').split('\n')[1]!,
    ]),
  )
  const subjects = new Map(
    stretches.map(s => {
      const b = bases.get(s)!
      return [s, { length: b.length, nRuns: nRuns(b), at: s.start }] as const
    }),
  )
  const locus = path.join(work, 'GRCh38_locus.fa')
  writeAtomically(
    locus,
    await samtoolsFaidx(
      fasta,
      `chr1:${LOCUS.start + 1}-${LOCUS.end}`,
      'GRCh38_locus',
    ),
  )
  const aligned = new Map<Stretch, [number, number][]>()
  await mapWithConcurrency(stretches, READERS, async s => {
    const { stdout } = await exec(
      'blastn',
      ['-query', seqFile(s), '-subject', locus, ...HOMOLOGY_ARGS],
      { maxBuffer: 1 << 28 },
    )
    aligned.set(
      s,
      stdout
        .trim()
        .split('\n')
        .filter(Boolean)
        .map(l => l.split('\t').map(Number))
        .filter(([, , length]) => length! >= HOMOLOGY_MIN_LENGTH)
        .map(([a, b]) => [a! - 1, b!]),
    )
  })
  const unaligned = stretches
    .map(s => ({
      s,
      n: unalignedBases(subjects.get(s)!, aligned.get(s)!),
    }))
    .toSorted((a, b) => b.n - a.n)
  console.error(
    `homology guard (blastn ${HOMOLOGY_ARGS.join(' ')}, alignments >= ${HOMOLOGY_MIN_LENGTH} bp, to GRCh38 chr1:${LOCUS.start}-${LOCUS.end}): most non-N bases unaligned in one stretch ${unaligned[0]!.n} (${nameOf(unaligned[0]!.s)}), limit ${UNALIGNED_LIMIT}`,
  )
  const strays = unaligned.filter(u => u.n > UNALIGNED_LIMIT)
  if (strays.length) {
    console.error(
      `HOMOLOGY GUARD FAILED: ${strays.map(u => `${nameOf(u.s)}:${u.s.start}-${u.s.end} ${u.n} bp`).join(', ')}`,
    )
    process.exit(1)
  }

  // Copies over each whole stretch: shown (cut or whole), withheld, near
  type Placed<T> = T & { contig: string; at: number }
  const shown = new Map<Stretch, Placed<Copy & { flag: CopyFlag }>[]>()
  const misses = new Map<Stretch, string[]>()
  await mapWithConcurrency(stretches, READERS, async s => {
    const { copies, near } = await blastn(seqFile(s), query)
    const judged = judgeCopies(copies, subjects.get(s)!)
    shown.set(
      s,
      judged.shown.map(c => ({ ...c, contig: s.contig, at: s.start })),
    )
    misses.set(s, [
      ...near.map(c =>
        [
          s.haplotype,
          s.contig,
          s.start + c.start - 1,
          s.start + c.end,
          c.q,
          c.strand,
          c.cov,
          c.ident,
          'near miss',
          c.cov < COV
            ? `coverage ${c.cov} under ${COV}`
            : `identity ${c.ident} under ${IDENT}`,
        ].join('\t'),
      ),
      ...judged.withheld.map(({ copy: c, reason }) =>
        [
          s.haplotype,
          s.contig,
          s.start + c.start - 1,
          s.start + c.end,
          c.family,
          c.strand,
          c.cov,
          c.ident,
          'withheld',
          reason,
        ].join('\t'),
      ),
    ])
  })
  if (![...shown.values()].some(cs => cs.length)) {
    throw new Error('no copy on any stretch; refusing an empty answer')
  }
  const byHap = Map.groupBy(stretches, s => s.haplotype)
  const severalContigs = new Set(
    [...byHap].filter(([, ss]) => ss.length > 1).map(([h]) => h),
  )
  // the copies of each one-contig haplotype; a haplotype on several contigs
  // has no total
  const ours = new Map<string, Copy[]>()
  for (const [h, ss] of byHap) {
    if (!severalContigs.has(h)) {
      ours.set(h, shown.get(ss[0]!)!)
    }
  }
  const drop = process.env.AMY1_DROP_AMY2B
  if (drop) {
    const copies = ours.get(drop) ?? []
    const i = copies.findIndex(c => c.family === 'AMY2B')
    if (i < 0) {
      throw new Error(`AMY1_DROP_AMY2B: ${drop} has no AMY2B copy to drop`)
    }
    console.error(
      `planted break: dropping ${drop}'s AMY2B copy before comparing`,
    )
    ours.set(drop, copies.toSpliced(i, 1))
  }

  // BEDs, from the copies as shown, and the stretches; each contig apart
  const bedRows = (h: string) =>
    (byHap.get(h) ?? [])
      .flatMap(s => shown.get(s)!)
      .map(c => ({
        contig: c.contig,
        start: c.at + c.start - 1,
        end: c.at + c.end,
        family: c.family,
        strand: c.strand,
        flag: c.flag,
      }))
      .toSorted(
        (a, b) =>
          (a.contig < b.contig ? -1 : a.contig > b.contig ? 1 : 0) ||
          a.start - b.start ||
          a.end - b.end,
      )
  fs.rmSync(path.join(work, 'beds'), { recursive: true, force: true })
  for (const h of haplotypes) {
    writeAtomically(
      path.join(work, 'beds', `${h.replace('#', '.')}.amy1.bed`),
      bedRows(h)
        .map(
          r =>
            `${r.contig}\t${r.start}\t${r.end}\t${r.family}\t0\t${r.strand}\t${r.flag}\n`,
        )
        .join(''),
    )
  }
  writeAtomically(
    path.join(work, 'stretches.tsv'),
    [
      'haplotype\tcontig\tstart\tend\tpieces_kept\tN_runs\thaplotype_contigs',
      ...stretches.map(s =>
        [
          s.haplotype,
          s.contig,
          s.start,
          s.end,
          s.pieces.map(p => `${p.keptStart}-${p.keptEnd}`).join(','),
          subjects
            .get(s)!
            .nRuns.map(([a, b]) => `${s.start + a}-${s.start + b}`)
            .join(','),
          byHap.get(s.haplotype)!.length,
        ].join('\t'),
      ),
    ].join('\n') + '\n',
  )
  writeAtomically(
    path.join(work, 'near-misses.tsv'),
    [
      'haplotype\tcontig\tstart\tend\tbody\tstrand\tcoverage\tidentity\tkind\treason',
      ...stretches.flatMap(s => misses.get(s)!),
    ].join('\n') + '\n',
  )
  const snapshot =
    [
      SNAPSHOT_HEADER.join('\t'),
      ...haplotypes
        .toSorted()
        .flatMap(h => [
          ...(byHap.get(h) ?? []).map(s =>
            [h, 'stretch', s.contig, s.start, s.end, '.', '.', '.'].join('\t'),
          ),
          ...bedRows(h).map(r =>
            [
              h,
              'copy',
              r.contig,
              r.start,
              r.end,
              r.family,
              r.strand,
              r.flag,
            ].join('\t'),
          ),
        ]),
    ].join('\n') + '\n'
  writeAtomically(path.join(work, 'snapshot.tsv'), snapshot)

  // Against Table S3
  const counts = new Map(
    [...ours].map(
      ([h, cs]) => [h, familyCounts(cs)] as [string, Record<Family, number>],
    ),
  )
  const paper = parseS3(
    fs.readFileSync(path.join(CONFIG, 'bolognini2024-table-s3.tsv'), 'utf8'),
  )
  const rows = compareS3(paper, counts, severalContigs)
  writeAtomically(
    path.join(work, 'vs-bolognini.tsv'),
    [COMPARISON_HEADER.join('\t'), ...rows.map(comparisonLine)].join('\n') +
      '\n',
  )
  const compared = rows.filter(r => r.group === 'compared')
  const reassembled = rows.filter(r => r.group.startsWith('assembly'))
  const several = rows.filter(r => r.group === SEVERAL_CONTIGS)
  const allShown = [...shown.values()].flat()
  console.error(
    `copies ${allShown.length} (${allShown.filter(c => c.flag === 'cut').length} cut) over ${stretches.length} stretches of ${byHap.size} haplotypes (${[...subjects.values()].filter(g => g.nRuns.length).length} stretches with N runs); several contigs, no total: ${[...severalContigs].toSorted().join(' ')}; withheld ${[...misses.values()].flat().filter(l => l.includes('\twithheld\t')).length}; vs S3: compared ${compared.length}, match ${compared.filter(r => r.match).length}; several contigs ${several.length}; reassembled ${reassembled.length}, match ${reassembled.filter(r => r.match).length}; absent ${rows.filter(r => r.pairing === 'absent from walk file').length}; swapped rows ${rows.filter(r => r.pairing === 'swapped').length}`,
  )
  let red = false
  const differ = againstExpectation(
    rows,
    fs.readFileSync(path.join(CONFIG, 'expected.tsv'), 'utf8'),
  )
  if (differ.length) {
    console.error(
      `THE S3 COMPARISON DIFFERS FROM ${path.join(CONFIG, 'expected.tsv')}:\n${differ.join('\n')}`,
    )
    red = true
  } else {
    console.error('the S3 comparison equals its committed expectation')
  }
  const committed = path.join(CONFIG, 'snapshot.tsv')
  const snapDiffer = linesDiffer(
    snapshot,
    fs.existsSync(committed) ? fs.readFileSync(committed, 'utf8') : '',
  )
  if (snapDiffer.length) {
    console.error(
      `THE STRETCHES AND COPIES DIFFER FROM ${path.join(CONFIG, 'snapshot.tsv')} (${snapDiffer.length} lines; ${path.join(work, 'snapshot.tsv')} is this run's):\n${snapDiffer.slice(0, 60).join('\n')}`,
    )
    red = true
  } else {
    console.error('the stretches and copies equal the committed snapshot')
  }
  if (red) {
    process.exit(1)
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main()
}
