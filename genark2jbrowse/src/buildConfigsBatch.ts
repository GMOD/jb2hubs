// One pass per hub: gathers the inputs, builds the whole config in memory, and
// writes config.json once, only when its formatted text differs from what is on
// disk. Reads meta.json paths on stdin. Prints to stdout a line for
// lib/textIndex.sh for each hub whose NCBI GFF still needs a text index;
// everything else goes to stderr.
//
//   --out-root <dir>   write each config under <dir>/<hub path> instead of in
//                      place, and touch nothing else; for comparing a build
//                      against the committed tree.
//   --fetch-sidecars   download the chrom.sizes and chromAlias a hub with a
//                      chain to a UCSC database mirrors and does not have yet
//                      (hubSidecars.ts); without it, only name those on disk.
import * as fs from 'fs'
import * as path from 'path'
import * as readline from 'readline'

import {
  checked,
  formatJson,
  includeNames,
  isErrnoCode,
  isRecord,
  isRecordOf,
  isString,
  linkOrCopy,
  moveToUcscBucket,
  readJBrowseConfig,
  readJSON,
  readNcbiGffAnnotation,
  recordedTextIndexStamp,
  textIndexStamp,
  textIndexerVersion,
  withoutV5Only,
  writeIfChanged,
  writeJsonIfChanged,
} from 'hubtools'

import { readBucketOpenings } from './bucketOpenings.ts'
import { buildChainTracks } from './buildChainTracks.ts'
import { buildHubConfig } from './buildConfig.ts'
import { readGffByAccession } from './gffByAccession.ts'
import { hubFirstSeenPath } from './hubFirstSeen.ts'
import { mirrorHubSidecars } from './hubSidecars.ts'
import { bucketHubLookup } from './listBucketHubs.ts'
import { defaultPosOf, readOpeningSidecar } from './openingSidecar.ts'
import { readHubMeta, readProcessedHubList } from './util.ts'

import type { HubBuildInput } from './buildConfig.ts'

const outRootIndex = process.argv.indexOf('--out-root')
const outRoot = outRootIndex === -1 ? undefined : process.argv[outRootIndex + 1]
if (outRootIndex !== -1 && !outRoot) {
  console.error('--out-root needs a directory')
  process.exit(1)
}

const fetchSidecars = !outRoot && process.argv.includes('--fetch-sidecars')
let sidecarHubs = 0
let sidecarHubsUpstream = 0

// written by listBucketHubs.ts
const isInBucket = bucketHubLookup('.bucketHubs.txt.gz')
const notInBucket = new Set<string>()

const indexer = textIndexerVersion()

// bgz/<asmId>_genomic.gff.gz plus its .csi and the sidecars of
// deriveGeneticCodes.sh, deriveCircularSeqids.sh and deriveOpeningRegions.ts
const bgzDir = 'bgz'
const gffByAccession = readGffByAccession(bgzDir)
const bucketOpenings = readBucketOpenings()
const commonNameByAccession = new Map<string, string>()
for (const entry of readProcessedHubList('processedHubJson/all.json')) {
  if (entry?.accession && entry.commonName) {
    commonNameByAccession.set(entry.accession, entry.commonName)
  }
}

// When each accession's config was first built, which is the only record of
// when we picked a hub up (no upstream metadata carries it). It used to be
// recovered from the git history of hubs/, which is what made that history
// unsquashable. Read once, extended below for every accession it lacks, and
// written back at the end.
const firstSeen = new Map(
  Object.entries(
    checked(readJSON(hubFirstSeenPath), isRecordOf(isString), hubFirstSeenPath),
  ),
)
const runStartedAt = new Date().toISOString()
let firstSeenAdded = 0

const ucscDisplayNames = new Map<string, string>()
function ucscDisplayName(db: string) {
  const cached = ucscDisplayNames.get(db)
  if (cached !== undefined) {
    return cached
  }
  let name = ''
  try {
    const [assembly] =
      readJBrowseConfig(`../ucsc2jbrowse/configs/${db}.json`).assemblies ?? []
    name =
      isRecord(assembly) && isString(assembly.displayName)
        ? assembly.displayName
        : ''
  } catch (e) {
    if (!isErrnoCode(e, 'ENOENT')) {
      throw e
    }
  }
  ucscDisplayNames.set(db, name)
  return name
}

