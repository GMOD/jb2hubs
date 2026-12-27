import fs from 'fs'

import {
  FETCH_TIMEOUT_MS,
  HttpError,
  fetchTextCached,
  isGone,
  isUnanswered,
} from 'hubtools'

import {
  localChromSizesPath,
  mitoCacheExpired,
  mitoCodesFromXml,
  readMitoCache,
  writeMitoCache,
} from './mitoCodes.ts'

import type { MitoCache } from './mitoCodes.ts'
import type { FinalizeStep } from './utils/finalizeStep.ts'

// The standard nuclear genetic code. Animals (all UCSC main-browser genomes)
// use code 1 in the nucleus but a non-standard mitochondrial code (vertebrate
// = 2, invertebrate = 5, etc.) on their chrM contig. Mirrors the GenArk
// genetic-code derivation, which mines transl_table from NCBI GFFs; here the
// source GFFs are genePred-derived and carry no transl_table, so we instead
// look up the mitochondrial code by taxId from NCBI taxonomy and key it by the
// canonical UCSC mito refName (chrM).
const STANDARD_CODE = 1

const EFETCH = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi'
const EFETCH_CHUNK = 200
const EFETCH_ATTEMPTS = 3
const EFETCH_RETRY_DELAY_MS = 2000

async function efetchTaxa(taxIds: number[]) {
  const res = await fetch(EFETCH, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      db: 'taxonomy',
      retmode: 'xml',
      id: taxIds.join(','),
    }),
  })
  if (!res.ok) {
    await res.body?.cancel()
    throw new HttpError(res.status, EFETCH)
  }
  return mitoCodesFromXml(await res.text())
}

// Empty when NCBI would not answer: the caller has older answers to stand in,
// and one refusal should not stop a build of 238 assemblies.
async function efetchTaxaWithRetry(taxIds: number[], retryDelayMs: number) {
  let failure: unknown = 'the reply holds no taxon'
  for (let i = 0; i < EFETCH_ATTEMPTS; i++) {
    await new Promise(resolve => setTimeout(resolve, retryDelayMs * i))
    try {
      const codes = await efetchTaxa(taxIds)
      if (codes.size > 0) {
        return codes
      }
      break
    } catch (error) {
      if (!(error instanceof HttpError) && !isUnanswered(error)) {
        throw error
      }
      failure = error
      if (!isUnanswered(error)) {
        break
      }
    }
  }
  console.warn(
    `efetch failed for ${taxIds.length} taxa, keeping what is stored for them: ${String(failure)}`,
  )
  return new Map<number, number | null>()
}

/**
 * The taxId -> mitochondrial code cache, with every taxon in `taxIds` the cache
 * does not yet answer for fetched from NCBI, or all of them once it has expired.
 * An expired cache is renewed only when NCBI answers every request; until then
 * its answers stand and each run asks again. The cache's shape, TTL and reason
 * for existing are in mitoCodes.ts.
 */
export async function prefetchMitoCodes(
  cachePath: string,
  taxIds: number[],
  // Only the tests pass retryDelayMs, to spend their failures in no time.
  { readOnly = false, retryDelayMs = EFETCH_RETRY_DELAY_MS } = {},
): Promise<MitoCache> {
  const cache = readMitoCache(cachePath)
  const wanted = [...new Set(taxIds)]
  // a scratch build answers from what is stored, whatever its age
  const expired = !readOnly && mitoCacheExpired(cache)
  const asked = wanted.filter(
    taxId => expired || !(String(taxId) in cache.codes),
  )
  let answered = 0
  let allServed = true
  for (let i = 0; i < asked.length; i += EFETCH_CHUNK) {
    const chunk = asked.slice(i, i + EFETCH_CHUNK)
    const codes = await efetchTaxaWithRetry(chunk, retryDelayMs)
    allServed &&= codes.size > 0
    for (const taxId of chunk) {
      const code = codes.get(taxId)
      if (code !== undefined) {
        cache.codes[String(taxId)] = code
        answered++
      }
    }
  }
  if (expired && allServed) {
    cache.fetchedAt = Date.now()
  }
  if (answered > 0 && !readOnly) {
    writeMitoCache(cachePath, cache)
  }
  console.warn(
    `genetic codes: ${asked.length} of ${wanted.length} taxa queried from NCBI, ${answered} answered`,
  )
  return cache
}

function mitoContigsFromChromSizes(text: string) {
  return text.split('\n').flatMap(line => {
    const name = line.split('\t')[0]
    return name !== undefined && /^chrM(T)?$/.test(name) ? [name] : []
  })
}

// The mito contig names actually present in the assembly (chrM/chrMT), read
// from its chrom.sizes. `undefined` means upstream has no chrom.sizes, which
// the caller treats as "assume the conventional chrM" rather than "no mito"; a
// transient failure with no stored copy throws, failing the assembly instead of
// guessing.
// The sidecar mirrored beside the config on a previous run is read first, so
// a steady-state build fetches nothing; `fetched` is counted so a silent
// regression to fetching does not look identical.
async function fetchMitoContigs(
  chromSizes: string,
  dir: string,
  assemblyName: string,
) {
  const local = localChromSizesPath(chromSizes, dir, assemblyName)
  if (local !== undefined) {
    return {
      contigs: mitoContigsFromChromSizes(fs.readFileSync(local, 'utf8')),
      fetched: false,
    }
  }
  if (!/^https?:\/\//.test(chromSizes)) {
    return { contigs: undefined, fetched: false }
  }
  try {
    return {
      contigs: mitoContigsFromChromSizes(await fetchTextCached(chromSizes)),
      fetched: true,
    }
  } catch (error) {
    if (!isGone(error)) {
      throw error
    }
    console.warn(`${assemblyName}: no chrom.sizes for chrM (${error.message})`)
    return { contigs: undefined, fetched: true }
  }
}

// The mitochondrial contig's facts: it is circular, so the circular view
// closes it into a ring; and where the taxon's mitochondrial code is not the
// standard one, its genetic code.
export const addMitochondrion: FinalizeStep = {
  name: 'mitochondrion',
  run: async ({ dir, config, mitoCache, genome }) => {
    const counts: Record<string, number> = {}
    const assembly = config.assemblies[0]
    const sequence = assembly?.sequence
    if (assembly === undefined) {
      return counts
    }
    const taxId = sequence?.metadata?.taxId ?? genome?.taxId
    const code =
      typeof taxId === 'number' ? mitoCache.codes[String(taxId)] : undefined
    const chromSizes = sequence?.adapter.chromSizes
    const { contigs: present, fetched } =
      typeof chromSizes === 'string'
        ? await fetchMitoContigs(chromSizes, dir, assembly.name)
        : { contigs: undefined, fetched: false }
    if (fetched) {
      counts['chrom.sizes read upstream or from the text cache'] = 1
    }
    // undefined = chrom.sizes unavailable, so fall back to the UCSC convention
    // where the taxon has a mitochondrial code to say it has one; [] = the
    // assembly genuinely has no mito contig, so emit nothing.
    const contigs = present ?? (typeof code === 'number' ? ['chrM'] : [])
    if (contigs.length === 0) {
      return counts
    }
    assembly.circularRefNames = contigs
    counts.circular = 1
    if (typeof code === 'number' && code !== STANDARD_CODE) {
      assembly.geneticCodes = Object.fromEntries(contigs.map(c => [c, code]))
      counts['genetic codes'] = 1
    }
    return counts
  },
}
