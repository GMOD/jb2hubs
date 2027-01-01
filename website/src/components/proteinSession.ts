// The connected JBrowse session a gene launches: the gene on its genome with
// introns collapsed, 3D structures and an alignment, three views on one
// transcript model. The session rides in the URL hash, deflated.

import { deflate } from 'pako-esm2'

import { JBROWSE_BASE } from '../config/jbrowse.ts'
import {
  type GeneStructure,
  type Transcript,
  blockBounds,
  collapsedLoc,
} from './geneStructure.ts'

// Mirrors @jbrowse/core's toUrlSafeB64 (deflate + url-safe unpadded base64) so
// jbrowse-web's `encoded-` loader inflates it back.
function toUrlSafeB64(str: string) {
  const deflated: unknown = deflate(new TextEncoder().encode(str), undefined)
  if (!(deflated instanceof Uint8Array)) {
    throw new TypeError('pako deflate returned no bytes')
  }
  const b64 = btoa(Array.from(deflated, b => String.fromCharCode(b)).join(''))
  return b64.replace(/=+$/, '').replaceAll('+', '-').replaceAll('/', '_')
}

// A labelled range react-msaview draws over the alignment: `row` + start/end
// are that row's residues, 1-based inclusive; without a row they are columns.
interface MsaHighlight {
  row?: string
  start: number
  end: number
  label?: string
}

// An alignment carried in the session itself: a Pfam seed with the query's
// domain placed in it, which no hosted file has.
interface InlineMsa {
  fasta: string
  newick?: string
  querySeqName: string
  highlights?: MsaHighlight[]
  // where the view opens, on the query row's residues; react-msaview zooms
  // onto it and scrolls the row to the middle
  region?: { row: string; start: number; end: number }
  // when the query row is one segment of the translation rather than all of
  // it — a Pfam seed row is a domain — the residues (1-based inclusive) it
  // covers, so the view counts the row's residues from where the segment starts
  residueRange?: { start: number; end: number }
}

// An alignment the msaview plugin BUILDS when the session opens, from a request
// the session carries rather than rows: NCBI's ortholog set (`ncbi`) or the
// query's UniRef cluster across UniProtKB's reference proteomes (`uniref`),
// aligned in the browser. The plugin adds the transcript's translation as the
// query row. See jbrowse-plugin-msaview's docs/launch-parameters.md for every
// field.
interface BuiltMsa {
  orthologParams: {
    taxId: number
    geneCandidates: string[]
    source: 'ncbi' | 'uniref'
    identity?: 50 | 90
    msaAlgorithm: 'browser'
    maxSpecies?: number
  }
}

export type MsaSource =
  | { kind: 'inline'; msa: InlineMsa }
  | { kind: 'built'; msa: BuiltMsa }

// Where the primary structure comes from. `pdbId` is the protein3d plugin's
// shorthand for an RCSB entry, and naming the entry rather than a file is what
// lets the plugin fetch the SIFTS UniProt mapping for it. `uniprotId` names the
// AlphaFold entry, and the plugin asks AlphaFold's API for the model folded from
// the translation, so a link outlives the model version a file url spells.
export type StructureSource = { pdbId: string } | { uniprotId: string }

// Residues of the translation, 1-based inclusive, lit on load across all three
// views. The plugin carries them onto whichever structure opens through its own
// alignment, so one numbering serves any model, crystal or complex.
export interface ResidueRange {
  start: number
  end: number
}

// Another isoform's model in the same ProteinView, which the plugin superposes
// on the primary. It maps to its own transcript and lights its own residues.
export interface SuperposedIsoform {
  source: StructureSource
  transcript: Transcript
  proteinSequence: string
  initialTranscriptResidues?: readonly ResidueRange[]
}

// Names given to residues of the translation by the page, 1-based, and the color
// of each name, in the order the key lists them.
export interface ResidueNames {
  title: string
  values: Record<string, string>
  colors: readonly (readonly [name: string, color: string])[]
}

