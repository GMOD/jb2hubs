// Amylase gene copies on every HPRC haplotype the walk file carries, by
// blastn of GRCh38's four gene bodies (AMY2B, AMY2A, AMY1A, AMYP1) over each
// contig's stretch at chr1:103,550,000-103,800,000 (`pangenomeAmy1Copies.ts`),
// held to Bolognini et al. 2024 Table S3. It checks the rule on GRCh38 first,
// reads each stretch by range from HPRC's bgzipped assembly, and writes
//   <work>/beds/<sample>.<hap>.amy1.bed  BED6, contig coordinates, sorted
//   <work>/stretches.tsv                 each contig's stretch, pieces, N runs
//   <work>/vs-bolognini.tsv              each S3 row against our counts
// and exits non-zero when the comparison differs from
// `pangenome-config/amy1/expected.tsv`. AMY1_DROP_AMY2B=<haplotype> drops
// that haplotype's first AMY2B copy before comparing, to show the check fail.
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
  BLASTN_ARGS,
  BODIES,
  COMPARISON_HEADER,
  FAMILIES,
  GRCH38_COUNTS,
  againstExpectation,
  callCopies,
  compareS3,
  comparisonLine,
  countsText,
  familyCounts,
  nRuns,
  parseS3,
  stretchesOf,
} from './pangenomeAmy1Copies.ts'
import {
  ASSEMBLY_INDEX,
  httpsOf,
  indexByHaplotype,
} from './pangenomeHprcIndex.ts'

import type { Copy, Family, Stretch } from './pangenomeAmy1Copies.ts'

const WALKS =
  'https://jbrowse.org/demos/hprc/hprc-v2.1-mc-grch38-f8.GRCh38.walks.gz'
const CONFIG = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../pangenome-config/amy1',
)
// enough that an own run at a piece's end comes back whole: at 0 a contained
// read trims HG00097#1's piece to 104,117,700, at 1 Mb it runs to the clip at
// 104,147,595
const CONTEXT = 1_000_000
const BATCH = 20
const READERS = 12

const exec = promisify(execFile)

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
  const self = await blastn(ref, query)
  const selfCounts = familyCounts(self.copies)
  console.error(
    `GRCh38 self-check: ${countsText(selfCounts)} (AMY1/AMY2A/AMYP1/AMY2B), expected ${countsText(GRCH38_COUNTS)}`,
  )
  for (const c of self.copies) {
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

  // Copies over each whole stretch
  const found = new Map<string, (Copy & { contig: string; at: number })[]>()
  const gaps = new Map<Stretch, [number, number][]>()
  await mapWithConcurrency(stretches, READERS, async s => {
    const file = seqFile(s)
    const bases = fs.readFileSync(file, 'utf8').split('\n')[1]!
    gaps.set(
      s,
      nRuns(bases).map(([a, b]) => [s.start + a, s.start + b]),
    )
    const { copies } = await blastn(file, query)
    found.set(
      `${s.haplotype}\t${s.contig}`,
      copies.map(c => ({ ...c, contig: s.contig, at: s.start })),
    )
  })
  if (![...found.values()].some(cs => cs.length)) {
    throw new Error('no copy on any stretch; refusing an empty answer')
  }
  const ours = new Map<string, Copy[]>()
  for (const s of stretches) {
    ours.set(s.haplotype, [
      ...(ours.get(s.haplotype) ?? []),
      ...found.get(`${s.haplotype}\t${s.contig}`)!,
    ])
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

  // BEDs, from the copies as called, and the stretches
  fs.rmSync(path.join(work, 'beds'), { recursive: true, force: true })
  for (const h of haplotypes) {
    const rows = stretches
      .filter(s => s.haplotype === h)
      .flatMap(s => found.get(`${h}\t${s.contig}`)!)
      .map(c => ({
        contig: c.contig,
        start: c.at + c.start - 1,
        end: c.at + c.end,
        family: c.family,
        strand: c.strand,
      }))
      .toSorted(
        (a, b) =>
          (a.contig < b.contig ? -1 : a.contig > b.contig ? 1 : 0) ||
          a.start - b.start ||
          a.end - b.end,
      )
    writeAtomically(
      path.join(work, 'beds', `${h.replace('#', '.')}.amy1.bed`),
      rows
        .map(
          r =>
            `${r.contig}\t${r.start}\t${r.end}\t${r.family}\t0\t${r.strand}\n`,
        )
        .join(''),
    )
  }
  writeAtomically(
    path.join(work, 'stretches.tsv'),
    [
      'haplotype\tcontig\tstart\tend\tpieces_kept\tN_runs',
      ...stretches.map(s =>
        [
          s.haplotype,
          s.contig,
          s.start,
          s.end,
          s.pieces.map(p => `${p.keptStart}-${p.keptEnd}`).join(','),
          gaps
            .get(s)!
            .map(([a, b]) => `${a}-${b}`)
            .join(','),
        ].join('\t'),
      ),
    ].join('\n') + '\n',
  )

  // Against Table S3
  const counts = new Map(
    [...ours].map(
      ([h, cs]) => [h, familyCounts(cs)] as [string, Record<Family, number>],
    ),
  )
  for (const h of haplotypes) {
    if (!counts.has(h)) {
      counts.set(h, familyCounts([]))
    }
  }
  const paper = parseS3(
    fs.readFileSync(path.join(CONFIG, 'bolognini2024-table-s3.tsv'), 'utf8'),
  )
  const rows = compareS3(paper, counts)
  writeAtomically(
    path.join(work, 'vs-bolognini.tsv'),
    [COMPARISON_HEADER.join('\t'), ...rows.map(comparisonLine)].join('\n') +
      '\n',
  )
  const compared = rows.filter(r => r.group === 'compared')
  const reassembled = rows.filter(r => r.group.startsWith('assembly'))
  const nGaps = [...gaps.values()].filter(g => g.length).length
  const total = [...ours.values()].reduce((a, cs) => a + cs.length, 0)
  console.error(
    `copies ${total} over ${stretches.length} stretches of ${ours.size} haplotypes (${nGaps} stretches with N runs); vs S3: compared ${compared.length}, match ${compared.filter(r => r.match).length}; reassembled ${reassembled.length}, match ${reassembled.filter(r => r.match).length}; absent ${rows.filter(r => r.pairing === 'absent from walk file').length}; swapped rows ${rows.filter(r => r.pairing === 'swapped').length}`,
  )
  const differ = againstExpectation(
    rows,
    fs.readFileSync(path.join(CONFIG, 'expected.tsv'), 'utf8'),
  )
  if (differ.length) {
    console.error(
      `THE COMPARISON DIFFERS FROM ${path.join(CONFIG, 'expected.tsv')}:\n${differ.join('\n')}`,
    )
    process.exit(1)
  }
  console.error('the comparison equals the committed expectation')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main()
}
