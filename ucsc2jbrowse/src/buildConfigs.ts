// One pass per assembly: every step below runs against an in-memory config and
// the runner writes config.json, minimal.json and config-staging.json once
// each, only when the text differs from what is on disk. Every assembly the
// UCSC genome list names is rebuilt on every run, from the derived files the
// earlier phases left beside it; the whole walk is seconds, and it is what
// makes a converter change reach every config without a stamp deciding to.
//
// The order is the order the steps used to run as separate read-modify-write
// passes, because that order is what every published config's key order is.
// The adjacencies that are load-bearing:
//
// - addNcbiRefSeqGffTrack before ensureTextSearchAdapters, which decides
//   whether the assembly's index covers that track and is current
// - addMetadata before addOrigAssemblyToTrackName and rewriteUcscTrackNames,
//   which read the names and metadata it sets
// - enhance before dropGlobTracks and the finalize tail, as before
// - ensureAssemblyAliasesAndCytobands MUST precede mirrorAssemblySidecars,
//   which mirrors the refNameAliases and cytobands urls the first one adds
// - addSequenceRoles MUST follow mirrorAssemblySidecars: it reads the mirrored
//   chromAlias and chrom.sizes
// - generateDefaultSessions MUST precede minimalConfig: the minimal config
//   keeps whatever gene track the defaultSession opens, and derives that
//   exception from the session rather than restating the priority list
//
// Usage: node buildConfigs.ts <UCSC_BUILT_DIR> <UCSC_DOWNLOADS_DIR> [--out-root <dir>]
//
//   --out-root <dir>   write the three files and descriptions/ under
//                      <dir>/<db>/ instead of in place, and touch nothing else
//                      (no hard links, no report files, no probes, no cache
//                      writes): for comparing a build against the tree. Url
//                      checks answer from fileAccessCache/ as it is, and
//                      upstream text from .textCache/.
//
// Prints "<dir>\t<trackIds>\t<attributes>\t<index name>\t<stamp>" for each
// assembly whose text index needs (re)building; textIndex.sh consumes that.
// Everything else goes to stderr.
import fs from 'fs'
import path from 'path'
import { setImmediate } from 'timers/promises'

import {
  alignmentSettings,
  defaultGeneTrackId,
  enhanceConfigObject,
  fetchIncludes,
  fetchTextEntry,
  generateJBrowseConfigForAssemblyHub,
  groupRanker,
  includeNames,
  isUnanswered,
  mapWithConcurrency,
  multiwayStarTrack,
  setTextCacheDir,
  setTextCacheReadOnly,
  stagingEnhanceOptions,
  textIndexerVersion,
  tracksInTreeOrder,
  withAlfaPopulations,
  withoutV5Only,
  readFromUcscBucket,
  writeJsonIfChanged,
} from 'hubtools'

import { addMetadata } from './addMetadata.ts'
import { addMitochondrion, prefetchMitoCodes } from './addMitochondrion.ts'
import { addNcbiRefSeqGffTrack } from './addNcbiRefSeqGffTrack.ts'
import { addOrigAssemblyToTrackName } from './addOrigAssemblyToTrackName.ts'
import { addDerivedTabixTracks } from './addTabixTrackToConfig.ts'
import {
  enableUrlChecks,
  setFileAccessCachesReadOnly,
} from './checkIfFileAccessible.ts'
import { addCombinedTracks } from './combinedTracks.ts'
import { createAssemblyConfig } from './createAssembly.ts'
import {
  addChainTracks,
  genarkHubPath,
  liftOverTargetLabel,
} from './createChainTracks.ts'
import { minimalConfig } from './createMinimalConfig.ts'
import { dropGlobTracks } from './dropGlobTracks.ts'
import { ensureAssemblyAliasesAndCytobands } from './ensureAssemblyAliasesAndCytobands.ts'
import {
  UCSC_TEXT_INDEX_ATTRIBUTES,
  ensureTextSearchAdapters,
  textIndexPlan,
} from './ensureTextSearchAdapters.ts'
import { ensureUcscAssemblyNames } from './ensureUcscAssemblyNames.ts'
import { addGencodeTracks } from './gencodeTracks.ts'
import { generateDefaultSessions } from './generateDefaultSessions.ts'
import { readGroupPriorities } from './groupPriorities.ts'
import { isTrackDb, isUcscGenomeList } from './guards.ts'
import { applyUcscExtension, readUcscExtension } from './makeUcscExtensions.ts'
import { addBigDataTracks } from './mergeBigFileTracks.ts'
import { mirrorAssemblySidecars } from './mirrorAssemblySidecars.ts'
import { rewriteUcscTrackNames } from './rewriteUcscTrackNames.ts'
import { addSequenceRoles } from './sequenceRoles.ts'
import { writeTrackDescriptions } from './trackDescriptions.ts'
import { UCSC_ROOT, readChecked, requireArg } from './util.ts'
import { parseTrackDbSettings } from './utils/trackDbSettings.ts'