interface SessionOptions {
  // carries its own target: which config the session opens on, what that config
  // calls the gene's sequence, and which gene track to draw under the exons
  structure: GeneStructure
  primary?: StructureSource
  initialTranscriptResidues?: readonly ResidueRange[]
  superposed?: SuperposedIsoform
  // other species' models, mapped to the same transcript as `primary` and laid
  // on it
  overlay?: readonly StructureSource[]
  msa?: MsaSource
  // The structure view's pairwise alignment panel. Off when the structure was
  // folded from the translation, since an identity alignment has nothing to read
  showAlignment?: boolean
  // The field the structure is colored by, unset for the plugin's own chain
  // and element colors. See `STRUCTURE_COLORS`.
  colorField?: StructureColor
  // names the page gives the residues, which color every structure in place of
  // `colorField`
  residueNames?: ResidueNames
}

// The protein3d fields a session colors a structure by, as its
// `encoding.color.field` names them, a spelling protein3d 2.0 introduced.
const STRUCTURE_COLORS = [
  'plddt',
  'alphaMissense',
  'clinvarPathogenicCount',
] as const

export type StructureColor = (typeof STRUCTURE_COLORS)[number]

export const HUMAN = 9606

export type ColorChoice = StructureColor | 'default' | 'species'

export const COLOR_LABELS: Record<ColorChoice, string> = {
  default: 'Chain and element',
  species: 'What differs between species',
  plddt: 'AlphaFold confidence (pLDDT)',
  alphaMissense: 'AlphaMissense pathogenicity',
  clinvarPathogenicCount: 'ClinVar pathogenic variants',
}

// pLDDT is a predicted model's own; AlphaMissense and ClinVar cover the human
// proteome only, and AlphaMissense numbers the UniProt entry, so it paints the
// canonical model and a PDB entry (through SIFTS) and leaves an isoform model
// grey (PAX6 opens AF-P26367-2-F1).
export function colorsFor({
  predicted,
  isoformModel,
  overlaid,
  taxId,
}: {
  predicted: boolean
  isoformModel: boolean
  // whether other species' models are laid over the structure
  overlaid: boolean
  taxId: number
}): ColorChoice[] {
  return [
    ...(overlaid ? (['species'] as const) : []),
    'default',
    ...STRUCTURE_COLORS.filter(c =>
      c === 'plddt'
        ? predicted
        : c === 'alphaMissense'
          ? taxId === HUMAN && !(predicted && isoformModel)
          : taxId === HUMAN,
    ),
  ]
}

// The transcript model the MsaView + ProteinView map a residue to its codon
// through. 0-based interbase, CDS subfeatures only.
function connectedFeature(transcript: Transcript) {
  const { start, end } = blockBounds(transcript.cds)
  return {
    uniqueId: transcript.name,
    type: 'mRNA',
    refName: transcript.refName,
    start,
    end,
    strand: transcript.strand,
    name: transcript.name,
    subfeatures: transcript.cds.map(c => ({
      type: 'CDS',
      refName: transcript.refName,
      start: c.start,
      end: c.end,
      strand: transcript.strand,
      phase: c.phase,
    })),
  }
}

type Feature = ReturnType<typeof connectedFeature>

// The coding exons back to back, a minus-strand gene read 5'->3', and less
// on screen than a default genome view: no overview bar, no gridlines.
function linearGenomeView(
  transcript: Transcript,
  cds: Transcript['cds'],
  assembly: string,
  tracks: string[],
) {
  const loc = collapsedLoc(
    { refName: transcript.refName, cds },
    { flip: transcript.strand === -1 },
  )
  return {
    id: `lgv-${transcript.geneName}`,
    type: 'LinearGenomeView',
    colorByCDS: true,
    hideHeaderOverview: true,
    showGridlines: false,
    assembly,
    loc,
    tracks,
  }
}

