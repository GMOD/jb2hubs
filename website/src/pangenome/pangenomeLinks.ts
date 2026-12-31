// JBrowse launch urls for the /pangenomes pages, built from a PangenomeDataset
// and a region.

import { KEY_ROW, lanePitch } from 'hubtools/lanePitch'

import {
  LANES_PAGE_PATH,
  lanesHash,
  lanesQueryString,
} from '../../pangenome-lanes/src/lanesQuery.ts'
import { specUrl } from '../components/jbrowseLinks.ts'
import { catalogRows } from './pangenomeCatalogs.ts'
import { knownAllelesTrack } from './pangenomeKnownAlleles.ts'
import {
  lanesAlone,
  locusLanesRows,
  locusLanesWindow,
} from './pangenomeLocusLanes.ts'
import { MAX_FULL_GRAPH_BP, isWide } from './pangenomeWindow.ts'

import type { LanesQuery } from '../../pangenome-lanes/src/lanesQuery.ts'
import type {
  PangenomeDataset,
  PangenomeGraphBrowser,
} from './pangenomeDataset.ts'
import type { LocusLanes } from './pangenomeLocusLanes.ts'

// 0-based half-open. `label` names the graph view, and `genes` are the
// symbols asked for, which the graph keeps named at every zoom.
export interface GraphRegion {
  chrom: string
  start: number
  end: number
  label?: string
  genes?: string[]
}

// The HPRC tutorial's structural filter. A span filter would keep only
// deletions, since an insertion consumes no reference. No `INFO.LV[0]==0`:
// where a parent snarl has no record (vcfwave's HLA-DRB5 and HP) it blanks the
// region, and where it has one (bovine DEFB) it keeps a single locus-wide
// record with a different allele per haplotype. Without it HP's 1.7 kb
// deletion is in wave.vcf.gz with its 190 carriers (measured 2026-10-09).
//
// A predicate list, as `main` reads `filter` since jbrowse-components 65b07ee3
// (ADR-240): the `{ expressions }` object it replaced fails the whole track
// with "Value is not an array".
const SV_FILTER = ['jexl:alleleLength(feature)>=50']

// The matrix rows a window's structural forms ask for, in PanSN: `order`
// groups the haplotypes by form, so the matrix reads as one block per form in
// the order the page's rows have them (`inRowOrder`), and `omitted` are
// those with no call at any site in the window, which have no lane either:
// on chrX, each male's first haplotype. The release's pgbi.vcf.gz wrote a
// male's one X as both alleles there, so his X drew twice until they went.
export interface MatrixRows {
  order: string[]
  omitted: string[]
  // The haplotypes the graph misreads in the window, in neither list, which
  // the page's graph leaves out too
  misread?: string[]
}

// A phased row is `<sample> HP<n>`, numbered from 1 as the sidecar's
// haplotypes are, so sidecar `#1` is HP1: at CFHR the 138 carriers of the 85 kb
// deletion are the same set both ways, in wave.vcf.gz and pgbi.vcf.gz
// (measured 2026-10-09).
const matrixRowName = (haplotype: string) => haplotype.replace('#', ' HP')

// The callset as an inline session track. The reference config does not carry
// it, and the graph configs' callset tracks lack the structural filter and the
// window's row order.
//
// - `phased` splits each sample into haplotypes, and is asked for only where
//   the genotypes are phased; over haploid assembly columns it draws every
//   second row empty.
// - The cells take the display's `svType` preset.
function graphVcfTrack(dataset: PangenomeDataset, matrixRows?: MatrixRows) {
  const vcf = dataset.graphVcf
  const order = matrixRows?.order.map(matrixRowName) ?? []
  const groups = vcf?.rowGroups
  const domain = Object.keys(groups?.hues ?? {})
  const rows = {
    ...(vcf?.phased ? { field: 'haplotype' } : {}),
    ...vcf?.rows,
    ...(groups
      ? {
          annotations: [
            {
              field: groups.field,
              scale: { domain, range: Object.values(groups.hues) },
            },
          ],
        }
      : {}),
    ...(vcf?.phased && order.length > 0
      ? {
          sort: order,
          ...(matrixRows?.omitted.length || matrixRows?.misread?.length
            ? { kept: order }
            : {}),
        }
      : {}),
  }
  return vcf
    ? {
        type: 'VariantTrack',
        trackId: vcf.trackId,
        name: vcf.name,
        assemblyNames: [dataset.reference.assembly],
        adapter: {
          type: 'VcfTabixAdapter',
          uri: vcf.url,
          ...(vcf.samplesTsvUrl
            ? { samplesTsvLocation: { uri: vcf.samplesTsvUrl } }
            : {}),
          ...(vcf.fetchSizeLimit ? { fetchSizeLimit: vcf.fetchSizeLimit } : {}),
        },
        displays: [
          {
            type: 'LinearVariantDisplay',
            displayId: `${vcf.trackId}-multisample`,
            filter: SV_FILTER,
            height: MATRIX_HEIGHT_PX,
            ...(Object.keys(rows).length > 0 ? { rows } : {}),
            ...(groups ? { facet: { field: groups.field, sort: domain } } : {}),
            encoding: { color: { field: 'svType' } },
          },
        ],
      }
    : undefined
}