import type { JBrowseConfig, UcscGenome } from './types.ts'
import type { FinalizeContext, FinalizeStep } from './utils/finalizeStep.ts'

const args = process.argv.slice(2)
const outRootIndex = args.indexOf('--out-root')
const outRoot = outRootIndex === -1 ? undefined : args[outRootIndex + 1]
if (outRootIndex !== -1) {
  if (!outRoot) {
    console.error('--out-root needs a directory')
    process.exit(1)
  }
  args.splice(outRootIndex, 2)
}
setTextCacheDir(path.join(UCSC_ROOT, '.textCache'))
if (outRoot) {
  setFileAccessCachesReadOnly(true)
  setTextCacheReadOnly(true)
} else {
  enableUrlChecks()
}
const builtDir = requireArg(args[0], 'UCSC_BUILT_DIR is required')
const downloadsDir = requireArg(args[1], 'UCSC_DOWNLOADS_DIR is required')
const indexer = textIndexerVersion()

const { ucscGenomes } = readChecked(
  path.join(builtDir, 'list.json'),
  isUcscGenomeList,
)

// The hub.txt of a hub-backed entry, derived from its nibPath rather than
// assumed from the assembly name: most UCSC assembly hubs live at
// /gbdb/<db>/hubs/public/hub.txt, but a GenArk-backed alias (rn8) has nibPath
// hub:/gbdb/genark/<GC[AF] path> and its hub is served from /hubs/<path>/hub.txt.
function hubUrl(genome: UcscGenome) {
  const { nibPath } = genome
  if (typeof nibPath !== 'string' || !nibPath.startsWith('hub:')) {
    return undefined
  }
  const genark = genarkHubPath(nibPath)
  return genark
    ? `https://hgdownload.soe.ucsc.edu/hubs/${genark}/hub.txt`
    : `https://hgdownload.soe.ucsc.edu${nibPath.slice('hub:'.length)}/public/hub.txt`
}

function ucscOrganism(db: string) {
  return ucscGenomes[db]?.organism ?? ''
}

// The config's one multi-way track over its liftOver pairs
function withMultiwayStar(config: JBrowseConfig, ctx: FinalizeContext) {
  const { assemblyName } = ctx
  const anchor = config.assemblies[0]?.name ?? assemblyName
  const star = multiwayStarTrack({
    config,
    assemblyName,
    anchor,
    genomes: ucscGenomes,
    labelOf: mate => liftOverTargetLabel(mate, ucscOrganism),
    geneTrackId: defaultGeneTrackId(config, anchor),
    alignments: alignmentSettings(
      config,
      Object.values(ctx.tracksDb ?? {}).map(entry =>
        parseTrackDbSettings(entry.settings),
      ),
    ),
  })
  if (star) {
    config.tracks.push(star)
  }
  return config
}

const step = (
  name: string,
  run: (ctx: FinalizeContext) => void | Promise<void>,
): FinalizeStep => ({
  name,
  run: async ctx => {
    await run(ctx)
    return {}
  },
})

