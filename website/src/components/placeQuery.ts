// A search that names a place as well as a genome: "hg38 BRCA1",
// "mm39 chr11:69,471,173-69,482,698", or a pasted UCSC link. Whether the genome
// holds the gene is genomePlaces.ts's to find out.

import { accessionsOf } from '../lib/searchIndex.ts'
import { searchTerms } from '../lib/searchTerms.ts'
import { namesGenome, searchGenomes } from './searchScoring.ts'

import type { IndexEntry } from '../lib/searchIndex.ts'

export interface GeneReading {
  genome: string
  symbol: string
}

export type PlaceQuery =
  | { kind: 'region'; genome: string; loc: string }
  // a link that names a genome and no place in it
  | { kind: 'genome'; genome: string }
  // either end may be the gene ("human BRCA1", "BRCA1 in human")
  | { kind: 'gene'; readings: GeneReading[] }

// A dbSNP id, which is of human
export const RS_ID = /^rs\d+$/i

// NCBI places a variant on GRCh38 and GRCh37 and on no other genome
export function hasVariantPlaces(db: string | undefined) {
  return db === 'hg38' || db === 'hg19'
}

const ACCESSION = /GC[AF]_\d{9}\.\d+/i

// Words between a gene and a genome that name neither
const JOINING = new Set(['in', 'on', 'of', 'the', 'gene', 'genome', 'locus'])

const SEQUENCE = String.raw`chr[\w.]+|[A-Z]{1,4}_?\d+\.\d+`

// A lone position needs a name that can only be a sequence, or "taxid:9606" and
// "O157:7" are places.
const REGION = new RegExp(
  String.raw`(?:^|\s)(?:([\w.]+):)?(?:([\w.|-]+):(\d+)-(\d+)|(${SEQUENCE}):(\d+))(?=\s|$)`,
  'i',
)

// "chr17 43044295 43125483", as a BED line has it
const COLUMNS = new RegExp(
  String.raw`(?:^|\s)(${SEQUENCE})\s+(\d+)\s+(\d+)(?=\s|$)`,
  'i',
)

// One spelling of a region's punctuation: no thousands separators, "-" for
// "..", and no space around either mark.
function tidyRegion(text: string) {
  return text
    .replace(/(\d),(?=\d{3}(?!\d))/g, '$1')
    .replace(/\s*:\s*(?=\d)/g, ':')
    .replace(/(\d)\s*(?:-|–|\.\.)\s*(?=\d+(?:\s|$))/g, '$1-')
}

export function parseRegionQuery(text: string) {
  const tidy = tidyRegion(text)
  const region = REGION.exec(tidy)
  const columns = region ? null : COLUMNS.exec(tidy)
  const match = region ?? columns
  if (!match) {
    return undefined
  }
  const [prefix, loc] = region
    ? [
        region[1],
        region[2]
          ? `${region[2]}:${region[3]}-${region[4]}`
          : `${region[5]}:${region[6]}`,
      ]
    : ['', `${match[1]}:${match[2]}-${match[3]}`]
  const rest = `${tidy.slice(0, match.index)} ${tidy.slice(match.index + match[0].length)}`
  return { loc, rest: `${prefix ?? ''} ${rest}`.trim() }
}

function withoutJoining(words: string[]) {
  return words.filter(word => !JOINING.has(word.toLowerCase()))
}

function parseLink(text: string): PlaceQuery | undefined {
  const url = /^(?:https?:\/\/)?[\w.-]+\.[a-z]{2,}\/\S*$/i.test(text)
    ? new URL(text.includes('://') ? text : `https://${text}`)
    : undefined
  if (!url) {
    return undefined
  }
  const isUcsc = /(^|\.)ucsc\.edu$/.test(url.hostname)
  const named = isUcsc
    ? (url.searchParams.get('db') ?? url.searchParams.get('genome') ?? '')
    : ''
  // A hub's db is hub_<n>_<accession>, and genome.ucsc.edu/h/ and NCBI's own
  // pages have the accession in the path.
  const genome = ACCESSION.exec(named || url.href)?.[0] ?? named
  const position = isUcsc ? (url.searchParams.get('position') ?? '') : ''
  const region = parseRegionQuery(position)
  return !genome
    ? undefined
    : region
      ? { kind: 'region', genome, loc: region.loc }
      : /^[\w.-]+$/.test(position)
        ? { kind: 'gene', readings: [{ genome, symbol: position }] }
        : { kind: 'genome', genome }
}

