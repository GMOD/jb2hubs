import '../styles/gene.css'

import { useLineages } from '../hooks/useLineages.ts'
import { useOrthologs } from '../hooks/useOrthologs.ts'
import { useUrlState } from '../hooks/useUrlState.ts'
import ErrorWithRetry from './ErrorWithRetry.tsx'
import OrthologResultsTable from './OrthologResultsTable.tsx'
import OrthologStatus, { GroupingHint } from './OrthologStatus.tsx'
import { DEFAULT_SCOPE, ORTHOLOG_SCOPES, scopeById } from './orthologClades.ts'

import type { GeneIdentity } from './geneHub.ts'

// /orthologs' answer: the full table, under the clade NCBI is asked about
// (?scope=). /gene draws OrthologPreview instead.
export default function OrthologSection({
  identity,
}: {
  identity: GeneIdentity
}) {
  const { symbol, geneId, refTaxId } = identity
  const [scopeParam, setScopeParam] = useUrlState('scope', DEFAULT_SCOPE.id)
  const scope = scopeById(scopeParam)
  const answer = useOrthologs(identity, scope)
  const results = answer.orthologs.data?.results ?? []
  const { lineages, error, waiting, retry } = useLineages(
    identity,
    scope,
    results,
  )
  const drawn = results.length > 0 && !waiting

  const scopeControl = (
    <label className="gene-scope">
      Limit to{' '}
      <select
        className="ui-select"
        value={scope.id}
        onChange={e => {
          setScopeParam(e.target.value)
        }}
        title="Ask NCBI for orthologs in one clade only — a smaller, faster answer than every species"
      >
        {ORTHOLOG_SCOPES.map(s => (
          <option
            key={s.id}
            value={s.id}
          >
            {s.label}
          </option>
        ))}
      </select>
    </label>
  )

  return (
    <section className="gene-section">
      {!drawn && <div className="orthologs-toolbar">{scopeControl}</div>}
      <OrthologStatus
        symbol={symbol}
        scope={scope}
        answer={answer}
      />
      {waiting && <GroupingHint species={results.length} />}
      {drawn && (
        <>
          <ErrorWithRetry
            error={error}
            onRetry={retry}
            className="ui-hint"
            context="The species are not grouped by clade"
          />
          <OrthologResultsTable
            // Remounted per gene and scope, which is what drops the previous
            // answer's filter text, ticks and open clades.
            key={`${geneId}:${refTaxId}:${scope.id}`}
            symbol={symbol}
            results={results}
            refTaxId={refTaxId}
            refResult={answer.refRow}
            drilldown={answer.drilldown}
            lineages={lineages}
            toolbarStart={scopeControl}
          />
        </>
      )}
    </section>
  )
}
