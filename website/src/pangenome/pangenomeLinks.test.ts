import assert from 'node:assert'
import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'

import { upstreamUrl } from 'hubtools'

import {
  LANES_PAGE_PATH,
  parseLanesQuery,
} from '../../pangenome-lanes/src/lanesQuery.ts'
import { GWAS_CATALOG } from './pangenomeCatalogs.ts'
import {
  ARABIDOPSIS_DATASET,
  ARABIDOPSIS_GRAPH_BROWSER,
  BOVINE_DATASET,
  DOG_DATASET,
  HPRC_DATASET,
  HPRC_GRAPH_BROWSER,
  MOUSE_DATASET,
  RICE_DATASET,
} from './pangenomeDataset.ts'
import {
  graphLanesUrl,
  graphRegionUrl,
  haplotypeLanesForRegion,
  laneAbout,
  lanesPageUrl,
  WALK_LANE_PITCH,
  regionLaunches,
} from './pangenomeLinks.ts'
import { PANGENOME_LOCI } from './pangenomeLoci.ts'
import { MAX_DETAIL_WINDOW_BP } from './pangenomeWindow.ts'

import type { GraphRegion, MatrixRows } from './pangenomeLinks.ts'

// A JBrowse launch URL is `<base>?config=<enc>&session=spec-<enc(json)>`. Decode
// both back so the tests assert on the real spec the browser will expand.
// A long launch carries its params in the hash rather than the query.
function parseLaunch(url: string) {
  const { search, hash } = new URL(url)
  const searchParams = new URLSearchParams(search || hash.slice(1))
  const session = searchParams.get('session') ?? ''
  assert.ok(session.startsWith('spec-'), 'session is a spec- payload')
  return {
    config: searchParams.get('config') ?? '',
    spec: JSON.parse(session.slice('spec-'.length)) as {
      views: Record<string, unknown>[]
      sessionTracks?: Record<string, unknown>[]
    },
  }
}

const locus = HPRC_DATASET.loci.find(l => l.id === 'mhc-hla')!
const cfhr = HPRC_DATASET.loci.find(l => l.id === 'cfhr')!
const spanOf = (r: GraphRegion) => r.end - r.start

// The four forms the sidecar gave CFHR's window on 2026-10-04. Fixed here: a
// unit test reads no sidecar, and the builders take any haplotypes.
const HAPLOTYPES = ['HG00097#1', 'HG00253#2', 'HG00133#1', 'HG00235#2']

const matrixUrl = (
  dataset: Parameters<typeof graphRegionUrl>[0],
  region: GraphRegion,
  matrixRows?: MatrixRows,
) => graphRegionUrl(dataset, region, matrixRows, true)

// HPRC is the one dataset here with a callset; `graphVcf` is optional on the
// type because mouse's graph records no haplotype paths to project.
const HPRC_VCF = HPRC_DATASET.graphVcf!

test('the graph launch carries the callset as a session track', () => {
  const { spec } = parseLaunch(matrixUrl(HPRC_DATASET, locus))
  const { tracks } = spec.views[0]!
  assert.ok(Array.isArray(tracks) && tracks.includes(HPRC_VCF.trackId))

  // The graph VCF isn't in the hosted config, so it must ride along as a session
  // track pointing at the real data URL.
  const inlined = spec.sessionTracks?.find(t => t.trackId === HPRC_VCF.trackId)
  assert.deepEqual(inlined?.adapter, {
    type: 'VcfTabixAdapter',
    uri: HPRC_VCF.url,
    samplesTsvLocation: { uri: HPRC_VCF.samplesTsvUrl },
    fetchSizeLimit: 20_000_000,
  })
})

// The matrix display the launch's inline callset track declares.
function matrixDisplay(url: string) {
  const displays = parseLaunch(url).spec.sessionTracks?.find(
    t => t.type === 'VariantTrack',
  )?.displays as Record<string, unknown>[] | undefined
  const display = displays?.[0]
  assert.ok(display, 'the launch carries the callset')
  return display as Record<string, unknown> & {
    rows?: { field?: string; sort: string[]; kept?: string[]; color?: unknown }
  }
}

test('the callset declares the matrix display exactly where the host has it', () => {
  // A VariantTrack's default display is the single-row LinearVariantDisplay,
  // which is not what a 231-sample / 462-haplotype callset should open as.
  const display = matrixDisplay(matrixUrl(HPRC_DATASET, locus))
  assert.equal(display.type, 'LinearVariantDisplay')
  assert.equal(display.rows?.field, 'haplotype')
  assert.deepEqual(display.filter, ['jexl:alleleLength(feature)>=50'])
  // the display's own SV-class preset
  assert.deepEqual(display.encoding, { color: { field: 'svType' } })
  assert.equal(display.color, undefined)
  assert.equal(display.variants, undefined)
})