// Fields every MsaView carries regardless of where its alignment comes from.
// The ProteinView and the MsaView find each other by naming the same connected
// genome view; uniprotId is what the msaview plugin additionally matches
// against an AlphaFold url when it has one.
function msaView(
  transcript: Transcript,
  feature: Feature,
  source: MsaSource,
  uniprotId: string | undefined,
  proteinSequence: string,
) {
  const base = {
    id: `msa-${transcript.geneName}`,
    type: 'MsaView',
    displayName:
      source.kind === 'built'
        ? `${transcript.geneName} orthologs`
        : `${transcript.geneName} protein alignment`,
    connectedViewId: `lgv-${transcript.geneName}`,
    connectedFeature: feature,
    uniprotId,
    residues: {
      encoding: { fill: { scale: { scheme: 'percent_identity_dynamic' } } },
    },
    labels: { align: 'right' },
    treeAreaWidth: 200,
  }
  switch (source.kind) {
    case 'inline': {
      const { residueRange, highlights, region } = source.msa
      return {
        ...base,
        // A query row that is one segment of the translation says how many
        // residues precede it, and the plugin maps the row through the whole
        // transcript from there. Residues outside the row map to nothing.
        ...(residueRange ? { querySeqOffset: residueRange.start - 1 } : {}),
        ...(highlights?.length ? { highlights } : {}),
        ...(region ? { region } : {}),
        querySeqName: source.msa.querySeqName,
        data: {
          msa: source.msa.fasta,
          ...(source.msa.newick ? { tree: source.msa.newick } : {}),
        },
      }
    }
    case 'built':
      return {
        ...base,
        allowedGappyness: 50,
        orthologParams: { ...source.msa.orthologParams, proteinSequence },
      }
  }
}

export const PDB_ID = /^\d\w{3}$/

// The reader's or the link's pick, where it can be honoured: `none`,
// `alphafold` with a model, or a PDB id.
export function honouredPick(pick: string | undefined, hasModel: boolean) {
  return pick === 'none' ||
    (pick === 'alphafold' && hasModel) ||
    (pick && PDB_ID.test(pick))
    ? pick
    : undefined
}

// Which structure a launch opens, by precedence: the honoured pick;
// the complex a focused partner or ligand was seen in; the entry a focused
// residue is seen touching something in; the AlphaFold model. Past those,
// `chosen` is unset and `needsList` is true: the best-covering experimental
// entry decides.
export function chooseStructure({
  pick,
  complexId,
  residueEntry,
  hasModel,
}: {
  pick?: string
  complexId?: string
  residueEntry?: string
  hasModel: boolean
}) {
  const chosen =
    honouredPick(pick, hasModel) ??
    complexId ??
    residueEntry ??
    (hasModel ? 'alphafold' : undefined)
  return { needsList: chosen === undefined, chosen }
}

// What a view id calls its structure, so two ProteinViews of one gene (an
// isoform beside the canonical, two entries side by side) never share an id.
function structureKey(source: StructureSource) {
  return 'pdbId' in source ? source.pdbId.toLowerCase() : source.uniprotId
}

interface MappedStructure {
  source: StructureSource
  feature: Feature
  proteinSequence: string
  initialTranscriptResidues?: readonly ResidueRange[]
}

// The plugin's `lookup` step makes a column of the names, and the color reads
// it. A residue of an overlaid species that the query lacks has no name.
function namedColoring({ title, values, colors }: ResidueNames) {
  return {
    transform: [{ type: 'lookup', from: { values }, as: 'named' }],
    encoding: {
      color: {
        field: 'named',
        scale: {
          domain: colors.map(([name]) => name),
          range: colors.map(([, color]) => color),
        },
        legend: { title },
      },
    },
  }
}