// Golden-path assemblies only: the hub ones arrive with their tracks.
const GOLDEN_PATH_STEPS: FinalizeStep[] = [
  step('big-file tracks', async ({ config, tracksDb, dbDir }) => {
    if (tracksDb) {
      await addBigDataTracks({ config, tracksDb, dbDir })
    }
  }),
  step('derived tabix tracks', ({ config, dir }) => {
    addDerivedTabixTracks(config, dir)
  }),
  addCombinedTracks,
]

const STEPS: FinalizeStep[] = [
  step('extensions', ctx => {
    const extension = readUcscExtension(ctx.assemblyName)
    if (extension) {
      ctx.config = applyUcscExtension(ctx.assemblyName, ctx.config, extension)
    }
  }),
  addNcbiRefSeqGffTrack,
  ensureTextSearchAdapters,
  addChainTracks(ucscOrganism),
  addMetadata,
  addOrigAssemblyToTrackName,
  rewriteUcscTrackNames,
  step('enhance', ({ config, assemblyName, dbDir }) => {
    enhanceConfigObject(config, {
      ucscDb: assemblyName,
      groupPriorities: readGroupPriorities(dbDir),
    })
  }),
  addMitochondrion,
  addGencodeTracks,
  dropGlobTracks,
  ensureAssemblyAliasesAndCytobands,
  mirrorAssemblySidecars,
  addSequenceRoles(outRoot),
  ensureUcscAssemblyNames,
  generateDefaultSessions,
  step('ALFA populations', ({ config, assemblyName }) => {
    withAlfaPopulations(config, assemblyName)
  }),
  writeTrackDescriptions(outRoot),
]

// Everything the genome list names that can be built: a hub entry, or a
// golden-path one whose database/ has been rsynced.
const names = Object.keys(ucscGenomes)
  .filter(name => {
    const genome = ucscGenomes[name]!
    return (
      hubUrl(genome) !== undefined ||
      fs.existsSync(path.join(downloadsDir, name, name, 'database'))
    )
  })
  .toSorted()

const mitoCache = await prefetchMitoCodes(
  path.join(import.meta.dirname, '..', '.mitoCodes.json'),
  names.flatMap(name => {
    const { taxId } = ucscGenomes[name]!
    return typeof taxId === 'number' ? [taxId] : []
  }),
  { readOnly: outRoot !== undefined },
)

async function baseConfig(
  assemblyName: string,
  genome: UcscGenome,
  dbDir: string,
): Promise<JBrowseConfig> {
  const hub = hubUrl(genome)
  if (hub) {
    const { text: hubFileText, fetchedAt } = await fetchTextEntry(hub)
    const includes = await fetchIncludes(hubFileText, hub, {
      fetchedSince: fetchedAt,
    })
    const gone = [hubFileText, ...Object.values(includes)]
      .flatMap(includeNames)
      .filter(name => !(name in includes))
    if (gone.length > 0) {
      throw new Error(`${hub} includes ${gone.join(', ')}, which 404s`)
    }
    return generateJBrowseConfigForAssemblyHub({
      hubFileText,
      trackDbUrl: hub,
      includes,
    })
  }
  return createAssemblyConfig({ assemblyName, dbDir, genome })
}

const totals = new Map<string, Map<string, number>>()
const failures: string[] = []
// UCSC throttles bursts by refusing connections for a while. An assembly it
// would not serve keeps the config the last run built and published.
const kept: string[] = []
let written = 0
const needsIndex: string[] = []
const notInBucket: string[] = []

