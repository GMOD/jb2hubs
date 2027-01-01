import assert from 'node:assert'
import { test } from 'node:test'

import {
  buildSessionUrl,
  chooseStructure,
  colorsFor,
  namesInPhrase,
  sideBySideLayout,
} from './proteinSession.ts'

import type { GeneStructure } from './geneStructure.ts'
import type {
  ColorChoice,
  ComparedShapes,
  EntryView,
} from './proteinSession.ts'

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
  tracks?: (string | { trackId: string; height: number })[]
  connectedFeature?: { refName: string }
  encoding?: {
    color?: {
      field?: string
      scale?: { domain?: string[]; range?: string[] }
      legend?: { title?: string }
    }
  }
  transform?: { type: string; from: { values: object }; as: string }[]
  marks?: { structure?: number; filter?: { equal: number }[]; site?: string }[]
  camera?: object
  highlight?: { start: number; end: number }[]
  structures?: {
    url?: string
    uniprotId?: string
    pdbId?: string
    chains?: string[]
    assembly?: string
    filter?: object[]
    connectedViewId?: string
    userProvidedTranscriptSequence?: string
    feature?: {
      refName: string
      uniqueId?: string
      subfeatures?: { refName?: string }[]
    }
  }[]
}

function viewsOf(session: object) {
  return (session as unknown as { views: SessionView[] }).views
}

test('buildSessionUrl: opens the target config with its gene track, and a variant track only beside the color it explains', () => {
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
  const gene = {
    trackId: 'GCF_000001635.27-ncbiRefSeqSelect',
    height: 60,
    encoding: { color: { value: '#8b94a3' } },
  }
  assert.deepEqual(lgv.tracks, [gene])
  const tracksColoredBy = (color: ColorChoice) =>
    viewsOf(
      buildSessionUrl({ structure, primary: alphafold, color }).session,
    )[0]?.tracks
  assert.deepEqual(tracksColoredBy('plddt'), [gene])
  assert.deepEqual(tracksColoredBy('clinvarPathogenicCount'), [
    gene,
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
    marked: [{ start: 94, end: 95 }],
    markName: 'P53 domain',
  })
  const protein = viewsOf(session).find(v => v.type === 'ProteinView')!
  assert.equal(protein.structures?.length, 1)
  assert.equal(protein.structures?.[0]?.pdbId, '1tup')
  assert.equal(protein.structures?.[0]?.url, undefined)
  // a stretch is a color, by position on the transcript
  assert.deepEqual(protein.transform?.[0]?.from.values, [
    { position: 94, structure: 0, part: 'P53 domain' },
    { position: 95, structure: 0, part: 'P53 domain' },
  ])
  assert.equal(protein.encoding?.color?.field, 'part')
  assert.equal(protein.marks, undefined)
  // the plugin's own colors, where the reader asks for them
  const plain = viewsOf(
    buildSessionUrl({
      structure,
      primary: { pdbId: '1tup' },
      marked: [{ start: 94, end: 95 }],
      color: 'default',
    }).session,
  ).find(v => v.type === 'ProteinView')!
  assert.equal(plain.transform, undefined)
  assert.equal(plain.encoding, undefined)
})

test('buildSessionUrl: an entry opens the copies and the view asked for', () => {
  const camera = { position: [0, 0, 9], target: [0, 0, 0], up: [0, 1, 0] }
  const opened = (view?: EntryView) =>
    viewsOf(
      buildSessionUrl({ structure, primary: { pdbId: '2hbs' }, view }).session,
    ).find(v => v.type === 'ProteinView')!
  const both = opened({ assembly: 'deposited', camera })
  assert.equal(both.structures?.[0]?.assembly, 'deposited')
  assert.deepEqual(opened({ chains: ['C'] }).structures?.[0]?.chains, ['C'])
  assert.deepEqual(both.camera, camera)
  assert.equal('assembly' in opened().structures![0]!, false)
  assert.equal('camera' in opened(), false)
})

