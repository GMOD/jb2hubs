// Print the gene models of `src/pangenome/build/pangenomeLocusGenes.ts` for every
// haplotype in the graph, one JSON line per model, sorted, for
// `pangenome-config/buildHprcGenes.sh` to hand the converter. It cuts the walk
// file over each locus's GRCh38 window, range-reads each haplotype's stretch
// of the walk from HPRC's bgzipped assembly, splices GENCODE's alt-contig
// transcripts onto it with minimap2, and writes a line per locus to stderr and
// <work dir>/summary.txt, beside the fetched bases.
//   node src/pangenome/build/generatePangenomeLocusGenes.ts <GRCh38.walks.gz, or its url>
//     <gencode.v48.chr_patch_hapl_scaff.annotation.gff3.gz> <work dir>
import { execFile } from 'child_process'
import fs from 'fs'
import path from 'path'
import readline from 'readline'
import { promisify } from 'util'
import zlib from 'zlib'

import { panSNContig, panSNHaplotype } from '@gmod/gfa-tabix'
import { mapWithConcurrency, myfetchtextWithRetry } from 'hubtools'

import {
  assemblyBasesReader,
  writeAtomically,
} from './pangenomeAssemblyBases.ts'
import {
  GENE_LOCI,
  altTranscriptReader,
  nameHits,
  spliced,
  windowHit,
} from './pangenomeLocusGenes.ts'
import { walksAt } from './pangenomeWalksAt.ts'

import type { Stretch } from './pangenomeAssemblyBases.ts'
import type { LocusModel } from './pangenomeLocusGenes.ts'

function threeArgs(args: string[]): [string, string, string] {
  const [first, second, third] = args
  if (args.length !== 3 || !first || !second || !third) {
    throw new Error(
      'usage: node src/pangenome/build/generatePangenomeLocusGenes.ts <walks.gz> <gencode.chr_patch_hapl_scaff.gff3.gz> <work dir>',
    )
  }
  return [first, second, third]
}

const [walksFile, altGff, work] = threeArgs(process.argv.slice(2))

const EFETCH =
  'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=nuccore&rettype=fasta'
const GRCH38_REPORT =
  'https://ftp.ncbi.nlm.nih.gov/genomes/all/GCA/000/001/405/GCA_000001405.15_GRCh38/GCA_000001405.15_GRCh38_assembly_report.txt'
const READERS = 12

const exec = promisify(execFile)
const fastaBases = (text: string) => text.split('\n').slice(1).join('')

const candidates = new Map(
  GENE_LOCI.flatMap(locus =>
    Object.entries(locus.genes).flatMap(([gene, ids]) =>
      ids.map(id => [id, { gene, locus: locus.id }] as const),
    ),
  ),
)
const reader = altTranscriptReader(new Set(candidates.keys()))
for await (const line of readline.createInterface({
  input: fs.createReadStream(altGff).pipe(zlib.createGunzip()),
  crlfDelay: Infinity,
})) {
  reader.add(line)
}

// GENCODE names an alt contig by its accession, which efetch takes, and a
// chromosome chr1..chrM, which it does not
const accessionOf = new Map(
  (await myfetchtextWithRetry(GRCH38_REPORT))
    .split('\n')
    .filter(line => line && !line.startsWith('#'))
    .map(line => {
      const f = line.trim().split('\t')
      return [f[9]!, f[4]!]
    }),
)

const cdsOf = new Map<string, [number, number]>()
const transcriptsOf = new Map(GENE_LOCI.map(locus => [locus.id, '']))
for (const [id, { locus }] of candidates) {
  const t = reader.transcripts.get(id)
  if (!t) {
    throw new Error(`${altGff} has no exons of ${id}`)
  }
  const start = Math.min(...t.exons.map(e => e[0]))
  const end = Math.max(...t.exons.map(e => e[1]))
  const file = path.join(work, 'alt', `${t.refName}_${start}_${end}.fa`)
  if (!fs.existsSync(file)) {
    writeAtomically(
      file,
      await myfetchtextWithRetry(
        `${EFETCH}&id=${accessionOf.get(t.refName) ?? t.refName}&seq_start=${start + 1}&seq_stop=${end}`,
      ),
    )
  }
  const bases = fastaBases(fs.readFileSync(file, 'utf8'))
  if (bases.length !== end - start) {
    throw new Error(`${file} holds ${bases.length} bases of ${end - start}`)
  }
  const s = spliced(t, (a, b) => bases.slice(a - start, b - start))
  cdsOf.set(id, s.cds)
  transcriptsOf.set(locus, `${transcriptsOf.get(locus)!}>${id}\n${s.bases}\n`)
}
const transcriptsFile = (locus: string) =>
  path.join(work, `transcripts.${locus}.fa`)