test('the matrix rows lead in the order given, as phased row names', () => {
  const rows = { order: ['HG00099#1', 'HG00097#2', 'HG00097#1'], omitted: [] }
  const display = matrixDisplay(graphRegionUrl(HPRC_DATASET, locus, rows))
  assert.deepEqual(display.rows?.sort, [
    'HG00099 HP1',
    'HG00097 HP2',
    'HG00097 HP1',
  ])
  assert.equal(display.rows?.kept, undefined)
})

// On chrX the sidecar calls nothing on a male's first haplotype.
test('a haplotype with no call in the window draws no row', () => {
  const display = matrixDisplay(
    graphRegionUrl(HPRC_DATASET, locus, {
      order: ['HG00099#2', 'HG00097#1', 'HG00097#2'],
      omitted: ['HG00099#1'],
    }),
  )
  assert.deepEqual(display.rows?.kept, [
    'HG00099 HP2',
    'HG00097 HP1',
    'HG00097 HP2',
  ])
})

test('a whole panel in order still opens, through the hash', () => {
  const order = Array.from({ length: 462 }, (_, i) => `HG${i}#${(i % 2) + 1}`)
  const url = graphRegionUrl(HPRC_DATASET, locus, { order, omitted: [] })
  assert.ok(url.includes('/#config='))
  assert.equal(matrixDisplay(url).rows?.sort.length, 462)
})

test('bovine keeps its breed rows', () => {
  const region = { chrom: 'chr6', start: 70_000_000, end: 70_100_000 }
  const display = matrixDisplay(
    matrixUrl(BOVINE_DATASET, region, {
      order: ['ANG#1'],
      omitted: [],
    }),
  )
  assert.deepEqual(display.rows, BOVINE_DATASET.graphVcf!.rows)
})

test('bovine colors its rows by lineage under rows.color', () => {
  const region = { chrom: 'chr6', start: 70_000_000, end: 70_100_000 }
  const display = matrixDisplay(matrixUrl(BOVINE_DATASET, region))
  assert.deepEqual(display.rows?.color, {
    field: 'lineage',
    scale: {
      domain: ['taurine', 'indicine', 'gaur', 'bison', 'yak'],
      range: ['#0072B2', '#E69F00', '#009E73', '#CC79A7', '#D55E00'],
    },
  })
})

test('a callset with sample groups bands and colours its rows by them, the window order kept', () => {
  const display = matrixDisplay(
    matrixUrl(DOG_DATASET, DOG_DATASET.loci[0]!, {
      order: ['Alfie#2', 'Wolf_GW#1'],
      omitted: [],
    }),
  )
  const domain = [
    'wolf',
    'dingo',
    'New Guinea singing dog',
    'mixed-breed dog',
    'breed dog',
  ]
  assert.deepEqual(display.facet, { field: 'canid', sort: domain })
  const [column] = (display.rows as { annotations?: unknown[] }).annotations!
  assert.deepEqual(column, {
    field: 'canid',
    scale: {
      domain,
      range: Object.values(DOG_DATASET.graphVcf!.rowGroups!.hues),
    },
  })
  assert.deepEqual(display.rows?.sort, ['Alfie HP2', 'Wolf_GW HP1'])
})

// JBrowse draws no row for a sample its table lacks, and a group the hues
// leave out would band under a colour nobody chose.
for (const dataset of [DOG_DATASET, RICE_DATASET]) {
  test(`${dataset.id}'s sample table lists every haplotype's sample, each in a listed group`, () => {
    const dir = new URL(
      `../../pangenome-config/${dataset.graphBrowser.bucketDir}/`,
      import.meta.url,
    )
    const [header, ...lines] = readFileSync(new URL('samples.tsv', dir), 'utf8')
      .replace(/\n$/, '')
      .split('\n')
      .map(line => line.split('\t'))
    const { field, hues } = dataset.graphVcf!.rowGroups!
    const group = header!.indexOf(field)
    const groupOf = new Map(lines.map(cells => [cells[0], cells[group]]))
    const samples = readdirSync(dir).flatMap(
      file => /^([^.].*)\.\d+\.chrom\.sizes$/.exec(file)?.[1] ?? [],
    )
    assert.ok(samples.length > 0)
    for (const sample of samples) {
      assert.ok((groupOf.get(sample) ?? '') in hues, sample)
    }
    assert.ok(lines.every(cells => cells.length === header!.length))
  })
}

