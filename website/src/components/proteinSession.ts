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
import { residueSpans } from './isoformCodons.ts'

import type { Camera, ShapeChange } from './shapeChange.ts'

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
  // what of it is marked, on its own translation
  marked?: readonly ResidueRange[]
}

// Two entries of the protein in place of one structure, as shapeChange.ts lays
// them: the name of each, and where the residues both resolve are in it.
export interface ComparedShapes {
  change: ShapeChange
  names: readonly [string, string]
  // what is bound in each, at its site (`A:600`): named by component, every copy in
  // the crystal would draw
  ligands?: readonly string[]
}

// Where an entry is seen from, in its own coordinates, and what of it is drawn:
// the plugin opens the first biological assembly, `deposited` is the whole file,
// where the point is how two assemblies touch, and `chains` is some of it, by
// author id, where the rest would stand in front.
export interface EntryView {
  camera?: Camera
  assembly?: 'deposited'
  chains?: string[]
}

// The two names inside a phrase: `with estrogen / with tamoxifen`, an entry's id
// as it is.
export function namesInPhrase(names: readonly [string, string]) {
  return names
    .map(n => (n.startsWith('PDB ') ? n : n.toLowerCase()))
    .join(' / ')
}

interface SessionOptions {
  // carries its own target: which config the session opens on, what that config
  // calls the gene's sequence, and which gene track to draw under the exons
  structure: GeneStructure
  primary?: StructureSource
  // what the launch is about, on the launched translation: in one color in every
  // view, where the plugin's own selection would zoom in until the structure was
  // its side chains
  marked?: readonly ResidueRange[]
  markName?: string
  superposed?: SuperposedIsoform
  // opens instead of `primary`, without the alignment, which says nothing about
  // a change of shape
  compared?: ComparedShapes
  // how the entry is drawn, where the plugin's own view would not do
  view?: EntryView
  msa?: MsaSource
  color?: ColorChoice
}

// The protein3d fields a session colors a structure by, as its
// `encoding.color.field` names them, a spelling protein3d 2.0 introduced.
const STRUCTURE_COLORS = [
  'mappedChain',
  'plddt',
  'alphaMissense',
  'clinvarPathogenicCount',
] as const

export type StructureColor = (typeof STRUCTURE_COLORS)[number]

// The track of what each color reads, by the end of its id. One opens only
// beside a structure in its color, where a reader can see why it is there.
const COLOR_TRACKS: Partial<Record<ColorChoice, string>> = {
  alphaMissense: '-alphaMissense',
  clinvarPathogenicCount: '-clinvarMain',
}

export const HUMAN = 9606

export type ColorChoice = StructureColor | 'default' | 'marked'

