import assert from 'node:assert'
import { test } from 'node:test'

import {
  buildSessionUrl,
  chooseStructure,
  colorsFor,
  sideBySideLayout,
} from './proteinSession.ts'

import type { GeneStructure } from './geneStructure.ts'
import type { StructureColor } from './proteinSession.ts'

const transcript = {
  refName: 'NC_000077.7',
  strand: 1 as const,
  name: 'NM_000001.1',
  geneName: 'Test',
  cds: [
    { start: 100, end: 200, phase: 0 },
    { start: 1000, end: 1080, phase: 1 },
  ],
}

// A stand-in for a resolved hosted config: names the gene track the session
// should open, and renames NCBI's accession to what that config calls the
// sequence — the rename buildSessionUrl has to apply everywhere at once.
const target = {
  configUrl: '/hubs/genark/GCF/000/001/635/GCF_000001635.27/config.json',
  assemblyName: 'GCF_000001635.27',
  geneTrackId: 'GCF_000001635.27-ncbiRefSeqSelect',
  variantTrackIds: ['GCF_000001635.27-clinvarMain'],
  canonicalRefName: (refName: string) =>
    refName === 'NC_000077.7' ? 'chr11' : refName,
}

const structure: GeneStructure = {
  symbol: 'Test',
  geneId: '1',
  taxId: 10090,
  target,
  uniprotId: 'P02340',
  proteinSequence: 'MEEP',
  transcript,
  alphafold: [],
}

const alphafold = { uniprotId: 'P02340' }

interface SessionView {
  id: string
  type: string
  assembly?: string
  loc?: string
  tracks?: string[]
  connectedFeature?: { refName: string }
  encoding?: {
    color?: {
      field?: string
      scale?: { domain?: string[]; range?: string[] }
      legend?: { title?: string }
    }
  }
  transform?: { type: string; from: { values: object }; as: string }[]
  structures?: {
    url?: string
    uniprotId?: string
    pdbId?: string
    connectedViewId?: string
    userProvidedTranscriptSequence?: string
    feature?: {
      refName: string
      uniqueId?: string
      subfeatures?: { refName?: string }[]
    }
    initialTranscriptResidues?: { start: number; end: number }[]
  }[]
}

function viewsOf(session: object) {
  return (session as unknown as { views: SessionView[] }).views
}

