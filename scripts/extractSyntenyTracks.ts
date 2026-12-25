#!/usr/bin/env node
// Writes website/src/syntenyTracks.json: every SyntenyTrack in the hosted
// configs, and the assembly info the /synteny selector needs for the genomes
// those tracks name. It is the shape the page hands to its island verbatim, so
// it carries only what the client reads — of an adapter only its chain file,
// no track names, and no info for the 52,000 assemblies that take part in no
// synteny track. An unreadable config fails the run rather than dropping its
// genome from /synteny.
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { basename, dirname, join, relative } from 'node:path'

import {
  checked,
  isArrayOf,
  isEither,
  isNumber,
  isOptional,
  isRecordOf,
  isShape,
  isString,
  isStringArray,
} from '../hubtools/src/guards.ts'

import type { Guard } from '../hubtools/src/guards.ts'
import type {
  AssemblyInfo,
  AssemblySource,
  SyntenyCatalogData,
  SyntenyTrackSummary,
} from '../website/src/lib/syntenyCatalog.ts'

interface Config {
  assemblies?: {
    name: string
    displayName?: string
    sequence?: {
      adapter?: { chromSizes?: string }
      metadata?: {
        commonName?: string
        scientificName?: string
        organism?: string
        ucsc?: { taxId?: string | number }
      }
    }
  }[]
  tracks?: {
    type?: string
    trackId?: string
    assemblyNames?: string[]
    adapter?: { pifGzLocation?: { uri?: string } }
  }[]
  defaultSession?: {
    views?: { init?: { tracks?: string[] } }[]
  }
}

const optString = isOptional(isString)