export function parsePlaceQuery(text: string): PlaceQuery | undefined {
  const trimmed = text.trim()
  const link = parseLink(trimmed)
  if (link) {
    return link
  }
  const region = parseRegionQuery(trimmed)
  if (region) {
    return {
      kind: 'region',
      genome: withoutJoining(region.rest.split(/\s+/)).join(' '),
      loc: region.loc,
    }
  }
  if (RS_ID.test(trimmed)) {
    return { kind: 'gene', readings: [{ genome: 'human', symbol: trimmed }] }
  }
  const words = withoutJoining(trimmed.split(/\s+/))
  const [first = ''] = words
  const last = words.at(-1) ?? ''
  const readings = [
    { genome: words.slice(0, -1).join(' '), symbol: last },
    { genome: words.slice(1).join(' '), symbol: first },
  ].filter(
    ({ genome, symbol }) =>
      searchTerms(genome).length > 0 &&
      /^(?=.*[a-z])[\w.()'/-]{2,}$/i.test(symbol),
  )
  return readings.length > 0 ? { kind: 'gene', readings } : undefined
}

// The builds of one species a place is offered in: zebrafish's four current ones
// reach danRer11, and human's stop at hg18.
const MAX_BUILDS = 4

// The best match and the other builds of its species, one row per assembly.
export function namedGenomes(index: IndexEntry[], text: string) {
  const { entries } = searchGenomes(index, searchTerms(text))
  const taxon = entries[0]?.[6]
  const seen = new Set<string>()
  const builds: IndexEntry[] = []
  for (const entry of entries) {
    const accessions = accessionsOf(entry)
    if (entry[6] === taxon && !accessions.some(a => seen.has(a))) {
      builds.push(entry)
      if (builds.length === MAX_BUILDS) {
        break
      }
    }
    for (const accession of accessions) {
      seen.add(accession)
    }
  }
  return builds
}

// What a genome is called in a line of several
export function genomeLabel(entry: IndexEntry) {
  return entry[5] === 'ucsc' ? entry[0] : entry[3] || entry[0]
}

export type PlaceTarget = { genomes: IndexEntry[] } & (
  | { kind: 'region'; loc: string }
  // `named` where the rest of the words are the whole of a genome's name
  | { kind: 'gene'; symbol: string; named: boolean }
)

// "BRCA1" and "rs334" are no word of an animal's name, as "cobra" is
export function shapedLikeSymbol(word: string) {
  return /\d|[A-Z]{2}/.test(word)
}

// "human herpesvirus" is a genome search whose first word is a genome's name, so
// where a search has results, only a word shaped like a symbol is looked up.
function looksLikeSymbol(word: string) {
  return word.length <= 6 || shapedLikeSymbol(word)
}

// The place a query asks for and the genomes to look in. A region with no genome
// has none; undefined is a query for a genome alone. `found` says the genome
// search itself has results, and then the rest of the words have to be the whole
// of a genome's name: "fly fas" is a gene of fly, and "yeast Kluyveromyces" is
// not.
export function placeTarget(
  index: IndexEntry[],
  query: PlaceQuery | undefined,
  found: boolean,
): PlaceTarget | undefined {
  if (query?.kind === 'region') {
    const genomes = query.genome ? namedGenomes(index, query.genome) : []
    return { kind: 'region', loc: query.loc, genomes }
  }
  // "house mouse" is a name whole, so neither word is a gene
  const [reading] = query?.kind === 'gene' ? query.readings : []
  const isName =
    found &&
    reading &&
    namesGenome(index, searchTerms(`${reading.genome} ${reading.symbol}`))
  if (query?.kind === 'gene' && !isName) {
    const named = query.readings.filter(
      r =>
        (!found || looksLikeSymbol(r.symbol)) &&
        namesGenome(index, searchTerms(r.genome)),
    )
    for (const { genome, symbol } of named.length > 0 || found
      ? named
      : query.readings) {
      const builds = namedGenomes(index, genome)
      const placed = RS_ID.test(symbol)
        ? builds.filter(build => hasVariantPlaces(build[0]))
        : []
      const genomes = placed.length > 0 ? placed : builds
      if (genomes.length > 0) {
        return {
          kind: 'gene',
          symbol,
          genomes,
          named: named.length > 0,
        }
      }
    }
  }
  return undefined
}
