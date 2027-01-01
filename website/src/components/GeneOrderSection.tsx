import '../styles/geneOrder.css'

import { useMemo } from 'react'

import { useDrilldown } from '../hooks/useDrilldown.ts'
import { useUrlState } from '../hooks/useUrlState.ts'
import { LIVE_QUERY, useSWRImmutable } from '../lib/swr.ts'
import ErrorWithRetry from './ErrorWithRetry.tsx'
import MultiSyntenyView from './MultiSyntenyView.tsx'
import { choice } from './geneHub.ts'
import {
  ANCHOR_CHOICES,
  DEFAULT_FLANK_BP,
  DEFAULT_MAX_ANCHORS,
} from './neighborhood.ts'
import { getNeighborhood } from './neighborhoodClient.ts'
import {
  MAX_SPECIES,
  referenceFirst,
  trimNeighborhood,
} from './neighborhoodTrim.ts'
import { ucscSequenceName } from './sequenceNames.ts'

import type { GeneIdentity } from './geneHub.ts'

const INITIAL_SPECIES = 15

const BUILD_NOTE =
  'A gene someone has looked at before lands in about a second; the first build of a gene takes 10–20 s of NCBI lookups and is then cached for everyone.'

export default function GeneOrderSection({
  identity,
}: {
  identity: GeneIdentity
}) {
  const drilldown = useDrilldown()
  const [anchorsParam, setAnchorsParam] = useUrlState(
    'anchors',
    String(DEFAULT_MAX_ANCHORS),
  )
  const [modeParam, setMode] = useUrlState('layout', 'ordinal')
  const mode = modeParam === 'bp' ? 'bp' : 'ordinal'
  const maxAnchors = choice(ANCHOR_CHOICES, anchorsParam, DEFAULT_MAX_ANCHORS)
  const { symbol, geneId, refTaxId } = identity
  const [rowsParam, setRowsParam] = useUrlState(
    'species',
    String(INITIAL_SPECIES),
  )
  const expanded = rowsParam === String(MAX_SPECIES)
  const maxRows = expanded ? MAX_SPECIES : INITIAL_SPECIES

  // Asked for by GeneID, which the assembler passes straight through: the
  // Lambda's cache key names the gene the header names. Sending the symbol had
  // the Lambda resolve it a second time, where a Datasets failure once cached
  // the wrong gene under the right name.
  //
  // keepPreviousData holds the figure on screen while an anchors change
  // rebuilds it. The page keys this section by gene, so a figure of the
  // previous gene is never held.
  const { data, error, isValidating, mutate } = useSWRImmutable(
    ['neighborhood', geneId, refTaxId, maxAnchors],
    ([, g, r, a]) =>
      getNeighborhood(g, r, { maxAnchors: a, flankBp: DEFAULT_FLANK_BP }),
    { ...LIVE_QUERY, keepPreviousData: true },
  )
  // A retry keeps the last error until its answer lands, 10-20 s for a gene not
  // seen before, so while one runs the page says it is building instead.
  const failure = isValidating ? undefined : error
  const current = error ? undefined : data
  const trimmed = useMemo(
    () => (current ? trimNeighborhood(current, maxRows) : undefined),
    [current, maxRows],
  )
  const nb = useMemo(
    () => (trimmed ? referenceFirst(trimmed.nb) : undefined),
    [trimmed],
  )
  const eligible = trimmed?.eligible ?? 0
  const refSpecies = nb?.species.find(sp => sp.taxonId === refTaxId)
  const refGene = refSpecies?.genes.find(g => g.anchorId === geneId)

  const building = isValidating && (
    <p
      className="ui-hint"
      title={BUILD_NOTE}
    >
      Building the {symbol} neighborhood…
    </p>
  )

  const neighbors = (nb?.anchors.length ?? 1) - 1
  const windowHoldsFewer = !isValidating && neighbors < maxAnchors - 1
  const place = refGene
    ? ` on ${refSpecies?.commonName ?? refSpecies?.scientificName ?? 'the reference'} ${ucscSequenceName(refGene)}`
    : ''
  const referenceAlone =
    current !== undefined &&
    current.anchors.length > 1 &&
    current.species.every(sp => sp.taxonId === refTaxId)
  return (
    <section>
      <div className="msv-caption">
        <span>
          {nb && nb.species.length > 0 && (
            <>
              {windowHoldsFewer
                ? `${symbol} and the ${neighbors} protein-coding gene${neighbors === 1 ? '' : 's'} within ±${DEFAULT_FLANK_BP / 1000} kb of it`
                : `${symbol} and its ${neighbors} nearest neighbors`}
              {place} · {nb.species.length} of {eligible} species
            </>
          )}
        </span>
        <span className="msv-controls">
          <label className="msv-option">
            Neighbors
            <select
              className="ui-select"
              value={maxAnchors}
              onChange={e => {
                setAnchorsParam(e.target.value)
              }}
              title="How many of the nearest protein-coding genes to draw beside the query"
            >
              {ANCHOR_CHOICES.map(n => (
                <option
                  key={n}
                  value={n}
                >
                  {n - 1}
                </option>
              ))}
            </select>
          </label>
          <span className="msv-option">
            Spacing
            <span className="msv-modes">
              <button
                className={mode === 'ordinal' ? 'active' : ''}
                aria-pressed={mode === 'ordinal'}
                onClick={() => {
                  setMode('ordinal')
                }}
                title="Each gene in its reference gene's column, distances ignored"
              >
                even
              </button>
              <button
                className={mode === 'bp' ? 'active' : ''}
                aria-pressed={mode === 'bp'}
                onClick={() => {
                  setMode('bp')
                }}
                title="Genes at their genomic positions, at the reference's scale; a row spanning more is shrunk to fit, its span printed at its right end"
              >
                to scale
              </button>
            </span>
          </span>
        </span>
      </div>
      <ErrorWithRetry
        error={failure}
        onRetry={() => {
          void mutate()
        }}
        className="ui-error"
      />
      {!current && !failure && (
        <div className="msv-placeholder">{building}</div>
      )}
      {current && building}
      {nb?.species.length === 0 &&
        !isValidating &&
        (nb.anchors.length === 1 ? (
          <p className="ui-hint">
            No protein-coding gene lies within ±{DEFAULT_FLANK_BP / 1000} kb of{' '}
            {symbol} in the reference.
          </p>
        ) : (
          <p className="ui-hint">
            No species draws two of these genes together.
          </p>
        ))}
      {referenceAlone && !isValidating && (
        <p className="ui-hint">
          NCBI calls no ortholog of {symbol} or its neighbors in another
          species, so there is nothing to compare the reference with.
        </p>
      )}
      {current && nb && nb.species.length > 0 && (
        <>
          <MultiSyntenyView
            neighborhood={nb}
            allSpecies={current.species}
            drilldown={drilldown}
            mode={mode}
          >
            {eligible > INITIAL_SPECIES && (
              <button
                className="ui-linkbtn"
                title="The reference’s closest relatives, the model organisms and a sample of the clades further out"
                onClick={() => {
                  setRowsParam(String(expanded ? INITIAL_SPECIES : MAX_SPECIES))
                }}
              >
                {expanded
                  ? `Show ${INITIAL_SPECIES} species`
                  : `Show ${Math.min(eligible, MAX_SPECIES)} species`}
              </button>
            )}
          </MultiSyntenyView>
          <p className="msv-note">
            A crossing ribbon is a change of gene order.{' '}
            {mode === 'ordinal'
              ? 'A dashed box is a gene found elsewhere in that genome, and a blank is one NCBI has not paired, which may still be there.'
              : 'A gene missing from a row is elsewhere in that genome, or one NCBI has not paired.'}{' '}
            Hover a gene to trace it, click it to open it in JBrowse.
          </p>
        </>
      )}
    </section>
  )
}
