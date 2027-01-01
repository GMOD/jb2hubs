import '../styles/ui.css'
import '../styles/proteinBrowser.css'

import { useState } from 'react'

import { errorText } from './ErrorMessage.tsx'
import ErrorWithRetry from './ErrorWithRetry.tsx'
import OpenInDesktop from './OpenInDesktop.tsx'
import { type EditConsequence, editOpens } from './editConsequence.ts'
import { type GeneStructure, canonicalSequence } from './geneStructure.ts'
import { type LoadedAlignment } from './proteinAlignments.ts'
import { type Focus, focusLabel, parseResidue } from './proteinFeatures.ts'
import { launchPlan, launchStructure } from './proteinLaunch.ts'
import {
  type ColorChoice,
  COLOR_LABELS,
  HUMAN,
  PDB_ID,
} from './proteinSession.ts'
import { geneUrl } from './referenceSpecies.ts'

import type { OverlayModel } from './speciesOverlay.ts'
import type { ExperimentalStructure } from 'p2s_mapper'

// TP53 has 322 entries; past the first few the coverage is a peptide.
const MAX_EXPERIMENTAL = 6

function entryText({ pdbId, start, end, resolution }: ExperimentalStructure) {
  return `PDB ${pdbId.toUpperCase()} · ${start}–${end}${resolution ? ` · ${resolution.toFixed(1)} Å` : ''}`
}

// Other species' models to lay over the structure. `models` is every species
// that has one, once looked up; `taxa` is those asked for.
export interface OverlayChoice {
  models: OverlayModel[] | undefined
  taxa: number[]
  loading: boolean
  error: unknown
  onRetry: () => void
  onChange: (taxa: number[]) => void
}

