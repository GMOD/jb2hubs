import path from 'path'

import { isArrayOf, isOptional, isShape, isString } from 'hubtools/guards'
import { hubPath } from 'hubtools/hubPath'

import { hostedUrl } from '../config/jbrowse.ts'
import { readCheckedJsonIfPresent } from './readJson.ts'

import type { Guard } from 'hubtools/guards'

// What an accession page reads of the config its JBrowse button launches
export interface GenomeConfig {
  assemblies: {
    name: string
    sequence: { adapter: { uri?: string; chromSizes?: string } }
  }[]
  tracks: { trackId: string; adapter?: { gffGzLocation?: { uri: string } } }[]
}

const isGenomeConfig: Guard<GenomeConfig> = isShape({
  assemblies: isArrayOf(
    isShape({
      name: isString,
      sequence: isShape({
        adapter: isShape({
          uri: isOptional(isString),
          chromSizes: isOptional(isString),
        }),
      }),
    }),
  ),
  tracks: isArrayOf(
    isShape({
      trackId: isString,
      adapter: isOptional(
        isShape({ gffGzLocation: isOptional(isShape({ uri: isString })) }),
      ),
    }),
  ),
})

export function loadGenarkConfig(accession: string) {
  return readCheckedJsonIfPresent(
    path.join('..', 'hubs', hubPath(accession) ?? accession, 'config.json'),
    isGenomeConfig,
  )
}

export function loadUcscConfig(db: string) {
  return readCheckedJsonIfPresent(
    path.join('..', 'ucsc2jbrowse', 'configs', `${db}.json`),
    isGenomeConfig,
  )
}

// The files behind the config, which names its own relative to itself
export function genomeFiles(configPath: string, config: GenomeConfig) {
  const configUrl = hostedUrl(configPath)
  const assembly = config.assemblies[0]
  const adapter = assembly?.sequence.adapter
  const gff = config.tracks.find(t => t.trackId === `${assembly?.name}-ncbiGff`)
    ?.adapter?.gffGzLocation
  return [
    { label: '2bit', uri: adapter?.uri },
    { label: 'GFF', uri: gff?.uri },
    { label: 'chrom.sizes', uri: adapter?.chromSizes },
    { label: 'JBrowse config', uri: configUrl },
  ].flatMap(({ label, uri }) =>
    uri ? [{ label, href: new URL(uri, configUrl).href }] : [],
  )
}
