import path from 'path'

import { hubPath } from 'hubtools'
import {
  isArrayOf,
  isNumber,
  isOptional,
  isRecordOf,
  isShape,
  isString,
  isStringArray,
} from 'hubtools/guards'

import { readHubListing, readUcscGenomes } from './hubListings.ts'
import { readCheckedJsonIfPresent } from './readJson.ts'
import { getTaxonomyIndex } from './taxonomyCache.ts'
import { mapAccessionsToUcsc } from './ucscMapping.ts'

import type { UcscGenomeEntry } from './ucscMapping.ts'
import type { ProcessedHubEntry } from 'hubtools'
import type { Guard } from 'hubtools/guards'

export type { UcscGenomeEntry }

// A processedHubJson record, as hubtools' processHubJson writes it
export type AssemblyData = ProcessedHubEntry

interface AssemblyStats {
  scaffold_count?: number
  scaffold_l50?: number
  contig_count?: number
  contig_l50?: number
}

export interface NcbiDetails {
  stats?: AssemblyStats
  infraspecificNames?: Record<string, string>
  comments?: string
  genomeCoverage?: string
  sequencingTech?: string
  bioprojectAccession?: string
  pairedAssemblyStatus?: string
  pairedAssemblyDifferences?: string
  genomeNotes?: string[]
  suppressionReason?: string
  // The version NCBI replaced this one with
  replacedBy?: string
  ncbiDownloadedAt?: number
}

// The generated hub tree sits at the repo root, one level above the website
// package Astro builds from — so every read of it is '../hubs', not 'hubs'.
// Sharded by the accession's digits: hubs/GCF/000/001/405/GCF_000001405.40/.
function hubFile(accession: string, file: string) {
  const dir = hubPath(accession)
  return dir ? path.join('..', 'hubs', dir, file) : undefined
}

// The GenArk assembly gallery image, scraped alongside the hub. The scraped
// pageUrl holds the article title verbatim, spaces and all
// ("https://wikipedia.org/wiki/Homo sapiens"), so it is encoded here rather than
// emitted into 50K pages as a malformed href.
const isHubImage = isShape({
  imageUrl: isOptional(isString),
  pageUrl: isOptional(isString),
})

export function loadHubImage(accession: string) {
  const file = hubFile(accession, 'image.json')
  const image = file ? readCheckedJsonIfPresent(file, isHubImage) : undefined
  return image?.pageUrl
    ? { ...image, pageUrl: encodeURI(image.pageUrl) }
    : image
}

// Whether /accession/<accession>/ exists
let hosted: Set<string> | undefined

export function isHostedAccession(accession: string) {
  hosted ??= new Set(readHubListing('all').map(hub => hub.accession))
  return hosted.has(accession)
}

export function loadAccessionMap() {
  return new Map<string, AssemblyData>(
    readHubListing('all')
      .filter(f => f.accession)
      .map(f => [f.accession, f]),
  )
}

export function buildUcscMapping(accessions: Map<string, AssemblyData>) {
  return mapAccessionsToUcsc(readUcscGenomes(), accessions.values())
}

// The hubs, each with the UCSC db it is where it is one: a table's JBrowse link
// opens that db, as the hub's accession page does.
let ucscDbs: Map<string, string> | undefined

export function withUcscDbs<T extends { accession: string }>(
  hubs: T[],
): (T & { ucscDb?: string })[] {
  const dbs = (ucscDbs ??= buildUcscMapping(loadAccessionMap()))
  return hubs.map(hub => {
    const ucscDb = dbs.get(hub.accession)
    return ucscDb ? { ...hub, ucscDb } : hub
  })
}

// The taxa /taxonomy/<id> has a page for, the same set taxonomy/[slug].astro
// builds them from. all.newick is absent on a checkout that has not run
// generate-taxonomy; the taxonomy pages are absent then too, so nothing links
// to them.
export function taxonomyPageIds() {
  return new Set(getTaxonomyIndex('all')?.taxonIds)
}

// The hosted GenArk accessions each UCSC db maps to: the reverse of
// buildUcscMapping, so a link is only ever to a page that exists.
export function genarkAccessionsByDb() {
  const accessionsByDb = new Map<string, string[]>()
  for (const [accession, db] of buildUcscMapping(loadAccessionMap())) {
    accessionsByDb.set(db, [...(accessionsByDb.get(db) ?? []), accession])
  }
  for (const accessions of accessionsByDb.values()) {
    accessions.sort()
  }
  return accessionsByDb
}

// What /ucsc/<db> links out to: its GenArk accessions and whether the taxonomy
// tree has a page for its taxon.
export function ucscPageLinks() {
  const accessionsByDb = genarkAccessionsByDb()
  const taxonPages = taxonomyPageIds()
  return Object.fromEntries(
    Object.entries(readUcscGenomes()).map(([db, genome]) => [
      db,
      {
        genome,
        accessions: accessionsByDb.get(db) ?? [],
        taxonomyPage: taxonPages.has(String(genome.taxId)),
      },
    ]),
  )
}

// What the accession page's "other assemblies for this species" table needs,
// trimmed because it ships as props on 50K pages.
export interface SiblingAssembly {
  accession: string
  ncbiAssemblyName: string
  assemblyStatus: string
  seqReleaseDate: string
  isReference: boolean
  suppressed: boolean
}