// The launch, and what the page is for. Unless the reader picks one in
// Advanced, the structure is the entry a chip or link names, else the complex a
// focused partner or ligand was seen in, else the AlphaFold model, else the
// best-covering experimental entry.
export default function ProteinLaunchCard({
  structure,
  advanced,
  alignment,
  aligning,
  alignmentError,
  onRetryAlignment,
  focus,
  focusPending,
  onFocus,
  proteinLength,
  structureChoice,
  onStructure,
  residueEntry,
  consequence,
  experimental,
  listing,
  listError,
  onRetryList,
  overlay,
  problem,
}: {
  structure: GeneStructure
  advanced: boolean
  alignment: LoadedAlignment | undefined
  // a launch now would open without the alignment
  aligning: boolean
  alignmentError: unknown
  onRetryAlignment: () => void
  focus: Focus | undefined
  // a preset focus is still resolving, and a partner's decides the complex
  focusPending: boolean
  onFocus: (focus: Focus | undefined) => void
  // residues the map is numbered on, when there is a map
  proteinLength?: number
  // `alphafold`, `none` or a PDB id: picked in Advanced, or named by the chip
  // or link while its focus holds
  structureChoice?: string
  onStructure: (choice: string) => void
  // the entry a focused residue is seen touching something in
  residueEntry?: string
  // the edit the focus carries, counted on the translation
  consequence?: EditConsequence
  // RCSB's entries for the protein, best-covering first, once asked for
  experimental: ExperimentalStructure[] | undefined
  listing: boolean
  listError: unknown
  onRetryList: () => void
  overlay: OverlayChoice
  // why the residue a link or the gene box named is not in focus
  problem?: string
}) {
  const { uniprotId, taxId } = structure
  const [colorChoice, setColorChoice] = useState<ColorChoice>()
  const canonical = canonicalSequence(structure)
  const choice = launchStructure({
    structure,
    focus,
    structureChoice,
    residueEntry,
  })
  const { needsList } = choice
  const overlaid =
    overlay.models?.filter(m => overlay.taxa.includes(m.taxId)) ?? []
  const overlayPending = overlay.taxa.length > 0 && overlay.loading
  const {
    model,
    complexIds,
    chosen,
    primary,
    colors,
    color,
    residueSelection,
    url,
  } = launchPlan({
    structure,
    alignment,
    focus,
    structureChoice,
    residueEntry,
    choice,
    bestEntry: experimental?.[0]?.pdbId,
    consequence,
    colorChoice,
    overlay: overlaid,
  })
  const unplaced = !!focus && !residueSelection
  const absent = !!focus && residueSelection?.length === 0
  const { transcript } = structure
  const listFailed = needsList && !!listError
  const pending =
    focusPending || (needsList && listing) || aligning || overlayPending

  const listed = experimental?.slice(0, MAX_EXPERIMENTAL) ?? []
  const extra = [...complexIds, residueEntry ?? '', chosen]
    .filter(
      (id, i, all) =>
        PDB_ID.test(id) &&
        all.indexOf(id) === i &&
        !listed.some(e => e.pdbId === id),
    )
    .map(id => ({ id, entry: experimental?.find(e => e.pdbId === id) }))
  const sub = [
    taxId === HUMAN ? undefined : structure.organism,
    advanced ? transcript.name : undefined,
  ].filter(Boolean)

  return (
    <div className="pb-result">
      <h2>
        <a
          href={geneUrl('/gene/', structure.symbol, taxId)}
          title="Gene page: orthologs and conserved gene order"
        >
          {transcript.geneName}
        </a>{' '}
        <span className="pb-sub">
          {sub.join(' · ')}
          {advanced && uniprotId ? (
            <>
              {sub.length ? ' · ' : ''}
              <a
                href={`https://www.uniprot.org/uniprotkb/${uniprotId}/entry`}
                target="_blank"
                rel="noreferrer"
              >
                {uniprotId}
              </a>
            </>
          ) : null}
        </span>
      </h2>

      {advanced && (
        <div className="pb-advanced">
          {uniprotId && (
            <label className="pb-control">
              <span className="pb-control-label">Structure</span>
              <select
                className="ui-select"
                value={chosen}
                onChange={e => {
                  onStructure(e.target.value)
                }}
              >
                {model && (
                  <option value="alphafold">
                    AlphaFold · {model.sequence.length} aa
                    {model.meanPlddt === undefined
                      ? ''
                      : ` · pLDDT ${model.meanPlddt.toFixed(0)}`}
                  </option>
                )}
                {listed.map(e => (
                  <option
                    key={e.pdbId}
                    value={e.pdbId}
                  >
                    {entryText(e)}
                  </option>
                ))}
                {extra.map(({ id, entry }) => (
                  <option
                    key={id}
                    value={id}
                  >
                    {entry ? entryText(entry) : `PDB ${id.toUpperCase()}`}
                    {complexIds.includes(id) && focus?.kind === 'region'
                      ? ` · with ${focus.region.name}`
                      : ''}
                  </option>
                ))}
                <option value="none">No structure</option>
              </select>
            </label>
          )}
          {primary && (
            <label className="pb-control">
              <span className="pb-control-label">Color</span>
              <select
                className="ui-select"
                value={color}
                onChange={e => {
                  setColorChoice(colors.find(c => c === e.target.value))
                }}
              >
                {colors.map(c => (
                  <option
                    key={c}
                    value={c}
                  >
                    {COLOR_LABELS[c]}
                  </option>
                ))}
              </select>
            </label>
          )}
          {primary && overlay.models?.length ? (
            <div
              className="pb-control"
              role="group"
              aria-labelledby="overlay-label"
            >
              <span
                id="overlay-label"
                className="pb-control-label"
                title="AlphaFold models of NCBI's orthologs, laid over this structure"
              >
                Overlay
              </span>
              {overlay.models.map(m => (
                <label
                  key={m.taxId}
                  className="pb-overlay-choice"
                  title={`${m.symbol} · ${m.uniprotId} · ${Math.round((100 * m.same.size) / structure.proteinSequence.length)}% of residues the same`}
                >
                  <input
                    type="checkbox"
                    checked={overlay.taxa.includes(m.taxId)}
                    onChange={e => {
                      overlay.onChange(
                        e.target.checked
                          ? [...overlay.taxa, m.taxId]
                          : overlay.taxa.filter(t => t !== m.taxId),
                      )
                    }}
                  />
                  {m.species}
                </label>
              ))}
            </div>
          ) : null}
          {!focus && proteinLength && !focusPending ? (
            <ResidueForm
              sequence={canonical}
              length={proteinLength}
              onFocus={onFocus}
            />
          ) : null}
        </div>
      )}

      <div className="pb-actions">
        {pending || listFailed ? (
          <span
            className="pb-open pb-open-disabled"
            role="status"
          >
            {pending ? 'Loading…' : 'Open in JBrowse ↗'}
          </span>
        ) : (
          <a
            className="pb-open"
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            title={
              alignment &&
              `With ${alignment.carries}${alignment.note ? `. ${alignment.note}` : ''}`
            }
          >
            Open in JBrowse ↗
          </a>
        )}
        {focus && (
          <span
            className="pb-focus"
            title={
              unplaced
                ? 'The canonical and this transcript are too long to align, so the focus is not carried onto it'
                : absent
                  ? `${transcript.name} encodes another isoform than UniProt's canonical, without these residues`
                  : 'Selected in the genome view, the structure and the alignment'
            }
          >
            {unplaced
              ? `${focusLabel(focus)} is not placed on this transcript`
              : absent
                ? `${focusLabel(focus)} is not on this transcript's protein`
                : consequence
                  ? `Opens on ${editOpens(consequence, focusLabel(focus))}`
                  : `Opens at ${focusLabel(focus)}`}{' '}
            ·{' '}
            <button
              className="ui-linkbtn"
              onClick={() => {
                onFocus(undefined)
              }}
            >
              Clear
            </button>
          </span>
        )}
        {overlaid.length > 0 && primary && (
          <span className="pb-focus">
            With {overlaid.map(m => m.species.toLowerCase()).join(' and ')}{' '}
            overlaid ·{' '}
            <button
              type="button"
              className="ui-linkbtn"
              onClick={() => {
                overlay.onChange([])
              }}
            >
              Clear
            </button>
          </span>
        )}
        {advanced && !pending && !listFailed && <OpenInDesktop webUrl={url} />}
      </div>
      {problem ? (
        <p className="ui-note">{problem} Opens on the whole protein.</p>
      ) : null}
      <ErrorWithRetry
        error={overlay.error}
        onRetry={overlay.onRetry}
        className="ui-note"
        context="The other species did not load"
      />
      {overlay.taxa.length > 0 && overlay.models && overlaid.length === 0 ? (
        <p className="ui-note">
          No other species asked for has an ortholog with a model to overlay.
        </p>
      ) : null}
      {(advanced || needsList) && (
        <ErrorWithRetry
          error={listError}
          onRetry={onRetryList}
          className="ui-error"
          context="The structure list did not load"
        />
      )}
      {!aligning && alignmentError ? (
        <p className="ui-error">
          No alignment for the session: {errorText(alignmentError)}{' '}
          <button
            className="ui-linkbtn"
            onClick={() => {
              onRetryAlignment()
            }}
          >
            Try again
          </button>
        </p>
      ) : null}
    </div>
  )
}