// A region is 0-based half-open and a locstring 1-based. Bare digits, not
// toLocaleString: this runs in the visitor's browser, and JBrowse's locstring
// parser strips commas only, so a locale that groups with '.' or a space would
// produce a region no view can navigate to.
const locOf = (region: GraphRegion) =>
  `${region.chrom}:${region.start + 1}-${region.end}`

// An rGFA track opens as the graph, its first display, so a lane over one
// names the linear display.
const linearLane = (trackId: string) => ({
  trackId,
  type: 'LinearBasicDisplay',
})

// Past this a gene lane is a "Too many features" banner on most chromosomes
// (58 of 78 whole-chromosome launches, measured 2026-10-08), and the graph
// labels its own genes at that zoom.
const MAX_GENE_LANE_BP = 10_000_000

// The one rule for how a window of the graph is drawn. Up to
// MAX_DETAIL_WINDOW_BP the segment-level lanes are legible: bubbles and
// segments. Past it the segments track refuses with "Too many features", so a
// wide window gets the coarse tier and the segments-per-bubble curve. A whole
// chromosome is the widest region and takes the same branch.
//
// No allele lane. The allele inventory, an AlignmentsTrack of one row per
// allele, says nothing about who carries what; where a callset exists its
// matrix does, and the graph launch opens that instead.
function lanes(graph: PangenomeGraphBrowser, region: GraphRegion) {
  const [detail, rgfa] = isWide(region)
    ? [[graph.bubbleScoreTrackId], graph.tierTrackId]
    : [[graph.bubblesTrackId], graph.segmentsTrackId]
  return {
    genes: region.end - region.start <= MAX_GENE_LANE_BP,
    detail,
    rgfa,
    rearrangements: graph.rearrangementTrack ? [graph.rearrangementTrack] : [],
  }
}

// The graph's own linear lanes, out of the graph config. For a dataset with no
// callset these are the pangenome view of a region.
export function graphLanesUrl(dataset: PangenomeDataset, region: GraphRegion) {
  const graph = dataset.graphBrowser
  const { genes, detail, rgfa, rearrangements } = lanes(graph, region)
  const annotations = annotationRows(dataset, region)
  return specUrl(
    graph.configUrl,
    [
      {
        type: 'LinearGenomeView',
        assembly: dataset.reference.assembly,
        loc: locOf(region),
        tracks: [
          ...(genes ? [graph.geneTrackId] : []),
          ...annotations.tracks,
          ...detail,
          linearLane(rgfa),
          ...rearrangements,
        ],
      },
    ],
    annotations.sessionTracks,
  )
}

// One compact row of gene models, so what a launch is about starts near the
// top of the window.
const GENE_ROW_HEIGHT_PX = 60
const geneRow = (graph: PangenomeGraphBrowser) => ({
  trackId: graph.geneTrackId,
  type: 'LinearBasicDisplay',
  transcripts: { mode: 'representative' },
  compactness: 'compact',
  height: GENE_ROW_HEIGHT_PX,
})

// The known alleles in a window and the catalogs over it, as rows under its
// genes, and the session tracks that define them.
const ALLELE_ROW_HEIGHT_PX = 50
function annotationRows(dataset: PangenomeDataset, region: GraphRegion) {
  const alleles = knownAllelesTrack(dataset, region)
  const catalogs = catalogRows(dataset, region)
  return {
    tracks: [
      ...(alleles
        ? [
            {
              trackId: alleles.trackId,
              type: 'LinearBasicDisplay',
              height: ALLELE_ROW_HEIGHT_PX,
            },
          ]
        : []),
      ...catalogs.tracks,
    ],
    sessionTracks: [...(alleles ? [alleles] : []), ...catalogs.sessionTracks],
  }
}

