import '../styles/ui.css'
import '../styles/proteinBrowser.css'

import { useEffect, useEffectEvent, useRef, useState } from 'react'

import { useSpeciesResolution } from '../hooks/useSpeciesResolution.ts'
import { readFlag, writeFlag } from '../lib/localFlag.ts'
import { LIVE_QUERY, useSWRImmutable } from '../lib/swr.ts'
import { errorText } from './ErrorMessage.tsx'
import GeneCombobox from './GeneCombobox.tsx'
import ProteinResults, { type Opens } from './ProteinResults.tsx'
import { parseGeneQuery } from './focus.ts'
import {
  compareFromParams,
  focusFromParams,
  focusToParams,
  furtherExamples,
  showcaseExamples,
} from './geneExamples.ts'
import { taxonSymbols } from './geneSearch.ts'
import { fetchGeneStructure } from './geneStructure.ts'
import { NoSuchGene } from './noSuchGene.ts'
import { HUMAN } from './proteinSession.ts'
import { PROTEIN_SPECIES, knownTaxon } from './referenceSpecies.ts'

// client:only island, so window is available for the shareable link. Any
// taxon is a reference, as on /gene, which links here with whatever species
// it was showing.
function paramsFromUrl() {
  const p = new URLSearchParams(window.location.search)
  return {
    gene: p.get('gene')?.trim() ?? '',
    ref: knownTaxon(p.get('ref') ?? '') ?? 9606,
    focus: focusFromParams(p),
    structure: p.get('structure')?.toLowerCase(),
    compare: compareFromParams(p),
  }
}

// The same shape written onto the page, so what is on screen stays a link. A
// submission starts it over as a history entry of its own, for Back to return to
// the gene before; a later focus edits it in place (ProteinResults).
function pushProteinUrl(symbol: string, taxId: number, opens: Opens) {
  const p = new URLSearchParams({ gene: symbol, ref: String(taxId) })
  focusToParams(opens.focus, p)
  if (opens.structure) {
    p.set('structure', opens.structure)
  }
  if (opens.compare) {
    p.set('compare', opens.compare)
  }
  if (`?${p}` !== window.location.search) {
    window.history.pushState(null, '', `?${p}`)
  }
}

// Whether this reader keeps Advanced open. No link sets it.
const ADVANCED_KEY = 'jb2hubs:proteinAdvanced'

