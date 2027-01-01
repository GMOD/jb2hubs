import '../styles/ui.css'
import '../styles/proteinBrowser.css'

import { useState } from 'react'

import { fetchExperimentalStructures } from 'p2s_mapper'

import { useWaited } from '../hooks/useWaited.ts'
import { withDeadline } from '../lib/fetchJson.ts'
import { LIVE_QUERY, useSWRImmutable } from '../lib/swr.ts'
import { errorText } from './ErrorMessage.tsx'
import ErrorWithRetry from './ErrorWithRetry.tsx'
import ProteinLaunchCard from './ProteinLaunchCard.tsx'
import ProteinMap, { type LaneState } from './ProteinMap.tsx'
import { type EditConsequence, editLine } from './editConsequence.ts'
import {
  type ProteinExample,
  exampleShows,
  focusToParams,
  shapeWords,
} from './geneExamples.ts'
import { type GeneStructure, canonicalSequence } from './geneStructure.ts'
import {
  INTERPRO_WAIT_MS,
  contactReads,
  focusedResidue,
  launchFocus,
  launchWaits,
} from './launchReads.ts'
import { loadLaunchAlignment } from './proteinAlignments.ts'
import {
  type Focus,
  type ProteinRegion,
  clauseLine,
  domainHeadline,
  fetchInterProRegions,
  fetchInterfaceRegions,
  fetchLigandSites,
  fetchPdbEntryCount,
  focusLabel,
  presetOf,
  presetProblem,
  rankedByResolution,
  sameFocus,
  toCanonical,
} from './proteinFeatures.ts'
import { residueConsequences } from './proteinLaunch.ts'
import { PDB_ID, honouredPick } from './proteinSession.ts'
import { fetchShapeChange, shapeLine } from './shapeChange.ts'
import { useResidueFacts } from './useResidueFacts.ts'

// What the results open on: a chip's, a link's or a typed variant's.
export type Opens = Pick<ProteinExample, 'focus' | 'structure' | 'compare'>

// What is on screen stays a link, edited in place: a focus or a structure is no
// page of its own for Back to return to.
function editProteinUrl(edit: (p: URLSearchParams) => void) {
  const p = new URLSearchParams(window.location.search)
  edit(p)
  window.history.replaceState(null, '', `?${p}`)
}

// Regions PDBe-KB serves by the half megabyte, read when the reader asks for
// them or a chip or link names one, and asked again after a failure. `eager`
// reads the data for a sentence without showing the map's lane.
function useOnRequest(
  name: string,
  uniprotId: string | undefined,
  fetcher: (uniprotId: string) => Promise<ProteinRegion[]>,
  preset: boolean,
  eager: boolean,
) {
  const [wanted, setWanted] = useState(preset)
  const { data, error, isLoading, mutate } = useSWRImmutable(
    uniprotId && (wanted || eager) ? ([name, uniprotId] as const) : null,
    ([, id]) => fetcher(id),
    LIVE_QUERY,
  )
  return {
    data,
    error,
    loading: isLoading,
    wanted,
    request: () => {
      if (error) {
        void mutate()
      }
      setWanted(true)
    },
  }
}

// What a lane shows of such a read. Its regions name the PDB entry each opens,
// so it waits for the entry list that orders them.
function laneState(
  read: ReturnType<typeof useOnRequest>,
  ranked: ProteinRegion[] | undefined,
  listing: boolean,
): LaneState {
  return !read.wanted
    ? { status: 'idle' }
    : read.loading || listing
      ? { status: 'loading' }
      : read.error
        ? { status: 'error', message: errorText(read.error) }
        : { status: 'loaded', regions: ranked ?? [] }
}

