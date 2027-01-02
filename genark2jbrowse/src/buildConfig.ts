import {
  dedupe,
  enhanceConfigObject,
  generateJBrowseConfigForAssemblyHub,
  trixAdapter,
  withDefaultGeneTrack,
} from 'hubtools'

import type {
  ChainTrack,
  JBrowseConfig,
  NcbiGffAnnotation,
  Track,
} from 'hubtools'

// Everything a hub's config.json is a function of, gathered by the caller so
// this stays a pure transform: the whole config is assembled in memory and
// written once, in the order the steps used to run as separate read-modify-write
// passes (hub.txt -> NCBI GFF track + trix adapter + genetic codes -> extension
// tracks -> liftOver synteny tracks -> default gene track -> enhance). That order is what the
// published configs hold, so keep it unless a reorder is the point.
export interface HubBuildInput {
  accession: string
  hubFileText: string
  trackDbUrl: string
  includes?: Record<string, string>
  // The sorted/bgzipped NCBI RefSeq GFF, by the basename it has inside the hub
  // dir, the per-sequence non-standard genetic codes derived from it
  // (deriveGeneticCodes.sh) in derivation order, the seqids its region records
  // mark Is_circular=true (deriveCircularSeqids.sh), and what its own header
  // says it is.
  gff?: {
    fileName: string
    geneticCodes: Record<string, number>
    circularRefNames: string[]
    annotation?: NcbiGffAnnotation
    // where the hub opens in place of a defaultPos that holds no gene
    openingRegion?: string
  }
  // trix/<accession>.ix exists from xenoSymbolIndex.sh; a hub with no GFF
  // searches it through the same adapter entry a GFF index gets.
  xenoSymbolIndex?: boolean
  // genArkExtensions/<accession>.json: its tracks come first and win on trackId,
  // and any other top-level key it carries overrides the generated one.
  extension?: JBrowseConfig
  chainTracks: (ChainTrack & Track)[]
}

export function ncbiGffTrack(
  accession: string,
  fileName: string,
  annotation?: NcbiGffAnnotation,
): Track {
  return {
    type: 'FeatureTrack',
    trackId: `${accession}-ncbiGff`,
    name: 'NCBI RefSeq - RefSeq All (GFF)',
    adapter: {
      type: 'Gff3TabixAdapter',
      gffGzLocation: { uri: fileName, locationType: 'UriLocation' },
      index: {
        location: { uri: `${fileName}.csi`, locationType: 'UriLocation' },
        indexType: 'CSI',
      },
    },
    category: ['Genes and Gene Predictions'],
    assemblyNames: [accession],
    ...(annotation ? { metadata: annotation } : {}),
  }
}

export function buildHubConfig({
  accession,
  hubFileText,
  trackDbUrl,
  includes,
  gff,
  xenoSymbolIndex,
  extension,
  chainTracks,
}: HubBuildInput) {
  const config: JBrowseConfig = generateJBrowseConfigForAssemblyHub({
    hubFileText,
    trackDbUrl,
    includes,
    openingRegion: gff?.openingRegion,
  })
  const tracks = config.tracks ?? []

  if (gff) {
    tracks.push(ncbiGffTrack(accession, gff.fileName, gff.annotation))
    config.aggregateTextSearchAdapters = [trixAdapter(accession)]
    const assembly = config.assemblies?.[0]
    if (typeof assembly === 'object' && assembly !== null) {
      if (Object.keys(gff.geneticCodes).length > 0) {
        Object.assign(assembly, { geneticCodes: gff.geneticCodes })
      }
      if (gff.circularRefNames.length > 0) {
        Object.assign(assembly, { circularRefNames: gff.circularRefNames })
      }
    }
  } else if (
    xenoSymbolIndex &&
    tracks.some(t => t.trackId === `${accession}-xenoRefGene`)
  ) {
    config.aggregateTextSearchAdapters = [trixAdapter(accession)]
  }

  const withExtension: JBrowseConfig = extension
    ? {
        ...config,
        ...extension,
        tracks: dedupe(
          [
            ...(extension.tracks ?? []).map(t => ({
              ...t,
              trackId: `${accession}-${t.trackId}`,
            })),
            ...tracks,
          ],
          t => t.trackId,
        ),
      }
    : { ...config, tracks }

  const ids = new Set(withExtension.tracks?.map(t => t.trackId))
  withExtension.tracks = [
    ...(withExtension.tracks ?? []),
    ...dedupe(
      chainTracks.filter(t => !ids.has(t.trackId)),
      t => t.trackId,
    ),
  ]

  return enhanceConfigObject(withDefaultGeneTrack(withExtension), {
    ucscDb: accession,
  })
}