const isConfig: Guard<Config> = isShape({
  assemblies: isOptional(
    isArrayOf(
      isShape({
        name: isString,
        displayName: optString,
        sequence: isOptional(
          isShape({
            adapter: isOptional(isShape({ chromSizes: optString })),
            metadata: isOptional(
              isShape({
                commonName: optString,
                scientificName: optString,
                organism: optString,
                ucsc: isOptional(
                  isShape({
                    taxId: isOptional(isEither(isString, isNumber)),
                  }),
                ),
              }),
            ),
          }),
        ),
      }),
    ),
  ),
  tracks: isOptional(
    isArrayOf(
      isShape({
        type: optString,
        trackId: optString,
        assemblyNames: isOptional(isStringArray),
        adapter: isOptional(
          isShape({
            pifGzLocation: isOptional(isShape({ uri: optString })),
          }),
        ),
      }),
    ),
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

const isNamedInfo = isShape({
  commonName: optString,
  scientificName: optString,
  taxonId: isOptional(isNumber),
})

interface ConfigAssembly {
  commonName?: string
  scientificName?: string
  taxonId?: number
  geneTrack: string
  chromSizes?: string
}

interface ConfigFacts {
  tracks: SyntenyTrackSummary[]
  assemblies: Record<string, ConfigAssembly>
}

interface NamedInfo {
  commonName?: string
  scientificName?: string
  taxonId?: number
}

async function* walkDirectory(
  dir: string,
  pattern: string,
): AsyncGenerator<string> {
  const entries = await readdir(dir, { withFileTypes: true })
  for (const entry of entries) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      yield* walkDirectory(path, pattern)
    } else if (entry.isFile() && entry.name === pattern) {
      yield path
    }
  }
}

function parseTaxId(taxId: string | number | undefined) {
  const n = Number(taxId)
  return Number.isInteger(n) && n > 0 ? n : undefined
}

// The gene track a synteny panel opens for this genome: the NCBI RefSeq GFF3
// where the config has one, which is the track its text index is built from.
// A UCSC config names it `<db>-ncbiRefSeqGff` on the 75 NCBI-derived
// assemblies and a GenArk hub `<accession>-ncbiGff`. Naming the hub's
// `-ncbiRefSeq` bigBed instead opened two RefSeq tracks per panel, since a
// panel navigated to a gene symbol also opens the track the index hit came
// from. Without the GFF3 a hub falls back to that bigBed (`-ncbiGene` on the
// microbial hubs). Anything else opens what the config's own defaultSession
// opens, which hubtools' defaultGeneTrackId already picked as the best gene
// track the assembly has (refGene, ensGene, ...), rather than re-implementing
// that order here. The mouse strains' configs, rebuilt every 30 days, may still
// name none, so the last resort is the gene predictions.
function geneTrackFor(name: string, config: Config) {
  const ids = new Set(config.tracks?.map(t => t.trackId))
  const candidates = [
    `${name}-ncbiRefSeqGff`,
    `${name}-ncbiGff`,
    `${name}-ncbiRefSeq`,
    `${name}-ncbiGene`,
    ...(config.defaultSession?.views?.[0]?.init?.tracks ?? []),
    `${name}-augustus`,
    `${name}-xenoRefGene`,
  ]
  return candidates.find(id => ids.has(id)) ?? ''
}

// Where the config at `configDir` on the bucket reads its chrom.sizes from: a
// path there for a file named relatively, or the url it names.
function chromSizesAt(configDir: string, chromSizes: string | undefined) {
  return chromSizes && !/^https?:/.test(chromSizes)
    ? `${configDir}/${chromSizes}`
    : chromSizes
}

async function readConfig(filePath: string, configDir: string) {
  const config = await readFile(filePath, 'utf-8')
    .then((text): unknown => JSON.parse(text))
    .catch((error: unknown) => {
      throw new Error(`Cannot read ${filePath}`, { cause: error })
    })
    .then(json => checked(json, isConfig, filePath))
  const assemblies: Record<string, ConfigAssembly> = {}
  for (const asm of config.assemblies ?? []) {
    const meta = asm.sequence?.metadata
    assemblies[asm.name] = {
      commonName: meta?.commonName ?? meta?.organism ?? asm.displayName,
      scientificName: meta?.scientificName,
      taxonId: parseTaxId(meta?.ucsc?.taxId),
      geneTrack: geneTrackFor(asm.name, config),
      chromSizes: chromSizesAt(configDir, asm.sequence?.adapter?.chromSizes),
    }
  }
  const tracks = (config.tracks ?? []).flatMap(
    ({ type, trackId, assemblyNames, adapter }) => {
      const chain = adapter?.pifGzLocation?.uri
      return type === 'SyntenyTrack' && trackId && assemblyNames
        ? [{ trackId, assemblyNames, ...(chain ? { chain } : {}) }]
        : []
    },
  )
  return { tracks, assemblies }
}

function uniqueTracks(tracks: SyntenyTrackSummary[]) {
  const byId = new Map<string, SyntenyTrackSummary>()
  for (const track of tracks) {
    const seen = byId.get(track.trackId)
    if (seen && seen.assemblyNames.join() !== track.assemblyNames.join()) {
      throw new Error(
        `${track.trackId} joins ${seen.assemblyNames.join(' and ')} in one config and ${track.assemblyNames.join(' and ')} in another`,
      )
    }
    byId.set(track.trackId, track)
  }
  return [...byId.values()]
}

async function readConfigs(
  files: AsyncIterable<string> | Iterable<string>,
  // The bucket's directory for a config, which is not always its assembly's
  // name: GRCg7b's assembly is GCF_016699485.2
  configDir: (filePath: string) => string,
) {
  const all: ConfigFacts = { tracks: [], assemblies: {} }
  for await (const filePath of files) {
    const facts = await readConfig(filePath, configDir(filePath))
    all.tracks.push(...facts.tracks)
    Object.assign(all.assemblies, facts.assemblies)
  }
  return all
}

async function loadGenArkInfo() {
  const result: Record<string, NamedInfo> = {}
  const assemblies = checked(
    JSON.parse(await readFile('website/processedHubJson/all.json', 'utf-8')),
    isArrayOf(
      isShape({
        accession: isString,
        commonName: optString,
        scientificName: optString,
        taxonId: isOptional(isNumber),
      }),
    ),
    'website/processedHubJson/all.json',
  )
  for (const asm of assemblies) {
    result[asm.accession] = {
      commonName: asm.commonName,
      scientificName: asm.scientificName,
      taxonId: asm.taxonId,
    }
  }
  console.log(`Loaded ${Object.keys(result).length} GenArk assembly records`)
  return result
}

// The UCSC genome list as transformGenomeList.ts last wrote it — the same
// snapshot the /ucsc pages render — rather than a live API fetch, so a run is
// reproducible and works offline. Every entry carries organism, scientificName
// and taxId, which the hosted config does not: hs1's config knows itself only
// as "Jan. 2022 (T2T CHM13v2.0/hs1)".
// "Mar. 2020 (UU_Cfam_GSD_1.0/canFam4)" as "UU_Cfam_GSD_1.0, Mar. 2020": six
// dog builds otherwise list as six identical "Dog · Canis lupus familiaris".
function buildOf(description?: string) {
  const m = /^(.+?) \((.+)\/[^/]+\)$/.exec(description ?? '')
  return m ? `${m[2]}, ${m[1]}` : undefined
}

async function loadUcscInfo() {
  const result: Record<
    string,
    NamedInfo & { accession?: string; build?: string }
  > = {}
  const list = checked(
    JSON.parse(await readFile('website/src/list.json', 'utf-8')),
    isShape({
      ucscGenomes: isRecordOf(
        isShape({
          organism: optString,
          scientificName: optString,
          taxId: isOptional(isNumber),
          sourceName: optString,
          description: optString,
        }),
      ),
    }),
    'website/src/list.json',
  )
  for (const [name, info] of Object.entries(list.ucscGenomes)) {
    result[name] = {
      commonName: info.organism,
      scientificName: info.scientificName,
      taxonId: parseTaxId(info.taxId),
      accession: /GC[AF]_\d+(?:\.\d+)?/.exec(info.sourceName ?? '')?.[0],
      build: buildOf(info.description),
    }
  }
  console.log(`Loaded ${Object.keys(result).length} UCSC assembly records`)
  return result
}

// A scan of thousands of configs that finds no synteny track read the wrong
// directory (a sparse worktree has no hubs/), and writing its answer would drop
// every pair it should have found.
function refuseEmpty(found: number, dir: string) {
  if (found === 0) {
    throw new Error(`no SyntenyTrack entries in ${dir}; refusing to write`)
  }
}

async function main() {
  const genark = await loadGenArkInfo()
  const ucsc = await loadUcscInfo()
  // Retired UCSC assemblies the genome list no longer carries, so their tracks
  // still render with a name and are blocked as legacy rather than unknown.
  const legacyFile = join(import.meta.dirname, 'legacyUcscAssemblies.json')
  const legacy = checked(
    JSON.parse(await readFile(legacyFile, 'utf-8')),
    isRecordOf(isNamedInfo),
    legacyFile,
  )

  console.log('Scanning hubs/ ...')
  const hubs = await readConfigs(
    walkDirectory('hubs', 'config.json'),
    file => `/hubs/genark/${relative('hubs', dirname(file))}`,
  )
  console.log(`Found ${hubs.tracks.length} SyntenyTrack entries in hubs/`)
  refuseEmpty(hubs.tracks.length, 'hubs/')

  console.log('Scanning ucsc2jbrowse/configs/ ...')
  const ucscConfigDir = 'ucsc2jbrowse/configs'
  const ucscConfigs = await readConfigs(
    (await readdir(ucscConfigDir))
      .filter(f => f.endsWith('.json'))
      .map(f => join(ucscConfigDir, f)),
    file => `/ucsc/${basename(file, '.json')}`,
  )
  console.log(
    `Found ${ucscConfigs.tracks.length} SyntenyTrack entries in ${ucscConfigDir}/`,
  )
  refuseEmpty(ucscConfigs.tracks.length, `${ucscConfigDir}/`)

  const tracks = uniqueTracks([...hubs.tracks, ...ucscConfigs.tracks])
  const participating = new Set(tracks.flatMap(t => t.assemblyNames))

  // Field by field, most authoritative source first, so a source that knows
  // the taxon but not the name (or the reverse) still contributes what it has.
  // Whole-record precedence was what left hs1 with its config's displayName
  // and every GenArk assembly without the taxonId all.json holds for it.
  function describe(name: string): AssemblyInfo {
    const fromList = ucsc[name]
    const fromUcscConfig = ucscConfigs.assemblies[name]
    const fromHub = hubs.assemblies[name]
    const fromGenark = genark[name]
    const fromLegacy = legacy[name]
    const source: AssemblySource =
      fromList || fromUcscConfig
        ? 'ucsc'
        : fromHub || fromGenark
          ? 'genark'
          : 'legacy'
    const sources = [fromList, fromUcscConfig, fromHub, fromGenark, fromLegacy]
    const first = <K extends keyof NamedInfo>(key: K) =>
      sources.find(s => s?.[key] !== undefined)?.[key]
    return {
      commonName: first('commonName'),
      scientificName: first('scientificName'),
      source,
      taxonId: first('taxonId'),
      accession: fromList?.accession,
      build: fromList?.build,
      geneTrack: fromUcscConfig?.geneTrack ?? fromHub?.geneTrack ?? '',
      chromSizes: fromUcscConfig?.chromSizes ?? fromHub?.chromSizes,
    }
  }

  const assemblyInfo: Record<string, AssemblyInfo> = {}
  for (const name of [...participating].toSorted()) {
    assemblyInfo[name] = describe(name)
  }

  const infos = Object.values(assemblyInfo)
  const count = (pred: (info: AssemblyInfo) => boolean) =>
    infos.filter(pred).length
  console.log(
    `${tracks.length} tracks over ${infos.length} assemblies: ` +
      `${count(i => i.source === 'legacy')} legacy, ` +
      `${count(i => i.taxonId === undefined)} without taxonId, ` +
      `${count(i => !i.geneTrack)} without a gene track`,
  )
  const nameless = Object.entries(assemblyInfo)
    .filter(([, info]) => !info.commonName)
    .map(([name]) => name)
  if (nameless.length > 0) {
    console.log(`Assemblies without a name: ${nameless.join(', ')}`)
  }

  const output: SyntenyCatalogData = { tracks, assemblyInfo }
  const outputFile = 'website/src/syntenyTracks.json'
  await writeFile(outputFile, JSON.stringify(output, null, 2))
  console.log(`Wrote ${outputFile}`)
}

main().catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