// Everything downstream of a resolved gene. The page is a launcher, so the
// session card leads with the one primary action, and the protein map under it
// is where the session's focus is chosen. The alignment is not drawn here, only
// loaded, because it is what the launched session carries. What is read, and
// what Open waits for, is decided in launchReads.ts.
export default function ProteinResults({
  structure,
  taxId,
  advanced,
  opens,
}: {
  structure: GeneStructure
  taxId: number
  advanced: boolean
  opens: Opens
}) {
  const { symbol, uniprotId } = structure
  const preset = opens.focus
  const canonical = canonicalSequence(structure)

  // InterPro's regions, on the query protein alone, so they are on screen in a
  // second or two when it answers. Past INTERPRO_WAIT_MS, or after a failure,
  // the launch goes on without them, and a late answer still draws them.
  const {
    data: regions,
    error: regionsError,
    isLoading: regionsLoading,
    mutate: retryRegions,
  } = useSWRImmutable(
    uniprotId ? (['interpro-regions', uniprotId] as const) : null,
    ([, id]) => fetchInterProRegions(id),
    LIVE_QUERY,
  )
  const [regionsRetried, setRegionsRetried] = useState(false)
  const interproLate =
    useWaited(regionsLoading, INTERPRO_WAIT_MS) || regionsRetried
  const onRetryRegions = () => {
    setRegionsRetried(true)
    void retryRegions()
  }

  // what the map and a typed residue are numbered on: the canonical, else
  // the last InterPro region's end
  const proteinLength =
    canonical?.length ??
    (regions?.length ? Math.max(...regions.map(r => r.end)) : undefined)
  const [picked, setPicked] = useState<Focus | null>()
  const problem = presetProblem(preset, canonical, proteinLength)
  const choice = { preset, picked, problem }
  const residue = focusedResidue(choice)

  // The partner and ligand lists are PDBe's and run to half a megabyte on a
  // well-studied protein, so contactReads says which are read unasked, and
  // that waits on PDBe's entry count.
  const {
    data: entryCount,
    error: entryCountError,
    isLoading: counting,
  } = useSWRImmutable(
    uniprotId && residue !== undefined
      ? (['pdbe-entries', uniprotId] as const)
      : null,
    ([, id]) => fetchPdbEntryCount(id),
    LIVE_QUERY,
  )
  const contacts = contactReads(preset, residue, entryCount)
  const partnerRead = useOnRequest(
    'pdbe-interfaces',
    uniprotId,
    fetchInterfaceRegions,
    !!preset?.partner,
    contacts.forResidue,
  )
  const ligandRead = useOnRequest(
    'pdbe-ligand-sites',
    uniprotId,
    fetchLigandSites,
    !!preset?.ligand,
    contacts.forResidue,
  )
  // The structure named by the chip, the link or a pick in Advanced. A new
  // focus starts it over, since the entry may not cover the new focus and a
  // partner's complex is the point of focusing on it.
  const [structureChoice, setStructureChoice] = useState(opens.structure)
  // A second entry to lay on it, which shows what changes shape. It needs a PDB
  // entry to lie on, so it goes when that does.
  const [compareWith, setCompareWith] = useState(opens.compare)
  const base =
    structureChoice && PDB_ID.test(structureChoice)
      ? structureChoice
      : undefined
  const pair = base && compareWith ? ([base, compareWith] as const) : undefined
  const shape = useSWRImmutable(
    pair ? (['shape-change', structure.geneId, ...pair] as const) : null,
    ([, , a, b]) => fetchShapeChange(structure.proteinSequence, [a, b]),
    LIVE_QUERY,
  )
  const comparing = !!pair && !shape.error
  const words = pair && shapeWords(taxId, symbol, pair)
  const hasModel = structure.alphafold.length > 0
  const structureNamed = !!honouredPick(structureChoice, hasModel)
  // RCSB's entries: Advanced's Structure select, what opens where there is no
  // model, and the resolutions that decide which entry shows a contact.
  const {
    data: experimental,
    error: listError,
    isLoading: listing,
    mutate: retryList,
  } = useSWRImmutable(
    uniprotId &&
      (advanced ||
        !hasModel ||
        partnerRead.wanted ||
        ligandRead.wanted ||
        (contacts.forResidue && !structureNamed))
      ? (['experimental-structures', uniprotId] as const)
      : null,
    ([, id]) => fetchExperimentalStructures(id, { signal: withDeadline() }),
    LIVE_QUERY,
  )
  const partners = rankedByResolution(partnerRead.data, experimental)
  const ligands = rankedByResolution(ligandRead.data, experimental)
  const { focus, family, residueEntry } = launchFocus({
    ...choice,
    regions,
    partners,
    ligands,
  })
  const waits = launchWaits({
    ...choice,
    focus,
    residueEntry,
    structureNamed,
    forResidue: contacts.forResidue,
    interproLate,
    reading: {
      regions: regionsLoading,
      entryCount: counting && !entryCountError,
      partners: partnerRead.loading,
      ligands: ligandRead.loading,
      entries: listing,
    },
  })
  const setFocus = (next: Focus | undefined) => {
    const keepStructure = sameFocus(focus, next)
    setPicked(next ?? null)
    if (!keepStructure) {
      setStructureChoice(undefined)
      setCompareWith(undefined)
    }
    editProteinUrl(p => {
      focusToParams(presetOf(next), p)
      if (!keepStructure) {
        p.delete('structure')
        p.delete('compare')
      }
    })
  }
  const facts = useResidueFacts({
    uniprotId,
    canonical,
    regions: regions ?? (regionsError || interproLate ? [] : undefined),
    focus,
    partners,
    ligands,
    contactsPending: waits.contacts,
  })

  // The alignment is the one the reader's last gesture asks for. A focused
  // domain, or a residue inside one, asks what the domain looks like across
  // life, and that is its family's seed, keyed on the domain instance its
  // placed rows are cut from; anything else asks how conserved this protein is,
  // and that is its orthologs. Both the domain and the seed come from InterPro,
  // so where it is slow or fails a residue opens beside the orthologs until the
  // seed is in; a focused domain is the seed's own question and waits. The
  // orthologs are asked for while InterPro is still out, so that a launch going on
  // without it has them: one small read, dropped where the seed comes. A
  // comparison opens with no alignment, which says nothing about shape.
  const seed = useSWRImmutable(
    family && !comparing
      ? (['protein-seed', symbol, taxId, family.pfam, family.start] as const)
      : null,
    () => loadLaunchAlignment(structure, family),
    LIVE_QUERY,
  )
  const seedLate = useWaited(seed.isLoading, INTERPRO_WAIT_MS) || !!seed.error
  const standsIn = focus?.kind === 'residue' && (interproLate || seedLate)
  const orthologs = useSWRImmutable(
    !comparing && (!family || standsIn) && !(waits.family && preset?.pfam)
      ? (['protein-orthologs', symbol, taxId] as const)
      : null,
    () => loadLaunchAlignment(structure, undefined),
    LIVE_QUERY,
  )
  const alignment =
    family && !standsIn ? seed.data : (seed.data ?? orthologs.data)
  const asked = family ? seed : orthologs

  const residueFocus = focus?.kind === 'residue' ? focus : undefined
  // what an edit at the residue does to the protein
  const consequences = residueConsequences(structure, residueFocus)
  const consequence = consequences.find(c => c.kind === residueFocus?.edit)
  const shows = exampleShows(taxId, symbol, {
    focus: presetOf(focus),
    structure: structureChoice,
    compare: shape.data && compareWith,
  })
  // a focused domain's line waits for its seed, which it names
  const lead =
    shows ??
    (focus?.kind === 'region'
      ? regions && !seed.isLoading
        ? domainHeadline(focus.region, regions, seed.data?.seedRows)
        : undefined
      : facts.headline)
  const moves = shape.data && shapeLine(shape.data)

  return (
    <>
      <ProteinLaunchCard
        structure={structure}
        advanced={advanced}
        alignment={alignment}
        aligning={
          !comparing && ((asked.isLoading && !alignment) || waits.family)
        }
        alignmentError={alignment ? undefined : asked.error}
        onRetryAlignment={() => {
          void asked.mutate()
        }}
        focus={focus}
        focusPending={waits.open && !comparing}
        onFocus={setFocus}
        problem={problem}
        residueEntry={residueEntry}
        consequence={consequence}
        experimental={experimental}
        listing={listing}
        listError={listError}
        onRetryList={() => {
          void retryList()
        }}
        proteinLength={proteinLength}
        structureChoice={structureChoice}
        onStructure={pick => {
          setStructureChoice(pick)
          setCompareWith(undefined)
          editProteinUrl(p => {
            p.set('structure', pick)
            p.delete('compare')
          })
        }}
        comparison={{
          base,
          names: words?.names,
          ligands: words?.ligands,
          change: shape.data,
          loading: shape.isLoading,
          error: shape.error,
          onRetry: () => {
            void shape.mutate()
          },
          onChange: pdbId => {
            setCompareWith(pdbId)
            editProteinUrl(p => {
              if (pdbId) {
                p.set('compare', pdbId)
              } else {
                p.delete('compare')
              }
            })
          },
        }}
      />

      {uniprotId && (
        <section className="pm-section">
          {proteinLength === undefined ? (
            // with no canonical to number the map on, it waits for InterPro
            <ErrorWithRetry
              error={regionsError}
              onRetry={onRetryRegions}
              className="ui-note"
              context="InterPro's domains did not load"
            />
          ) : (
            <ProteinMap
              length={proteinLength}
              domains={
                regions
                  ? { status: 'loaded', regions }
                  : regionsError
                    ? { status: 'error', message: errorText(regionsError) }
                    : { status: 'loading' }
              }
              onRetryDomains={onRetryRegions}
              partners={laneState(partnerRead, partners, listing)}
              onLoadPartners={partnerRead.request}
              ligands={laneState(ligandRead, ligands, listing)}
              onLoadLigands={ligandRead.request}
              offerContacts={advanced}
              focus={focus}
              onFocus={setFocus}
              shade={
                consequence
                  ? { ranges: consequence.shown, why: 'removed by the edit' }
                  : shape.data && {
                      ranges: toCanonical(structure, shape.data.main) ?? [],
                      why: 'changes shape',
                    }
              }
            />
          )}
          {moves && !shows && (
            <p
              className="pm-headline"
              title="Å, ångström: one residue and the next are 3.8 Å apart"
            >
              {moves}
            </p>
          )}
          {lead && (
            <p
              className="pm-headline"
              title={moves}
            >
              {lead}
            </p>
          )}
          {residueFocus && (
            <ResidueFold
              focus={residueFocus}
              uniprotId={uniprotId}
              facts={facts}
              consequences={consequences}
              regions={regions}
              onEdit={edit => {
                setFocus({ ...residueFocus, edit })
              }}
            />
          )}
        </section>
      )}
    </>
  )
}