test('buildSessionUrl: a session is named for what it opens on', () => {
  const name = (marked?: { start: number; end: number }[]) =>
    buildSessionUrl({
      structure,
      primary: alphafold,
      marked,
      markName: 'Cancer hotspot R248',
    }).session.name
  assert.equal(name([{ start: 2, end: 2 }]), 'Test · Cancer hotspot R248')
  assert.equal(name(), 'Test')
  assert.equal(name([]), 'Test')
  assert.equal(
    namesInPhrase(['With estrogen', 'With tamoxifen']),
    'with estrogen / with tamoxifen',
  )
  assert.equal(namesInPhrase(['PDB 4MNE', 'PDB 1UWH']), 'PDB 4MNE / PDB 1UWH')
})

// The session-level `init: {direction, children}` layout stopped being read when
// the workspace became an MST tree; a session still emitting it stacks its views
// in one column instead of tiling them.
test('sideBySideLayout: the workspace layout tree, not the dropped init', () => {
  const layout = sideBySideLayout(['lgv-Test', 'msa-Test'], 'protein-Test', 58)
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
    marked: [{ start: 2, end: 2 }],
    markName: 'E2',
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
      marked: [{ start: 4, end: 4 }],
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
      connectedViewId: s.connectedViewId,
    })),
    [
      {
        uniprotId: 'P02340-2',
        transcript: 'NM_000001.1',
        refName: 'chr11',
        translation: 'MEEP',
        connectedViewId: 'lgv-Test',
      },
      {
        uniprotId: 'P02340',
        transcript: 'NM_000002.1',
        refName: 'chr11',
        translation: 'MEEPQ',
        connectedViewId: 'lgv-Test',
      },
    ],
  )
  assert.equal(
    viewsOf(session)[0]?.loc,
    'chr11:61-240 chr11:461-600 chr11:961-1120',
  )
  // one residue is solid atoms, on each by its own transcript's number
  assert.deepEqual(
    view?.marks?.map(m => [m.structure, m.filter?.[0]?.equal]),
    [
      [0, 2],
      [1, 4],
    ],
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
      stretch: false,
      ...human,
    }),
    ['default', 'plddt', 'alphaMissense', 'clinvarPathogenicCount'],
  )
  assert.deepEqual(
    colorsFor({
      predicted: true,
      isoformModel: true,
      stretch: false,
      ...human,
    }),
    ['default', 'plddt', 'clinvarPathogenicCount'],
  )
  assert.deepEqual(
    colorsFor({
      predicted: false,
      isoformModel: false,
      stretch: false,
      ...human,
    }),
    ['default', 'mappedChain', 'alphaMissense', 'clinvarPathogenicCount'],
  )
  assert.deepEqual(
    colorsFor({
      predicted: true,
      isoformModel: false,
      stretch: false,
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

test('buildSessionUrl: the genome view drops its overview bar and reads a minus-strand gene 5′→3′', () => {
  const lgv = viewsOf(
    buildSessionUrl({ structure }).session,
  )[0]! as unknown as {
    hideHeaderOverview?: boolean
    loc?: string
  }
  assert.equal(lgv.hideHeaderOverview, true)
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

test('buildSessionUrl: one residue is marked on the genome as a line, a stretch as a track, in the color the structure has it in', () => {
  const opened = (marked: { start: number; end: number }[]) => {
    const { session } = buildSessionUrl({
      structure,
      primary: { pdbId: '1ycr' },
      marked,
      markName: 'site',
    })
    const { sessionTracks } = session as { sessionTracks?: object[] }
    const [lgv, protein] = viewsOf(session)
    return { lgv, protein, sessionTracks }
  }
  const one = opened([{ start: 2, end: 2 }])
  assert.deepEqual(
    one.lgv?.highlight?.map(h => [h.start, h.end]),
    [[103, 106]],
  )
  assert.equal(one.sessionTracks, undefined)
  const stretch = opened([{ start: 2, end: 3 }])
  assert.equal(stretch.lgv?.highlight, undefined)
  assert.equal(stretch.sessionTracks?.length, 1)
  assert.ok(stretch.lgv?.tracks?.includes('marked-residues'))
  // nothing to mark, as where an isoform lacks the residue
  const none = opened([])
  assert.equal(none.protein?.marks, undefined)
  assert.equal(none.protein?.transform, undefined)
  assert.equal(none.sessionTracks, undefined)
})

test('buildSessionUrl: the structure takes the color field asked for, and none by default', () => {
  const fieldOf = (color?: ColorChoice) =>
    viewsOf(
      buildSessionUrl({ structure, primary: alphafold, color }).session,
    ).find(v => v.type === 'ProteinView')?.encoding?.color?.field
  assert.equal(fieldOf('plddt'), 'plddt')
  assert.equal(fieldOf('clinvarPathogenicCount'), 'clinvarPathogenicCount')
  assert.equal(fieldOf(), undefined)
})

// Residue 1 stays put and 34 moves
const compared: ComparedShapes = {
  names: ['With estrogen', 'With tamoxifen'],
  change: {
    shapes: [
      {
        pdbId: '1gwr',
        chain: 'A',
        sites: new Map([
          [1, 'A:5'],
          [34, 'A:38'],
        ]),
      },
      {
        pdbId: '3ert',
        chain: 'B',
        sites: new Map([
          [1, 'B:5'],
          [34, 'B:38'],
        ]),
      },
    ],
    moved: [
      { start: 33, end: 35, by: 32 },
      { start: 1, end: 3, by: 5 },
    ],
    main: [{ start: 33, end: 35 }],
    camera: { position: [0, 0, 9], target: [0, 0, 0], up: [0, 1, 0] },
    rest: 0.3,
  },
}

test('buildSessionUrl: two entries compared open one chain each, colored where they part, with the coding exons as a track and no alignment', () => {
  const { session } = buildSessionUrl({
    structure,
    primary: alphafold,
    msa: {
      kind: 'inline',
      msa: { fasta: '>Test\nMEEP', querySeqName: 'Test' },
    },
    compared,
  })
  const views = viewsOf(session)
  assert.deepEqual(
    views.map(v => v.type),
    ['LinearGenomeView', 'ProteinView'],
  )
  const protein = views[1]
  assert.deepEqual(
    protein?.structures?.map(s => [s.pdbId, s.chains, s.filter]),
    [
      ['1gwr', ['A'], undefined],
      ['3ert', ['B'], [{ field: 'shape', equal: 'With tamoxifen' }]],
    ],
  )
  assert.deepEqual(protein?.transform?.[0]?.from.values, [
    { site: 'A:5', structure: 0, shape: 'Same in both' },
    { site: 'A:38', structure: 0, shape: 'With estrogen' },
    { site: 'B:5', structure: 1, shape: 'Same in both' },
    { site: 'B:38', structure: 1, shape: 'With tamoxifen' },
  ])
  assert.deepEqual(protein?.encoding?.color?.scale?.domain, [
    'With estrogen',
    'With tamoxifen',
    'Same in both',
  ])
  // residues 33-35 are bases 96-105 of the CDS, across the intron at 200
  const { sessionTracks } = session as unknown as {
    sessionTracks: { trackId: string; adapter: { features: object[] } }[]
  }
  assert.deepEqual(views[0]?.tracks?.[1], sessionTracks[0]?.trackId)
  assert.deepEqual(sessionTracks[0]?.adapter.features, [
    {
      start: 196,
      end: 200,
      uniqueId: 'part-196-200',
      refName: 'chr11',
      name: '33–35',
    },
    {
      start: 1000,
      end: 1005,
      uniqueId: 'part-1000-1005',
      refName: 'chr11',
      name: '33–35',
    },
  ])
})

test('buildSessionUrl: a residue marked in a comparison is drawn once where the two agree, and in both places where it moves', () => {
  const marksAt = (residue: number) => {
    const { session } = buildSessionUrl({
      structure,
      primary: { pdbId: '1gwr' },
      marked: [{ start: residue, end: residue }],
      markName: 'site',
      compared,
    })
    const [lgv, protein] = viewsOf(session)
    // 34's codon is split by the intron
    assert.equal(lgv?.highlight?.length, residue === 34 ? 2 : 1)
    return protein?.marks?.map(m => [m.structure, m.filter?.[0]?.equal])
  }
  assert.deepEqual(marksAt(1), [[0, 1]])
  assert.deepEqual(marksAt(34), [
    [0, 34],
    [1, 34],
  ])
  // one neither entry resolves
  assert.deepEqual(marksAt(20), [])
})