// --- a dataset with no reference-projected callset -------------------------
//
// mouse's graph is `minigraph -cxggs` output, which writes no P or W lines, so
// there is nothing to deconstruct into a VCF. Everything below is about the
// site staying correct rather than empty when that is true.

test('mouse declares no callset; bovine, whose graph carries path lines, does', () => {
  assert.equal(MOUSE_DATASET.graphVcf, undefined)
  assert.ok(BOVINE_DATASET.graphVcf)
})

test('a rearrangement track opens under the lanes at either tier', () => {
  const dataset = ARABIDOPSIS_DATASET
  const fine = { chrom: 'Chr4', start: 1_700_000, end: 1_750_000 }
  const coarse = { chrom: 'Chr4', start: 0, end: 4_000_000 }
  for (const region of [fine, coarse]) {
    for (const url of [
      graphLanesUrl(dataset, region),
      graphRegionUrl(dataset, region),
    ]) {
      const tracks = parseLaunch(url).spec.views[0]!.tracks as unknown[]
      assert.deepEqual(
        tracks.at(-1),
        ARABIDOPSIS_GRAPH_BROWSER.rearrangementTrack,
      )
    }
  }
})

test('an unphased callset does not ask for haplotype rows', () => {
  const display = matrixDisplay(
    matrixUrl(
      BOVINE_DATASET,
      BOVINE_DATASET.loci.find(l => l.id === 'kit')!,
    ),
  )
  // 11 haploid genotype columns from `vg deconstruct`; phased would draw 11
  // empty rows between them.
  assert.equal(display.rows?.field, undefined)
})

const launchOf = (
  launches: ReturnType<typeof regionLaunches>,
  kind: (typeof launches)[number]['kind'],
) => launches.find(l => l.kind === kind)?.url

test('without a callset a region opens as the graph configs own lanes', () => {
  const narrow = MOUSE_DATASET.loci.find(l => l.id === 'nlrp1')!
  assert.ok(spanOf(narrow) <= MAX_DETAIL_WINDOW_BP)
  const launches = regionLaunches(MOUSE_DATASET, narrow)
  assert.deepEqual(
    launches.map(l => l.kind),
    ['graph', 'bubbles'],
  )
  const { config, spec } = parseLaunch(launchOf(launches, 'bubbles')!)
  assert.equal(config, MOUSE_DATASET.graphBrowser.configUrl)
  assert.deepEqual(spec.views[0]!.tracks, [
    'mm39_ncbiRefSeq_ucsc',
    'mouse_minigraph_bubbles',
    { trackId: 'mouse_minigraph_segments', type: 'LinearBasicDisplay' },
  ])
})

// The same builder, the other branch, over a 2.24 Mb window. This launch used
// to open the allele inventory — an AlignmentsTrack over 379 rows — across the
// whole of it, which is past its fetch limit. It opens the tier instead.
test('and over a span the fine lanes cannot draw, it is the tier', () => {
  const wide = { chrom: 'chr7', start: 84_600_000, end: 86_840_000 }
  const { spec } = parseLaunch(
    launchOf(regionLaunches(MOUSE_DATASET, wide), 'bubbles')!,
  )
  assert.deepEqual(spec.views[0]!.tracks, [
    'mm39_ncbiRefSeq_ucsc',
    'mouse_bubble_score',
    { trackId: 'mouse_minigraph_tier', type: 'LinearBasicDisplay' },
  ])
})

test('and with a callset it is the graph alone, and no launch opens walk lanes', () => {
  const launches = regionLaunches(HPRC_DATASET, cfhr, HAPLOTYPES)
  assert.deepEqual(
    launches.map(l => l.kind),
    ['graph'],
  )
  assert.ok(
    !launches.some(l =>
      l.url.includes(HPRC_DATASET.graphBrowser.haplotypeLanesTrackId!),
    ),
  )
})