// Every field maps onto a Structure model property in the protein3d plugin;
// there is no `init` channel. The plugin superposes each structure after the
// first on it.
function proteinView(
  geneName: string,
  structures: MappedStructure[],
  {
    showAlignment,
    colorField,
    residueNames,
  }: Pick<SessionOptions, 'showAlignment' | 'colorField' | 'residueNames'>,
) {
  return {
    id: `protein-${geneName}-${structures.map(s => structureKey(s.source)).join('-')}`,
    type: 'ProteinView',
    height: 500,
    zoomToBaseLevel: false,
    ...(showAlignment === false ? { showAlignment: false } : {}),
    ...(residueNames
      ? namedColoring(residueNames)
      : colorField
        ? { encoding: { color: { field: colorField } } }
        : {}),
    structures: structures.map(s => ({
      ...s.source,
      feature: s.feature,
      userProvidedTranscriptSequence: s.proteinSequence,
      connectedViewId: `lgv-${geneName}`,
      ...(s.initialTranscriptResidues?.length
        ? { initialTranscriptResidues: s.initialTranscriptResidues }
        : {}),
    })),
  }
}

// The workspace tree a session restores: genome and alignment stacked on the
// left, the structure on the right (app-core's WorkspaceLayoutMixin).
// jbrowse ignores a session-level `init: {direction, children}` and stacks the
// views in one column. The fixed ids cannot collide with the random ones
// jbrowse mints.
export function sideBySideLayout(leftIds: string[], rightId: string) {
  return {
    useWorkspaces: true,
    activePanelId: 'panel-left',
    layout: {
      id: 'branch-root',
      direction: 'row' as const,
      size: 1,
      children: [
        {
          id: 'panel-left',
          size: 58,
          tabs: [{ id: 'tab-left', viewIds: leftIds }],
          activeTabId: 'tab-left',
        },
        {
          id: 'panel-right',
          size: 42,
          tabs: [{ id: 'tab-right', viewIds: [rightId] }],
          activeTabId: 'tab-right',
        },
      ],
    },
  }
}

export function buildSessionUrl({
  structure,
  primary,
  initialTranscriptResidues,
  superposed,
  overlay = [],
  msa,
  showAlignment = true,
  colorField,
  residueNames,
}: SessionOptions) {
  const { target, uniprotId, proteinSequence } = structure
  // The config's own name for the sequence, not NCBI's. Displayed-region
  // matching is exact and does not alias-resolve, so the connectedFeature and
  // the LGV's regions have to agree on the name or nothing highlights.
  const named = (t: Transcript) => ({
    ...t,
    refName: target.canonicalRefName(t.refName),
  })
  const transcript = named(structure.transcript)
  const feature = connectedFeature(transcript)
  const beside =
    primary && superposed
      ? { ...superposed, transcript: named(superposed.transcript) }
      : undefined
  // both isoforms' exons, or the one private to the superposed isoform falls
  // outside the collapsed view
  const lgv = linearGenomeView(
    transcript,
    [...transcript.cds, ...(beside?.transcript.cds ?? [])],
    target.assemblyName,
    [
      ...(target.geneTrackId ? [target.geneTrackId] : []),
      ...target.variantTrackIds,
    ],
  )
  const alignment = msa
    ? msaView(transcript, feature, msa, uniprotId, proteinSequence)
    : undefined
  const protein = primary
    ? proteinView(
        transcript.geneName,
        [
          ...[primary, ...overlay].map(source => ({
            source,
            feature,
            proteinSequence,
            initialTranscriptResidues,
          })),
          ...(beside
            ? [
                {
                  source: beside.source,
                  feature: connectedFeature(beside.transcript),
                  proteinSequence: beside.proteinSequence,
                  initialTranscriptResidues: beside.initialTranscriptResidues,
                },
              ]
            : []),
        ],
        { showAlignment, colorField, residueNames },
      )
    : undefined

  const carried = alignment ? [alignment] : []
  const session = {
    name: `Gene explorer: ${transcript.geneName}`,
    views: [lgv, ...carried, ...(protein ? [protein] : [])],
    ...(protein
      ? sideBySideLayout([lgv.id, ...carried.map(v => v.id)], protein.id)
      : {}),
  }
  const url = `${JBROWSE_BASE}/#config=${encodeURIComponent(target.configUrl)}&session=encoded-${toUrlSafeB64(JSON.stringify(session))}`
  return { session, url }
}