// Low concurrency on purpose: the network here is hub.txt fetches, 2bit and
// bigDataUrl probes on a cold cache, and chromAlias mirroring, and hgdownload
// drops connections under bursts.
await mapWithConcurrency(names, 4, async assemblyName => {
  const genome = ucscGenomes[assemblyName]!
  const dir = path.join(builtDir, assemblyName)
  const dbDir = path.join(downloadsDir, assemblyName, assemblyName, 'database')
  const tracksJson = path.join(dir, 'tracks.json')
  try {
    const ctx: FinalizeContext = {
      assemblyName,
      dir,
      dbDir,
      genome,
      tracksDb: fs.existsSync(tracksJson)
        ? readChecked(tracksJson, isTrackDb)
        : undefined,
      mitoCache,
      compareOnly: outRoot !== undefined,
      config: await baseConfig(assemblyName, genome, dbDir),
    }
    const steps = hubUrl(genome) ? STEPS : [...GOLDEN_PATH_STEPS, ...STEPS]
    for (const s of steps) {
      // Most steps are synchronous, so without this the whole build is one turn
      // of the event loop: an answer hgdownload gave in 0.2 s was read 36 s
      // later, or not before the request's timeout.
      await setImmediate()
      const counts = await s.run(ctx)
      let perStep = totals.get(s.name)
      if (!perStep) {
        perStep = new Map()
        totals.set(s.name, perStep)
      }
      for (const [label, n] of Object.entries(counts)) {
        perStep.set(label, (perStep.get(label) ?? 0) + n)
      }
    }

    const outDir = outRoot ? path.join(outRoot, assemblyName) : dir
    const write = (name: string, value: unknown) => {
      written += Number(writeJsonIfChanged(path.join(outDir, name), value))
    }
    withMultiwayStar(ctx.config, ctx)
    // again, over the tracks the steps after `enhance` added
    const groupPriorities = readGroupPriorities(ctx.dbDir)
    const { waiting } = await readFromUcscBucket(ctx.config)
    notInBucket.push(...waiting)
    ctx.config.tracks = tracksInTreeOrder(
      ctx.config.tracks,
      groupRanker(groupPriorities),
    )
    const production = withoutV5Only(ctx.config)
    write('config.json', production)
    write('minimal.json', minimalConfig(production))
    // The staging sibling: the same config plus what only
    // staging.genomes.jbrowse.org gets, and the v5-only displays, which
    // production's star launches read it for. A sibling file rather than a
    // parallel tree, because a UCSC config names most of its data relatively
    // and jbrowse-web resolves those against the config's own url.
    const staging = structuredClone(ctx.config)
    enhanceConfigObject(staging, { ...stagingEnhanceOptions, groupPriorities })
    write('config-staging.json', staging)

    const plan = textIndexPlan(ctx, indexer)
    if (plan.needsIndex) {
      needsIndex.push(
        [
          dir,
          plan.tracks.join(','),
          UCSC_TEXT_INDEX_ATTRIBUTES.join(','),
          plan.asm,
          plan.stamp,
        ].join('\t'),
      )
    }
  } catch (e) {
    if (isUnanswered(e) && fs.existsSync(path.join(dir, 'config.json'))) {
      kept.push(assemblyName)
      console.error(
        `Kept ${assemblyName}'s last config, upstream did not answer: ${String(e)}`,
      )
    } else {
      failures.push(assemblyName)
      console.error(`Error building ${assemblyName}:`, e)
    }
  }
})

for (const line of needsIndex) {
  console.log(line)
}

console.warn(
  `\nBuilt ${names.length - failures.length - kept.length} of ${names.length} configs, ${kept.length} kept from the last run, ${written} file(s) written, ${needsIndex.length} to text-index`,
)
for (const s of [...GOLDEN_PATH_STEPS, ...STEPS]) {
  const perStep = [...(totals.get(s.name) ?? new Map<string, number>())]
  if (perStep.length > 0) {
    console.warn(
      `  ${s.name}: ${perStep.map(([label, n]) => `${n} ${label}`).join(', ')}`,
    )
  }
}

if (notInBucket.length > 0) {
  console.warn(
    `\n${notInBucket.length} file(s) not in UCSC's bucket yet, so read from hgdownload:\n  ${notInBucket.join('\n  ')}`,
  )
}

if (failures.length > 0) {
  console.error(`\nFailed to build: ${failures.join(', ')}`)
  process.exit(1)
}
if (kept.length === names.length) {
  console.error('\nUpstream answered for no assembly, so no config was built')
  process.exit(1)
}