// The callset has no coarse tier, and a collapsed locus no graph worth opening.
test('a wide window offers the graph alone, and a collapsed locus no graph', () => {
  const wide = { chrom: 'chr6', start: 28_510_000, end: 33_480_000 }
  assert.deepEqual(
    regionLaunches(HPRC_DATASET, wide).map(l => l.kind),
    ['graph'],
  )
  const smn = HPRC_DATASET.loci.find(l => l.id === 'smn')!
  assert.deepEqual(
    regionLaunches(HPRC_DATASET, smn).map(l => l.kind),
    [],
  )
  // The same gene typed into the box is a window with other edges.
  assert.deepEqual(
    regionLaunches(HPRC_DATASET, {
      chrom: smn.chrom,
      start: smn.start - 5000,
      end: smn.end + 5000,
    }).map(l => l.kind),
    [],
  )
  assert.deepEqual(
    regionLaunches(HPRC_DATASET, {
      chrom: smn.chrom,
      start: 0,
      end: 181_538_259,
    }).map(l => l.kind),
    ['graph'],
  )
})

// The graph's own bubbles draw RHD's deletion and CYP2D6's copies.
test('RHD and CYP2D6 offer a graph launch', () => {
  for (const id of ['rhd', 'cyp2d6']) {
    const offered = HPRC_DATASET.loci.find(l => l.id === id)!
    assert.ok(
      regionLaunches(HPRC_DATASET, offered).some(l => l.kind === 'graph'),
    )
  }
})

// UGT2B17's deletion is a path the haplotypes skip, with no record to draw.
test('a locus whose callset matrix is blank opens the graph without it', () => {
  const ugt2b17 = HPRC_DATASET.loci.find(l => l.id === 'ugt2b17')!
  const launches = regionLaunches(HPRC_DATASET, ugt2b17, HAPLOTYPES)
  assert.deepEqual(
    launches.map(l => l.kind),
    ['graph'],
  )
  assert.ok(!launchOf(launches, 'graph')!.includes(HPRC_VCF.trackId))
})

// SMN's matrix never left "Loading…", example or not.
test('a typed window over an unlisted locus keeps the locus flags', () => {
  assert.deepEqual(
    regionLaunches(
      HPRC_DATASET,
      { chrom: 'chr5', start: 70_920_000, end: 70_950_000, label: 'SMN1' },
      HAPLOTYPES,
    ).map(l => l.kind),
    [],
  )
})

// The graph has no bubble for the knob's inversion; SyRI's rows show it.
test('a wide example the graph draws as a thread offers its lanes alone', () => {
  const thread = {
    id: 'thread',
    gene: 'thread',
    fullName: 'A wide window the graph draws as one thread',
    chrom: 'chr7',
    start: 1_000_000,
    end: 2_000_000,
    graphCollapsed: true,
  }
  const dataset = { ...MOUSE_DATASET, loci: [thread] }
  assert.deepEqual(
    regionLaunches(dataset, thread).map(l => l.kind),
    ['bubbles'],
  )
  assert.deepEqual(
    regionLaunches(dataset, {
      chrom: 'chr7',
      start: 0,
      end: 144_995_196,
    }).map(l => l.kind),
    ['graph', 'bubbles'],
  )
})

const graphTrackOverMatrix = {
  trackId: HPRC_GRAPH_BROWSER.segmentsTrackId,
  type: 'LinearGraphDisplay',
  height: 320,
}

const graphTrack = {
  trackId: HPRC_GRAPH_BROWSER.segmentsTrackId,
  type: 'LinearGraphDisplay',
  height: 420,
}

const GWAS_ROW = {
  trackId: GWAS_CATALOG.trackId,
  type: 'LinearBasicDisplay',
  height: 60,
}

const geneRow = {
  trackId: HPRC_GRAPH_BROWSER.geneTrackId,
  type: 'LinearBasicDisplay',
  transcripts: { mode: 'representative' },
  compactness: 'compact',
  height: 60,
}

test('a locus opens as one linear view with the graph over its lanes', () => {
  const { config, spec } = parseLaunch(graphRegionUrl(HPRC_DATASET, locus))
  // the graph plugin is declared only in this config, never in the UCSC ones
  assert.equal(config, HPRC_GRAPH_BROWSER.configUrl)

  assert.equal(spec.views.length, 1)
  const [lgv] = spec.views
  assert.equal(lgv!.type, 'LinearGenomeView')
  assert.equal(lgv!.loc, 'chr6:32655001-32670000')
  // The segments lane is the graph track itself, so it opens once, as the
  // graph, and the callset's matrix sits under it
  assert.deepEqual(lgv!.tracks, [
    geneRow,
    GWAS_ROW,
    graphTrackOverMatrix,
    HPRC_VCF.trackId,
    ...HPRC_DATASET.svTrackIds!,
  ])
  assert.deepEqual(
    spec.sessionTracks?.map(t => t.trackId),
    [GWAS_ROW.trackId, HPRC_VCF.trackId],
  )
})

