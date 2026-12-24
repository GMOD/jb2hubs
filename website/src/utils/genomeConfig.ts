import path from 'path'

import { defaultGeneTrackId, hubPath } from 'hubtools'
import { isArrayOf, isOptional, isShape, isString } from 'hubtools/guards'

import { JBROWSE_BASE, genomeConfigPath, hostedUrl } from '../config/jbrowse.ts'
import { readCheckedJsonIfPresent } from './readJson.ts'

import type { HostedGenomeRef } from '../config/jbrowse.ts'
import type { Guard } from 'hubtools/guards'

// What an accession page reads of the config its JBrowse button launches
export interface GenomeConfig {
  assemblies: {
    name: string
    sequence: { adapter: { uri?: string; chromSizes?: string } }
  }[]
  tracks: { trackId: string; adapter?: { gffGzLocation?: { uri: string } } }[]
  aggregateTextSearchAdapters?: object[]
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
  aggregateTextSearchAdapters: isOptional(isArrayOf(isShape({}))),
})

export function loadGenomeConfig({ accession, ucscDb }: HostedGenomeRef) {
  return readCheckedJsonIfPresent(
    ucscDb
      ? path.join('..', 'ucsc2jbrowse', 'configs', `${ucscDb}.json`)
      : path.join('..', 'hubs', hubPath(accession) ?? accession, 'config.json'),
    isGenomeConfig,
  )
}

// The tracks a gene search opens. A GenArk hub with no NCBI GFF has the index
// UCSC built, of xenoRefGene's names alone, so the match is on that track and
// the hub's own genes go above it.
function geneSearchTracks(config: GenomeConfig, name: string, genark: boolean) {
  const has = (id: string) => config.tracks.some(t => t.trackId === id)
  const genes = defaultGeneTrackId(config, name)
  const xeno = `${name}-xenoRefGene`
  return [
    ...(genes ? [genes] : []),
    ...(genark && genes !== xeno && !has(`${name}-ncbiGff`) && has(xeno)
      ? [xeno]
      : []),
  ]
}

// The form that opens JBrowse at a typed gene or region: a plain GET, whose
// `loc` is the text box. Undefined where the genome has no gene names to search.
export function geneSearchForm(ref: HostedGenomeRef, config: GenomeConfig) {
  const name = config.assemblies[0]?.name
  const tracks = name ? geneSearchTracks(config, name, !ref.ucscDb) : []
  return name && tracks.length && config.aggregateTextSearchAdapters?.length
    ? {
        action: `${JBROWSE_BASE}/`,
        fields: {
          config: genomeConfigPath(ref),
          assembly: name,
          tracks: tracks.join(','),
        },
      }
    : undefined
}

// The files behind the config, which names its own relative to itself
export function genomeFiles(ref: HostedGenomeRef, config: GenomeConfig) {
  const configUrl = hostedUrl(genomeConfigPath(ref))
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
