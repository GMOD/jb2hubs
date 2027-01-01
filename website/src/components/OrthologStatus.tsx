import ErrorWithRetry from './ErrorWithRetry.tsx'

import type { useOrthologs } from '../hooks/useOrthologs.ts'
import type { OrthologScope } from './orthologClades.ts'

// The lines above a gene's ortholog rows: the fetch under way, what failed, or
// why there are none
export default function OrthologStatus({
  symbol,
  scope,
  answer,
}: {
  symbol: string
  scope: OrthologScope
  answer: ReturnType<typeof useOrthologs>
}) {
  const { orthologs, refRowError, retryRefRow } = answer
  return (
    <>
      {orthologs.isLoading && (
        <p className="ui-hint">Fetching orthologs of {symbol}…</p>
      )}
      <ErrorWithRetry
        error={orthologs.error}
        onRetry={() => {
          void orthologs.mutate()
        }}
        className="ui-error"
      />
      <ErrorWithRetry
        error={refRowError}
        onRetry={retryRefRow}
        className="ui-error"
        context="The reference species' own row did not load"
      />
      {orthologs.data?.results.length === 0 && (
        <p className="ui-hint">
          {orthologs.data.totalOrthologs > 0
            ? 'NCBI lists orthologs for this gene, but we host none of their genomes'
            : 'NCBI lists no orthologs for this gene'}
          {scope.taxa.length > 0 ? ` within ${scope.label.toLowerCase()}` : ''}.
        </p>
      )}
    </>
  )
}

// What holds the rows' place while the lineages that order them are fetched
export function GroupingHint({ species }: { species: number }) {
  return (
    <p className="ui-hint orthologs-grouping">
      Grouping {species} species by clade…
    </p>
  )
}