// The hg38 config publishes the same tracks, from the UCSC trackDb or our
// extension, so a reader finds one definition of each. The hg38 config reads a
// UCSC file from UCSC's bucket or its server, the graph config our copy of it
// (pangenome-config/copyUcscFiles.sh).
test('the other callsets are in the graph config as hg38 serves them', () => {
  const tracksOf = (url: URL) =>
    (
      JSON.parse(readFileSync(url, 'utf8')) as {
        tracks: { trackId: string; adapter: unknown }[]
      }
    ).tracks
  const graphTracks = tracksOf(
    new URL('../../pangenome-config/hprc-grch38.json', import.meta.url),
  )
  const hg38Tracks = [
    ...tracksOf(
      new URL(
        '../../../ucsc2jbrowse/ucscExtensions/hg38.json',
        import.meta.url,
      ),
    ),
    ...tracksOf(
      new URL('../../../ucsc2jbrowse/configs/hg38.json', import.meta.url),
    ),
  ]
  for (const id of HPRC_DATASET.svTrackIds!) {
    const graph = graphTracks.find(t => t.trackId === id)
    const hg38 = hg38Tracks.find(t => t.trackId === id)
    assert.ok(graph && hg38, `${id} is in both configs`)
    const copied = JSON.stringify(hg38.adapter, (_, value: unknown) =>
      typeof value === 'string' ? upstreamUrl(value) : value,
    ).replaceAll(
      'https://hgdownload.soe.ucsc.edu/',
      'https://jbrowse.org/demos/ucsc/',
    )
    assert.deepEqual(graph.adapter, JSON.parse(copied), id)
  }
})

test('a wide window opens no other callsets', () => {
  const { spec } = parseLaunch(
    graphRegionUrl(HPRC_DATASET, { chrom: 'chr6', start: 0, end: 1_000_000 }),
  )
  const tracks = JSON.stringify(spec.views[0]!.tracks)
  for (const id of HPRC_DATASET.svTrackIds!) {
    assert.ok(!tracks.includes(id), id)
  }
})

test('the graph carries no matrix where the callset cannot draw', () => {
  const smn = HPRC_DATASET.loci.find(l => l.id === 'smn')!
  assert.ok(smn.callsetBlank)
  for (const region of [smn, { chrom: 'chr6', start: 0, end: 1_000_000 }]) {
    const { spec } = parseLaunch(graphRegionUrl(HPRC_DATASET, region))
    assert.ok(!spec.sessionTracks?.some(t => t.trackId === HPRC_VCF.trackId))
    assert.ok(!JSON.stringify(spec.views).includes(HPRC_VCF.trackId))
  }
  const mouse = parseLaunch(
    graphRegionUrl(
      MOUSE_DATASET,
      MOUSE_DATASET.loci.find(l => l.id === 'nlrp1')!,
    ),
  )
  assert.equal(mouse.spec.sessionTracks, undefined)
})

test('graphRegionUrl draws an arbitrary window, labelled as given', () => {
  const region = { chrom: 'chr1', start: 100, end: 5_100, label: 'anywhere' }
  const { spec } = parseLaunch(graphRegionUrl(HPRC_DATASET, region))
  const [lgv] = spec.views
  assert.equal(lgv!.loc, 'chr1:101-5100')
  assert.equal(lgv!.displayName, 'anywhere graph')
})

// A gene asked for by name keeps its name on the graph at every zoom; nothing
// else marks it, so no view highlight goes with it.
test('the graph launch keeps the genes asked for named, and a bare window none', () => {
  const window = { chrom: 'chr7', start: 5_517_148, end: 5_573_902 }
  const graphView = (region: GraphRegion) => {
    const [graph] = regionLaunches(HPRC_DATASET, region)
    assert.equal(graph?.kind, 'graph')
    const [lgv] = parseLaunch(graph!.url).spec.views
    const tracks = lgv!.tracks as (string | Record<string, unknown>)[]
    const display = tracks.find(
      t => typeof t === 'object' && t.type === 'LinearGraphDisplay',
    ) as Record<string, unknown>
    return { lgv: lgv!, display }
  }
  const typed = graphView({ ...window, label: 'ACTB', genes: ['ACTB'] })
  assert.deepEqual(typed.display.keptGeneNames, ['ACTB'])
  assert.ok(!('highlight' in typed.lgv))
  for (const region of [
    { ...window, label: 'chr7:5,517,149-5,573,902' },
    { ...window, genes: [] },
  ]) {
    const bare = graphView(region)
    assert.ok(!('keptGeneNames' in bare.display))
    assert.ok(!('highlight' in bare.lgv))
  }
})

