// Print one BED12 gene model per gene from an HPRC CAT GFF3, or with
// `--liftoff` from JHU's Liftoff GFF3 of HG002, unsorted, for
// `pangenome-config/buildHprcGenes.sh` to sort, bgzip and index, and a summary
// of what it dropped to stderr. The rules are
// `src/pangenome/build/pangenomeGeneModels.ts`. With a walk file it cuts the graph
// over each stacked CAT gene's GRCh38 span to find where the haplotype's walk
// crosses it, and with `generatePangenomeLocusGenes.ts`'s output it adds the
// haplotype's genes GRCh38's primary assembly lacks.
//   node src/pangenome/build/generatePangenomeGeneModels.ts <cat.gff3.gz> <gencode.v48.gff3.gz>
//     [--walks <GRCh38.walks.gz> --haplotype HG00097#1]
//     [--locus-genes <locus-genes.jsonl> --haplotype HG00097#1]
//   node src/pangenome/build/generatePangenomeGeneModels.ts --liftoff <hg002.v1.1.loff.pat.gff.gz>
//     [--locus-genes <locus-genes.jsonl> --haplotype HG002#1]
//   node src/pangenome/build/generatePangenomeGeneModels.ts --reference <gencode.v48.gff3.gz>
import fs from 'fs'
import path from 'path'
import readline from 'readline'
import { parseArgs } from 'util'
import zlib from 'zlib'

import {
  RegionTooLargeError,
  WalkFile,
  panSNContig,
  panSNHaplotype,
  walksKept,
} from '@gmod/gfa-tabix'
import { checked } from 'hubtools/guards'

import {
  MAX_GENE_SPAN,
  bed12,
  catGeneModelReader,
  gencodeGeneModelReader,
  liftoffGeneModelReader,
  referenceReader,
} from './pangenomeGeneModels.ts'
import { isLocusModelRow, mergeLocusModels } from './pangenomeLocusGenes.ts'

import type { GeneModel, Placements, Reference } from './pangenomeGeneModels.ts'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    liftoff: { type: 'string' },
    reference: { type: 'string' },
    walks: { type: 'string' },
    'locus-genes': { type: 'string' },
    haplotype: { type: 'string' },
  },
})
const [input, gencode] = positionals
const { liftoff } = values
const gencodeOnly = values.reference
const locusGenes = values['locus-genes']
if (
  (gencodeOnly
    ? positionals.length || liftoff || values.walks || locusGenes
    : liftoff
      ? positionals.length || values.walks
      : !input || !gencode || positionals.length > 2) ||
  (!values.walks && !locusGenes) !== !values.haplotype
) {
  throw new Error(
    'usage: node src/pangenome/build/generatePangenomeGeneModels.ts <cat.gff3.gz> <gencode.v48.gff3.gz> [--walks <walks.gz>] [--locus-genes <locus-genes.jsonl>] [--haplotype <sample#hap>]\n' +
      '       node src/pangenome/build/generatePangenomeGeneModels.ts --liftoff <loff.gff.gz> [--locus-genes <locus-genes.jsonl> --haplotype <sample#hap>]\n' +
      '       node src/pangenome/build/generatePangenomeGeneModels.ts --reference <gencode.v48.gff3.gz>',
  )
}

let tooLarge = 0

const gunzipLines = (file: string) =>
  readline.createInterface({
    input: fs.createReadStream(file).pipe(zlib.createGunzip()),
    crlfDelay: Infinity,
  })

