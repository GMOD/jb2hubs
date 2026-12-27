import { createTrackConfiguration } from './createTrackConfiguration.ts'
import { notEmpty } from './notEmpty.ts'
import {
  extractParentTracks,
  isChainNetTrack,
  isMetaTrack,
} from './trackUtils.ts'

import type { SampleAssemblyResolver } from './mafSamples.ts'
import type { TrackDbFile } from '@gmod/ucsc-hub'

export function generateHubTracks({
  trackDb,
  trackDbUrl,
  assemblyName,
  resolveSampleAssembly,
}: {
  trackDb: TrackDbFile
  trackDbUrl: string
  assemblyName: string
  resolveSampleAssembly?: SampleAssemblyResolver
}) {
  // ucsc-hub leaves out a track UCSC could not show, without throwing
  for (const { message } of trackDb.errors) {
    console.warn(`${assemblyName}: left out a track. ${message}`)
  }
  return Object.entries(trackDb.data)
    .map(([trackName, track]) => {
      if (isMetaTrack(track) || isChainNetTrack(track)) {
        return undefined
      }
      const parents = extractParentTracks(trackName, trackDb)
      if (parents.some(p => isChainNetTrack(p))) {
        return undefined
      }
      return createTrackConfiguration({
        track,
        trackName,
        trackDb,
        trackDbUrl,
        assemblyName,
        resolveSampleAssembly,
      })
    })
    .filter(notEmpty)
}
