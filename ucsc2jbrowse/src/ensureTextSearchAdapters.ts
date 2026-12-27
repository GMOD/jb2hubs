import fs from 'fs'
import path from 'path'

import {
  isRecord,
  recordedTextIndexStamp,
  textIndexStamp,
  trixAdapter,
  trixIndexOf,
} from 'hubtools'

import { GFF_DIR } from './addNcbiRefSeqGffTrack.ts'
import { gzLines } from './utils/gzLines.ts'

import type { FinalizeContext, FinalizeStep } from './utils/finalizeStep.ts'

//
// The assembly's trix text index covers its ncbiRefSeq gene track and its NCBI
// RefSeq GFF track, whichever it has, and the gene sets of GENE_SETS where it
// has neither. The ids of one Ensembl track are in it beside them. `jbrowse text-index` builds it after the config is written
// (textIndex.sh, over what `textIndexPlan` reports), because it reads the
// indexing policy off the GFF track's textSearching slot; this step only wires
// the adapter up.
//
// The index is named after the config's assembly, which for a GenArk-backed
// alias is the accession rather than the db: that is what the CLI names it,
// and looking for `trix/<db>.ix` instead is why rn8 was re-indexed on every
// run and never got its adapter from this step.
//
// genark2jbrowse/src/buildConfig.ts builds the same node through hubtools'
// trixAdapter.
//

// What `jbrowse text-index` indexes the ncbiRefSeq gene track by, which
// carries no policy of its own; textIndex.sh passes it as --attributes.
export const UCSC_TEXT_INDEX_ATTRIBUTES = ['Name', 'ID', 'gene_synonym']

const NCBI_TRACKS = ['ncbiRefSeq', 'ncbiRefSeqGff']

// The gene sets an assembly without NCBI's annotation is searched by, best
// first. refGene is curated RefSeq alone: all of mm9's genes, one of bisBis1's.
// xenoRefGene is other species' RefSeq aligned here.
const GENE_SETS = [
  'refGene',
  'ensGene',
  'ncbiGene',
  'flyBaseGene',
  'xenoRefGene',
]

// More symbols than any partial refGene here has (xenTro2's 8,646) and fewer
// than any whole one (bosTau3's 13,448)
const WHOLE_GENOME_SYMBOLS = 10_000

// Whether a gene set names a genome's worth of genes. UCSC's name2 is the symbol
// in refGene, and genePredToGff names a gene without one `<transcript>-gene`; an
// Ensembl or FlyBase gene has a symbol where its Name is not its id.
async function namesWholeGenome(file: string, geneSet: string) {
  const symbols = new Set<string>()
  for await (const line of gzLines(file)) {
    // before the split, which nine rows in ten need no more of
    if (line.includes('\tgene\t')) {
      const attributes = line.split('\t')[8] ?? ''
      const name = /(?:^|;)Name=([^;]*)/.exec(attributes)?.[1]
      const id = /(?:^|;)gene_id=([^;]*)/.exec(attributes)?.[1]
      if (
        name &&
        (geneSet === 'refGene' ? !name.endsWith('-gene') : name !== id)
      ) {
        symbols.add(name)
      }
      if (symbols.size >= WHOLE_GENOME_SYMBOLS) {
        return true
      }
    }
  }
  return false
}

// This assembly's GFF3 track of a gene set. A GenArk-backed db has bigBeds of
// the same names, which `jbrowse text-index` does not read.
function trackOf({ assemblyName, config }: FinalizeContext, name: string) {
  return config.tracks.find(
    t =>
      t.trackId === `${assemblyName}-${name}` &&
      t.adapter.type === 'Gff3TabixAdapter',
  )
}

// The file a track's records are read from, at its source: the built dir's copy
// of the NCBI GFF is a link whose mtime is the download's, but an older copy
// made by `jbrowse add-track` carries the copy time instead.
function sourceFile(ctx: FinalizeContext, name: string) {
  const location = trackOf(ctx, name)?.adapter.gffGzLocation
  return name === 'ncbiRefSeqGff' || !isRecord(location)
    ? path.join(GFF_DIR, `${ctx.assemblyName}.gff.gz`)
    : path.join(ctx.dir, String(location.uri))
}

// One track with no file would fail the index of its whole assembly
function hasFile(ctx: FinalizeContext, name: string) {
  return !!trackOf(ctx, name) && fs.existsSync(sourceFile(ctx, name))
}

// The gene sets to index, best first up to one that names a whole genome's
// genes. Each one more than that is another hit for the same gene, and a search
// with one hit goes straight there.
async function fallbackGeneSets(ctx: FinalizeContext) {
  const available = GENE_SETS.filter(name => hasFile(ctx, name))
  const chosen: string[] = []
  for (const name of available) {
    chosen.push(name)
    if (
      name !== available.at(-1) &&
      (await namesWholeGenome(sourceFile(ctx, name), name))
    ) {
      break
    }
  }
  return chosen
}

// The steps here and the plan ask the same of one build, and answering reads a
// gene set through
const chosenGeneSets = new WeakMap<FinalizeContext, Promise<string[]>>()

