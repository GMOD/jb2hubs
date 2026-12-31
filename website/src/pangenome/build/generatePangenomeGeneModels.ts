// Print one BED12 gene model per gene from an HPRC CAT GFF3, or with
// `--liftoff` from JHU's Liftoff GFF3 of HG002, unsorted, for
// `pangenome-config/buildHprcGenes.sh` to sort, bgzip and index, and a summary
// of what it dropped to stderr. The rules are
// `src/pangenome/build/pangenomeGeneModels.ts`. With a walk file it cuts the graph
// over each stacked CAT gene's GRCh38 span to find where the haplotype's walk
// crosses it, and with `generatePangenomeLocusGenes.ts`'s output it adds the
// haplotype's genes GRCh38's primary assembly lacks. With a work dir for bases
// it reads the haplotype's assembly at the genes of
// `src/pangenome/build/pangenomeGeneNames.ts` and names them by its rules.
//   node src/pangenome/build/generatePangenomeGeneModels.ts <cat.gff3.gz> <gencode.v48.gff3.gz>
//     [--walks <GRCh38.walks.gz> --haplotype HG00097#1]
//     [--locus-genes <locus-genes.jsonl> --haplotype HG00097#1]
//     [--bases <work dir> --haplotype HG00097#1]
//   node src/pangenome/build/generatePangenomeGeneModels.ts --liftoff <hg002.v1.1.loff.pat.gff.gz>
//     [--locus-genes <locus-genes.jsonl> --haplotype HG002#1]
//     [--bases <work dir> --haplotype HG002#1]
//   node src/pangenome/build/generatePangenomeGeneModels.ts --published <HG00097.1.genes.bed.gz>
//     [--walks <GRCh38.walks.gz> --haplotype HG00097#1]
//     [--locus-genes <locus-genes.jsonl> --haplotype HG00097#1]
//     [--bases <work dir> --haplotype HG00097#1]
//   node src/pangenome/build/generatePangenomeGeneModels.ts --reference <gencode.v48.gff3.gz>
// `--published` starts from a file this program wrote, in place of the
// annotation it reduced: the locus genes and the names are given again over it.
// The genes that `generatePangenomeMissedGenes.ts` added are left out, for that
// to find again.
import fs from 'fs'
import path from 'path'
import readline from 'readline'
import { parseArgs } from 'util'
import zlib from 'zlib'

import {
  RegionTooLargeError,
  panSNContig,
  panSNHaplotype,
  walksKept,
} from '@gmod/gfa-tabix'
import { checked } from 'hubtools/guards'

import { assemblyBasesReader } from './pangenomeAssemblyBases.ts'
import {
  MAX_GENE_SPAN,
  bed12,
  bed12Model,
  catGeneModelReader,
  gencodeGeneModelReader,
  liftoffGeneModelReader,
  placedHere,
  referenceReader,
} from './pangenomeGeneModels.ts'
import {
  geneName,
  namedBySequence,
  spansToPlace,
  withHaplotypeNames,
} from './pangenomeGeneNames.ts'
import { isLocusModelRow, mergeLocusModels } from './pangenomeLocusGenes.ts'
import { walksAt } from './pangenomeWalksAt.ts'

import type { GeneModel, Placement, Placements } from './pangenomeGeneModels.ts'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    liftoff: { type: 'string' },
    published: { type: 'string' },
    reference: { type: 'string' },
    walks: { type: 'string' },
    'locus-genes': { type: 'string' },
    bases: { type: 'string' },
    haplotype: { type: 'string' },
  },
})
const [input, gencode] = positionals
const { liftoff, published } = values
const gencodeOnly = values.reference
const locusGenes = values['locus-genes']
if (
  (gencodeOnly
    ? positionals.length ||
      liftoff ||
      published ||
      values.walks ||
      locusGenes ||
      values.bases
    : (liftoff ?? published)
      ? positionals.length || (liftoff && (values.walks || published))
      : !input || !gencode || positionals.length > 2) ||
  (!values.walks && !locusGenes && !values.bases) !== !values.haplotype
) {
  throw new Error(
    'usage: node src/pangenome/build/generatePangenomeGeneModels.ts <cat.gff3.gz> <gencode.v48.gff3.gz> [--walks <walks.gz>] [--locus-genes <locus-genes.jsonl>] [--bases <work dir>] [--haplotype <sample#hap>]\n' +
      '       node src/pangenome/build/generatePangenomeGeneModels.ts --liftoff <loff.gff.gz> [--locus-genes <locus-genes.jsonl>] [--bases <work dir>] [--haplotype <sample#hap>]\n' +
      '       node src/pangenome/build/generatePangenomeGeneModels.ts --published <genes.bed.gz> [--walks <walks.gz>] [--locus-genes <locus-genes.jsonl>] [--bases <work dir>] [--haplotype <sample#hap>]\n' +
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
  spans: Map<string, Placement>,
) {
  const walks = walksAt(walksFile)
  if (!(await walks.getHeader()).haplotypes.includes(haplotype)) {
    return undefined
  }
  const placements: Placements = new Map()
  for (const [source, r] of spans) {
    const refName = await walks.getSequenceName('GRCh38', r.refName)
    if (!refName) {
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
          new Map(
            sources.flatMap(source => {
              const r = reference.transcripts.get(source)
              return r ? [[source, r] as const] : []
            }),
          ),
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

async function publishedModels(bed: string) {
  const models: GeneModel[] = []
  for await (const line of gunzipLines(bed)) {
    models.push(bed12Model(line))
  }
  if (!models.length) {
    throw new Error(`${bed} holds no gene models`)
  }
  const annotated = models.filter(m => !m.missed)
  return {
    models: annotated,
    summary: `read as published, without ${models.length - annotated.length} that the annotation missed`,
  }
}

const source = gencodeOnly ?? liftoff ?? published ?? input!
const annotated: { models: GeneModel[]; summary: string } = gencodeOnly
  ? await gencodeModels(gencodeOnly)
  : liftoff
    ? await liftoffModels(liftoff)
    : published
      ? await publishedModels(published)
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
// The models with the names their own sequence gives, and what changed
async function renamed(models: GeneModel[], haplotype: string, dir: string) {
  const read = models.filter(namedBySequence)
  const texts = await assemblyBasesReader(dir)(haplotype, read)
  const bases = new Map(
    read.map((m, i) => [m, texts[i]!.split('\n').slice(1).join('')]),
  )
  const spans = spansToPlace(models)
  const placements =
    values.walks && spans.size
      ? await place(values.walks, haplotype, spans)
      : undefined
  const named = withHaplotypeNames(
    models.map(m => {
      const placed = [...spans.keys()].filter(gene =>
        placedHere(m, gene, placements),
      )
      return { ...m, name: geneName(m, bases.get(m), placed) }
    }),
  )
  const changes = models.flatMap((m, i) => {
    const { name } = named[i]!
    return name === m.name ? [] : [`${m.name} is ${name}`]
  })
  return { named, changes }
}

const merged = mergeLocusModels(annotated.models, locusModels)
const { named: models, changes } =
  values.bases && values.haplotype
    ? await renamed(merged, values.haplotype, values.bases)
    : { named: merged, changes: [] }
for (const t of models) {
  process.stdout.write(`${bed12(t)}\n`)
}
process.stderr.write(
  `  ${path.basename(source)}: ${models.length} genes; ${annotated.summary}` +
    (locusGenes
      ? `; ${annotated.models.length} before ${locusModels.length} locus genes were merged`
      : '') +
    (changes.length ? `; by sequence ${changes.join(', ')}` : '') +
    '\n',
)
