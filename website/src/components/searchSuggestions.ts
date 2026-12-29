import { bareCommonName } from 'hubtools/commonName'

import { searchTerms } from '../lib/searchTerms.ts'
import { parsePlaceQuery, placeTarget } from './placeQuery.ts'
import { entryHref, genePageHref, searchGenomes } from './searchScoring.ts'
import { suggestSpelling } from './spelling.ts'

import type { IndexEntry } from '../lib/searchIndex.ts'
import type { PlaceAnswer } from './genomePlaces.ts'
import type { PlaceTarget } from './placeQuery.ts'
import type { SearchResult } from './searchScoring.ts'

// One character matches thousands of assemblies and ranks them almost
// arbitrarily, so the header dropdown waits for a second character before it
// scans the index.
export const MIN_SUGGEST_LENGTH = 2

export const MAX_SUGGESTIONS = 8

export function suggestEntries(
  index: IndexEntry[],
  query: string,
  limit = MAX_SUGGESTIONS,
): SearchResult & { target?: PlaceTarget } {
  const trimmed = query.trim()
  const place = parsePlaceQuery(trimmed)
  const terms = searchTerms(place?.kind === 'genome' ? place.genome : trimmed)
  if (trimmed.length < MIN_SUGGEST_LENGTH || terms.length === 0) {
    return { entries: [] }
  }
  const { entries, otherVersionsOf } = searchGenomes(index, terms)
  const target =
    index.length > 0 ? placeTarget(index, place, entries.length > 0) : undefined
  return { entries: entries.slice(0, limit), otherVersionsOf, target }
}

// One row of the header's list
export interface Suggestion {
  title: string
  meta: string
  href: string
}

export function entrySuggestion(entry: IndexEntry): Suggestion {
  return {
    title: suggestionTitle(entry),
    meta: suggestionMeta(entry),
    href: entryHref(entry),
  }
}

// A place found in the genomes the query names, each opening JBrowse there
export function placeSuggestions({ place, links }: PlaceAnswer): Suggestion[] {
  return links.map(({ label, title, href }) => ({
    title: `${place} · ${label}`,
    meta: `Open in JBrowse · ${title}`,
    href,
  }))
}

// What a query no genome matches was meant to be, where a near spelling of it
// matches one
export function spellingSuggestions(
  index: IndexEntry[],
  query: string,
): Suggestion[] {
  const spelling = suggestSpelling(index, searchTerms(query))
  return spelling
    ? [
        {
          title: spelling,
          meta: 'Did you mean this?',
          href: `/search/?q=${encodeURIComponent(spelling)}`,
        },
      ]
    : []
}

// What a query no genome matches may be instead: a gene
export function geneSuggestions(query: string): Suggestion[] {
  const href = genePageHref(query)
  return href ? [{ title: query, meta: 'Look up as a gene', href }] : []
}

// The assembly leads rather than the species: a query names one organism far
// more often than not, and eight rows all titled "Homo sapiens" tell the user
// nothing about which one to pick. The species goes underneath, where it still
// confirms the match without being repeated as the headline.
export function suggestionTitle(entry: IndexEntry) {
  const parts = [entry[0]]
  if (entry[3] && entry[3] !== entry[0]) {
    parts.push(entry[3])
  }
  return parts.join(' · ')
}

export function suggestionMeta(entry: IndexEntry) {
  const common = bareCommonName(entry[1])
  const scientific = entry[2]
  let meta = scientific || common
  if (
    scientific &&
    common &&
    common.toLowerCase() !== scientific.toLowerCase()
  ) {
    meta = `${scientific} (${common})`
  }
  return meta
}