// The tracks that genes are searched by name on
async function symbolTracks(ctx: FinalizeContext) {
  const ncbi = NCBI_TRACKS.filter(name => trackOf(ctx, name))
  if (ncbi.length > 0) {
    return ncbi
  }
  const chosen = chosenGeneSets.get(ctx) ?? fallbackGeneSets(ctx)
  chosenGeneSets.set(ctx, chosen)
  return chosen
}

/**
 * Whether refGene is a few curated genes beside a gene set that has the
 * genome's: 1 gene in bisBis1, and 43 of the 68 genomes without NCBI's
 * annotation that have a refGene.
 */
export async function refGeneIsPartial(ctx: FinalizeContext) {
  const [first, ...others] = await symbolTracks(ctx)
  return first === 'refGene' && others.length > 0
}

// The Ensembl annotation an assembly is searched by id on, the newer first: hg19
// has GENCODE V50 mapped to it, and Ensembl 75 as ensGene
const ENSEMBL_TRACKS = ['gencodeComp', 'ensGene']

// Ensembl's id for a yeast gene is the locus tag NCBI's annotation is found by
const ENSEMBL_IDS_ARE_LOCUS_TAGS = new Set(['sacCer3'])

// The id alone, as an Ensembl gene's symbol would be a second hit beside
// RefSeq's. GENCODE gives an ID to every part of a transcript as well.
const ENSEMBL_ID_SEARCH = {
  indexingAttributes: ['ID'],
  indexingFeatureTypesToExclude: [
    'CDS',
    'exon',
    'start_codon',
    'stop_codon',
    'five_prime_UTR',
    'three_prime_UTR',
    'stop_codon_redefined_as_selenocysteine',
  ],
}

async function ensemblIdTrack(ctx: FinalizeContext) {
  const name = ENSEMBL_TRACKS.find(n => hasFile(ctx, n))
  return name &&
    !ENSEMBL_IDS_ARE_LOCUS_TAGS.has(ctx.assemblyName) &&
    !(await symbolTracks(ctx)).includes(name)
    ? name
    : undefined
}

// Runs once the GENCODE tracks are in. `jbrowse text-index` reads the policy off
// the track.
export const indexEnsemblIds: FinalizeStep = {
  name: 'Ensembl id search',
  run: async ctx => {
    const name = await ensemblIdTrack(ctx)
    const track = name && trackOf(ctx, name)
    const counts: Record<string, number> = {}
    if (track) {
      track.textSearching = ENSEMBL_ID_SEARCH
      counts.tracks = 1
    }
    return counts
  },
}

async function textIndexTarget(ctx: FinalizeContext) {
  const { assemblyName, dir, config } = ctx
  const asm = config.assemblies[0]?.name ?? assemblyName
  const ixPath = path.join(dir, 'trix', `${asm}.ix`)
  const symbols = await symbolTracks(ctx)
  const ids = symbols.length > 0 ? await ensemblIdTrack(ctx) : undefined
  const names = ids ? [...symbols, ids] : symbols
  return {
    asm,
    ixPath,
    names,
    tracks: names.map(t => `${assemblyName}-${t}`),
    hasIndex: fs.existsSync(ixPath),
  }
}

// The index is stale when it is missing, older than a file it covers, or
// stamped under another policy or text-indexing-core.
export async function textIndexPlan(ctx: FinalizeContext, indexer: string) {
  const { asm, ixPath, names, tracks, hasIndex } = await textIndexTarget(ctx)
  const sources = names
    .map(name => sourceFile(ctx, name))
    .filter(f => fs.existsSync(f))
  const ixMtime = hasIndex ? fs.statSync(ixPath).mtimeMs : -1
  const stamp = textIndexStamp(
    indexer,
    ctx.config.tracks.filter(t => tracks.includes(t.trackId)),
    UCSC_TEXT_INDEX_ATTRIBUTES,
  )
  const needsIndex =
    tracks.length > 0 &&
    (!!process.env.REPROCESS ||
      !hasIndex ||
      sources.some(f => fs.statSync(f).mtimeMs > ixMtime) ||
      recordedTextIndexStamp(path.dirname(ixPath)) !== stamp)
  return { asm, tracks, needsIndex, stamp }
}

export const ensureTextSearchAdapters: FinalizeStep = {
  name: 'text search adapters',
  run: async ctx => {
    const counts: Record<string, number> = {}
    const { asm, hasIndex, tracks } = await textIndexTarget(ctx)
    const { config } = ctx

    if (hasIndex || tracks.length > 0) {
      const adapter = trixAdapter(asm)
      const existing = config.aggregateTextSearchAdapters ?? []
      const ours = (a: Record<string, unknown>) =>
        trixIndexOf(a) === trixIndexOf(adapter)
      if (existing.some(ours)) {
        config.aggregateTextSearchAdapters = existing.map(a =>
          ours(a) ? adapter : a,
        )
      } else {
        config.aggregateTextSearchAdapters = [...existing, adapter]
        counts.added = 1
      }
    }

    return counts
  },
}