// What is known of a focused residue past its one line, closed until asked for.
function ResidueFold({
  focus,
  uniprotId,
  facts: { clauses, conserved, variantLines },
  consequences,
  regions,
  onEdit,
}: {
  focus: Extract<Focus, { kind: 'residue' }>
  uniprotId: string
  facts: ReturnType<typeof useResidueFacts>
  consequences: EditConsequence[]
  regions: ProteinRegion[] | undefined
  onEdit: (edit: EditConsequence['kind']) => void
}) {
  return clauses.length > 0 ||
    conserved ||
    variantLines ||
    consequences.length > 0 ? (
    <details className="pm-more">
      <summary>More about residue {focus.position}</summary>
      <ul className="pm-fact">
        {clauses.map(c => (
          <li key={clauseLine(c)}>{clauseLine(c)}</li>
        ))}
        {conserved && <li>{conserved}</li>}
        {consequences.map(c => (
          <li key={c.kind}>
            {editLine(c, focusLabel(focus), regions)}{' '}
            {focus.edit === c.kind ? (
              <span className="ui-hint">The session opens on them.</span>
            ) : (
              <button
                className="ui-linkbtn"
                onClick={() => {
                  onEdit(c.kind)
                }}
              >
                Open on them
              </button>
            )}
          </li>
        ))}
      </ul>
      {variantLines && (
        <div className="pm-fact">
          <p>
            <a
              href={`https://www.uniprot.org/uniprotkb/${uniprotId}/variant-viewer`}
              target="_blank"
              rel="noreferrer"
            >
              UniProt
            </a>{' '}
            {variantLines.notes.length || variantLines.rest
              ? `reports at ${variantLines.at}:`
              : `reports no substitution at ${variantLines.at}.`}
          </p>
          {variantLines.notes.length > 0 && (
            <ul>
              {variantLines.notes.map(n => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
          {variantLines.rest && <p>{variantLines.rest}</p>}
        </div>
      )}
    </details>
  ) : null
}
