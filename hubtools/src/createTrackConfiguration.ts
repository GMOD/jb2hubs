import { categoryLabel } from './const.ts'
import { bigGenePredAggregateField } from './featureDisplay.ts'
import { withBlocksAsNotExons } from './geneHeuristic.ts'
import { mafSamples } from './mafSamples.ts'
import { subGroupMetadata } from './subGroups.ts'
import { kindMetadata } from './trackKind.ts'
import { trackNameFromLabels } from './trackName.ts'
import {
  createHtmlLink,
  extractParentTracks,
  inheritedSetting,
  parentName,
} from './trackUtils.ts'
import { withCorrectLabels } from './upstreamLabels.ts'
import { resolve } from './util.ts'

import type { SampleAssemblyResolver } from './mafSamples.ts'
import type { RaStanza, TrackDbFile } from '@gmod/ucsc-hub'

function makeAdapterConf(
  baseTrackType: string,
  uri: string,
  data: RaStanza['data'],
  trackDbUrl: string,
  assemblyName: string,
  exonNumbers: string | undefined,
  resolveSampleAssembly?: SampleAssemblyResolver,
) {
  if (baseTrackType === 'bam') {
    return { type: 'AlignmentsTrack', adapter: { type: 'BamAdapter', uri } }
  } else if (baseTrackType === 'cram') {
    return {
      type: 'AlignmentsTrack',
      adapter: { type: 'CramAdapter', uri },
    }
  } else if (baseTrackType === 'bigWig') {
    return {
      type: 'QuantitativeTrack',
      adapter: { type: 'BigWigAdapter', uri },
    }
  } else if (baseTrackType === 'bigMaf') {
    const summaryUri = data.summary
      ? resolve(data.summary, trackDbUrl)
      : undefined
    // UCSC ships the CDS reading frames next to the alignment (mafFrames.bb);
    // without it the codon view and codon conservation have nothing to draw
    const framesUri = data.frames ? resolve(data.frames, trackDbUrl) : undefined
    const samples = mafSamples({
      data,
      referenceGenome: assemblyName,
      resolveSampleAssembly,
    })
    return {
      type: 'MafTrack',
      adapter: {
        type: 'BigMafAdapter',
        bigBedLocation: { uri },
        ...(samples ? { samples } : {}),
        ...(summaryUri
          ? {
              summaryAdapter: {
                type: 'BigBedAdapter',
                bigBedLocation: { uri: summaryUri },
              },
            }
          : {}),
        ...(framesUri
          ? {
              framesAdapter: {
                type: 'BigBedAdapter',
                bigBedLocation: { uri: framesUri },
              },
            }
          : {}),
      },
    }
  } else if (baseTrackType.startsWith('big')) {
    const aggregateField = bigGenePredAggregateField(data)
    return {
      type: 'FeatureTrack',
      adapter: withBlocksAsNotExons(
        {
          type: 'BigBedAdapter',
          uri,
          ...(aggregateField ? { aggregateField } : {}),
        },
        data.track ?? '',
        exonNumbers,
      ),
    }
  } else if (baseTrackType === 'vcfTabix') {
    return { type: 'VariantTrack', adapter: { type: 'VcfTabixAdapter', uri } }
  } else if (baseTrackType === 'hic') {
    return { type: 'HicTrack', adapter: { type: 'HicAdapter', uri } }
  }
  return undefined
}

export function createTrackConfiguration({
  track,
  trackName,
  trackDb,
  trackDbUrl,
  assemblyName,
  resolveSampleAssembly,
}: {
  track: RaStanza
  trackName: string
  trackDb: TrackDbFile
  trackDbUrl: string
  assemblyName: string
  resolveSampleAssembly?: SampleAssemblyResolver
}) {
  const data = withCorrectLabels(track.data)
  const conf = makeTrackConfig({
    data,
    trackDbUrl,
    trackDb,
    assemblyName,
    resolveSampleAssembly,
  })
  const { group, html } = data
  const parentTracks = extractParentTracks(trackName, trackDb)
  const effectiveGroup =
    group ?? parentTracks.find(p => p.data.group)?.data.group

  return conf
    ? {
        metadata: {
          ...subGroupMetadata(
            Object.fromEntries(
              [...parentTracks.map(p => p.data), data].flatMap(d =>
                Object.entries(d),
              ),
            ),
          ),
          ...kindMetadata(conf.type, [
            trackName,
            ...parentTracks.map(p => p.data.track),
          ]),
          ucsc: {
            ...data,
            ...(html ? { html: createHtmlLink(html, trackDbUrl) } : {}),
          },
        },
        category: effectiveGroup ? [categoryLabel(effectiveGroup)] : [],
        ...conf,
        // the stanzas themselves, not another lookup by their own name:
        // extractParentTracks already returns `trackDb.data[...]`, and the
        // round trip silently dropped a parent whose `name` was unset
        name: trackNameFromLabels(
          [...parentTracks.map(p => p.data.shortLabel), conf.name],
          label =>
            Object.values(trackDb.data).some(
              other =>
                other.data.shortLabel === label &&
                trackDb.data[parentName(other)]?.data.shortLabel ===
                  parentTracks.at(-1)?.data.shortLabel,
            ),
        ),
      }
    : undefined
}

function makeTrackConfig({
  data,
  trackDbUrl,
  trackDb,
  assemblyName,
  resolveSampleAssembly,
}: {
  data: RaStanza['data']
  trackDbUrl: string
  trackDb: TrackDbFile
  assemblyName: string
  resolveSampleAssembly?: SampleAssemblyResolver
}) {
  const bigDataUrlPre = data.bigDataUrl ?? ''
  const bigDataIdx = data.bigDataIndex ?? ''
  if (bigDataIdx) {
    throw new Error("Don't yet support bigDataIdx")
  }
  const name =
    (data.shortLabel ?? '') + (bigDataUrlPre.includes('xeno') ? ' (xeno)' : '')
  const trackType =
    data.type ?? inheritedSetting(data.track ?? '', trackDb, 'type') ?? ''
  let baseTrackType = trackType.split(' ')[0] ?? ''
  if (
    baseTrackType === 'bam' &&
    bigDataUrlPre.toLowerCase().endsWith('.cram')
  ) {
    baseTrackType = 'cram'
  }
  const uri = resolve(bigDataUrlPre, trackDbUrl)
  const adapterConf = makeAdapterConf(
    baseTrackType,
    uri,
    data,
    trackDbUrl,
    assemblyName,
    inheritedSetting(data.track ?? '', trackDb, 'exonNumbers'),
    resolveSampleAssembly,
  )
  if (!adapterConf) {
    console.error('Unknown track:', name, baseTrackType)
  }
  return adapterConf
    ? {
        trackId: `${assemblyName}-${data.track}`,
        description: data.longLabel,
        assemblyNames: [assemblyName],
        name,
        ...adapterConf,
      }
    : undefined
}