const GRAPH_HEIGHT_PX = 420
// With the matrix under it, the graph gives up a strip of its legend margin so
// both fit the page's frame.
const GRAPH_OVER_MATRIX_HEIGHT_PX = 320
const MATRIX_HEIGHT_PX = 300

// A region drawn as the graph: one linear view, the graph under a row of genes
// and the lanes under the graph. With the lanes first the graph started 732 px
// down a 900 px window, and 1,415 px down under Arabidopsis's SyRI rows
// (measured 2026-10-08).
//
// No segments or tier lane opens. The segments lane is the graph track itself,
// and a view shows a track once. The graph cuts its own tier past the adapter's
// `coarse.aboveBpPerPx`, which turns on the view's width, so a tier lane
// switched by span would disagree with it: a graph stays fine up to ~1 Mb at
// 1000 px and ~1.5 Mb at 1500.
//
// The callset's matrix sits directly under the graph where the window can
// draw it, in place of the bubbles lane: the graph draws each bubble, and the
// matrix says who takes which side. Both graph configs that have a callset
// define the reference assembly with its chromAlias, so the VCF's names
// resolve there too.
//
// The configs open the graph force-directed, so the launch names no layout.
export function graphRegionUrl(
  dataset: PangenomeDataset,
  region: GraphRegion,
  matrixRows?: MatrixRows,
  withCallset = drawsCallset(dataset, region),
) {
  const graph = dataset.graphBrowser
  const { genes, detail, rearrangements } = lanes(graph, region)
  const vcfTrack = withCallset ? graphVcfTrack(dataset, matrixRows) : undefined
  const annotations = annotationRows(dataset, region)
  return specUrl(
    graph.configUrl,
    [
      {
        type: 'LinearGenomeView',
        displayName: `${region.label ?? locOf(region)} graph`,
        assembly: dataset.reference.assembly,
        loc: locOf(region),
        tracks: [
          ...(genes ? [geneRow(graph)] : []),
          ...annotations.tracks,
          {
            trackId: graph.segmentsTrackId,
            type: 'LinearGraphDisplay',
            height: vcfTrack ? GRAPH_OVER_MATRIX_HEIGHT_PX : GRAPH_HEIGHT_PX,
            ...(region.genes?.length ? { keptGeneNames: region.genes } : {}),
          },
          ...(vcfTrack ? [vcfTrack.trackId] : detail),
          ...(isWide(region) ? [] : (dataset.svTrackIds ?? [])),
          ...rearrangements,
        ],
      },
    ],
    [...annotations.sessionTracks, ...(vcfTrack ? [vcfTrack] : [])],
  )
}

export const MAX_LANES = 10

export interface LaneSpec {
  haplotype: string
  // what the map calls its row, and that without the alleles it cites
  group: string
  place: string
  alike: number
  name: string
}

// What a row's hover says: its changes and how many haplotypes are in it, then
// the one drawn. "1 of 29" after the haplotype read as a frequency
export const laneAbout = ({ place, haplotype, alike, name }: LaneSpec) =>
  [
    `${place}: ${name}`,
    ...(alike > 1 ? [`${alike} haplotypes`] : []),
    haplotype,
  ].join(' · ')

// A lanes display's rows as a launch sends them
export interface LanesRows {
  kept: string[]
  labels: Record<string, string>
  sort?: string[]
  spans?: Record<string, string>
}

// The lanes over a region in jbrowse-web, under the window's genes, `lanes`
// lanes besides the reference's high
function lanesLaunchUrl(
  dataset: PangenomeDataset,
  region: GraphRegion,
  trackId: string,
  rows: LanesRows,
  laneCount: number,
  rowHeight = lanePitch(true),
) {
  const graph = dataset.graphBrowser
  const annotations = annotationRows(dataset, region)
  return specUrl(
    graph.configUrl,
    [
      {
        type: 'LinearGenomeView',
        assembly: dataset.reference.assembly,
        loc: locOf(region),
        tracks: [
          geneRow(graph),
          ...annotations.tracks,
          {
            trackId,
            type: 'MultiWaySyntenyDisplay',
            rows,
            height: rowHeight * (laneCount + 1) + KEY_ROW,
          },
        ],
      },
    ],
    annotations.sessionTracks,
  )
}

