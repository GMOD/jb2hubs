import fs from 'fs'

import { defaultGeneTrackId } from 'hubtools'

import { refGeneIsPartial } from './ensureTextSearchAdapters.ts'
import { localChromSizesPath } from './mitoCodes.ts'

import type { DefaultSession, JBrowseConfig, UcscGenome } from './types.ts'
import type { FinalizeStep } from './utils/finalizeStep.ts'

// UCSC's genome list spells bosTau2's scaffold10671 SCAFFOLD10671, which v4.3.0
// opens as "unknown reference sequence". A name the assembly has in another case
// alone is written as the assembly has it.
export function spelledAsIn(loc: string, chromSizes: string) {
  const [name = '', ...rest] = loc.split(':')
  const names = chromSizes.split('\n').map(line => line.split('\t')[0]!)
  const own = names.includes(name)
    ? name
    : names.find(n => n.toLowerCase() === name.toLowerCase())
  return [own ?? name, ...rest].join(':')
}

// The assembly name in the config is not always the UCSC db name: GenArk-backed
// UCSC aliases (e.g. rn8, Fca126_mat1.0) get their assembly and track IDs named
// after the GenArk accession by generateJBrowseConfigForAssemblyHub. A
// defaultSession pointing at the db name would then reference an assembly that
// does not exist in the config, which makes the hubs plugin fire its
// Core-handleUnrecognizedAssembly handler and load the very same config again
// as a connection, duplicating every track.
function generateDefaultSession(
  genome: UcscGenome,
  config: JBrowseConfig,
  loc: string,
  leaveOutRefGene: boolean,
): DefaultSession {
  const assemblyId = genome.id
  const assemblyName = config.assemblies[0]?.name ?? assemblyId
  const refGene = `${assemblyName}-refGene`
  const tracks = leaveOutRefGene
    ? config.tracks.filter(t => t.trackId !== refGene)
    : config.tracks
  const trackId = defaultGeneTrackId({ tracks }, assemblyName)

  return {
    name: `${assemblyId} ${genome.description}`,
    views: [
      {
        id: 'main',
        type: 'LinearGenomeView',
        // v5 deprecates `init`, but v4.3.0 fails the whole session on a flat
        // `tracks` and ignores a flat `loc`
        init: {
          loc,
          assembly: assemblyName,
          tracks: trackId ? [trackId] : [],
        },
      },
    ],
    widgets: {
      hierarchicalTrackSelector: {
        id: 'hierarchicalTrackSelector',
        type: 'HierarchicalTrackSelectorWidget',
        view: 'main',
      },
    },
    activeWidgets: {
      hierarchicalTrackSelector: 'hierarchicalTrackSelector',
    },
  }
}

export const generateDefaultSessions: FinalizeStep = {
  name: 'default sessions',
  run: async ctx => {
    const { genome, config, dir } = ctx
    const counts: Record<string, number> = {}

    // the session's name, location and description all come from list.json, so
    // a built directory UCSC no longer lists keeps whatever session it has
    if (genome) {
      const assembly = config.assemblies[0]
      const chromSizes = assembly?.sequence?.adapter.chromSizes
      const file =
        assembly && typeof chromSizes === 'string'
          ? localChromSizesPath(chromSizes, dir, assembly.name)
          : undefined
      config.defaultSession = generateDefaultSession(
        genome,
        config,
        file
          ? spelledAsIn(genome.defaultPos, fs.readFileSync(file, 'utf8'))
          : genome.defaultPos,
        // 17 genomes opened on a refGene with nothing in the window (2026-12-27)
        await refGeneIsPartial(ctx),
      )
      counts.generated = 1
    }

    return counts
  },
}
