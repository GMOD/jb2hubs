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
  namesInPhrase,
} from './proteinSession.ts'
import { geneUrl } from './referenceSpecies.ts'
import { NoShape } from './shapeChange.ts'

import type { ShapeChange } from './shapeChange.ts'
import type { ExperimentalStructure } from 'p2s_mapper'

// TP53 has 322 entries; past the first few the coverage is a peptide.
const MAX_EXPERIMENTAL = 6

function entryText({ pdbId, start, end, resolution }: ExperimentalStructure) {
  return `PDB ${pdbId.toUpperCase()} · ${start}–${end}${resolution ? ` · ${resolution.toFixed(1)} Å` : ''}`
}

// A second entry laid on the structure, to show what changes shape.
export interface Comparison {
  // the entry it is laid on, where the structure was named as one
  base: string | undefined
  // what the two are called, once a second is asked for
  names: readonly [string, string] | undefined
  ligands: readonly string[] | undefined
  change: ShapeChange | undefined
  loading: boolean
  error: unknown
  onRetry: () => void
  onChange: (pdbId: string | undefined) => void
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
  comparison,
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
  comparison: Comparison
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
  const { change, names, ligands } = comparison
  const compared = change && names ? { change, names, ligands } : undefined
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
    compared,
  })
  const unplaced = !!focus && !residueSelection
  const absent = !!focus && residueSelection?.length === 0
  const { transcript } = structure
  const listFailed = needsList && !!listError
  const pending =
    focusPending || (needsList && listing) || aligning || comparison.loading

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
          {primary && !compared && (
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
          {comparison.base && (!names || comparison.error) ? (
            <CompareForm onCompare={comparison.onChange} />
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
        {focus && !compared && (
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
        {compared && (
          <span className="pb-focus">
            Compares {namesInPhrase(compared.names)} ·{' '}
            <button
              type="button"
              className="ui-linkbtn"
              onClick={() => {
                comparison.onChange(undefined)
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
      {comparison.error instanceof NoShape ? (
        <p className="ui-note">{comparison.error.message}</p>
      ) : (
        <ErrorWithRetry
          error={comparison.error}
          onRetry={comparison.onRetry}
          className="ui-note"
          context="The second structure did not load"
        />
      )}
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

// A PDB entry to lay on the one shown. Typed, because the entries worth
// comparing are known from a paper: the page's list ranks entries by coverage,
// and PDBe-KB's grouping of entries by shape files the estrogen receptor's
// hormone-bound and tamoxifen-bound forms together.
function CompareForm({ onCompare }: { onCompare: (pdbId: string) => void }) {
  return (
    <form
      className="pb-control"
      onSubmit={e => {
        e.preventDefault()
        const entry = new FormData(e.currentTarget).get('compare')
        if (typeof entry === 'string') {
          onCompare(entry.trim().toLowerCase())
        }
      }}
    >
      <span className="pb-control-label">Compare with</span>
      <input
        name="compare"
        className="ui-input"
        aria-label="PDB entry to compare with"
        placeholder="PDB id, e.g. 3ERT"
        pattern="\s*[0-9][A-Za-z0-9]{3}\s*"
        title="A PDB id: a digit and three letters or digits"
        required
      />
      <button
        type="submit"
        className="ui-btn-secondary"
      >
        Compare
      </button>
    </form>
  )
}
