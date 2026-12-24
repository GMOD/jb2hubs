import { bareCommonName } from 'hubtools/commonName'

import { searchTerms } from '../lib/searchTerms.ts'
import { searchGenomes } from './searchScoring.ts'

import type { IndexEntry } from '../lib/searchIndex.ts'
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
): SearchResult {
  const trimmed = query.trim()
  const terms = searchTerms(trimmed)
  if (trimmed.length < MIN_SUGGEST_LENGTH || terms.length === 0) {
    return { entries: [] }
  }
  const { entries, otherVersionsOf } = searchGenomes(index, terms)
  return { entries: entries.slice(0, limit), otherVersionsOf }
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
