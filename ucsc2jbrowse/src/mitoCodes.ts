import fs from 'node:fs'
import path from 'node:path'

import { isRecord, sidecarFileName } from 'hubtools'

// Everything addMitochondrion does to avoid the network, kept together and apart
// from the script so it can be tested without running the script (which does its
// work at import time, over process.argv).
//
// Why any of it exists: addMitochondrion runs over every assembly on every
// config build. Without the cache that was a full round of NCBI eutils queries
// plus one chrom.sizes fetch per assembly from hgdownload per run --
// unbudgeted, against the same host check-track-urls is held to 300 requests
// a day against.

export interface MitoCache {
  fetchedAt: number
  // null records "NCBI answered, and this taxon has no MGCId". That has to be
  // cached as firmly as a positive: without it every such taxon is re-queried
  // on every run, which was most of the cost.
  codes: Record<string, number | null>
}

// A taxon's mitochondrial genetic code does not change. The TTL is here so a
// genuine NCBI reclassification is not cached forever, not because the answer is
// expected to move -- a miss costs one efetch chunk, so a long TTL is cheap to
// be wrong about in the safe direction.
export const CACHE_TTL_MS = 180 * 24 * 60 * 60 * 1000

export function mitoCacheExpired(cache: MitoCache, now = Date.now()) {
  return now - cache.fetchedAt >= CACHE_TTL_MS
}

// Whatever its age: expired answers stand in until NCBI gives new ones.
// Dropping them left one 429 to strip geneticCodes from every published config.
export function readMitoCache(cachePath: string, now = Date.now()): MitoCache {
  const empty: MitoCache = { fetchedAt: now, codes: {} }
  if (!fs.existsSync(cachePath)) {
    return empty
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(fs.readFileSync(cachePath, 'utf8'))
  } catch {
    // A truncated cache is a cold start, not a failure: every entry in it is
    // re-derivable from one round of efetch.
    return empty
  }
  if (
    typeof parsed === 'object' &&
    parsed !== null &&
    'fetchedAt' in parsed &&
    'codes' in parsed &&
    typeof parsed.fetchedAt === 'number' &&
    isRecord(parsed.codes)
  ) {
    const codes: Record<string, number | null> = {}
    for (const [taxId, code] of Object.entries(parsed.codes)) {
      if (typeof code === 'number' || code === null) {
        codes[taxId] = code
      }
    }
    return { fetchedAt: parsed.fetchedAt, codes }
  }
  return empty
}

/**
 * The mitochondrial code of each taxon an efetch taxonomy reply holds a record
 * for, null where the record has none. A taxon with no record is absent, so a
 * reply cut short, or an error sent with a 200, answers for nothing.
 *
 * A record nests a <Taxon> per ancestor in its lineage, with a <TaxId> but no
 * <MGCId>, so only what sits at the record's own level is read. Its AkaTaxIds
 * are there too: NCBI answers for a merged taxon with the one it became.
 */
export function mitoCodesFromXml(xml: string) {
  const codes = new Map<number, number | null>()
  let depth = 0
  let taxIds: number[] = []
  let code: number | null = null
  for (const [tag, taxId, mgcId] of xml.matchAll(
    /<Taxon>|<\/Taxon>|<TaxId>(\d+)<\/TaxId>|<MGCId>(\d+)<\/MGCId>/g,
  )) {
    if (tag === '<Taxon>') {
      depth++
      if (depth === 1) {
        taxIds = []
        code = null
      }
    } else if (tag === '</Taxon>') {
      depth--
      if (depth === 0) {
        for (const id of taxIds) {
          codes.set(id, code)
        }
      }
    } else if (depth === 1 && taxId !== undefined) {
      taxIds.push(Number(taxId))
    } else if (depth === 1 && mgcId !== undefined) {
      code = Number(mgcId)
    }
  }
  return codes
}

export function writeMitoCache(cachePath: string, cache: MitoCache) {
  fs.writeFileSync(cachePath, JSON.stringify(cache, null, 2))
}

/**
 * Where this assembly's chrom.sizes can be read from disk, or undefined when it
 * has to come over the network.
 *
 * Two local shapes, and the second is the one that matters. In the config
 * build, addMitochondrion runs before mirrorAssemblySidecars, and the config is
 * rebuilt from scratch on every run -- so at this point it names the upstream
 * url even though the previous run's mirrored file is sitting next to it. Only
 * config.json is rebuilt; the sidecars are not. Looking for it under the name
 * mirrorAssemblySidecars would have given it is what turns ~200 hgdownload
 * requests per run into zero, and it asks that module for the naming rule
 * rather than keeping a second copy of it.
 */
export function localChromSizesPath(
  chromSizes: string,
  configDir: string,
  assemblyName: string,
) {
  let candidate
  if (/^https?:\/\//.test(chromSizes)) {
    candidate = path.join(configDir, sidecarFileName(assemblyName, chromSizes))
  } else {
    candidate = path.join(configDir, chromSizes)
  }
  return fs.existsSync(candidate) ? candidate : undefined
}
