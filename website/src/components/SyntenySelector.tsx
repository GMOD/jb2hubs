import '../styles/ui.css'
import '../styles/synteny.css'

import { useCallback, useMemo, useState } from 'react'

import { checked } from 'hubtools/guards'

import { useUrlState } from '../hooks/useUrlState.ts'
import { fetchJson } from '../lib/fetchJson.ts'
import { loadMainSequences } from '../lib/mainSequences.ts'
import { LIVE_QUERY, useSWRImmutable } from '../lib/swr.ts'
import {
  chooseSecondAssembly,
  createStaticCatalog,
  isSyntenyCatalogData,
  pickDefaultTrack,
} from '../lib/syntenyCatalog.ts'
import { assemblyOptions, availableExamples } from '../lib/syntenyExamples.ts'
import syntenyTracksUrl from '../syntenyTracks.json?url'
import Autocomplete from './Autocomplete.tsx'
import OpenInDesktop from './OpenInDesktop.tsx'
import { taxonIdOf } from './genePlacements.ts'
import {
  encodeGeneRef,
  geneBySymbol,
  parseGeneRef,
  queryGenes,
  resolveGenePair,
  resolveGenesIn,
} from './geneSearch.ts'
import { dotplotUrl } from './jbrowseLinks.ts'
import {
  MAX_GENOMES,
  isNcbiFirst,
  parseAlso,
  planMultiLaunch,
} from './multiSyntenyLaunch.ts'
import { loadStore } from './orthologDb.ts'
import {
  alignmentNote,
  encodeSyntenyRegion,
  isForeignGene,
  parseSyntenyRegion,
  planSyntenyLaunch,
  typedRegion,
} from './syntenyLaunch.ts'

import type { SyntenyCatalogData } from '../lib/syntenyCatalog.ts'
import type { SyntenyExample } from '../lib/syntenyExamples.ts'
import type { ReactNode } from 'react'

interface Props {
  data: SyntenyCatalogData
}

// The catalog is a static asset rather than island props: serialized into the
// page it was ~950 KB of inline HTML, fetched it is one cacheable file.
export default function SyntenySelector() {
  const { data, error } = useSWRImmutable(
    syntenyTracksUrl,
    async (url: string) =>
      checked(await fetchJson(url), isSyntenyCatalogData, url),
  )
  const failure = String(error)
  return data ? (
    <SyntenyPicker data={data} />
  ) : (
    <p className="synteny-hint">
      {error
        ? `Could not load the synteny catalog (${failure}).`
        : 'Loading the synteny catalog…'}
    </p>
  )
}

const lookupFailed = (failure: string, retry: () => void) => (
  <>
    {`Gene lookup failed (${failure}). `}
    <button
      type="button"
      className="ui-linkbtn"
      onClick={retry}
    >
      Retry
    </button>
  </>
)

