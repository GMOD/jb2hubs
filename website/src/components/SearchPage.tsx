import { useDeferredValue, useMemo, useRef } from 'react'

import { genomeConfigPath, jbrowseUrl } from '../config/jbrowse.ts'
import { usePlaceAnswer } from '../hooks/usePlaceAnswer.ts'
import { useSearchHighlight } from '../hooks/useSearchHighlight.ts'
import { useSearchIndex } from '../hooks/useSearchIndex.ts'
import { useTaxonomyFilter } from '../hooks/useTaxonomyFilter.ts'
import { useUrlPagination } from '../hooks/useUrlPagination.ts'
import { useUrlState } from '../hooks/useUrlState.ts'
import { ucscAssemblyRequestUrl } from '../lib/externalLinks.ts'
import { IS_REFERENCE, IS_SUPPRESSED } from '../lib/searchIndex.ts'
import { searchTerms } from '../lib/searchTerms.ts'
import { CURATED_CLADES, cladeDisplay } from '../lib/taxonomyClades.ts'
import { paginate } from '../utils/paginate.ts'
import ErrorWithRetry from './ErrorWithRetry.tsx'
import OrangeStar from './OrangeStar.tsx'
import Pagination from './Pagination.tsx'
import PlaceLine from './PlaceLine.tsx'
import RedX from './RedX.tsx'
import SearchBox from './SearchBox.tsx'
import styles from './SearchPage.module.css'
import { parsePlaceQuery, placeTarget, shapedLikeSymbol } from './placeQuery.ts'
import {
  entryHref,
  genePageHref,
  hostedGenome,
  isCurated,
  otherVersionsNote,
  searchGenomes,
} from './searchScoring.ts'
import { suggestSpelling } from './spelling.ts'

import type { IndexEntry } from '../lib/searchIndex.ts'
import type { SearchResult } from './searchScoring.ts'

const EXAMPLE_QUERIES = [
  'human',
  'mouse',
  'zebrafish',
  'GCF_000001405',
  'hg38 BRCA1',
]

const PAGE_SIZE = 100

const statusLegend = (
  <div className={styles.legend}>
    <span className={styles.legendItem}>
      <OrangeStar /> NCBI designated reference genome
    </span>
    <span className={styles.legendItem}>
      <RedX /> NCBI RefSeq suppressed
    </span>
  </div>
)

function launchUrl(entry: IndexEntry) {
  return jbrowseUrl(genomeConfigPath(hostedGenome(entry)))
}

// What the filters leave of the index
function keeps(
  clade: string,
  cladeSets: Map<string, Set<number>> | undefined,
  curatedOnly: boolean,
) {
  // A clade the file has no entry for matches nothing, never everything.
  const cladeSet = cladeSets?.get(clade)
  return (entry: IndexEntry) =>
    (!clade || cladeSet?.has(entry[6]) === true) &&
    (!curatedOnly || isCurated(entry))
}

// A filter left on is the
// likelier reason a genome is missing than UCSC not having it.
function NothingFoundHint({
  query,
  filtered,
}: {
  query: string
  filtered: boolean
}) {
  const href = genePageHref(query)
  const gene = href ? <a href={href}>Look up {query} as a gene</a> : null
  const other = filtered ? (
    'broaden your filters'
  ) : (
    <a href={ucscAssemblyRequestUrl}>ask UCSC to add a genome</a>
  )
  return gene ? (
    <>
      {gene}, or {other}.
    </>
  ) : (
    <>Try a different spelling, or {other}.</>
  )
}

