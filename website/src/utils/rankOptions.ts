import uFuzzy from '@leeoniya/ufuzzy'

interface RankableOption {
  value: string
  label: string
}

// intraMode 1 allows single-char typos (substitution/transposition/insertion/
// deletion) within a term, so "brca" still finds "BRCA1" and "homosapeins"
// finds "Homo sapiens". Equally good matches keep the list's own order rather
// than uFuzzy's numeric-aware alphabetical one, which put mm7 before mm39 on
// "mouse" and made Enter pick a 2005 assembly. rankBy folds case before
// searching, since uFuzzy prefers the item whose case matches the query and
// "human" then ranked GenArk's "human (H9 T2T hap1 2026)" over hg38's "Human".
const SINGLE_ERROR = 1

function isIntraMode(mode: number): mode is uFuzzy.IntraMode {
  return mode === 0 || mode === 1
}

const uf = new uFuzzy({
  intraMode: isIntraMode(SINGLE_ERROR) ? SINGLE_ERROR : undefined,
  compare: () => 0,
})

// Ranked, capped fuzzy match over an arbitrary list, keyed by a text extractor.
// Empty query returns the head of the (already-sorted) list so focusing a box
// doesn't render thousands of rows. A query runs uFuzzy's out-of-order search
// and returns items best-match-first, ties in list order. Pure +
// framework-agnostic so both the Autocomplete and the data adapters can share
// it.
export function rankBy<T>(
  query: string,
  items: T[],
  getText: (item: T) => string,
  limit = 100,
): T[] {
  const q = query.trim()
  if (!q) {
    return items.slice(0, limit)
  }
  const haystack = items.map(item => getText(item).toLowerCase())
  const [idxs, info, order] = uf.search(haystack, q.toLowerCase(), 1)
  if (idxs === null) {
    return []
  }
  // Above uFuzzy's infoThresh `info`/`order` are null and we keep the unranked
  // filter order (capped anyway); otherwise `order` indexes the ranked facets.
  // (info===null discriminates: when it's non-null, order is too.)
  const rankedIdxs = info === null ? idxs : order.map(o => info.idx[o]!)
  return rankedIdxs.slice(0, limit).map(i => items[i]!)
}

// Convenience wrapper for the common {value,label} option shape.
export function rankOptions<T extends RankableOption>(
  query: string,
  options: T[],
  limit = 100,
): T[] {
  return rankBy(query, options, o => o.label, limit)
}

// The option the text is in full, by its value, its label or what it was typed
// as, so leaving a box can pick it without guessing.
export function optionNamed<T extends RankableOption & { typed?: string }>(
  text: string,
  options: T[],
) {
  const wanted = text.trim().toLowerCase()
  return wanted
    ? options.find(o =>
        [o.value, o.label, o.typed].some(
          name => name?.trim().toLowerCase() === wanted,
        ),
      )
    : undefined
}
