import { ncbiStatusOf } from '../../lib/searchIndex.ts'
// Wire format for the hub tables. A category like bacteria has 22K rows, and the
// full processedHubJson record carries ~10 URL fields per row that the table
// never shows — serializing those into the page HTML made /hubs/bacteria a 43MB
// document that rendered nothing until it had all arrived. These are the fields
// the table actually uses, encoded one array per row so the key names aren't
// repeated 22K times. generateHubData.ts is the only writer.

import type { ProcessedHubEntry } from 'hubtools'

type HubRow = [
  string, // accession
  string, // commonName
  string, // scientificName
  string, // ncbiAssemblyName
  string, // assemblyStatus
  string, // seqReleaseDate
  number, // taxonId
  string, // submitterOrg
  number, // ncbiStatus
  string?, // ucscDb
]

export interface RowData {
  accession: string
  commonName: string
  scientificName: string
  ncbiAssemblyName: string
  assemblyStatus: string
  seqReleaseDate: string
  taxonId: number
  submitterOrg: string
  // Bitfield of IS_REFERENCE | IS_SUPPRESSED.
  ncbiStatus: number
  // The UCSC db this assembly is, whose config the row opens
  ucscDb?: string
}

// A processedHubJson record, or as much of one as a row shows
export type HubSource = Pick<ProcessedHubEntry, 'accession'> &
  Partial<
    Pick<
      ProcessedHubEntry,
      | 'commonName'
      | 'scientificName'
      | 'ncbiAssemblyName'
      | 'assemblyStatus'
      | 'seqReleaseDate'
      | 'taxonId'
      | 'submitterOrg'
      | 'ncbiRefSeqCategory'
      | 'suppressed'
      | 'source'
    >
  > & { ucscDb?: string }

const HUB_ROW_KINDS = [
  'string',
  'string',
  'string',
  'string',
  'string',
  'string',
  'number',
  'string',
  'number',
] as const

export function isHubRow(v: unknown): v is HubRow {
  return (
    Array.isArray(v) &&
    HUB_ROW_KINDS.every((kind, i): boolean => typeof v[i] === kind) &&
    (v[9] === undefined || typeof v[9] === 'string')
  )
}

export function encodeHubRow(source: HubSource): HubRow {
  const row: HubRow = [
    source.accession,
    source.commonName ?? '',
    source.scientificName ?? '',
    source.ncbiAssemblyName ?? '',
    source.assemblyStatus ?? '',
    source.seqReleaseDate ?? '',
    source.taxonId ?? 0,
    source.submitterOrg ?? '',
    ncbiStatusOf(source),
  ]
  // Added only where there is one: most rows are no UCSC db's assembly
  if (source.ucscDb) {
    row[9] = source.ucscDb
  }
  return row
}

export function decodeHubRow(row: HubRow): RowData {
  return {
    accession: row[0],
    commonName: row[1],
    scientificName: row[2],
    ncbiAssemblyName: row[3],
    assemblyStatus: row[4],
    seqReleaseDate: row[5],
    taxonId: row[6],
    submitterOrg: row[7],
    ncbiStatus: row[8],
    ...(row[9] ? { ucscDb: row[9] } : {}),
  }
}

// Normalizes a source record into exactly what the client decodes from the wire,
// so a server-rendered first page can't drift from the rows that replace it.
export function toRowData(source: HubSource) {
  return decodeHubRow(encodeHubRow(source))
}

// The table's default order, applied by the generator and by the pages that
// server-render a first page, so what loads over the wire lines up with what was
// already painted instead of reshuffling under the user.
export function byCommonName(a: HubSource, b: HubSource) {
  return (a.commonName ?? '').localeCompare(b.commonName ?? '')
}

export function mergeRowFiles(files: HubRow[][]): RowData[] {
  const rows = files.flat().map(decodeHubRow)
  return files.length > 1 ? rows.toSorted(byCommonName) : rows
}

// Everything a page hands the hub table
export interface HubTableData {
  // Rendered immediately, so the document has real content without the full set.
  // Empty when the page does not server-render the table -- see subtreeTable.
  initialRows: RowData[]
  // Compact row files holding the whole set — see generateHubData.ts.
  dataUrls: string[]
  // Set when the table shows a taxonomic subtree rather than a whole category, so
  // the fetched category files get narrowed to it: inline for a small subtree,
  // as a file to fetch for a large one (see taxonAccessionsUrl).
  accessions?: string[]
  accessionsUrl?: string
  totalRows: number
}

const FIRST_PAGE = 200

// A subtree with more accessions than this fetches its list from
// public/hubData/taxon/<taxonId>.json, written by generateHubData.ts, instead of
// carrying it in the island props. /taxonomy/2759 inlined 437KB of accessions
// that way; the tree budget was the other half of that page.
export const INLINE_ACCESSION_LIMIT = 1000

export function taxonAccessionsUrl(taxonId: string) {
  return `/hubData/taxon/${taxonId}.json`
}

// A whole GenArk category, which has a hubData file of its own.
export function categoryTable(slug: string, rows: HubSource[]): HubTableData {
  const sorted = rows.filter(row => row.accession).toSorted(byCommonName)
  return {
    initialRows: sorted.slice(0, FIRST_PAGE).map(toRowData),
    dataUrls: [`/hubData/${slug}.json`],
    totalRows: sorted.length,
  }
}

// One taxonomic subtree, which can draw from several categories. A subtree
// that fits in the first page is complete as rendered and needs no narrowing;
// one over INLINE_ACCESSION_LIMIT names its list file, which the caller has to
// have (generateHubData.ts writes them for exactly these subtrees).
export function subtreeTable(
  rows: HubSource[],
  accessionsUrl?: string,
): HubTableData {
  const sorted = rows.filter(row => row.accession).toSorted(byCommonName)
  const sources = new Set<string>()
  for (const row of sorted) {
    if (row.source) {
      sources.add(row.source)
    }
  }
  // A subtree that fits in the first page is the whole set: the table needs no
  // fetch at all, so these rows are the only copy and are worth their bytes.
  // Past that the component fetches dataUrls regardless and shows these only
  // while that is in flight -- and on a taxonomy page the table lives behind
  // the view toggle, so nothing is painted from them before the fetch lands
  // anyway. They were the largest thing in the island props by far: 76KB of
  // the 90KB on /taxonomy/1883, on every one of 76K pages, to prefill a table
  // that had not been opened.
  const complete = sorted.length <= FIRST_PAGE
  const table: HubTableData = {
    initialRows: complete ? sorted.map(toRowData) : [],
    dataUrls: [...sources].map(source => `/hubData/${source}.json`),
    totalRows: sorted.length,
  }
  if (complete) {
    return table
  }
  return accessionsUrl && sorted.length > INLINE_ACCESSION_LIMIT
    ? { ...table, accessionsUrl }
    : { ...table, accessions: sorted.map(row => row.accession) }
}