test('buildSessionUrl: opens the target config with its gene and variant tracks', () => {
  const { session, url } = buildSessionUrl({ structure, primary: alphafold })
  assert.match(
    url,
    /[#?]config=%2Fhubs%2Fgenark%2FGCF%2F000%2F001%2F635%2FGCF_000001635\.27%2Fconfig\.json/,
  )
  assert.match(url, /session=encoded-/)
  const views = viewsOf(session)
  const lgv = views[0]!
  const protein = views.find(v => v.type === 'ProteinView')!
  assert.equal(lgv.type, 'LinearGenomeView')
  assert.equal('init' in lgv, false)
  assert.equal(lgv.assembly, 'GCF_000001635.27')
  // without the gene track the collapsed exons render over an empty view
  assert.deepEqual(lgv.tracks, [
    'GCF_000001635.27-ncbiRefSeqSelect',
    'GCF_000001635.27-clinvarMain',
  ])
  // structure links back to the genome view, with the transcript's translation
  assert.equal(protein.structures?.[0]?.connectedViewId, lgv.id)
  assert.equal(protein.structures?.[0]?.uniprotId, 'P02340')
  assert.equal(protein.structures?.[0]?.userProvidedTranscriptSequence, 'MEEP')
})

// Displayed-region matching is exact and does not alias-resolve, so the loc and
// the connectedFeature must BOTH carry the config's own name for the sequence.
// One of the two left on NCBI's accession is the silent-no-highlight failure.
test('buildSessionUrl: renames the sequence everywhere the session names it', () => {
  const { session } = buildSessionUrl({ structure, primary: alphafold })
  const views = viewsOf(session)
  const lgv = views[0]!
  const protein = views.find(v => v.type === 'ProteinView')!
  assert.equal(lgv.loc, 'chr11:61-240 chr11:961-1120')
  const feature = protein.structures?.[0]?.feature
  assert.equal(feature?.refName, 'chr11')
  // which protein3d's schema/ProteinView.schema.json requires of each
  assert.deepEqual(
    feature?.subfeatures?.map(s => s.refName),
    ['chr11', 'chr11'],
  )
})

test('buildSessionUrl: no structure source means no 3D view', () => {
  assert.equal(
    viewsOf(buildSessionUrl({ structure }).session).some(
      v => v.type === 'ProteinView',
    ),
    false,
  )
})

test('buildSessionUrl: a PDB entry is named by id, a domain by residues', () => {
  const { session } = buildSessionUrl({
    structure,
    primary: { pdbId: '1tup' },
    initialTranscriptResidues: [{ start: 94, end: 292 }],
  })
  const protein = viewsOf(session).find(v => v.type === 'ProteinView')!
  assert.equal(protein.structures?.length, 1)
  assert.equal(protein.structures?.[0]?.pdbId, '1tup')
  assert.equal(protein.structures?.[0]?.url, undefined)
  assert.deepEqual(protein.structures?.[0]?.initialTranscriptResidues, [
    { start: 94, end: 292 },
  ])
})

// The session-level `init: {direction, children}` layout stopped being read when
// the workspace became an MST tree; a session still emitting it stacks its views
// in one column instead of tiling them.
test('sideBySideLayout: the workspace layout tree, not the dropped init', () => {
  const layout = sideBySideLayout(['lgv-Test', 'msa-Test'], 'protein-Test')
  assert.equal('init' in layout, false)
  assert.equal(layout.useWorkspaces, true)
  assert.equal(layout.layout.direction, 'row')
  assert.deepEqual(
    layout.layout.children.map(c => c.tabs[0]!.viewIds),
    [['lgv-Test', 'msa-Test'], ['protein-Test']],
  )
  assert.deepEqual(
    layout.layout.children.map(c => c.size),
    [58, 42],
  )
})

// Outside a staging build the launch host is `latest`, which has no `layout`
// field and writes `useWorkspaces` into the reader's localStorage — so the
// production session carries neither. The tree comes back on the gene-track
// host, which is `main`.
test('buildSessionUrl: tiled on main, the session in the hash', () => {
  const { session, url } = buildSessionUrl({ structure, primary: alphafold })
  assert.ok(url.startsWith('https://jbrowse.org/code/jb2/main/#config='))
  assert.equal('useWorkspaces' in session, true)
  assert.equal('layout' in session, true)
})

// Two ProteinViews of one gene (an isoform beside the canonical, two entries
// side by side) need ids of their own; a session tree cannot hold one twice.
test('buildSessionUrl: the protein view id names its structure', () => {
  const idOf = (primary: Parameters<typeof buildSessionUrl>[0]['primary']) =>
    viewsOf(buildSessionUrl({ structure, primary }).session).find(
      v => v.type === 'ProteinView',
    )?.id
  assert.equal(idOf({ pdbId: '1TUP' }), 'protein-Test-1tup')
  assert.equal(idOf({ uniprotId: 'P02340' }), 'protein-Test-P02340')
})

// The canonical's model beside the launched isoform's: each entry carries its
// own transcript, translation and selection, and the genome view shows the
// exons of both, since each isoform may have one the other skips.
test('buildSessionUrl: a superposed isoform maps to its own transcript, and the genome view shows both', () => {
  const { session } = buildSessionUrl({
    structure,
    primary: { uniprotId: 'P02340-2' },
    initialTranscriptResidues: [{ start: 2, end: 3 }],
    superposed: {
      source: { uniprotId: 'P02340' },
      transcript: {
        ...transcript,
        name: 'NM_000002.1',
        cds: [
          { start: 100, end: 200, phase: 0 },
          { start: 500, end: 560, phase: 1 },
        ],
      },
      proteinSequence: 'MEEPQ',
      initialTranscriptResidues: [{ start: 4, end: 5 }],
    },
  })
  const view = viewsOf(session).find(v => v.type === 'ProteinView')
  assert.equal(view?.id, 'protein-Test-P02340-2-P02340')
  assert.deepEqual(
    view?.structures?.map(s => ({
      uniprotId: s.uniprotId,
      transcript: s.feature?.uniqueId,
      refName: s.feature?.refName,
      translation: s.userProvidedTranscriptSequence,
      residues: s.initialTranscriptResidues,
      connectedViewId: s.connectedViewId,
    })),
    [
      {
        uniprotId: 'P02340-2',
        transcript: 'NM_000001.1',
        refName: 'chr11',
        translation: 'MEEP',
        residues: [{ start: 2, end: 3 }],
        connectedViewId: 'lgv-Test',
      },
      {
        uniprotId: 'P02340',
        transcript: 'NM_000002.1',
        refName: 'chr11',
        translation: 'MEEPQ',
        residues: [{ start: 4, end: 5 }],
        connectedViewId: 'lgv-Test',
      },
    ],
  )
  assert.equal(
    viewsOf(session)[0]?.loc,
    'chr11:61-240 chr11:461-600 chr11:961-1120',
  )
})

test('buildSessionUrl: with no structure there is nothing to superpose on', () => {
  const { session } = buildSessionUrl({
    structure,
    superposed: {
      source: { uniprotId: 'P02340' },
      transcript: { ...transcript, cds: [{ start: 500, end: 560, phase: 0 }] },
      proteinSequence: 'MEEPQ',
    },
  })
  assert.equal(
    viewsOf(session).some(v => v.type === 'ProteinView'),
    false,
  )
  assert.equal(viewsOf(session)[0]?.loc, 'chr11:61-240 chr11:961-1120')
})

// A pick that can be honoured wins; else the focused complex; else the entry
// the residue is seen in; else the model; else the best-covering entry, which
// is the one case the list has to be fetched for.
test('chooseStructure: the precedence of what a launch opens', () => {
  const base = { hasModel: true }
  assert.equal(chooseStructure({ ...base, pick: '3kmd' }).chosen, '3kmd')
  assert.equal(chooseStructure({ ...base, pick: 'none' }).chosen, 'none')
  assert.equal(
    chooseStructure({ ...base, pick: 'alphafold' }).chosen,
    'alphafold',
  )
  assert.equal(
    chooseStructure({ ...base, pick: 'alphafold', hasModel: false }).chosen,
    undefined,
  )
  assert.equal(chooseStructure({ ...base, pick: 'bogus' }).chosen, 'alphafold')
  assert.equal(
    chooseStructure({ ...base, complexId: '1ycr', residueEntry: '3kmd' })
      .chosen,
    '1ycr',
  )
  assert.equal(
    chooseStructure({ ...base, residueEntry: '3kmd' }).chosen,
    '3kmd',
  )
  assert.equal(chooseStructure(base).chosen, 'alphafold')
  assert.equal(chooseStructure({ hasModel: false }).chosen, undefined)
  assert.equal(chooseStructure({ hasModel: false }).needsList, true)
  assert.equal(
    chooseStructure({ hasModel: false, pick: '3kmd' }).needsList,
    false,
  )
  assert.equal(
    chooseStructure({ hasModel: false, residueEntry: '3kmd' }).needsList,
    false,
  )
})

// AlphaMissense numbers the UniProt entry: grey on an isoform model, painted
// on the canonical model and, through SIFTS, on a PDB entry. pLDDT is a
// prediction's own. Both variant fields are human-only.
test('colorsFor: the fields a structure can be colored by', () => {
  const human = { taxId: 9606 }
  assert.deepEqual(
    colorsFor({
      predicted: true,
      isoformModel: false,
      overlaid: false,
      ...human,
    }),
    ['default', 'plddt', 'alphaMissense', 'clinvarPathogenicCount'],
  )
  assert.deepEqual(
    colorsFor({
      predicted: true,
      isoformModel: true,
      overlaid: false,
      ...human,
    }),
    ['default', 'plddt', 'clinvarPathogenicCount'],
  )
  assert.deepEqual(
    colorsFor({
      predicted: false,
      isoformModel: false,
      overlaid: false,
      ...human,
    }),
    ['default', 'alphaMissense', 'clinvarPathogenicCount'],
  )
  assert.deepEqual(
    colorsFor({
      predicted: true,
      isoformModel: false,
      overlaid: false,
      taxId: 10090,
    }),
    ['default', 'plddt'],
  )
})

test('buildSessionUrl: a built alignment carries the request and the transcript translation', () => {
  const { session } = buildSessionUrl({
    structure: { ...structure, proteinSequence: 'MEEPQ' },
    msa: {
      kind: 'built',
      msa: {
        orthologParams: {
          taxId: 9606,
          geneCandidates: ['P04637', 'TP53'],
          source: 'uniref',
          msaAlgorithm: 'browser',
        },
      },
    },
  })
  const msa = viewsOf(session).find(v => v.type === 'MsaView') as unknown as {
    orthologParams?: Record<string, unknown>
    allowedGappyness?: number
    data?: unknown
  }
  assert.deepEqual(msa.orthologParams, {
    taxId: 9606,
    geneCandidates: ['P04637', 'TP53'],
    source: 'uniref',
    msaAlgorithm: 'browser',
    proteinSequence: 'MEEPQ',
  })
  assert.equal(msa.allowedGappyness, 50)
  assert.equal(msa.data, undefined)
})

test('buildSessionUrl: an inline alignment rides in the session', () => {
  const { session } = buildSessionUrl({
    structure,
    msa: {
      kind: 'inline',
      msa: {
        fasta: '>mouse\nMEEP',
        newick: '(mouse);',
        querySeqName: 'mouse',
        region: { row: 'mouse', start: 1, end: 3 },
      },
    },
  })
  const msa = viewsOf(session).find(v => v.type === 'MsaView') as unknown as {
    data?: { msa: string; tree: string }
    displayName?: string
    init?: unknown
    region?: unknown
  }
  assert.equal(
    msa.displayName,
    `${structure.transcript.geneName} protein alignment`,
  )
  assert.equal(msa.data?.msa, '>mouse\nMEEP')
  assert.equal(msa.init, undefined)
  assert.deepEqual(msa.region, { row: 'mouse', start: 1, end: 3 })
})

test('buildSessionUrl: a segment alignment is linked through the whole transcript, offset to where it starts', () => {
  const { session } = buildSessionUrl({
    structure,
    msa: {
      kind: 'inline',
      msa: {
        fasta: '>Test/30-40\nACDEFGHIKLM\n>ROW/1-11\nACDEFGHIKLM',
        querySeqName: 'Test/30-40',
        residueRange: { start: 30, end: 40 },
        highlights: [{ row: 'Test/30-40', start: 3, end: 3, label: 'D32' }],
      },
    },
  })
  const msa = viewsOf(session).find(v => v.type === 'MsaView') as unknown as {
    connectedFeature: { uniqueId: string; start: number }
    querySeqOffset?: number
    highlights?: unknown
    data?: { tree?: string }
  }
  // residue 30 is the row's first, so 29 precede it
  assert.equal(msa.querySeqOffset, 29)
  assert.equal(msa.connectedFeature.start, 100)
  assert.equal(msa.connectedFeature.uniqueId, 'NM_000001.1')
  assert.deepEqual(msa.highlights, [
    { row: 'Test/30-40', start: 3, end: 3, label: 'D32' },
  ])
  assert.equal(msa.data?.tree, undefined)
})

test('buildSessionUrl: the genome view drops its overview bar and gridlines, and reads a minus-strand gene 5′→3′', () => {
  const lgv = viewsOf(
    buildSessionUrl({ structure }).session,
  )[0]! as unknown as {
    hideHeaderOverview?: boolean
    showGridlines?: boolean
    loc?: string
  }
  assert.equal(lgv.hideHeaderOverview, true)
  assert.equal(lgv.showGridlines, false)
  const strand = structure.transcript.strand
  assert.equal(lgv.loc?.includes('[rev]'), strand === -1)
  const flipped = viewsOf(
    buildSessionUrl({
      structure: {
        ...structure,
        transcript: { ...structure.transcript, strand: strand === 1 ? -1 : 1 },
      },
    }).session,
  )[0]! as unknown as { loc?: string }
  assert.equal(flipped.loc?.includes('[rev]'), strand === 1)
})

test('buildSessionUrl: the pairwise panel is hidden only when asked, and a focus with no residues is left out', () => {
  const shown = viewsOf(
    buildSessionUrl({ structure, primary: alphafold }).session,
  ).find(v => v.type === 'ProteinView') as unknown as {
    showAlignment?: boolean
  }
  assert.equal(shown.showAlignment, undefined)
  const { session } = buildSessionUrl({
    structure,
    primary: { pdbId: '1ycr' },
    initialTranscriptResidues: [],
    showAlignment: false,
  })
  const protein = viewsOf(session).find(v => v.type === 'ProteinView')!
  assert.equal(
    (protein as unknown as { showAlignment?: boolean }).showAlignment,
    false,
  )
  assert.equal('initialTranscriptResidues' in protein.structures![0]!, false)
})

test('buildSessionUrl: the structure takes the color field asked for, and none by default', () => {
  const fieldOf = (colorField?: StructureColor) =>
    viewsOf(
      buildSessionUrl({ structure, primary: alphafold, colorField }).session,
    ).find(v => v.type === 'ProteinView')?.encoding?.color?.field
  assert.equal(fieldOf('plddt'), 'plddt')
  assert.equal(fieldOf('clinvarPathogenicCount'), 'clinvarPathogenicCount')
  assert.equal(fieldOf(), undefined)
})

test('buildSessionUrl: overlaid species map to the query’s transcript, and named residues color them all', () => {
  const values = { 1: 'Same', 2: 'Differs' }
  const { session } = buildSessionUrl({
    structure,
    primary: alphafold,
    initialTranscriptResidues: [{ start: 2, end: 2 }],
    overlay: [{ uniprotId: 'P04637' }, { uniprotId: 'P79734' }],
    residueNames: {
      title: 'Mouse, human and zebrafish',
      values,
      colors: [
        ['Same', '#00f'],
        ['Differs', '#f80'],
      ],
    },
  })
  const protein = viewsOf(session).find(v => v.type === 'ProteinView')
  const structures = protein?.structures ?? []
  assert.deepEqual(
    structures.map(s => s.uniprotId),
    ['P02340', 'P04637', 'P79734'],
  )
  for (const s of structures) {
    assert.equal(s.feature?.uniqueId, 'NM_000001.1')
    assert.equal(s.userProvidedTranscriptSequence, 'MEEP')
    assert.equal(s.connectedViewId, 'lgv-Test')
    assert.deepEqual(s.initialTranscriptResidues, [{ start: 2, end: 2 }])
  }
  assert.equal(protein?.transform?.[0]?.from.values, values)
  assert.equal(protein?.encoding?.color?.field, protein?.transform?.[0]?.as)
  assert.deepEqual(protein?.encoding?.color?.scale, {
    domain: ['Same', 'Differs'],
    range: ['#00f', '#f80'],
  })
  assert.match(protein?.id ?? '', /P02340-P04637-P79734/)
})
