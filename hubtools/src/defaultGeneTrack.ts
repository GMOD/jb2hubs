import { isRecord } from './guards.ts'

import type { JBrowseConfig } from './types.ts'

// Best first, and no name twice in one config's order: the NCBI annotation as
// GFF3, which a hub's text index is built from, then UCSC's copies of curated
// gene sets, then other groups' annotation, then predictions and alignments.
// A GenArk hub spells AUGUSTUS `augustus`, a UCSC db `augustusGene`.
const GENE_TRACKS = [
  'ncbiGff',
  'ncbiRefSeq',
  'ncbiRefSeqCurated',
  'ncbiGene',
  'ncbiRefSeqGff',
  'refGene',
  'ensGene',
  'VEuPathDBGeneModels',
  'hprcCatGenes',
  'augustus',
  'augustusGene',
  'xenoRefGene',
]

/** the gene track a session on this config opens with, if it has one */
export function defaultGeneTrackId(
  config: { tracks?: { trackId: string }[] },
  assemblyName: string,
) {
  const trackIds = new Set(config.tracks?.map(t => t.trackId))
  return GENE_TRACKS.map(name => `${assemblyName}-${name}`).find(id =>
    trackIds.has(id),
  )
}

// The config with its default session opening the best gene track it has. Runs
// once every track is in: makeDefaultSession writes the session before the NCBI
// GFF is added. Without a gene track, or with a session that names its own
// tracks, the config is returned as it came.
export function withDefaultGeneTrack(config: JBrowseConfig): JBrowseConfig {
  const session = config.defaultSession
  const views: unknown[] =
    isRecord(session) && Array.isArray(session.views) ? session.views : []
  const [view, ...others] = views
  if (
    !isRecord(session) ||
    !isRecord(view) ||
    !isRecord(view.init) ||
    typeof view.init.assembly !== 'string' ||
    view.init.tracks !== undefined
  ) {
    return config
  }
  const trackId = defaultGeneTrackId(config, view.init.assembly)
  return trackId
    ? {
        ...config,
        defaultSession: {
          ...session,
          views: [
            { ...view, init: { ...view.init, tracks: [trackId] } },
            ...others,
          ],
        },
      }
    : config
}