// The graph track picks its own tier by zoom, so a wide launch opens no tier
// lane beside it that could disagree. A chromosome opens no gene lane, which
// would be a "Too many features" banner.
test('a chromosome opens the graph over the lane that reads at any width', () => {
  const chr21 = { chrom: 'chr21', start: 0, end: 46_709_983 }
  const { config, spec } = parseLaunch(graphRegionUrl(HPRC_DATASET, chr21))
  assert.equal(config, HPRC_GRAPH_BROWSER.configUrl)
  assert.equal(spec.views.length, 1)
  const [lgv] = spec.views
  assert.equal(lgv!.loc, 'chr21:1-46709983')
  assert.deepEqual(lgv!.tracks, [graphTrack, 'hprc_bubble_score'])
  const lanes = parseLaunch(graphLanesUrl(HPRC_DATASET, chr21)).spec
  assert.deepEqual(lanes.views[0]!.tracks, [
    'hprc_bubble_score',
    { trackId: 'hprc_minigraph_tier', type: 'LinearBasicDisplay' },
  ])
  const megabases = { chrom: 'chr21', start: 20_000_000, end: 25_000_000 }
  assert.deepEqual(
    parseLaunch(graphRegionUrl(HPRC_DATASET, megabases)).spec.views[0]!.tracks,
    [geneRow, graphTrack, 'hprc_bubble_score'],
  )
})

// The display types jbrowse-plugin-graphgenomeviewer registers on a
// GraphTrack, read off its published bundle: the graph first, then the linear
// lane. A GraphTrack's displays come from its track type, so its config
// declares none, and a launch is checked against these instead.
const GRAPH_TRACK_DISPLAYS = ['LinearGraphDisplay', 'LinearBasicDisplay']

// A bare trackId opens a track's first display, and an rGFA track's first is
// the graph, so a launch that means its linear lane has to say so.
test('every rGFA track a launch opens names a display its track has', () => {
  const launches = [
    [HPRC_DATASET, { chrom: 'chr6', start: 32_510_000, end: 32_600_000 }],
    [HPRC_DATASET, { chrom: 'chr21', start: 0, end: 46_709_983 }],
    [MOUSE_DATASET, { chrom: 'chr7', start: 0, end: 5_000_000 }],
    [ARABIDOPSIS_DATASET, { chrom: 'Chr4', start: 1_700_000, end: 1_750_000 }],
  ] as const
  for (const [dataset, region] of launches) {
    const base = dataset.graphBrowser.bucketDir
    const config = JSON.parse(
      readFileSync(
        new URL(`../../pangenome-config/${base}.json`, import.meta.url),
        'utf8',
      ),
    ) as {
      tracks: {
        trackId: string
        type: string
        adapter: { type: string }
        displays?: { type: string }[]
      }[]
    }
    const byId = new Map(config.tracks.map(t => [t.trackId, t]))
    for (const url of [
      graphRegionUrl(dataset, region),
      graphLanesUrl(dataset, region),
    ]) {
      const { spec } = parseLaunch(url)
      const inSession = new Set(spec.sessionTracks?.map(t => t.trackId))
      for (const entry of spec.views[0]!.tracks as (
        | string
        | { trackId: string; type?: string }
      )[]) {
        const { trackId, type } =
          typeof entry === 'string'
            ? { trackId: entry, type: undefined }
            : entry
        if (inSession.has(trackId)) {
          continue
        }
        const track = byId.get(trackId)
        assert.ok(track, `${trackId} is in ${base}.json`)
        if (track.adapter.type === 'GfaTabixAdapter') {
          assert.ok(type, `${base}: ${trackId} opens without naming a display`)
          const displays =
            track.type === 'GraphTrack'
              ? GRAPH_TRACK_DISPLAYS
              : (track.displays ?? []).map(d => d.type)
          assert.ok(
            displays.includes(type),
            `${base}: ${trackId} (${track.type}) has no ${type}`,
          )
        }
      }
    }
  }
})

