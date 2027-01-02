// Where a search such as "human BRCA1" goes: the gene's place in each genome it
// names, read from the name index published beside every config. Those are static
// files and a lookup is three range reads (0.2 to 1 s and ~300 KB on
// 2026-12-25), so a search over 55K genomes' genes needs no server.
//
// Loaded on demand: it brings the index reader, which most searches never use.

import Trix from '@gmod/trix'
import {
  checked,
  isArrayOf,
  isOptional,
  isRecord,
  isShape,
  isString,
  isStringArray,
} from 'hubtools/guards'

import { genomeConfigPath, hostedUrl, jbrowseUrl } from '../config/jbrowse.ts'
import { fetchJson, isGone } from '../lib/fetchJson.ts'
import { parseRecord } from '../pangenome/pangenomeGeneIndex.ts'
import { PageFile } from '../pangenome/pangenomeTabix.ts'
import { EUTILS, ncbiJson } from './ncbiFetch.ts'
import { RS_ID, genomeLabel, hasVariantPlaces } from './placeQuery.ts'
import { hostedGenome } from './searchScoring.ts'

import type { HostedGenomeRef } from '../config/jbrowse.ts'
import type { PlaceTarget } from './placeQuery.ts'
import type { Guard } from 'hubtools/guards'

interface PlaceConfig {
  assemblies: { name: string }[]
  aggregateTextSearchAdapters?: {
    ixFilePath: { uri: string }
    ixxFilePath: { uri: string }
  }[]
  defaultSession?: { views?: { init?: { tracks?: string[] } }[] }
}

const isUri = isShape({ uri: isString })

const isPlaceConfig: Guard<PlaceConfig> = isShape({
  assemblies: isArrayOf(isShape({ name: isString })),
  aggregateTextSearchAdapters: isOptional(
    isArrayOf(isShape({ ixFilePath: isUri, ixxFilePath: isUri })),
  ),
  defaultSession: isOptional(
    isShape({
      views: isOptional(
        isArrayOf(
          isShape({
            init: isOptional(isShape({ tracks: isOptional(isStringArray) })),
          }),
        ),
      ),
    }),
  ),
})

export type Search = (
  term: string,
) => Promise<readonly (readonly [string, string])[]>

interface Genome {
  assembly: string
  tracks: string[]
  search?: Search
}

// Enough that a short symbol's own records come back past the ones it starts
const MAX_RECORDS = 200

async function readGenome(ref: HostedGenomeRef): Promise<Genome | undefined> {
  // minimal.json has the full config's index and default session in 48 KB of
  // its 1.5 MB, for hg38
  const url = hostedUrl(
    ref.ucscDb ? `/ucsc/${ref.ucscDb}/minimal.json` : genomeConfigPath(ref),
  )
  const json = await fetchJson(url).catch((e: unknown) => {
    if (!isGone(e)) {
      throw e
    }
    return undefined
  })
  if (json === undefined) {
    return undefined
  }
  const config = checked(json, isPlaceConfig, url)
  const index = config.aggregateTextSearchAdapters?.[0]
  const file = (uri: string) => new PageFile(new URL(uri, url).href)
  const trix =
    index &&
    new Trix(
      file(index.ixxFilePath.uri),
      file(index.ixFilePath.uri),
      MAX_RECORDS,
    )
  return {
    assembly: config.assemblies[0]?.name ?? ref.ucscDb ?? ref.accession,
    tracks: config.defaultSession?.views?.[0]?.init?.tracks ?? [],
    search: trix && (term => trix.search(term)),
  }
}

// One read per genome for the life of the page; a failed one is asked again
const genomes = new Map<string, Promise<Genome | undefined>>()

function loadGenome(ref: HostedGenomeRef) {
  const key = ref.ucscDb ?? ref.accession
  const loading =
    genomes.get(key) ??
    readGenome(ref).catch((e: unknown) => {
      genomes.delete(key)
      throw e
    })
  genomes.set(key, loading)
  return loading
}

interface GeneHit {
  name: string
  loc: string
  trackId: string
  // a variant's own base, one of hundreds dbSNP has in the window
  highlight?: string
}

const TRANSCRIPT = /^[NX][MR]_/

// An Ensembl or RefSeq id with its version, which most lists of ids leave out
const VERSIONED = /^((?:ENS[A-Z]*[GT]|[NX][MR]_)\d+)\.\d+$/i

const unversioned = (name: string) => name.replace(VERSIONED, '$1')

// An alternate haplotype or unplaced scaffold, by UCSC's name or NCBI's
const ASIDE = /_(alt|fix|random|hap\d+)$|^chrUn_|^N[TW]_/

// Context either side, so the gene does not touch the window's edges
function around(chrom: string, start: number, end: number) {
  const flank = Math.max(1_000, Math.round((end - start) / 10))
  return `${chrom}:${Math.max(1, start + 1 - flank)}-${end + flank}`
}