for (const [locus, fasta] of transcriptsOf) {
  writeAtomically(transcriptsFile(locus), fasta)
}

interface Window extends Stretch {
  locus: string
}

const walks = walksAt(walksFile)
const windows = new Map<string, Window[]>()
for (const locus of GENE_LOCI) {
  const refName = await walks.getSequenceName('GRCh38', locus.window.refName)
  if (!refName) {
    throw new Error(`${walksFile} has no ${locus.window.refName}`)
  }
  const { start, end } = locus.window
  const { fragments } = await walks.getCutForRange(refName, start, end, {
    context: 0,
    links: 'none',
    unabridged: 'all',
    // MHC class II's abridged walks run to 11 M steps in full
    stepBudget: Infinity,
    byteBudget: Infinity,
    departureByteBudget: Infinity,
  })
  for (const f of fragments) {
    const haplotype = panSNHaplotype(f.name)
    if (haplotype && !haplotype.endsWith('#0')) {
      windows.set(haplotype, [
        ...(windows.get(haplotype) ?? []),
        {
          locus: locus.id,
          refName: panSNContig(f.name),
          start: f.hapStart,
          end: f.hapEnd,
        },
      ])
    }
  }
}

const readBases = assemblyBasesReader(path.join(work, 'windows'))

const found: { haplotype: string; model: LocusModel }[] = []
const identities = new Map<string, number[]>()
await mapWithConcurrency([...windows], READERS, async ([haplotype, ws]) => {
  for (const { id: locus, maxIntron } of GENE_LOCI) {
    const here = ws.filter(w => w.locus === locus)
    if (here.length) {
      const targets = path.join(
        work,
        'windows',
        haplotype.replace('#', '.'),
        `targets.${locus}.fa`,
      )
      writeAtomically(targets, (await readBases(haplotype, here)).join(''))
      const { stdout } = await exec(
        'minimap2',
        [
          '-c',
          '-x',
          'splice:hq',
          '-uf',
          '-N',
          '50',
          '-p',
          '0.5',
          ...(maxIntron ? ['-G', `${maxIntron}`] : []),
          targets,
          transcriptsFile(locus),
        ],
        { maxBuffer: 1 << 28 },
      )
      const hits = stdout
        .split('\n')
        .filter(Boolean)
        .map(line => {
          const [qname] = line.split('\t')
          return windowHit(
            line,
            candidates.get(qname!)!.gene,
            cdsOf.get(qname!)!,
          )
        })
      for (const h of nameHits(hits)) {
        found.push({ haplotype, model: { ...h.model, locus } })
        identities.set(locus, [...(identities.get(locus) ?? []), h.identity])
      }
    }
  }
})

found.sort(
  (a, b) =>
    (a.haplotype < b.haplotype ? -1 : a.haplotype > b.haplotype ? 1 : 0) ||
    (a.model.refName < b.model.refName
      ? -1
      : a.model.refName > b.model.refName
        ? 1
        : 0) ||
    a.model.start - b.model.start,
)
const summary = GENE_LOCI.map(locus => {
  const ids = (identities.get(locus.id) ?? []).toSorted((a, b) => a - b)
  const haplotypes = new Set(
    found.filter(f => f.model.locus === locus.id).map(f => f.haplotype),
  )
  if (!ids.length) {
    throw new Error(
      `no haplotype of ${windows.size} has a ${locus.id} model; refusing an empty supplement`,
    )
  }
  const { refName, start, end } = locus.window
  const counts = new Map<string, number>()
  for (const f of found) {
    if (f.model.locus === locus.id) {
      counts.set(f.model.name, (counts.get(f.model.name) ?? 0) + 1)
    }
  }
  const genes = Object.entries(locus.genes)
    .map(
      ([gene, transcriptIds]) =>
        `${gene} x${counts.get(gene) ?? 0} (${transcriptIds.map(id => `${id} on ${reader.transcripts.get(id)!.refName}`).join(', ')})`,
    )
    .join(', ')
  return `  ${genes}, in the walk across ${refName}:${start + 1}-${end}: ${ids.length} models in ${haplotypes.size} of ${windows.size} haplotypes, median identity ${(ids[Math.floor(ids.length / 2)]! * 100).toFixed(2)}%`
}).join('\n')
for (const row of found) {
  process.stdout.write(`${JSON.stringify(row)}\n`)
}
writeAtomically(path.join(work, 'summary.txt'), `${summary}\n`)
console.error(summary)
