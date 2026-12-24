import fs from 'fs'
import path from 'path'

import { defaultGeneTrackId, hubPath } from 'hubtools'
import { isArrayOf, isOptional, isShape, isString } from 'hubtools/guards'

import { JBROWSE_BASE, hostedUrl } from '../config/jbrowse.ts'
import { readCheckedJsonIfPresent } from './readJson.ts'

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

// An index of a GFF with no gene names (a viral hub's CDS and region rows) is
// an empty file, which 554 hubs had on 2026-12-24
function indexIsEmpty(file: string) {
  return fs.statSync(file, { throwIfNoEntry: false })?.size === 0
}

export function loadGenarkConfig(accession: string) {
  const dir = path.join('..', 'hubs', hubPath(accession) ?? accession)
  const config = readCheckedJsonIfPresent(
    path.join(dir, 'config.json'),
    isGenomeConfig,
  )
  return config && indexIsEmpty(path.join(dir, 'trix', `${accession}.ix`))
    ? { ...config, aggregateTextSearchAdapters: [] }
    : config
}

export function loadUcscConfig(db: string) {
  return readCheckedJsonIfPresent(
    path.join('..', 'ucsc2jbrowse', 'configs', `${db}.json`),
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
export function geneSearchForm(configPath: string, config: GenomeConfig) {
  const name = config.assemblies[0]?.name
  const tracks = name
    ? geneSearchTracks(config, name, configPath.startsWith('/hubs/'))
    : []
  return name && tracks.length && config.aggregateTextSearchAdapters?.length
    ? {
        action: `${JBROWSE_BASE}/`,
        fields: {
          config: configPath,
          assembly: name,
          tracks: tracks.join(','),
        },
      }
    : undefined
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