// The gene the word names: by its symbol as typed, then in any case (fly has
// both dpp and DppIII, whose synonym is DPP), then as an id of any version, then
// by a synonym. Of several
// records, one the genome's own gene track draws, on a main sequence.
export async function findGene(
  search: Search,
  symbol: string,
  tracks: string[],
): Promise<GeneHit | undefined> {
  const wanted = symbol.toLowerCase()
  const records = (await search(wanted)).flatMap(([, record]) => {
    const feature = parseRecord(record)
    const fields: unknown = JSON.parse(record.replaceAll('|', ','))
    return feature && Array.isArray(fields)
      ? [{ ...feature, trackId: decodeURIComponent(String(fields[1])) }]
      : []
  })
  const levels = [
    records.filter(r => r.name === symbol),
    records.filter(r => r.name.toLowerCase() === wanted),
    records.filter(r => unversioned(r.name).toLowerCase() === wanted),
    records.filter(r => !TRANSCRIPT.test(r.name) && r.names.includes(wanted)),
  ]
  const [best] = (levels.find(level => level.length > 0) ?? []).toSorted(
    (a, b) =>
      Number(ASIDE.test(a.chrom)) - Number(ASIDE.test(b.chrom)) ||
      Number(tracks.includes(b.trackId)) - Number(tracks.includes(a.trackId)),
  )
  return best
    ? {
        // or an id found without its version would read as a synonym of itself
        name: VERSIONED.test(symbol) ? best.name : unversioned(best.name),
        loc: around(best.chrom, best.start, best.end),
        trackId: best.trackId,
      }
    : undefined
}

const isSnpSummary = isShape({ result: isOptional(isRecord) })
const isSnp = isShape({
  chrpos: isOptional(isString),
  chrpos_prev_assm: isOptional(isString),
  genes: isOptional(isArrayOf(isShape({ name: isOptional(isString) }))),
  global_mafs: isOptional(
    isArrayOf(isShape({ study: isString, freq: isString })),
  ),
})

// UCSC's Common track is the variants 1% or more of 1000 Genomes carry, a few
// labelled bars where the whole of dbSNP is hundreds too dense to label.
function isCommon(mafs: { study: string; freq: string }[] = []) {
  const maf = mafs.find(m => m.study === '1000Genomes')
  return Number(/=([\d.]+)/.exec(maf?.freq ?? '')?.[1]) >= 0.01
}

const variants = new Map<string, Promise<unknown>>()

// A dbSNP id's place
export async function findVariant(
  rs: string,
  db: string | undefined,
): Promise<GeneHit | undefined> {
  if (!hasVariantPlaces(db)) {
    return undefined
  }
  const id = rs.slice(2)
  const url = `${EUTILS}/esummary.fcgi?db=snp&id=${id}&retmode=json`
  const asking =
    variants.get(id) ??
    ncbiJson(url).catch((e: unknown) => {
      variants.delete(id)
      throw e
    })
  variants.set(id, asking)
  const snp = checked(await asking, isSnpSummary, url).result?.[id]
  if (snp === undefined) {
    return undefined
  }
  const { chrpos, chrpos_prev_assm, genes, global_mafs } = checked(
    snp,
    isSnp,
    url,
  )
  const [, chrom, position] =
    /^(\w+):(\d+)$/.exec((db === 'hg38' ? chrpos : chrpos_prev_assm) ?? '') ??
    []
  const at = Number(position)
  const refName = `chr${chrom === 'MT' ? 'M' : chrom}`
  return chrom
    ? {
        name: genes?.[0]?.name ?? rs,
        loc: `${refName}:${Math.max(1, at - 50)}-${at + 50}`,
        trackId: `${db}-dbSnp155${isCommon(global_mafs) ? 'Common' : ''}`,
        highlight: `${refName}:${at}-${at}`,
      }
    : undefined
}

export interface PlaceLink {
  label: string
  title: string
  href: string
}

export interface PlaceAnswer {
  // "BRCA1", "HER2 (ERBB2)" for a synonym, or the region
  place: string
  links: PlaceLink[]
  // The genomes with a name index that lists no such gene
  without: string[]
  // The genomes with no name index
  unindexed: string[]
}

export async function answerPlace(target: PlaceTarget): Promise<PlaceAnswer> {
  const answer: PlaceAnswer = {
    place: target.kind === 'region' ? target.loc : target.symbol,
    links: [],
    without: [],
    unindexed: [],
  }
  const looked = await Promise.all(
    target.genomes.map(async entry => {
      const ref = hostedGenome(entry)
      const genome = await loadGenome(ref)
      const hit =
        target.kind !== 'gene'
          ? undefined
          : RS_ID.test(target.symbol)
            ? await findVariant(target.symbol, ref.ucscDb)
            : genome?.search
              ? await findGene(genome.search, target.symbol, genome.tracks)
              : undefined
      return { entry, ref, genome, hit }
    }),
  )
  for (const { entry, ref, genome, hit } of looked) {
    const label = genomeLabel(entry)
    const loc = target.kind === 'region' ? target.loc : hit?.loc
    if (genome && loc) {
      // A GenArk hub with no NCBI annotation has the index UCSC built of
      // xenoRefGene, so the match is on that track and not the default one. A
      // variant is on dbSNP's.
      const tracks = /-(xenoRefGene|dbSnp155(Common)?)$/.test(
        hit?.trackId ?? '',
      )
        ? [...new Set([...genome.tracks, ...(hit ? [hit.trackId] : [])])]
        : genome.tracks
      answer.links.push({
        label,
        title: ref.ucscDb === entry[0] ? entry[2] : `${entry[2]} ${entry[0]}`,
        href: jbrowseUrl(genomeConfigPath(ref), {
          assembly: genome.assembly,
          loc,
          tracks,
          highlight: hit?.highlight,
        }),
      })
      if (hit && hit.name.toLowerCase() !== answer.place.toLowerCase()) {
        answer.place = answer.place.includes('(')
          ? answer.place
          : `${answer.place} (${hit.name})`
      }
    } else if (genome?.search) {
      answer.without.push(label)
    } else if (genome) {
      answer.unindexed.push(label)
    }
  }
  return answer
}