function SyntenyPicker({ data }: Props) {
  // URL state makes the link shareable: the pair, and the gene as
  // "<NCBI GeneID>:<symbol>" so a load re-resolves the ortholog without a search.
  const [species1Param, setSpecies1] = useUrlState('assembly', '')
  const [species2Param, setSpecies2] = useUrlState('assembly2', '')
  // Every assembly past the pair, which the first one's multi-way star draws
  const [alsoParam, setAlso] = useUrlState('also', '')
  const [adding, setAdding] = useState(false)
  const [geneValue, setGeneValue] = useUrlState('gene', '')
  const [regionValue, setRegionValue] = useUrlState('region', '')

  const catalog = useMemo(() => createStaticCatalog(data), [data])
  const nameOf = (id: string) => data.assemblyInfo[id]?.commonName ?? id

  // Every list is a filter over the fetched catalog, so it is derived during
  // render rather than mirrored into state by an effect. The URL is validated
  // the same way: a link naming an assembly the catalog does not list reads as
  // nothing chosen, rather than a half-selected pair, and a first assembly with
  // one partner has that partner as its second. The page still names a link's
  // assembly2 that the lone partner replaced.
  const assemblies = useMemo(() => catalog.listAssemblies(), [catalog])
  const species1 = assemblies.some(a => a.id === species1Param)
    ? species1Param
    : ''
  const partners = useMemo(
    () => (species1 ? catalog.listPartners(species1) : []),
    [catalog, species1],
  )
  const species2 = chooseSecondAssembly(partners, species2Param)
  const lanes = useMemo(
    () => (species1 ? catalog.listLanes(species1) : []),
    [catalog, species1],
  )
  const laneIds = lanes.map(a => a.id)
  const starred = laneIds.includes(species2)
  const { kept: also, ignored: ignoredAlso } = parseAlso(
    alsoParam,
    [species1, species2],
    starred ? laneIds : [],
  )
  const many = also.length > 0
  const unlistedParams = [species1Param, species2Param].filter(
    param => param && !assemblies.some(a => a.id === param),
  )
  const unpairedParam =
    species1 &&
    species2Param !== species2 &&
    assemblies.some(a => a.id === species2Param)
      ? species2Param
      : ''
  const tracks =
    species1 && species2 ? catalog.listTracks(species1, species2) : []

  const taxon1 = data.assemblyInfo[species1]?.taxonId
  const taxon2 = data.assemblyInfo[species2]?.taxonId
  // The gene is searched in the first assembly's taxon, so the box shows as
  // soon as that has one, and a gene can be picked before a partner.
  const canSearchGenes = taxon1 !== undefined
  const geneRef = parseGeneRef(geneValue)
  const bareSymbol = geneRef ? '' : geneValue
  const named = useSWRImmutable(
    bareSymbol && taxon1 !== undefined
      ? (['gene-symbol', bareSymbol, taxon1] as const)
      : null,
    ([, symbol, taxon]) => geneBySymbol(symbol, taxon),
    LIVE_QUERY,
  )
  const gene = canSearchGenes ? (geneRef ?? named.data) : undefined
  const linkedRegion = parseSyntenyRegion(regionValue)
  const region =
    !gene && [species1, species2].includes(linkedRegion?.assembly ?? '')
      ? linkedRegion
      : undefined

  // The gene and its ortholog in the second taxon, keyed on exactly the inputs
  // they answer for: a response for an earlier gene or partner can never land
  // on the current pair, and a failed request is an error rather than "no
  // ortholog".
  const pair = useSWRImmutable(
    gene && taxon1 !== undefined && taxon2 !== undefined
      ? (['gene-pair', gene.geneId, taxon1, taxon2] as const)
      : null,
    async ([, geneId, t1, t2]) => {
      const [genes, store] = await Promise.all([
        resolveGenePair(geneId, t1, t2),
        loadStore(),
      ])
      return { ...genes, store }
    },
    LIVE_QUERY,
  )
  const sameTaxon = taxon1 === taxon2
  const ortholog = pair.data?.ortholog
  // The gene sits on the row of its own taxon: the first, until a swap.
  const searchedTaxon = pair.data?.gene ? taxonIdOf(pair.data.gene) : taxon1

  const selectedTrack = pickDefaultTrack(tracks, species1)
  const launchAssemblies = [species1, species2].map(id => ({
    id,
    taxonId: data.assemblyInfo[id]?.taxonId,
    geneTrack: data.assemblyInfo[id]?.geneTrack ?? '',
  }))
  const launch =
    species1 && species2 && selectedTrack
      ? planSyntenyLaunch({
          assemblies: launchAssemblies,
          trackId: selectedTrack.trackId,
          symbol: gene?.symbol,
          resolved: pair.data,
          region,
        })
      : undefined
  // Each genome of a multi-way view whose gene is placed by NCBI's ortholog
  const starTaxa = many
    ? also
        .concat(species2)
        .flatMap(id => data.assemblyInfo[id]?.taxonId ?? [])
        .filter(isNcbiFirst)
        .toSorted((a, b) => a - b)
    : []
  const starGenes = useSWRImmutable(
    many && gene && taxon1 !== undefined
      ? (['gene-star', gene.geneId, taxon1, ...starTaxa] as const)
      : null,
    async ([, geneId, ...taxa]) => {
      const [genes, store] = await Promise.all([
        resolveGenesIn(geneId, taxa),
        loadStore(),
      ])
      return { genes, store }
    },
    LIVE_QUERY,
  )
  const multi = many
    ? planMultiLaunch({
        anchor: {
          id: species1,
          taxonId: taxon1,
          geneTrack: data.assemblyInfo[species1]?.geneTrack ?? '',
        },
        lanes: [species2, ...also].map(id => ({
          id,
          taxonId: data.assemblyInfo[id]?.taxonId,
        })),
        chains: Object.fromEntries(
          [species2, ...also].map(id => [
            id,
            pickDefaultTrack(catalog.listTracks(species1, id), species1)?.chain,
          ]),
        ),
        region,
        ...starGenes.data,
      })
    : undefined
  const alignedId = launch?.alignedAssembly ?? ''
  // A fallback placement opens a different view than the lookup settles on.
  const launchUrl = many
    ? (multi?.url ?? null)
    : launch && !pair.isLoading && !named.isLoading
      ? launch.url
      : null

  // A dotplot shows the whole of both genomes whatever the box holds. It is
  // offered once both have their chromosomes, and not for a genome that is in
  // too many pieces to have any.
  const sizes = [species1, species2].map(
    id => data.assemblyInfo[id]?.chromSizes,
  )
  const chromosomes = useSWRImmutable(
    selectedTrack && sizes[0] && sizes[1]
      ? (['main-sequences', sizes[0], sizes[1]] as const)
      : null,
    ([, a, b]) => Promise.all([loadMainSequences(a), loadMainSequences(b)]),
  )
  const [across, up] = chromosomes.data ?? []
  const dotplot =
    selectedTrack && across && up
      ? dotplotUrl(
          [
            { assembly: species1, sequences: across },
            { assembly: species2, sequences: up },
          ],
          selectedTrack.trackId,
        )
      : undefined

  // What a multi-way view needs or did with the gene box
  function multiNote(): ReactNode {
    if (starGenes.isLoading) {
      return `Finding ${gene?.symbol}…`
    }
    const failure = String(starGenes.error)
    if (starGenes.error !== undefined) {
      return lookupFailed(failure, () => void starGenes.mutate())
    }
    if (!multi && region) {
      return `This region is of ${nameOf(region.assembly)}: a multi-way view opens at a gene or region of ${nameOf(species1)}.`
    }
    if (!multi) {
      return `Pick a gene or region of ${nameOf(species1)}: a multi-way view opens at one place.`
    }
    return multi.moved
      .map(
        ({ picked, drawn }) =>
          `${nameOf(picked)} opens on ${drawn}, where NCBI places ${gene?.symbol}.`,
      )
      .join(' ')
  }

  function geneNote(): ReactNode {
    const failure = String(named.error)
    if (bareSymbol && !gene) {
      return named.isLoading
        ? `Finding ${bareSymbol}…`
        : named.error === undefined
          ? `No gene of ${nameOf(species1)} is named ${bareSymbol}.`
          : lookupFailed(failure, () => void named.mutate())
    }
    return many ? multiNote() : orthologNote()
  }

  const readRegion = useCallback(
    (text: string) => {
      const loc = typedRegion(text)
      return loc
        ? {
            value: encodeSyntenyRegion({ assembly: species1, loc }),
            label: loc,
          }
        : undefined
    },
    [species1],
  )

  function orthologNote(): ReactNode {
    if (region && species2) {
      const other = region.assembly === species1 ? species2 : species1
      return `${other} opens on what aligns to it.`
    }
    if (!gene || taxon2 === undefined) {
      return ''
    }
    if (pair.isLoading) {
      return sameTaxon
        ? `Finding ${gene.symbol}…`
        : `Finding ${gene.symbol} ortholog…`
    }
    const failure = String(pair.error)
    if (pair.error !== undefined) {
      return (
        <>
          {`${sameTaxon ? 'Gene' : 'Ortholog'} lookup failed (${failure}). `}
          {alignedId
            ? `${nameOf(alignedId)} will be placed by alignment.`
            : 'The view will open without the gene’s neighborhood.'}{' '}
          <button
            type="button"
            className="ui-linkbtn"
            onClick={() => {
              void pair.mutate()
            }}
          >
            Retry
          </button>
        </>
      )
    }
    if (isForeignGene(pair.data)) {
      return `${gene.symbol} is a gene of neither species, so the view opens on the whole genomes.`
    }
    if (sameTaxon) {
      return ''
    }
    if (alignedId) {
      return alignmentNote({
        symbol: gene.symbol,
        ortholog: ortholog?.symbol,
        alignedName: nameOf(alignedId),
        alignedId,
      })
    }
    return ortholog ? `${gene.symbol} → ${ortholog.symbol}` : ''
  }
  // Gene-name typeahead in the first assembly's taxon. Each option carries the
  // NCBI gene id so selection can resolve the ortholog in the second taxon —
  // so a suggestion mygene holds without one is dropped rather than offered as
  // a choice that could not resolve. A failed search rejects, and the box shows
  // it as the error it was rather than as "no gene by that name".
  const queryGeneOptions = useCallback(
    async (search: string) => {
      const typed = readRegion(search)
      if (typed) {
        return { options: [typed] }
      }
      const hits = taxon1 === undefined ? [] : await queryGenes(search, taxon1)
      return {
        options: hits.flatMap(h =>
          h.geneId
            ? [{ value: encodeGeneRef(h.geneId, h.symbol), label: h.symbol }]
            : [],
        ),
      }
    },
    [taxon1, readRegion],
  )

  const handlePlaceChange = (value: string) => {
    const isRegion = parseSyntenyRegion(value) !== undefined
    setGeneValue(isRegion ? '' : value)
    setRegionValue(isRegion ? value : '')
  }

  const handleSpecies1Change = (value: string) => {
    setSpecies1(value)
    setSpecies2('')
    setAlso('')
    setAdding(false)
    handlePlaceChange('')
  }

  // A new partner keeps a gene of the first assembly's taxon, which may have
  // been picked before any partner. After a swap the gene is the second row's,
  // and goes with it when that row changes species.
  const handleSpecies2Change = (value: string) => {
    setSpecies2(value)
    const keeps = laneIds.includes(value)
    setAlso(keeps ? also.filter(id => id !== value).join(',') : '')
    if (!keeps) {
      setAdding(false)
    }
    if (region && region.assembly !== species1) {
      setRegionValue('')
    }
    if (
      searchedTaxon !== taxon1 &&
      data.assemblyInfo[value]?.taxonId !== searchedTaxon
    ) {
      setGeneValue('')
    }
  }

  // The gene or region stays, and its panel moves with it.
  // A symbol from the link names a gene of the first species, so it is kept by
  // its id.
  const handleSwap = () => {
    setAdding(false)
    if (bareSymbol && gene) {
      setGeneValue(encodeGeneRef(gene.geneId, gene.symbol))
    }
    setSpecies1(species2)
    setSpecies2(species1)
  }

  const examples = useMemo(() => availableExamples(catalog), [catalog])

  const handleExample = (example: SyntenyExample) => {
    setSpecies1(example.assembly)
    setSpecies2(example.assembly2)
    setAlso('')
    setAdding(false)
    handlePlaceChange(example.gene)
  }

  const species1Options = useMemo(
    () => assemblyOptions(assemblies),
    [assemblies],
  )
  const species2Options = useMemo(() => assemblyOptions(partners), [partners])
  const laneOptions = useMemo(() => assemblyOptions(lanes), [lanes])
  const canAdd = starred && !adding && also.length + 2 < MAX_GENOMES

  return (
    <div className="synteny-selector">
      {examples.length > 0 && (
        <div
          className="synteny-examples"
          role="group"
          aria-label="Example comparisons"
        >
          Try
          {examples.map(example => (
            <button
              key={example.label}
              type="button"
              className="ui-linkbtn"
              onClick={() => {
                handleExample(example)
              }}
            >
              {example.label}
            </button>
          ))}
        </div>
      )}

      <div className="synteny-pair">
        <div className="synteny-field">
          <label htmlFor="species1">First assembly</label>
          <Autocomplete
            id="species1"
            options={species1Options}
            value={species1}
            onChange={value => {
              handleSpecies1Change(value)
            }}
            placeholder={`Type to search ${assemblies.length} assemblies…`}
          />
        </div>

        {species1 && species2 && !many ? (
          <button
            type="button"
            className="synteny-swap"
            onClick={() => {
              handleSwap()
            }}
            aria-label="Swap assemblies"
            title="Swap"
          >
            ⇄
          </button>
        ) : (
          <span className="synteny-swap-slot" />
        )}

        <div className="synteny-field">
          <label htmlFor="species2">Second assembly</label>
          <Autocomplete
            id="species2"
            options={species2Options}
            value={species2}
            onChange={value => {
              handleSpecies2Change(value)
            }}
            placeholder={
              species1
                ? `Type to search ${partners.length} comparable assemblies…`
                : 'Choose a first assembly'
            }
            disabled={!species1}
          />
        </div>
      </div>

      {(many || adding) && (
        <div className="synteny-also">
          {[...also, ...(adding ? [''] : [])].map((id, i) => (
            <div
              key={id || 'new'}
              className="synteny-field"
            >
              <label htmlFor={`also-${i}`}>Also compare</label>
              <Autocomplete
                id={`also-${i}`}
                autoFocus={id === ''}
                options={laneOptions.filter(
                  o =>
                    o.value === id ||
                    ![species1, species2, ...also].includes(o.value),
                )}
                value={id}
                onChange={value => {
                  const next = id
                    ? also.map(a => (a === id ? value : a))
                    : [...also, value]
                  setAlso(next.filter(Boolean).join(','))
                  setAdding(false)
                }}
                placeholder="Type to search assemblies…"
              />
            </div>
          ))}
        </div>
      )}
      {canAdd && (
        <button
          type="button"
          className="ui-linkbtn synteny-add"
          onClick={() => {
            setAdding(true)
          }}
        >
          Add a genome
        </button>
      )}

      {ignoredAlso.length > 0 && species2 && (
        <p className="synteny-hint">
          Ignored {ignoredAlso.map(p => `“${p}”`).join(' and ')} from the link:
          a multi-way view of {nameOf(species1)} takes at most {MAX_GENOMES}{' '}
          genomes, each aligned to it.
        </p>
      )}
      {unlistedParams.length > 0 && (
        <p className="synteny-hint">
          Ignored {unlistedParams.map(p => `“${p}”`).join(' and ')} from the
          link: not an assembly with a synteny comparison.
        </p>
      )}
      {unpairedParam && (
        <p className="synteny-hint">
          Ignored “{unpairedParam}” from the link: it has no synteny comparison
          with {nameOf(species1)}.
        </p>
      )}

      {canSearchGenes && (
        <div className="synteny-field synteny-gene">
          <label htmlFor="gene">Center on gene or region</label>
          <Autocomplete
            id="gene"
            key={`gene-${species1}`}
            options={
              gene
                ? [{ value: geneValue, label: gene.symbol }]
                : region
                  ? [{ value: regionValue, label: region.loc }]
                  : []
            }
            queryOptions={queryGeneOptions}
            readText={readRegion}
            value={region ? regionValue : geneValue}
            onChange={handlePlaceChange}
            placeholder={`Whole genome (or a gene or region of ${species1})…`}
          />
          <div
            className="synteny-gene-note"
            aria-live="polite"
          >
            {geneNote()}
          </div>
        </div>
      )}

      <div className="synteny-actions">
        {launchUrl ? (
          <>
            <a
              href={launchUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="ui-btn"
            >
              {many ? 'Open multi-way view →' : 'Open synteny view →'}
            </a>
            <OpenInDesktop
              className="ui-btn-secondary"
              webUrl={launchUrl}
            />
            {dotplot && !many && (
              <a
                href={dotplot}
                target="_blank"
                rel="noopener noreferrer"
                className="synteny-dotplot"
              >
                Whole-genome dotplot
              </a>
            )}
          </>
        ) : (
          <>
            <button
              className="ui-btn"
              disabled
            >
              {many ? 'Open multi-way view →' : 'Open synteny view →'}
            </button>
            {species1 && !species2 && (
              <span className="synteny-hint">
                Choose an assembly to compare with {nameOf(species1)}.
              </span>
            )}
          </>
        )}
      </div>
    </div>
  )
}