function targetCommonName(target: string, isGenArk: boolean) {
  return isGenArk
    ? (commonNameByAccession.get(target) ?? '')
    : ucscDisplayName(target)
}

function readGeneticCodes(codesPath: string) {
  const codes: Record<string, number> = {}
  for (const line of fs.readFileSync(codesPath, 'utf8').split('\n')) {
    const [seqid, code] = line.split('\t')
    if (seqid && code) {
      codes[seqid] = Number(code)
    }
  }
  return codes
}

function readCircularRefNames(circularPath: string) {
  return fs.readFileSync(circularPath, 'utf8').split('\n').filter(Boolean)
}

// A sidecar a derive script writes beside every GFF, even an empty one, so a
// missing file means the script has not run over it.
function derivedSidecar(gffPath: string, suffix: string, script: string) {
  const sidecar = `${gffPath}${suffix}`
  if (!fs.existsSync(sidecar)) {
    throw new Error(
      `${sidecar} is missing; ${script} has not run over ${path.basename(gffPath)}`,
    )
  }
  return sidecar
}

function openingRegion(gffPath: string, hubFileText: string) {
  const sidecar = readOpeningSidecar(gffPath)
  if (sidecar?.defaultPos !== defaultPosOf(hubFileText)) {
    throw new Error(
      `${path.basename(gffPath)} has no opening region for this hub's defaultPos; deriveOpeningRegions.ts has not run over it`,
    )
  }
  return sidecar.opening || undefined
}

function bucketOpening(accession: string, hubFileText: string) {
  const known = bucketOpenings[accession]
  return known?.defaultPos === defaultPosOf(hubFileText)
    ? known.opening || undefined
    : undefined
}

function trixIsCurrent(
  hubDir: string,
  accession: string,
  gffPath: string,
  stamp: string,
) {
  const ix = path.join(hubDir, 'trix', `${accession}.ix`)
  return (
    !process.env.REPROCESS &&
    fs.existsSync(ix) &&
    fs.statSync(gffPath).mtimeMs <= fs.statSync(ix).mtimeMs &&
    recordedTextIndexStamp(path.join(hubDir, 'trix')) === stamp
  )
}

function readExtension(accession: string) {
  const file = `genArkExtensions/${accession}.json`
  return fs.existsSync(file) ? readJBrowseConfig(file) : undefined
}

function pifFiles(hubDir: string) {
  const dir = path.join(hubDir, 'liftOver')
  return fs.existsSync(dir)
    ? fs
        .readdirSync(dir)
        .filter(f => f.endsWith('.pif.gz'))
        .toSorted()
    : []
}