test('the owned graph config names every track the launches open', () => {
  const config = JSON.parse(
    readFileSync(
      new URL('../../pangenome-config/hprc-grch38.json', import.meta.url),
      'utf8',
    ),
  ) as { tracks: { trackId: string }[] }
  const ids = new Set(config.tracks.map(t => t.trackId))
  const g = HPRC_GRAPH_BROWSER
  for (const id of [
    g.segmentsTrackId,
    g.bubblesTrackId,
    g.geneTrackId,
    g.tierTrackId,
    g.bubbleScoreTrackId,
    g.haplotypeLanesTrackId,
  ]) {
    assert.ok(id && ids.has(id), `${id} is in hprc-grch38.json`)
  }
})

// The adapter names a lane after the assembly `assemblyNameToPanSN` maps its
// haplotype to, and the launch filters by PanSN prefix; the display compares
// the two through the assembly manager. Without the alias, a panel naming
// HG00099#1 silently draws without it: measured on CFHR, 6 of 8 lanes.
test('every haplotype the lane track maps to an assembly is that assembly alias', () => {
  const config = JSON.parse(
    readFileSync(
      new URL('../../pangenome-config/hprc-grch38.json', import.meta.url),
      'utf8',
    ),
  ) as {
    assemblies: { name: string; aliases?: string[] }[]
    tracks: {
      trackId: string
      adapter: {
        assemblyNames?: string[]
        assemblyNameToPanSN?: Record<string, string>
      }
    }[]
  }
  const track = config.tracks.find(
    t => t.trackId === HPRC_GRAPH_BROWSER.haplotypeLanesTrackId,
  )!
  const anchor = track.adapter.assemblyNames?.[0]
  const mapped = Object.entries(track.adapter.assemblyNameToPanSN ?? {})
  assert.ok(mapped.length > 1)
  for (const [name, pansn] of mapped.filter(([key]) => key !== anchor)) {
    const assembly = config.assemblies.find(a => a.name === name)
    assert.ok(assembly?.aliases?.includes(pansn), `${name} is aliased ${pansn}`)
  }
})

test('the graph drawing cuts the walk file the lane track reads', () => {
  const config = JSON.parse(
    readFileSync(
      new URL('../../pangenome-config/hprc-grch38.json', import.meta.url),
      'utf8',
    ),
  ) as { tracks: { trackId: string; adapter: { walksUri?: string } }[] }
  const track = config.tracks.find(
    t => t.trackId === HPRC_GRAPH_BROWSER.haplotypeLanesTrackId,
  )
  assert.equal(`${track?.adapter.walksUri}.walks.gz`, HPRC_DATASET.walksUrl)
})

test('the gene build cuts the walk file the page reads', () => {
  const script = readFileSync(
    new URL('../../pangenome-config/buildHprcGenes.sh', import.meta.url),
    'utf8',
  )
  assert.equal(/^WALKS_URL=(\S+)$/m.exec(script)?.[1], HPRC_DATASET.walksUrl)
})

test('every launched region is bare digits, in every locale', () => {
  // toLocaleString would group with '.' or a space under de-DE/fr-FR/ru-RU, and
  // JBrowse's locstring parser strips commas only — so a grouped region is one
  // no view can navigate to. These builders run in the visitor's browser.
  const region = /^[A-Za-z0-9_.]+:\d+-\d+$/
  for (const l of PANGENOME_LOCI) {
    for (const view of parseLaunch(graphRegionUrl(HPRC_DATASET, l)).spec
      .views) {
      assert.match(String(view.loc), region, `${l.id}: "${String(view.loc)}"`)
    }
  }
})

// Past it the graph is a thread and the callset is behind "too much data".
test('every curated locus is a window drawn at segment level', () => {
  for (const l of PANGENOME_LOCI) {
    assert.ok(spanOf(l) <= MAX_DETAIL_WINDOW_BP, `${l.id}: ${spanOf(l)} bp`)
  }
})

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null

const lanesOf = (url: string | undefined) => {
  assert.ok(url)
  const { config, spec } = parseLaunch(url)
  const tracks = spec.views[0]?.tracks
  assert.ok(Array.isArray(tracks))
  const lanes = tracks
    .filter(isRecord)
    .find(t => t.type === 'MultiWaySyntenyDisplay')
  assert.ok(lanes)
  return { config, lanes }
}

test('the lanes launch narrows the lane track to the haplotypes given', () => {
  const { config, lanes } = lanesOf(
    haplotypeLanesForRegion(HPRC_DATASET, cfhr, HAPLOTYPES),
  )
  assert.equal(config, HPRC_GRAPH_BROWSER.configUrl)
  assert.equal(lanes.trackId, HPRC_GRAPH_BROWSER.haplotypeLanesTrackId)
  assert.ok(isRecord(lanes.rows))
  assert.deepEqual(lanes.rows.kept, HAPLOTYPES)
})

