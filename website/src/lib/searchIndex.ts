// The wire format of public/searchIndex.json, shared by the generator that
// writes it (generateSearchIndex.ts), the generators that read it back
// (generateTaxonomyFilter.ts, generateOrthologIndex.ts) and the client. One
// declaration, so a field added here is added everywhere or nowhere.
//
// Framework-free on purpose: the generators run under plain node.

import { checked, isArrayOf, isStringArray } from 'hubtools/guards'

import { loadJsonOnce } from './fetchJson.ts'
export type IndexEntry = [
  string, // accession (a UCSC db name for source 'ucsc')
  string, // commonName
  string, // scientificName
  string, // assemblyName
  string, // assemblyStatus
  string, // source ('ucsc', or the GenArk category)
  number, // taxonId
  number, // ncbiStatus: bitfield of IS_REFERENCE | IS_SUPPRESSED
  number, // year the assembly was released, 0 if unknown
  number, // UCSC's preference order within the species (1 = first), 0 = unranked
  string, // altAccession: the GC[AF] accession a UCSC db's own entry names, '' for GenArk
  // names search matches but no page shows, for a UCSC db whose organism field
  // is an abbreviated binomial: the common names GenArk gives the same taxon
  string[]?,
  // The rest is newer than the readers of this file we do not ship: installed
  // JBrowse Desktops show altAccession as the paired accession and rank by the
  // first alias. So these are added at the end, which such a reader ignores.
  //
  // other accessions of the same assembly, space-separated; `=` is the row's
  // own accession under the other prefix, which 43K of the 44K pairs are
  string?,
  // what people call the taxon (everydayNames.ts), matched like an alias
  string[]?,
  // the UCSC db a GenArk row's assembly is, whose config the row opens as its
  // accession page does
  string?,
]

// The ncbiStatus bits, also what the hub tables' rows carry.
export const IS_REFERENCE = 1
export const IS_SUPPRESSED = 2

export function ncbiStatusOf(source: {
  ncbiRefSeqCategory?: string | null
  suppressed?: boolean | null
}) {
  return (
    (source.ncbiRefSeqCategory === 'reference genome' ? IS_REFERENCE : 0) |
    (source.suppressed ? IS_SUPPRESSED : 0)
  )
}

// The accession of the same submission in the other archive, if `pair` has the
// number and version of `accession`: `=` on the wire.
export function twinAccession(accession: string) {
  return accession.startsWith('GCF_')
    ? accession.replace('GCF_', 'GCA_')
    : accession.replace('GCA_', 'GCF_')
}

export function encodeOtherAccessions(accession: string, others: string[]) {
  return others
    .map(other => (other === twinAccession(accession) ? '=' : other))
    .join(' ')
}

export function accessionsOf(entry: IndexEntry) {
  const others = (entry[12] ?? '')
    .split(' ')
    .map(other => (other === '=' ? twinAccession(entry[0]) : other))
  return [...new Set([entry[0], entry[10], ...others].filter(Boolean))]
}

export const SEARCH_INDEX_URL = '/searchIndex.json'

const INDEX_ENTRY_KINDS = [
  'string',
  'string',
  'string',
  'string',
  'string',
  'string',
  'number',
  'number',
  'number',
  'number',
  'string',
] as const

function isIndexEntry(v: unknown): v is IndexEntry {
  return (
    Array.isArray(v) &&
    INDEX_ENTRY_KINDS.every((kind, i): boolean => typeof v[i] === kind) &&
    (v[11] === undefined || isStringArray(v[11])) &&
    (v[12] === undefined || typeof v[12] === 'string') &&
    (v[13] === undefined || isStringArray(v[13])) &&
    (v[14] === undefined || typeof v[14] === 'string')
  )
}

export const isIndexEntries = isArrayOf(isIndexEntry)

export async function loadSearchIndex() {
  return checked(
    await loadJsonOnce(SEARCH_INDEX_URL),
    isIndexEntries,
    SEARCH_INDEX_URL,
  )
}
