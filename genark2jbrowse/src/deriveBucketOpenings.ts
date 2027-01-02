// Finds the gene each hub with no NCBI GFF opens at (openingRegion.ts), on the
// gene track its config opens: a bigBed in UCSC's Amazon bucket, of which this
// reads the index and the blocks around defaultPos. Reads meta.json paths on
// stdin and the config.json of the last build, so a hub new in this run opens at
// its defaultPos until the next. A hub is asked about again only when its track
// or defaultPos changes; one whose read fails keeps what it had, and is asked
// about by the next run.
import * as fs from 'fs'
import * as path from 'path'

import { BigBed } from '@gmod/bbi'
import {
  FETCH_TIMEOUT_MS,
  UCSC_BUCKET,
  defaultGeneTrackId,
  isRecord,
  readJBrowseConfig,
} from 'hubtools'

import { readBucketOpenings, writeBucketOpenings } from './bucketOpenings.ts'
import { readGffByAccession } from './gffByAccession.ts'
import { SEARCH_BP, parseRegion, regionOfNearestGene } from './openingRegion.ts'
import { defaultPosOf } from './openingSidecar.ts'

const JOBS = 16
const ATTEMPTS = 2

function geneTrackUrl(configPath: string, accession: string) {
  const config = readJBrowseConfig(configPath)
  const id = defaultGeneTrackId(config, accession)
  const adapter = config.tracks?.find(t => t.trackId === id)?.adapter
  return isRecord(adapter) &&
    adapter.type === 'BigBedAdapter' &&
    typeof adapter.uri === 'string' &&
    adapter.uri.startsWith(UCSC_BUCKET)
    ? adapter.uri
    : undefined
}

async function openingOf(track: string, defaultPos: string) {
  const region = parseRegion(defaultPos)
  if (!region) {
    return ''
  }
  const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS)
  const features = await new BigBed({ url: track }).getFeatures(
    region.refName,
    Math.max(0, region.start - SEARCH_BP),
    region.end + SEARCH_BP,
    { signal },
  )
  return (
    regionOfNearestGene(
      region,
      // bigBed starts count from 0
      features.map(f => ({ start: f.start + 1, end: f.end, coding: true })),
    ) ?? ''
  )
}

async function withRetry<T>(read: () => Promise<T>) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await read()
    } catch (e) {
      if (attempt === ATTEMPTS) {
        throw e
      }
    }
  }
}

const gffs = readGffByAccession('bgz')
const openings = readBucketOpenings()
const stale: { accession: string; track: string; defaultPos: string }[] = []
for (const metaPath of fs.readFileSync(0, 'utf8').split('\n').filter(Boolean)) {
  const hubDir = path.dirname(metaPath)
  const accession = path.basename(hubDir)
  const configPath = path.join(hubDir, 'config.json')
  if (!gffs.has(accession) && fs.existsSync(configPath)) {
    const track = geneTrackUrl(configPath, accession)
    const defaultPos = defaultPosOf(
      fs.readFileSync(path.join(hubDir, 'hub.txt'), 'utf8'),
    )
    const known = openings[accession]
    if (
      track &&
      (process.env.REPROCESS ||
        known?.track !== track ||
        known.defaultPos !== defaultPos)
    ) {
      stale.push({ accession, track, defaultPos })
    }
  }
}

const failures: string[] = []
const queue = stale.values()
await Promise.all(
  Array.from({ length: JOBS }, async () => {
    for (const { accession, track, defaultPos } of queue) {
      try {
        openings[accession] = {
          track,
          defaultPos,
          opening: await withRetry(() => openingOf(track, defaultPos)),
        }
      } catch (e) {
        failures.push(`${accession}: ${String(e)}`)
      }
    }
  }),
)
if (stale.length > 0) {
  writeBucketOpenings(openings)
}
const moved = Object.values(openings).filter(o => o.opening).length
console.error(
  `Opening regions without a GFF: ${stale.length} asked about, ${failures.length} of them unanswered; ${moved} of ${Object.keys(openings).length} hubs open at a gene`,
)
for (const failure of failures.slice(0, 5)) {
  console.error(`  ${failure}`)
}