function toSibling(data: AssemblyData): SiblingAssembly {
  return {
    accession: data.accession,
    ncbiAssemblyName: data.ncbiAssemblyName ?? '',
    assemblyStatus: data.assemblyStatus ?? '',
    seqReleaseDate: data.seqReleaseDate ?? '',
    isReference: data.ncbiRefSeqCategory === 'reference genome',
    suppressed: !!data.suppressed,
  }
}

// Reference genome first, then unsuppressed, then newest, so the top row is the
// one to use.
function bySuitability(a: SiblingAssembly, b: SiblingAssembly) {
  return (
    Number(b.isReference) - Number(a.isReference) ||
    Number(a.suppressed) - Number(b.suppressed) ||
    b.seqReleaseDate.localeCompare(a.seqReleaseDate)
  )
}

interface SiblingEntry {
  siblings: SiblingAssembly[]
  // Every assembly we host for the taxon, this one included — what the "see all"
  // link leads to. Not siblings.length + 1: a paired GenBank/RefSeq record is
  // left out of the siblings but is still a row on the taxonomy page.
  taxonCount: number
}

// 2.7K of the 42K taxa we host have more than one assembly, and choosing between
// them is exactly the question an accession page should answer. Maps each
// accession to the other assemblies of the same taxon, best first. The paired
// GenBank/RefSeq record is excluded — the page already links that separately.
export function buildSiblingIndex(accessions: Map<string, AssemblyData>) {
  const byTaxon = new Map<number, AssemblyData[]>()
  for (const data of accessions.values()) {
    const group = byTaxon.get(data.taxonId) ?? []
    group.push(data)
    byTaxon.set(data.taxonId, group)
  }

  // Sorted once per taxon: E. coli's thousands of assemblies would otherwise
  // be sorted once per member.
  const ranked = new Map(
    [...byTaxon].map(([taxonId, group]) => [
      taxonId,
      group.map(toSibling).toSorted(bySuitability),
    ]),
  )
  const index = new Map<string, SiblingEntry>()
  for (const [accession, data] of accessions) {
    const group = ranked.get(data.taxonId) ?? []
    index.set(accession, {
      siblings: group.filter(
        other =>
          other.accession !== accession &&
          other.accession !== data.pairedAccession,
      ),
      taxonCount: group.length,
    })
  }
  return index
}

const optString = isOptional(isString)
const optNumber = isOptional(isNumber)

interface HubNcbiJson {
  reports?: {
    current_accession?: string
    assembly_info?: {
      assembly_status?: string
      paired_assembly?: { status?: string; differences?: string }
      genome_notes?: string[]
      suppression_reason?: string
      comments?: string
      sequencing_tech?: string
      bioproject_accession?: string
    }
    assembly_stats?: {
      genome_coverage?: string
      number_of_contigs?: number
      contig_l50?: number
      number_of_scaffolds?: number
      scaffold_l50?: number
    }
    organism?: { infraspecific_names?: Record<string, string> }
  }[]
  downloaded_at?: number
}

const isHubNcbiJson: Guard<HubNcbiJson> = isShape({
  reports: isOptional(
    isArrayOf(
      isShape({
        current_accession: optString,
        assembly_info: isOptional(
          isShape({
            assembly_status: optString,
            paired_assembly: isOptional(
              isShape({ status: optString, differences: optString }),
            ),
            genome_notes: isOptional(isStringArray),
            suppression_reason: optString,
            comments: optString,
            sequencing_tech: optString,
            bioproject_accession: optString,
          }),
        ),
        assembly_stats: isOptional(
          isShape({
            genome_coverage: optString,
            number_of_contigs: optNumber,
            contig_l50: optNumber,
            number_of_scaffolds: optNumber,
            scaffold_l50: optNumber,
          }),
        ),
        organism: isOptional(
          isShape({ infraspecific_names: isOptional(isRecordOf(isString)) }),
        ),
      }),
    ),
  ),
  downloaded_at: optNumber,
})

export function loadNcbiDetails(accession: string): NcbiDetails {
  const ncbiPath = hubFile(accession, 'ncbi.json')
  if (!ncbiPath) {
    return {}
  }
  const raw = readCheckedJsonIfPresent(ncbiPath, isHubNcbiJson)
  if (!raw?.reports?.[0]) {
    return {}
  }
  const r = raw.reports[0]
  const ai = r.assembly_info ?? {}
  const assemblyStats = r.assembly_stats ?? {}
  return {
    stats: {
      contig_count: assemblyStats.number_of_contigs,
      contig_l50: assemblyStats.contig_l50,
      scaffold_count: assemblyStats.number_of_scaffolds,
      scaffold_l50: assemblyStats.scaffold_l50,
    },
    infraspecificNames: r.organism?.infraspecific_names,
    comments: ai.comments,
    genomeCoverage: assemblyStats.genome_coverage,
    sequencingTech: ai.sequencing_tech,
    bioprojectAccession: ai.bioproject_accession,
    pairedAssemblyStatus: ai.paired_assembly?.status,
    pairedAssemblyDifferences: ai.paired_assembly?.differences,
    genomeNotes: ai.genome_notes,
    suppressionReason: ai.suppression_reason,
    replacedBy:
      ai.assembly_status === 'previous' ? r.current_accession : undefined,
    ncbiDownloadedAt: raw.downloaded_at,
  }
}