async function processOne(metaPath: string) {
  const hubDir = path.dirname(metaPath)
  const meta = readHubMeta(metaPath)
  const { accession } = meta
  const hubFileText = fs.readFileSync(path.join(hubDir, 'hub.txt'), 'utf8')
  const includes = Object.fromEntries(
    includeNames(hubFileText).map(name => [
      name,
      fs.readFileSync(path.join(hubDir, path.basename(name)), 'utf8'),
    ]),
  )
  const nested = Object.values(includes).flatMap(includeNames)
  if (nested.length > 0) {
    throw new Error(
      `${hubDir}: nested include ${nested.join(', ')}, which neither downloadHubs.ts nor staleHubTxt.ts fetches`,
    )
  }

  const gffFile = gffByAccession.get(accession)
  const gffPath = gffFile ? path.join(bgzDir, gffFile) : undefined
  let gff: HubBuildInput['gff']
  if (gffFile && gffPath) {
    gff = {
      fileName: gffFile,
      geneticCodes: readGeneticCodes(
        derivedSidecar(gffPath, '.codes.tsv', 'deriveGeneticCodes.sh'),
      ),
      circularRefNames: readCircularRefNames(
        derivedSidecar(gffPath, '.circular.txt', 'deriveCircularSeqids.sh'),
      ),
      annotation: readNcbiGffAnnotation(gffPath),
    }
  }

  const built = buildHubConfig({
    accession,
    hubFileText,
    trackDbUrl: meta.hubFileLocation,
    includes,
    gff,
    openingRegion: gffPath
      ? openingRegion(gffPath, hubFileText)
      : bucketOpening(accession, hubFileText),
    xenoSymbolIndex:
      !gff && fs.existsSync(path.join(hubDir, 'trix', `${accession}.ix`)),
    extension: readExtension(accession),
    chainTracks: buildChainTracks({
      sourceAccession: accession,
      sourceAsmId: meta.assembly,
      sourceCommonName: meta.commonName ?? meta.scientificName ?? '',
      pifFiles: pifFiles(hubDir),
      targetCommonName,
    }),
  })

  // GenArk writes no staging sibling, so a multi-way star (a v5-only
  // adapter) would be dropped here at once; the builder for one, which this
  // ran until 2026-11-08, waits in git for the v4.3.0 drop.
  const config = withoutV5Only(built)
  const sidecars = await mirrorHubSidecars({
    config,
    hubFileText,
    hubDir,
    fetch: fetchSidecars,
  })
  if (sidecars) {
    sidecarHubs++
    if (sidecars.failed.length > 0) {
      sidecarHubsUpstream++
    }
  }
  // after the mirror, which reads the hgdownload urls
  for (const url of moveToUcscBucket(config, isInBucket)) {
    notInBucket.add(url)
  }
  // the star's staging sibling, from before config.json carried it
  writeIfChanged(
    path.join(outRoot ?? '', hubDir, 'config-staging.json'),
    undefined,
  )

  const configPath = path.join(outRoot ?? '', hubDir, 'config.json')
  const changed = writeIfChanged(configPath, formatJson(config))
  if (!outRoot && !firstSeen.has(accession)) {
    firstSeen.set(accession, runStartedAt)
    firstSeenAdded++
  }

  if (gffFile && gffPath && !outRoot) {
    // The hub's copy of the GFF is a hard link to bgz/, not a third copy.
    linkOrCopy(gffPath, path.join(hubDir, gffFile))
    linkOrCopy(`${gffPath}.csi`, path.join(hubDir, `${gffFile}.csi`))
    const stamp = textIndexStamp(
      indexer,
      (config.tracks ?? []).filter(t => t.trackId === `${accession}-ncbiGff`),
    )
    if (!trixIsCurrent(hubDir, accession, gffPath, stamp)) {
      console.log(
        [hubDir, `${accession}-ncbiGff`, '-', accession, stamp].join('\t'),
      )
    }
  }
  return changed
}

const rl = readline.createInterface({ input: process.stdin })
let processed = 0
let written = 0
let failed = 0
for await (const line of rl) {
  const metaPath = line.trim()
  if (metaPath) {
    try {
      if (await processOne(metaPath)) {
        written++
      }
    } catch (error) {
      failed++
      console.error(`Failed: ${metaPath}: ${String(error)}`)
    }
    processed++
    if (processed % 5000 === 0) {
      console.error(`  ${processed} processed`)
    }
  }
}
if (firstSeenAdded > 0) {
  writeJsonIfChanged(
    hubFirstSeenPath,
    Object.fromEntries(
      [...firstSeen].toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    ),
  )
}
console.error(
  `Built ${processed} configs: ${written} written, ${processed - written - failed} unchanged, ${failed} failed, ${firstSeenAdded} first seen`,
)
console.error(
  `Sidecars: ${sidecarHubs} hubs have a chain to a UCSC database, ${sidecarHubsUpstream} of them still naming hgdownload`,
)
console.error(
  `UCSC's bucket lacks ${notInBucket.size} files, which stay on hgdownload: ${[...notInBucket].slice(0, 5).join(' ')}`,
)
if (processed > 0 && failed === processed) {
  console.error('Every hub failed to build, so the builder is broken')
  process.exit(1)
}