export default function ProteinBrowser() {
  // `query` is the submitted search and the SWR key, seeded from the url so a
  // shared link resolves on mount; `gene` is what is in the box.
  const [arrival] = useState(paramsFromUrl)
  const [advanced, setAdvanced] = useState(() => readFlag(ADVANCED_KEY))
  const [query, setQuery] = useState({ gene: arrival.gene, ref: arrival.ref })
  const [gene, setGene] = useState(query.gene)
  // Advanced's species box is free text, resolved on submit through NCBI
  // Taxonomy unless it names a suggested species.
  const [typedSpecies, setTypedSpecies] = useState<string>()
  const species = useSpeciesResolution()
  // What the results open on: the link's focus and structures on arrival, a
  // chip's after a click, the variant typed after a gene, or nothing.
  const [opens, setOpens] = useState<Opens>(arrival)
  // Keys the results, so resubmitting the gene on screen (its chip again, say)
  // starts them over.
  const [submission, setSubmission] = useState(0)
  // The lookup in flight, so a replaced query gives up the NCBI requests it
  // still has queued instead of holding them ahead of the new one. Its abort
  // lands as an error on the replaced query's key, which nothing shows.
  const resolving = useRef<{ key: string; controller: AbortController }>(
    undefined,
  )

  const {
    data,
    error,
    isLoading: loading,
    mutate: retry,
  } = useSWRImmutable(
    query.gene ? (['protein-gene', query.gene, query.ref] as const) : null,
    ([, sym, ref]) => {
      const key = `${sym}:${ref}`
      if (resolving.current?.key !== key) {
        resolving.current?.controller.abort()
      }
      const controller = new AbortController()
      resolving.current = { key, controller }
      return fetchGeneStructure(sym, ref, controller.signal)
    },
    LIVE_QUERY,
  )

  // A GeneID is one species' gene, whatever species a link pairs it with
  const taxId = data && /^\d+$/.test(query.gene) ? data.taxId : query.ref

  // Back and Forward: what the url now names, as on arrival.
  const onPopState = useEffectEvent(() => {
    const link = paramsFromUrl()
    species.drop()
    setTypedSpecies(undefined)
    setGene(link.gene)
    setOpens(link)
    setSubmission(n => n + 1)
    setQuery({ gene: link.gene, ref: link.ref })
  })
  useEffect(() => {
    const listener = () => {
      onPopState()
    }
    window.addEventListener('popstate', listener)
    return () => {
      window.removeEventListener('popstate', listener)
    }
  }, [])

  // Submits a query. The same query again is a no-op for SWR — an equal key is
  // not a refetch — so a failed one is re-run explicitly.
  const run = (rawQuery: string, ref: number, next: Opens = {}) => {
    const sym = rawQuery.trim()
    if (sym) {
      species.drop()
      setOpens(next)
      setSubmission(n => n + 1)
      setGene(sym)
      if (sym === query.gene && ref === query.ref) {
        if (error) {
          void retry()
        }
      } else {
        setQuery({ gene: sym, ref })
      }
      pushProteinUrl(sym, ref, next)
    }
  }

  // The gene in the species the box names, and the variant typed after it. The
  // species box keeps what was typed; a chip, which belongs to the species
  // already on screen, puts that species' name back.
  const submit = (text: string) => {
    const { gene: symbol, focus } = parseGeneQuery(text)
    if (symbol) {
      const typed = advanced ? typedSpecies : undefined
      species.resolve(
        typed ?? '',
        typed === undefined ? taxId : knownTaxon(typed),
        ref => {
          run(symbol, ref, { focus })
        },
      )
    }
  }

  // The showcase across species, then the rest of the species on screen's own
  // chips. Advanced is settings and changes neither.
  const showcase = showcaseExamples()
  const speciesChips = furtherExamples(taxId)
  const typed = advanced ? typedSpecies : undefined
  const submittedSpecies =
    PROTEIN_SPECIES.find(s => s.taxId === taxId)?.label ??
    data?.organism ??
    String(taxId)
  const speciesText = typed ?? submittedSpecies
  const canSearch = !!gene.trim() && !!speciesText.trim() && !species.pending

  return (
    <div>
      <form
        className="ui-form"
        onSubmit={e => {
          e.preventDefault()
          if (canSearch) {
            submit(gene)
          }
        }}
      >
        <GeneCombobox
          value={gene}
          placeholder="Gene or variant, e.g. TP53 R248Q"
          suggest={taxonSymbols(
            typed === undefined ? taxId : (knownTaxon(typed) ?? taxId),
          )}
          onChange={v => {
            setGene(v)
          }}
          onSubmit={symbol => {
            if (speciesText.trim() && !species.pending) {
              submit(symbol)
            }
          }}
        />
        {advanced && (
          <>
            <input
              className="ui-select"
              list="protein-species"
              value={speciesText}
              onChange={e => {
                setTypedSpecies(e.target.value)
              }}
              aria-label="Reference species"
              placeholder="Species name or taxid"
              title="Any species name or NCBI taxon id, with a genome this site hosts"
            />
            <datalist id="protein-species">
              {PROTEIN_SPECIES.map(s => (
                <option
                  key={s.taxId}
                  value={s.label}
                />
              ))}
            </datalist>
          </>
        )}
        <button
          type="submit"
          className="ui-btn"
          disabled={!canSearch}
        >
          Search
        </button>
        <label className="pb-advanced-switch">
          <input
            type="checkbox"
            checked={advanced}
            onChange={e => {
              setAdvanced(e.target.checked)
              writeFlag(ADVANCED_KEY, e.target.checked)
            }}
          />
          Advanced
        </label>
      </form>

      {species.error ? (
        <p className="ui-error">{errorText(species.error)}</p>
      ) : null}

      {[showcase, speciesChips].map(
        (row, i) =>
          row.length > 0 && (
            <div
              key={i}
              className="pb-examples"
            >
              {i === 1 && (
                <span className="pb-chip-species">
                  More in {submittedSpecies}:
                </span>
              )}
              {row.map(ex => (
                <button
                  key={`${ex.taxId}-${ex.symbol}-${ex.tag}`}
                  className="ui-chip-btn"
                  title={ex.note}
                  onClick={() => {
                    setTypedSpecies(undefined)
                    run(ex.symbol, ex.taxId, ex)
                  }}
                >
                  {ex.symbol}
                  {ex.tag && (
                    <span className="pb-chip-species"> · {ex.tag}</span>
                  )}
                </button>
              ))}
            </div>
          ),
      )}

      {(loading || species.pending) && (
        <p
          className="ui-hint"
          role="status"
        >
          Resolving…
        </p>
      )}
      {!loading && error instanceof NoSuchGene ? (
        // The box names no species outside Advanced, and a chip may have
        // changed it, so the answer says which was searched.
        <p className="ui-error">
          No {error.query} in{' '}
          {/^\d+$/.test(submittedSpecies)
            ? `taxon ${submittedSpecies}`
            : submittedSpecies}
          .{' '}
          {query.ref !== HUMAN && (
            <button
              className="ui-linkbtn"
              onClick={() => {
                setTypedSpecies(undefined)
                run(query.gene, HUMAN, { focus: opens.focus })
              }}
            >
              Search human
            </button>
          )}
        </p>
      ) : !loading && error ? (
        <p className="ui-error">
          {errorText(error)}{' '}
          <button
            className="ui-linkbtn"
            onClick={() => {
              void retry()
            }}
          >
            Try again
          </button>
        </p>
      ) : null}

      {data && (
        // Remounted per submission, which is what drops a previous gene's
        // alignment request and focus without an effect.
        <ProteinResults
          key={`${query.gene}:${query.ref}:${submission}`}
          structure={data}
          taxId={taxId}
          advanced={advanced}
          opens={opens}
        />
      )}
    </div>
  )
}