export const COLOR_LABELS: Record<ColorChoice, string> = {
  marked: 'What this opens on',
  default: 'Chain and element',
  mappedChain: 'This protein, the rest grey',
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
  stretch,
  taxId,
}: {
  predicted: boolean
  isoformModel: boolean
  // whether it opens on more than one residue, which a color can show
  stretch: boolean
  taxId: number
}): ColorChoice[] {
  return [
    ...(stretch ? (['marked'] as const) : []),
    'default',
    ...STRUCTURE_COLORS.filter(c =>
      c === 'plddt'
        ? predicted
        : c === 'mappedChain'
          ? !predicted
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

// Plain exons: coloring each by reading frame put red, green and blue on a page
// whose colors otherwise say something.
const GENE_COLOR = { encoding: { color: { value: '#8b94a3' } } }

// RefSeq Select holds one transcript a gene, which needs a row and its name;
// other gene tracks stack every isoform and keep the height they come with.
function geneTrack(trackId: string) {
  return trackId.endsWith('ncbiRefSeqSelect')
    ? { trackId, height: 60, ...GENE_COLOR }
    : { trackId, ...GENE_COLOR }
}

// The coding exons back to back, a minus-strand gene read 5'->3', without the
// overview bar, which would show a dozen slivers of a chromosome.
function linearGenomeView(
  transcript: Transcript,
  cds: Transcript['cds'],
  assembly: string,
  tracks: (string | { trackId: string; height?: number })[],
) {
  const loc = collapsedLoc(
    { refName: transcript.refName, cds },
    { flip: transcript.strand === -1 },
  )
  return {
    id: `lgv-${transcript.geneName}`,
    type: 'LinearGenomeView',
    hideHeaderOverview: true,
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
    // NCBI's domains fill the rows with colors that hide which columns agree;
    // the page's map and the view's own menu have them
    showDomains: false,
    // the same bars again, over residue properties rather than letters
    tracks: { 'property-conservation': { show: false } },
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

const MARK_COLOR = '#d6006c'
const PROTEIN_COLOR = '#9db7d5'
const OTHER_COLOR = '#dcdcd8'

export const isOneResidue = (ranges: readonly ResidueRange[]) =>
  ranges.length === 1 && ranges[0]!.start === ranges[0]!.end

// A residue as solid atoms, which show at any zoom and over any color, by its
// position on the transcript: on every copy of the protein, whatever the entry
// counts from.
function residueMark(structure: number, position: number, name: string) {
  return {
    mark: 'sphere',
    structure,
    filter: [{ field: 'position', equal: position }],
    encoding: { color: { value: MARK_COLOR, name } },
  }
}

// What the launch is about: one residue as a mark, a stretch in the cartoon's
// own color, where no other color was picked.
function markDrawing(
  structures: readonly MappedStructure[],
  name: string,
  geneName: string,
  color: ColorChoice,
) {
  const marked = structures.flatMap(({ marked: ranges = [] }, structure) =>
    ranges.length > 0 ? [{ ranges, structure }] : [],
  )
  return marked.length === 0
    ? {}
    : marked.every(m => isOneResidue(m.ranges))
      ? {
          marks: marked.map(({ ranges, structure }) =>
            residueMark(structure, ranges[0]!.start, name),
          ),
        }
      : color !== 'marked'
        ? {}
        : {
            transform: [
              {
                type: 'lookup',
                from: {
                  values: marked.flatMap(({ ranges, structure }) =>
                    ranges.flatMap(({ start, end }) =>
                      Array.from({ length: end - start + 1 }, (_, i) => ({
                        position: start + i,
                        structure,
                        part: name,
                      })),
                    ),
                  ),
                },
                fields: ['part'],
                default: geneName,
              },
            ],
            encoding: {
              color: {
                field: 'part',
                scale: {
                  domain: [name, geneName],
                  range: [MARK_COLOR, PROTEIN_COLOR],
                  invalid: OTHER_COLOR,
                },
                legend: { title: 'Structure', invalid: 'Other' },
              },
            },
          }
}

function fieldColor(field: StructureColor, geneName: string) {
  switch (field) {
    // this protein in one quiet color and everything with it in grey, where the
    // plugin gives every chain a bright color of its own
    case 'mappedChain':
      return {
        field,
        scale: {
          domain: ['mapped', 'ligand', 'other'],
          range: [PROTEIN_COLOR, '#d9c27a', OTHER_COLOR],
          names: [geneName, 'Ligand', 'Other'],
        },
        legend: { title: 'Structure' },
      }
    // AlphaFold's own colors, but its orange for what it could not place: those
    // are the long loops around a fold, and in orange they are all one sees of
    // FOXP2 or MYC
    case 'plddt':
      return {
        field,
        scale: {
          type: 'threshold',
          domain: [50, 70, 90],
          range: [OTHER_COLOR, '#ffdb13', '#65cbf3', '#0053d6'],
          names: [
            'Very low (< 50)',
            'Low (50–70)',
            'Confident (70–90)',
            'Very high (≥ 90)',
          ],
        },
      }
    default:
      return { field }
  }
}

interface MappedStructure {
  source: StructureSource
  // author ids of the chains drawn, all of them when unset
  chains?: string[]
  // and which of their residues
  filter?: { field: string; equal: string }[]
  // `deposited` for the file's own chains, where the first biological assembly
  // can repeat one (3ERT's makes a dimer of its one chain)
  assembly?: 'deposited'
  feature: Feature
  proteinSequence: string
  marked?: readonly ResidueRange[]
}

const SAME_PLACE = 'Same in both'
const SHAPE_COLORS = ['#1f6fc4', '#e8740c', '#e4e4e0']

// The first structure whole, and of the second only what sits elsewhere in it,
// so that what is the same is drawn once. Each has its color where they part,
// keyed by site, since the two share every position. A residue only one of them
// resolves is given no name. A marked residue is on the first, and on the second
// too where it is part of what moves.
function shapeDrawing(
  { change, names, ligands = [] }: ComparedShapes,
  residue: number | undefined,
  markName: string,
) {
  const moves = (p: number) => change.main.some(r => r.start <= p && p <= r.end)
  return {
    transform: [
      {
        type: 'lookup',
        from: {
          key: 'site',
          values: change.shapes.flatMap(({ sites }, structure) =>
            [...sites].map(([position, site]) => ({
              site,
              structure,
              shape: moves(position) ? names[structure] : SAME_PLACE,
            })),
          ),
        },
        fields: ['shape'],
      },
    ],
    encoding: {
      color: {
        field: 'shape',
        scale: { domain: [...names, SAME_PLACE], range: SHAPE_COLORS },
        legend: { title: 'Changes shape', invalid: 'Seen in one only' },
      },
    },
    marks: [
      ...ligands.map((site, structure) => ({
        site,
        structure,
        mark: 'stick',
        encoding: { color: { value: SHAPE_COLORS[structure] } },
      })),
      ...(residue === undefined
        ? []
        : change.shapes.flatMap(({ sites }, structure) =>
            sites.has(residue) && (structure === 0 || moves(residue))
              ? [residueMark(structure, residue, markName)]
              : [],
          )),
    ],
    camera: change.camera,
    silhouettes: { show: true },
  }
}

// The exons that code for some residues, as a track of the session's own. The
// genome view's highlights are for one residue: the plugin also draws each as
// sticks on the structure.
function residueTrack(
  name: string,
  color: string,
  assembly: string,
  parts: { transcript: Transcript; ranges: readonly ResidueRange[] }[],
) {
  const spans = new Map(
    parts.flatMap(({ transcript, ranges }) =>
      ranges.flatMap(range =>
        residueSpans(transcript, range).map(
          span =>
            [
              `${span.start}-${span.end}`,
              {
                ...span,
                uniqueId: `part-${span.start}-${span.end}`,
                refName: transcript.refName,
                name:
                  range.start === range.end
                    ? String(range.start)
                    : `${range.start}–${range.end}`,
              },
            ] as const,
        ),
      ),
    ),
  )
  return {
    type: 'FeatureTrack',
    trackId: 'marked-residues',
    name,
    assemblyNames: [assembly],
    adapter: { type: 'FromConfigAdapter', features: [...spans.values()] },
    displays: [
      {
        type: 'LinearBasicDisplay',
        displayId: 'marked-residues-display',
        height: 50,
        encoding: { color: { value: color } },
      },
    ],
  }
}

// Every field maps onto a Structure model property in the protein3d plugin;
// there is no `init` channel. The plugin superposes each structure after the
// first on it.
function proteinView(
  geneName: string,
  structures: MappedStructure[],
  {
    color,
    compared,
    camera,
    markName,
  }: {
    color: ColorChoice
    compared: ComparedShapes | undefined
    camera: Camera | undefined
    markName: string
  },
) {
  const field = STRUCTURE_COLORS.find(c => c === color)
  const marked = structures[0]?.marked
  return {
    id: `protein-${geneName}-${structures.map(s => structureKey(s.source)).join('-')}`,
    type: 'ProteinView',
    // what a laptop's window has under JBrowse's own bars
    height: 560,
    zoomToBaseLevel: false,
    // the sequence panel repeats the alignment beside it, over UniProt's rows
    showAlignment: false,
    ...(compared
      ? shapeDrawing(
          compared,
          marked && isOneResidue(marked) ? marked[0]?.start : undefined,
          markName,
        )
      : {
          ...(field
            ? { encoding: { color: fieldColor(field, geneName) } }
            : {}),
          ...markDrawing(structures, markName, geneName, color),
          ...(camera ? { camera } : {}),
        }),
    occlusion: { show: true },
    structures: structures.map(s => ({
      ...s.source,
      ...(s.chains ? { chains: s.chains } : {}),
      ...(s.filter ? { filter: s.filter } : {}),
      ...(s.assembly ? { assembly: s.assembly } : {}),
      feature: s.feature,
      userProvidedTranscriptSequence: s.proteinSequence,
      connectedViewId: `lgv-${geneName}`,
    })),
  }
}

// The workspace tree a session restores: genome and alignment stacked on the
// left, the structure on the right (app-core's WorkspaceLayoutMixin).
// jbrowse ignores a session-level `init: {direction, children}` and stacks the
// views in one column. The fixed ids cannot collide with the random ones
// jbrowse mints. `left` is the left side's share, in percent.
export function sideBySideLayout(
  leftIds: string[],
  rightId: string,
  left: number,
) {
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
          size: left,
          tabs: [{ id: 'tab-left', viewIds: leftIds }],
          activeTabId: 'tab-left',
        },
        {
          id: 'panel-right',
          size: 100 - left,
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
  marked,
  markName = 'Marked',
  superposed,
  compared,
  view,
  msa,
  color = 'marked',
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
  const colorTrack = compared ? undefined : COLOR_TRACKS[color]
  const oneResidue = marked && isOneResidue(marked) ? marked[0] : undefined
  const stretches = [
    { transcript, ranges: marked ?? [] },
    ...(beside?.marked
      ? [{ transcript: beside.transcript, ranges: beside.marked }]
      : []),
  ].filter(p => p.ranges.length > 0 && !isOneResidue(p.ranges))
  const residueTracks = compared?.change.main.length
    ? [
        residueTrack(
          `Changes shape: ${namesInPhrase(compared.names)}`,
          // neither structure's color, since it marks both
          '#555',
          target.assemblyName,
          [{ transcript, ranges: compared.change.main }],
        ),
      ]
    : !compared && stretches.length > 0
      ? [residueTrack(markName, MARK_COLOR, target.assemblyName, stretches)]
      : []
  // both isoforms' exons, or the one private to the superposed isoform falls
  // outside the collapsed view
  const lgv = linearGenomeView(
    transcript,
    [...transcript.cds, ...(beside?.transcript.cds ?? [])],
    target.assemblyName,
    [
      ...(target.geneTrackId ? [geneTrack(target.geneTrackId)] : []),
      ...residueTracks.map(t => t.trackId),
      ...target.variantTrackIds.filter(
        id => colorTrack && id.endsWith(colorTrack),
      ),
    ],
  )
  const alignment =
    msa && !compared
      ? msaView(transcript, feature, msa, uniprotId, proteinSequence)
      : undefined
  const opened: Omit<MappedStructure, 'feature' | 'proteinSequence'>[] =
    compared
      ? compared.change.shapes.map(({ pdbId, chain }, i) => ({
          source: { pdbId },
          chains: [chain],
          assembly: 'deposited',
          ...(i === 1
            ? { filter: [{ field: 'shape', equal: compared.names[1] }] }
            : {}),
        }))
      : primary
        ? [
            {
              source: primary,
              assembly: view?.assembly,
              chains: view?.chains,
            },
          ]
        : []
  const protein = opened.length
    ? proteinView(
        transcript.geneName,
        [
          ...opened.map(s => ({
            ...s,
            feature,
            proteinSequence,
            marked,
          })),
          ...(beside
            ? [
                {
                  source: beside.source,
                  feature: connectedFeature(beside.transcript),
                  proteinSequence: beside.proteinSequence,
                  marked: beside.marked,
                },
              ]
            : []),
        ],
        { color, compared, camera: view?.camera, markName },
      )
    : undefined

  const carried = alignment ? [alignment] : []
  const session = {
    name: [
      transcript.geneName,
      compared && namesInPhrase(compared.names),
      marked?.length ? markName : undefined,
    ]
      .filter(Boolean)
      .join(' · '),
    views: [
      oneResidue
        ? {
            ...lgv,
            highlight: residueSpans(transcript, oneResidue).map(span => ({
              ...span,
              refName: transcript.refName,
              assemblyName: target.assemblyName,
              color: `${MARK_COLOR}73`,
            })),
          }
        : lgv,
      ...carried,
      ...(protein ? [protein] : []),
    ],
    ...(residueTracks.length ? { sessionTracks: residueTracks } : {}),
    ...(protein
      ? sideBySideLayout(
          [lgv.id, ...carried.map(v => v.id)],
          protein.id,
          // with no alignment to read, the room is the structure's
          carried.length ? 58 : 42,
        )
      : {}),
  }
  const url = `${JBROWSE_BASE}/#config=${encodeURIComponent(target.configUrl)}&session=encoded-${toUrlSafeB64(JSON.stringify(session))}`
  return { session, url }
}