export default function SearchPage() {
  const { index, loading, error: indexError, retry } = useSearchIndex()
  const [query, writeQuery] = useUrlState('q', '')
  const [cladeParam, writeClade] = useUrlState('clade', '')
  const clade = CURATED_CLADES.some(c => c.label === cladeParam)
    ? cladeParam
    : ''
  const clades = useTaxonomyFilter(!!clade)
  const cladeSets = clades.cladeSets
  const [curatedOnly, writeCuratedOnly] = useUrlState('curated', '')
  const { page, pageSize, setPage, setPageSize, fromPageOne } =
    useUrlPagination(PAGE_SIZE)
  const setQuery = fromPageOne(writeQuery)
  const setClade = fromPageOne(writeClade)
  const setCuratedOnly = fromPageOne(writeCuratedOnly)

  const trimmedQuery = query.trim()
  // Ranked a render behind the box, so a keystroke paints before the index is
  // scanned; the results, their count and their highlight all read this one.
  const rankedQuery = useDeferredValue(trimmedQuery)
  const placeQuery = useMemo(() => parsePlaceQuery(rankedQuery), [rankedQuery])
  // A pasted link to a genome is a search for its accession
  const genomeQuery =
    placeQuery?.kind === 'genome' ? placeQuery.genome : rankedQuery
  const highlightRef = useSearchHighlight(genomeQuery)
  const tableRef = useRef<HTMLTableElement>(null)

  // A chosen clade whose member list has not arrived is not "no clade": ranking
  // the whole index meanwhile showed results the filter would have excluded.
  const cladePending = !!clade && !cladeSets
  const { entries: results, otherVersionsOf } = useMemo((): SearchResult => {
    const terms = searchTerms(genomeQuery)
    return terms.length === 0 || cladePending
      ? { entries: [] }
      : searchGenomes(index, terms, keeps(clade, cladeSets, !!curatedOnly))
  }, [index, genomeQuery, clade, curatedOnly, cladeSets, cladePending])
  const target = useMemo(
    () =>
      index.length > 0 && !cladePending
        ? placeTarget(index, placeQuery, results.length > 0)
        : undefined,
    [index, placeQuery, results, cladePending],
  )
  const place = usePlaceAnswer(rankedQuery, target)
  const nothingFound =
    !loading &&
    !indexError &&
    !cladePending &&
    !!rankedQuery &&
    results.length === 0
  // "king cobra" was answered with the gene "cobra" missing from the king quail:
  // until such a gene is found, the words are the name of a genome we lack.
  const wordsOfName =
    target?.kind === 'gene' &&
    !shapedLikeSymbol(target.symbol) &&
    !place.answer?.links.length
  // Words after a genome's name may be a gene, "mouse brca1", and are misspelled
  // only once no genome named has it.
  const spelling =
    nothingFound && (!target || place.answer?.links.length === 0)
      ? suggestSpelling(
          index,
          searchTerms(genomeQuery),
          keeps(clade, cladeSets, !!curatedOnly),
        )
      : undefined

  const placeLine =
    target && target.genomes.length > 0 ? (
      <PlaceLine
        target={target}
        lookup={place}
        quiet={results.length > 0}
      />
    ) : null

  const didYouMean = spelling ? (
    <>
      Did you mean{' '}
      <a
        href={`/search/?${new URLSearchParams({
          q: spelling,
          ...(clade ? { clade } : {}),
          ...(curatedOnly ? { curated: curatedOnly } : {}),
        })}`}
      >
        {spelling}
      </a>
      ?
    </>
  ) : null

  const {
    pageCount,
    clampedPage,
    pageRows: pagedResults,
  } = paginate(results, page, pageSize)

  return (
    <div>
      <div className={styles.searchWrapper}>
        <SearchBox
          value={query}
          onChange={setQuery}
          placeholder="Search by name, species, or accession..."
          label="Search genomes"
          autoFocus
        />
        <select
          id="clade-filter"
          aria-label="Clade"
          value={clade}
          onChange={e => {
            setClade(e.target.value)
          }}
          className={styles.categorySelect}
        >
          <option value="">All clades</option>
          {CURATED_CLADES.map(option => (
            <option
              key={option.label}
              value={option.label}
            >
              {cladeDisplay(option)}
            </option>
          ))}
        </select>
        <label
          className={styles.curatedToggle}
          title="Show only UCSC genome browsers and NCBI designated reference genomes, hiding alternate haplotypes and duplicate submissions"
        >
          <input
            type="checkbox"
            checked={!!curatedOnly}
            onChange={e => {
              setCuratedOnly(e.target.checked ? '1' : '')
            }}
          />
          Reference assemblies only
        </label>
      </div>
      {/* The index is several megabytes, so the controls above stay usable while
          it downloads rather than the whole page being replaced by a message. */}
      {loading && <div className={styles.noResults}>Loading search index…</div>}
      <ErrorWithRetry
        error={indexError}
        onRetry={retry}
        context="Couldn't load the genome list"
        className="ui-error"
      />
      {clades.loading && trimmedQuery && (
        <div className={styles.noResults}>Loading the clade filter…</div>
      )}
      <ErrorWithRetry
        error={clades.error}
        onRetry={clades.retry}
        context="Couldn't load the clade filter"
        className="ui-error"
      />
      {!loading && !indexError && !trimmedQuery && (
        <div className={styles.emptyState}>
          <p>
            Search {index.length.toLocaleString()} genome assemblies by common
            name, scientific name, or accession.
          </p>
          <p className={styles.examples}>
            Try:{' '}
            {EXAMPLE_QUERIES.map(example => (
              <button
                key={example}
                type="button"
                className={styles.exampleChip}
                onClick={() => {
                  setQuery(example)
                }}
              >
                {example}
              </button>
            ))}
          </p>
          {statusLegend}
        </div>
      )}
      {!wordsOfName && placeLine}
      {target && !wordsOfName && didYouMean && (
        <p className={styles.noResults}>{didYouMean}</p>
      )}
      {target?.kind === 'region' && target.genomes.length === 0 && (
        <p className={styles.noResults}>
          Which genome? Put its name first, as in{' '}
          <a href={`/search/?q=${encodeURIComponent(`hg38 ${target.loc}`)}`}>
            hg38 {target.loc}
          </a>
          .
        </p>
      )}
      {nothingFound && (!target || wordsOfName) && (
        <div className={styles.noResults}>
          No genomes match &ldquo;{rankedQuery}&rdquo;
          {clade ? ' in this clade' : ''}
          {curatedOnly ? ' among reference assemblies' : ''}. {didYouMean}{' '}
          <NothingFoundHint
            query={rankedQuery}
            filtered={!!clade || !!curatedOnly}
          />
        </div>
      )}
      {wordsOfName && target.named && placeLine}
      {rankedQuery && results.length > 0 && (
        <div className={styles.resultCount}>
          {results.length.toLocaleString()}{' '}
          {results.length === 1 ? 'result' : 'results'} for &ldquo;{rankedQuery}
          &rdquo;
        </div>
      )}
      {otherVersionsOf && (
        <div className={styles.resultCount}>
          {otherVersionsNote(otherVersionsOf)}
        </div>
      )}
      {results.length > 0 && (
        <div
          className="table-scroll"
          ref={highlightRef}
        >
          <table ref={tableRef}>
            <thead>
              <tr>
                <th scope="col">Scientific name</th>
                <th scope="col">Common name</th>
                <th scope="col">Accession</th>
                <th scope="col">Assembly name</th>
                <th scope="col">Year</th>
                <th scope="col">Assembly status</th>
                <th scope="col">Category</th>
                <th scope="col">NCBI status</th>
                <th scope="col">Browse</th>
              </tr>
            </thead>
            <tbody>
              {pagedResults.map(entry => (
                <tr key={`${entry[5]}-${entry[0]}`}>
                  <td>
                    <a href={entryHref(entry)}>{entry[2]}</a>
                  </td>
                  <td>{entry[1]}</td>
                  <td>{entry[0]}</td>
                  <td>{entry[3]}</td>
                  <td>{entry[8] || ''}</td>
                  <td>{entry[4]}</td>
                  <td>{entry[5]}</td>
                  <td>
                    {entry[7] & IS_REFERENCE ? <OrangeStar /> : null}
                    {entry[7] & IS_SUPPRESSED ? <RedX /> : null}
                  </td>
                  <td>
                    <a href={launchUrl(entry)}>JBrowse</a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {results.length > 0 && statusLegend}
      {results.length > 0 && (
        <Pagination
          pageIndex={clampedPage}
          pageSize={pageSize}
          pageCount={pageCount}
          totalRows={results.length}
          rowsOnPage={pagedResults.length}
          onPageChange={setPage}
          tableRef={tableRef}
          onPageSizeChange={setPageSize}
        />
      )}
    </div>
  )
}