// The residue to open on, typed against the canonical, while nothing is
// focused. The box's state lives here, so it goes when a focus replaces the
// form, and an uncontrolled input keeps what was typed through an error.
function ResidueForm({
  sequence,
  length,
  onFocus,
}: {
  sequence: string | undefined
  length: number
  onFocus: (focus: Focus) => void
}) {
  const [error, setError] = useState<string>()
  const middle = Math.ceil(length / 2)
  return (
    <form
      className="pb-control"
      onSubmit={e => {
        e.preventDefault()
        const entry = new FormData(e.currentTarget).get('residue')
        const typed = typeof entry === 'string' ? entry : ''
        const parsed = parseResidue(typed, sequence, length)
        if ('error' in parsed) {
          setError(parsed.error)
        } else {
          onFocus({ kind: 'residue', ...parsed })
        }
      }}
    >
      <span className="pb-control-label">Residue</span>
      <input
        name="residue"
        className="ui-input"
        aria-label="Residue to open on"
        placeholder={
          sequence
            ? `1–${length} or ${sequence[middle - 1]}${middle}`
            : `1–${length}`
        }
        aria-invalid={!!error}
        aria-describedby={error ? 'residue-error' : undefined}
        onChange={() => {
          setError(undefined)
        }}
      />
      <button
        type="submit"
        className="ui-btn-secondary"
      >
        Focus
      </button>
      {error && (
        <span
          id="residue-error"
          className="ui-error"
          role="alert"
        >
          {error}
        </span>
      )}
    </form>
  )
}