export function haplotypeLanesForRegion(
  dataset: PangenomeDataset,
  region: GraphRegion,
  haplotypes: string[],
  first?: string,
  labels: Readonly<Record<string, string>> = {},
) {
  const trackId = dataset.graphBrowser.haplotypeLanesTrackId
  return trackId && haplotypes.length > 0
    ? lanesLaunchUrl(
        dataset,
        region,
        trackId,
        {
          kept: haplotypes,
          labels: Object.fromEntries(haplotypes.map(h => [h, labels[h] ?? h])),
          // Every lane in order, the top one first: named the top alone, the
          // display put the rest in its own order, and the link opened the
          // rows in an order the page never shows
          sort: first
            ? [first, ...haplotypes.filter(h => h !== first)]
            : haplotypes,
        },
        haplotypes.length,
      )
    : undefined
}

// Wider than any page: every row's name prints above its genes, alone. The
// display would write the contig and its coordinates after it, which JBrowse
// shows
const NAMES_ALONE_PX = 10_000

// px a walk row takes. The band had 17 of the display's least pitch, 34, and
// Colin asked for some 5 more (2026-12-31). From 42 the display draws genes on the
// two strands apart, and at 48 the band has 23
export const WALK_LANE_PITCH = 48

// The reference as each row's badge and the key under the rows name it
export const rowsReference = ({ reference }: PangenomeDataset) =>
  reference.rowsLabel ?? reference.label

// Both its names, where the page's text has another than its rows
export const referenceNames = ({
  reference: { label, rowsLabel },
}: PangenomeDataset) =>
  rowsLabel === undefined ? label : `${rowsLabel} (${label})`

export function lanesPageUrl(
  dataset: PangenomeDataset,
  region: GraphRegion,
  labelled: { haplotype: string; label: string; about: string }[],
  first?: string,
  colours?: Readonly<Record<string, string>>,
  changes?: LanesQuery['changes'],
) {
  const graph = dataset.graphBrowser
  const trackId = graph.haplotypeLanesTrackId
  return trackId && labelled.length > 0
    ? `${LANES_PAGE_PATH}index.html?${lanesQueryString({
        config: graph.configUrl,
        trackId,
        loc: locOf(region),
        lanes: labelled,
        first,
        // Every lane in order, not the top one alone: named the top alone, the
        // display put the rest in its own order, and the gene rows and the map
        // under them listed the same rows differently. At HLA-A the map read
        // "skips 5.7 kb, skips 1.8 kb" second and the lanes read it fourth
        sort: labelled.map(l => l.haplotype),
        reference: `Reference: ${referenceNames(dataset)}`,
        against: rowsReference(dataset),
        inlineFrom: NAMES_ALONE_PX,
        rowHeight: WALK_LANE_PITCH,
        // the four the graph lights, so a row is the same colour above and below
        ...(colours && Object.keys(colours).length > 0 ? { colours } : {}),
      })}#${lanesHash(changes, labelled)}`
    : undefined
}

// A locus's own lanes (`pangenomeLocusLanes.ts`): its track, its rows in the
// build's order, each fixed to its span, over the window the longest fits.
// The reference's row is the view's own: spanned under the page's assembly
// name, neither kept nor sorted.
export const locusLanesUrl = (dataset: PangenomeDataset, own: LocusLanes) =>
  lanesLaunchUrl(
    dataset,
    locusLanesWindow(own),
    own.trackId,
    locusLanesRows(own, dataset.reference.assembly),
    own.rows.length - 1,
    own.rowHeight,
  )

export function locusLanesPageUrl(dataset: PangenomeDataset, own: LocusLanes) {
  const { kept, labels, sort, spans } = locusLanesRows(
    own,
    dataset.reference.assembly,
  )
  return `${LANES_PAGE_PATH}index.html?${lanesQueryString({
    config: dataset.graphBrowser.configUrl,
    trackId: own.trackId,
    loc: locOf(locusLanesWindow(own)),
    lanes: kept.map(haplotype => ({
      haplotype,
      label: labels[haplotype] ?? haplotype,
    })),
    sort,
    spans,
    rowHeight: own.rowHeight,
    inlineFrom: own.inlineFrom,
  })}`
}

export interface LaunchLink {
  kind: 'graph' | 'bubbles'
  label: string
  about: string
  url: string
}