test("a lane's hover is its row's changes and how many haplotypes are in the row, then the one drawn, and a picked lane sorts first", () => {
  const [first = '', second = ''] = HAPLOTYPES
  const labels = {
    [first]: laneAbout({
      haplotype: first,
      group: 'Group 2 · CFHR',
      place: 'Group 2',
      alike: 217,
      name: 'skips 6.4 kb',
    }),
    [second]: laneAbout({
      haplotype: second,
      group: 'Group 3',
      place: 'Group 3',
      alike: 1,
      name: 'adds 33 kb',
    }),
  }
  assert.equal(
    labels[first],
    `Group 2: skips 6.4 kb · 217 haplotypes · ${first}`,
  )
  assert.equal(labels[second], `Group 3: adds 33 kb · ${second}`)
  const { lanes } = lanesOf(
    haplotypeLanesForRegion(HPRC_DATASET, cfhr, HAPLOTYPES, second, labels),
  )
  assert.ok(isRecord(lanes.rows))
  assert.deepEqual(
    lanes.rows.labels,
    Object.fromEntries(HAPLOTYPES.map(h => [h, labels[h] ?? h])),
  )
  // every lane in order, the picked one first: with the picked one named alone
  // the display ordered the rest itself, and the link opened the rows in an
  // order the page never shows
  assert.deepEqual(lanes.rows.sort, [
    second,
    ...HAPLOTYPES.filter(h => h !== second),
  ])
})

test('the lanes launch is undefined without the lane track or haplotypes', () => {
  assert.equal(haplotypeLanesForRegion(HPRC_DATASET, cfhr, []), undefined)
  assert.equal(
    haplotypeLanesForRegion(
      {
        ...HPRC_DATASET,
        graphBrowser: {
          ...HPRC_GRAPH_BROWSER,
          haplotypeLanesTrackId: undefined,
        },
      },
      cfhr,
      HAPLOTYPES,
    ),
    undefined,
  )
})

test('the lanes page url carries the config, the window and each lane with its label, in order', () => {
  const lanes = HAPLOTYPES.map((haplotype, i) => ({
    haplotype,
    label: `Group ${i + 1}`,
    about: `Group ${i + 1}: skips ${i + 1} kb · ${i + 2} haplotypes · ${haplotype}`,
  }))
  const url = lanesPageUrl(HPRC_DATASET, cfhr, lanes, HAPLOTYPES[2])
  assert.ok(url?.startsWith(`${LANES_PAGE_PATH}index.html?`))
  assert.ok(url)
  const { search, hash } = new URL(url, 'https://x')
  assert.deepEqual(parseLanesQuery(search, hash), {
    config: HPRC_GRAPH_BROWSER.configUrl,
    trackId: HPRC_GRAPH_BROWSER.haplotypeLanesTrackId,
    loc: `${cfhr.chrom}:${cfhr.start + 1}-${cfhr.end}`,
    lanes,
    first: HAPLOTYPES[2],
    // every lane in order, so the gene rows and the map under them list the
    // same rows the same way; named the top alone, the display ordered the
    // rest itself
    sort: HAPLOTYPES,
    // the reference as the page names it, and every name alone above its genes
    reference: 'Reference: hg38 (GRCh38)',
    against: 'hg38',
    inlineFrom: 10_000,
    rowHeight: WALK_LANE_PITCH,
  })
  assert.equal(lanesPageUrl(HPRC_DATASET, cfhr, []), undefined)
})

test("the config's lane track draws the gene tracks the dataset declares", () => {
  const config: unknown = JSON.parse(
    readFileSync(
      new URL('../../pangenome-config/hprc-grch38.json', import.meta.url),
      'utf8',
    ),
  )
  assert.ok(isRecord(config) && Array.isArray(config.tracks))
  const track = config.tracks
    .filter(isRecord)
    .find(t => t.trackId === HPRC_GRAPH_BROWSER.haplotypeLanesTrackId)
  assert.ok(track && Array.isArray(track.displays))
  const display = track.displays
    .filter(isRecord)
    .find(d => d.type === 'MultiWaySyntenyDisplay')
  assert.deepEqual(
    display?.laneGeneTracks,
    HPRC_GRAPH_BROWSER.laneGenes?.trackIds,
  )
})
