import fs from 'fs'
import path from 'path'

import {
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
// has neither. `jbrowse text-index` builds it after the config is written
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

// The gene sets to index, best first up to one that names a whole genome's
// genes. Each one more than that is another hit for the same gene, and a search
// with one hit goes straight there.
async function fallbackGeneSets({
  assemblyName,
  dir,
  config,
}: FinalizeContext) {
  const present = new Set(
    config.tracks
      .filter(t => t.adapter.type === 'Gff3TabixAdapter')
      .map(t => t.trackId),
  )
  const available = GENE_SETS.filter(
    name =>
      present.has(`${assemblyName}-${name}`) &&
      fs.existsSync(path.join(dir, `${name}.gff.gz`)),
  )
  const chosen: string[] = []
  for (const name of available) {
    chosen.push(name)
    if (
      name !== available.at(-1) &&
      (await namesWholeGenome(path.join(dir, `${name}.gff.gz`), name))
    ) {
      break
    }
  }
  return chosen
}

// The adapter step and the plan ask the same of one build, and answering reads
// a gene set through
const chosenGeneSets = new WeakMap<FinalizeContext, Promise<string[]>>()

function geneSetsOnce(ctx: FinalizeContext) {
  const known = chosenGeneSets.get(ctx) ?? fallbackGeneSets(ctx)
  chosenGeneSets.set(ctx, known)
  return known
}

async function textIndexTarget(ctx: FinalizeContext) {
  const { assemblyName, dir, config } = ctx
  const asm = config.assemblies[0]?.name ?? assemblyName
  const ixPath = path.join(dir, 'trix', `${asm}.ix`)
  const present = new Set(config.tracks.map(t => t.trackId))
  const ncbi = NCBI_TRACKS.filter(t => present.has(`${assemblyName}-${t}`))
  const names = ncbi.length > 0 ? ncbi : await geneSetsOnce(ctx)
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
  const { assemblyName, dir, config } = ctx
  const { asm, ixPath, names, tracks, hasIndex } = await textIndexTarget(ctx)
  // the files the index is built from, at their source: the built dir's copy
  // of the NCBI GFF is a link whose mtime is the download's, but an older copy
  // made by `jbrowse add-track` carries the copy time instead
  const sources = names
    .map(name =>
      name === 'ncbiRefSeqGff'
        ? path.join(GFF_DIR, `${assemblyName}.gff.gz`)
        : path.join(dir, `${name}.gff.gz`),
    )
    .filter(f => fs.existsSync(f))
  const ixMtime = hasIndex ? fs.statSync(ixPath).mtimeMs : -1
  const stamp = textIndexStamp(
    indexer,
    config.tracks.filter(t => tracks.includes(t.trackId)),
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