// Whether a window falls on a curated locus flagged as having nothing to show
// in one launch, for an example and a typed gene alike. A wide window is left
// alone unless the locus holds all of it: a chromosome that holds such a locus
// still draws from its tier.
const onFlaggedLocus = (
  dataset: PangenomeDataset,
  region: GraphRegion,
  flag: 'graphCollapsed' | 'callsetBlank',
) =>
  dataset.loci.some(
    l =>
      l[flag] &&
      l.chrom === region.chrom &&
      (isWide(region)
        ? l.start <= region.start && region.end <= l.end
        : l.start < region.end && region.start < l.end),
  )

// Whether a window touches a locus that a flag withholds the graph of, up to the
// widest at which JBrowse still draws that in full
const onWithheld =
  (flag: 'wrongCopy' | 'wrongGraph') =>
  (dataset: PangenomeDataset, region: GraphRegion) =>
    region.end - region.start <= MAX_FULL_GRAPH_BP &&
    dataset.loci.some(
      l =>
        l[flag] &&
        l.chrom === region.chrom &&
        l.start < region.end &&
        region.start < l.end,
    )

// One whose haplotypes the graph lines up with the wrong gene copy
export const onWrongCopy = onWithheld('wrongCopy')

// One where only the graph and the callset say so, and what the page reads off
// the paths is right
export const onWrongGraph = onWithheld('wrongGraph')

// The haplotypes the graph misreads at a locus the window touches
export const misreadIn = (dataset: PangenomeDataset, region: GraphRegion) =>
  new Set(
    dataset.loci.flatMap(l => {
      const { start, end } = l.misreadOver ?? l
      return l.chrom === region.chrom &&
        start < region.end &&
        region.start < end
        ? (l.misread ?? [])
        : []
    }),
  )

// Whether lanes read off the walks would pair the wrong copies in a window
export const walkLanesWrongIn = (
  dataset: PangenomeDataset,
  region: GraphRegion,
) =>
  dataset.loci.some(
    l =>
      l.walkLanesWrong &&
      l.chrom === region.chrom &&
      l.start < region.end &&
      region.start < l.end,
  )

// The dataset with no locus or haplotype withheld, for the checks that hold the reader and
// the drawing to the walk file, which these windows still test. A locus whose lanes
// stand for it loses them too, since the page reads no walks there (dog AMY2B)
export const withWrongCopies = <T extends Pick<PangenomeDataset, 'loci'>>(
  dataset: T,
): T => ({
  ...dataset,
  loci: dataset.loci.map(l => ({
    ...l,
    wrongCopy: undefined,
    wrongGraph: undefined,
    misread: undefined,
    lanes: lanesAlone(l.lanes) ? undefined : l.lanes,
  })),
})

// The callset has no coarse tier, so a wide window draws no matrix, where the
// graph's own lanes switch to the tier and stay.
export const drawsCallset = (dataset: PangenomeDataset, region: GraphRegion) =>
  !!dataset.graphVcf &&
  !isWide(region) &&
  !onFlaggedLocus(dataset, region, 'callsetBlank')

// What a region opens as, in one order.
//
// `haplotypes` stand one per form, and `matrixRows` every haplotype grouped by
// form, which orders the graph launch's matrix. A dataset with a callset opens
// the graph alone, its matrix underneath. No page launch opens the haplotypes
// as walk lanes: the owner keeps individual walks to a multiway synteny view
// of their own (2026-11-28).
export function regionLaunches(
  dataset: PangenomeDataset,
  region: GraphRegion,
  haplotypes: string[] = [],
  matrixRows?: MatrixRows,
): LaunchLink[] {
  const grouped =
    matrixRows && haplotypes.length > 0 && dataset.graphVcf?.phased
      ? ', one row per haplotype, grouped by structural form'
      : ''
  const callset = drawsCallset(dataset, region)
  const links: (Omit<LaunchLink, 'url'> & { url: string | undefined })[] = [
    {
      kind: 'graph',
      label: 'Graph',
      about: callset
        ? `The region drawn as a graph, and under it the structural variants each haplotype carries${grouped}.`
        : 'The region drawn as a graph.',
      url: onFlaggedLocus(dataset, region, 'graphCollapsed')
        ? undefined
        : graphRegionUrl(dataset, region, matrixRows, callset),
    },
    {
      kind: 'bubbles',
      label: 'Bubbles',
      about: 'Where the graph branches, as tracks on the reference.',
      url: dataset.graphVcf ? undefined : graphLanesUrl(dataset, region),
    },
  ]
  return links.flatMap(l => (l.url ? [{ ...l, url: l.url }] : []))
}