async function place(
  walksFile: string,
  haplotype: string,
  sources: string[],
  reference: Reference,
) {
  const walks = new WalkFile({ walksPath: walksFile })
  if (!(await walks.getHeader()).haplotypes.includes(haplotype)) {
    return undefined
  }
  const placements: Placements = new Map()
  for (const source of sources) {
    const r = reference.get(source)
    const refName = r && (await walks.getSequenceName('GRCh38', r.refName))
    if (!r || !refName) {
      continue
    }
    try {
      const { fragments } = await walks.getCutForRange(
        refName,
        r.start,
        r.end,
        {
          keep: walksKept([haplotype], refName),
          context: 0,
          links: 'none',
          unabridged: 'all',
          // a placement reads no departures
          departureByteBudget: Infinity,
        },
      )
      placements.set(
        source,
        fragments
          .filter(f => panSNHaplotype(f.name) === haplotype)
          .map(f => ({
            refName: panSNContig(f.name),
            start: f.hapStart,
            end: f.hapEnd,
          })),
      )
    } catch (error) {
      if (!(error instanceof RegionTooLargeError)) {
        throw error
      }
      tooLarge++
    }
  }
  return placements
}

async function catModels(catGff: string, gencodeGff: string) {
  const reference = referenceReader()
  for await (const line of gunzipLines(gencodeGff)) {
    reference.add(line)
  }
  if (![...reference.transcripts.values()].some(t => t.canonical)) {
    throw new Error(`${gencodeGff} tags no transcript Ensembl_canonical`)
  }
  const reader = catGeneModelReader(reference.transcripts)
  for await (const line of gunzipLines(catGff)) {
    reader.add(line)
  }
  const sources = reader.stackedSources()
  const placements =
    values.walks && values.haplotype
      ? await place(
          values.walks,
          values.haplotype,
          sources,
          reference.transcripts,
        )
      : undefined
  const { models, unnamed, tooLong, stacked } = reader.finish(placements)
  return {
    models,
    summary:
      `dropped ${unnamed} unnamed, ${tooLong} over ${MAX_GENE_SPAN / 1e6} Mb, ${stacked} stacked on another gene` +
      (placements
        ? `; the graph placed ${placements.size} of ${sources.length} stacked sources` +
          (tooLarge ? `, ${tooLarge} too large to cut` : '')
        : values.walks
          ? `; the graph holds no walk of ${values.haplotype}`
          : ''),
  }
}

async function liftoffModels(liftoffGff: string) {
  const reader = liftoffGeneModelReader()
  for await (const line of gunzipLines(liftoffGff)) {
    reader.add(line)
  }
  const { models, unnamed, tooLong, clusters } = reader.finish()
  return {
    models,
    summary: `dropped ${unnamed} unnamed, ${tooLong} over ${MAX_GENE_SPAN / 1e6} Mb, ${clusters} gene clusters`,
  }
}

async function gencodeModels(gencodeGff: string) {
  const reader = gencodeGeneModelReader()
  for await (const line of gunzipLines(gencodeGff)) {
    reader.add(line)
  }
  const { models, unnamed, tooLong, stacked, canonical } = reader.finish()
  if (!canonical) {
    throw new Error(`${gencodeGff} tags no transcript Ensembl_canonical`)
  }
  return {
    models,
    summary: `dropped ${unnamed} unnamed, ${tooLong} over ${MAX_GENE_SPAN / 1e6} Mb, ${stacked} stacked on another gene`,
  }
}

const source = gencodeOnly ?? liftoff ?? input!
const annotated: { models: GeneModel[]; summary: string } = gencodeOnly
  ? await gencodeModels(gencodeOnly)
  : liftoff
    ? await liftoffModels(liftoff)
    : await catModels(input!, gencode!)
const locusModels = locusGenes
  ? fs
      .readFileSync(locusGenes, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map(line => checked(JSON.parse(line), isLocusModelRow, locusGenes))
      .filter(row => row.haplotype === values.haplotype)
      .map(row => row.model)
  : []
const models = mergeLocusModels(annotated.models, locusModels)
for (const t of models) {
  process.stdout.write(`${bed12(t)}\n`)
}
process.stderr.write(
  `  ${path.basename(source)}: ${models.length} genes; ${annotated.summary}` +
    (locusGenes
      ? `; added ${locusModels.length} locus genes in place of ${annotated.models.length + locusModels.length - models.length} ${liftoff ? 'Liftoff' : 'CAT'} models`
      : '') +
    '\n',
)
