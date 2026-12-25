// Shared JBrowse launch-URL builders. A launch URL is a hosted config plus a
// one-time `spec-` session that the LaunchView extension expands into real views
// on load. Used by every "open in JBrowse" path (multi-synteny drill-downs, the
// pangenome explorer, the ortholog results table) so the encoding lives once.

import { JBROWSE_BASE } from '../config/jbrowse.ts'

import type { MainSequences } from '../lib/mainSequences.ts'

export const MERGE_API =
  'https://0hifvzakej.execute-api.us-east-1.amazonaws.com/merge'

// config + spec session of one or more views. `sessionTracks` carries full track
// configs that aren't in the hosted config — loadSessionSpec adds them via
// session.addTrackConf, so a view's `tracks` can reference their trackIds. This is
// how we attach data (e.g. the HPRC VCF on public S3) without first baking it into
// the served config.
//
// A url past MAX_QUERY_URL_BYTES carries its params in the hash instead, which
// jbrowse-web `main` reads the same way and the browser never sends.
// CloudFront answers 414 to a request line over about 8 KB (6,000 bytes of
// query passed and 9,000 failed on 2026-10-09), and a pangenome launch naming
// its 462 matrix rows in order is ~12 KB.
const MAX_QUERY_URL_BYTES = 6_000

export function specUrl(
  config: string,
  views: object[],
  sessionTracks?: object[],
) {
  const session = JSON.stringify(
    sessionTracks?.length ? { views, sessionTracks } : { views },
  )
  const params = `config=${encodeURIComponent(config)}&session=spec-${encodeURIComponent(session)}`
  return params.length > MAX_QUERY_URL_BYTES
    ? `${JBROWSE_BASE}/#${params}`
    : `${JBROWSE_BASE}/?${params}`
}

// A launch url wrapped as the jbrowse:// link that opens it in an installed
// JBrowse Desktop (5.0+, which is where the handler lands). The whole url is
// carried as one encoded parameter rather than by copying its query, so a config
// named relatively still resolves against the web instance the link points at.
//
// Mirrors Desktop's own `toProtocolUrl`
// (products/jbrowse-desktop/electron/launchTarget.ts). The two are separate
// repos and cannot share the function, so `desktopLinks.test.ts` asserts the
// property that matters: the wrapper round-trips the exact url back out.
// A jbrowse:// link travels through argv on Windows and Linux, where the OS
// drops an oversized one without reporting it.
export const MAX_PROTOCOL_URL_LENGTH = 8000

export function desktopUrl(webUrl: string) {
  return `jbrowse://open?url=${encodeURIComponent(webUrl)}`
}

// The merge API stitches several hosted hubs into one config.
export const mergeConfig = (hubIds: string[]) =>
  `${MERGE_API}?hubIds=${hubIds.join(',')}`

// One genome panel in a stacked LinearSyntenyView, optionally pre-navigated and
// carrying the tracks it opens. A sub-view gets no defaultSession of its own, so
// a panel launched with no `tracks` is an empty browser at the right locus.
export interface SyntenySubView {
  assembly: string
  loc?: string
  tracks?: PanelTrack[]
  // locstrings the panel marks, e.g. the gene its window is centered on
  highlight?: string[]
}

// A locstring the panel opens horizontally flipped: the region is displayed
// right-to-left, so a gene on the minus strand of its own assembly draws the
// same way as a plus-strand ortholog above it. `[rev]` is jbrowse-core's own
// notation for that — `parseLocString` strips the suffix and `navToLocString`
// marks the displayed region `reversed` — and it is not one of the launch
// options the released host drops on the floor, because it travels inside a
// panel's `loc`. Measured 2026-08-28 on `latest` (v4.3.0) and on `main`: the
// row's `displayedRegions[0].reversed` comes back true on both.
export function flipLoc(loc: string, flipped: boolean) {
  return flipped ? `${loc}[rev]` : loc
}

type PanelTrack =
  | string
  | { trackId: string; filter: { field: string; equal: boolean }[] }

// NCBI's own GFF3, `<db>-ncbiRefSeqGff` or `<acc>-ncbiGff`
// (hubtools/src/ncbiGff.ts), holds RefSeqGene alignments and RefSeqFE enhancers
// beside its genes. In a synteny panel's fitted height they took the rows the
// gene names needed: hg38 at TP53 drew 219 kb of transcripts with no name, and
// SOX2's window labelled "OCT4-NANOG hESC enhancer GRCh37_chr3:181474397-18…"
// (2026-11-12). A panel shows only what main's `geneLike` admits; a released
// host opens the track by its id and ignores the filter.
const NCBI_GFF = /-(ncbiRefSeqGff|ncbiGff)$/
const GENES_ONLY = [{ field: 'geneLike', equal: true }]

// The `tracks` field for one panel, or nothing at all when the catalog resolved
// no gene track for that genome — an absent field and an empty array launch the
// same, and omitting it keeps the spec the shape older hosts already read.
export function panelTracks(trackId: string): { tracks?: PanelTrack[] } {
  return trackId
    ? {
        tracks: [
          NCBI_GFF.test(trackId) ? { trackId, filter: GENES_ONLY } : trackId,
        ],
      }
    : {}
}

// LaunchView init options for the LinearSyntenyView.
//
// Every launch targets `main` (JBROWSE_BASE), whose launcher forwards every
// declared view property verbatim. Released v4.3.0's `LaunchLinearSyntenyView`
// forwards `views` and `tracks` and nothing else, so a link opened on a pinned
// v4 host drops these and opens on the view's defaults — measured 2026-08-27 by
// reading the view model back on both. Neither host refuses a launch over an
// unknown key: `main` drops it with a warning.
export interface SyntenyViewOptions {
  encoding?: { color?: { value: string } | { field: string } }
  mark?: { interpolate?: 'linear' | 'bump' }
  autoDiagonalize?: boolean
  // opacity 0 leaves the indel wedges see-through, `show: false` draws blocks
  // only
  indels?: { show?: boolean; encoding?: { opacity?: { value: number } } }
  // Rows other than the anchor are placed through the alignment.
  navigation?: { follow?: boolean; anchor?: number }
}

// Applied to every synteny launch unless a caller says otherwise. Filling the
// indel wedges is noise at the scales these launches open at: an ortholog
// window is ~200kb across six genome panels, where what a reader is checking is
// whether the block is there and how it is oriented, not where a 40bp gap
// falls. Leaving them transparent keeps the gaps visible without painting them.
// On a fragmented pair the see-through wedges paint 0.24x the ink of solid
// blocks at BRCA1 (hg38 x mm39) and 0.77x at HOXA, measured 2026-09-19.
const SYNTENY_VIEW_DEFAULTS: SyntenyViewOptions = {
  indels: { encoding: { opacity: { value: 0 } } },
}

// Below this share of the smaller genome an alignment is a speck on a dotplot of
// both, and there are enough to grey the plot over: 27 kb for human and mouse,
// 120 bp for two yeasts.
const DOTPLOT_FLOOR = 1 / 100_000

// A launch URL for a dotplot of two whole genomes, the first across. Drawn over
// each one's main sequences, since a genome's every scaffold leaves no room.
export function dotplotUrl(
  genomes: { assembly: string; sequences: MainSequences }[],
  trackId: string,
) {
  const smaller = Math.min(...genomes.map(g => g.sequences.total))
  return specUrl(mergeConfig(genomes.map(g => g.assembly)), [
    {
      type: 'DotplotView',
      views: genomes.map(({ assembly, sequences }) => ({
        assembly,
        regions: sequences.names,
      })),
      tracks: [trackId],
      filter: [{ field: 'length', gte: Math.round(smaller * DOTPLOT_FLOOR) }],
    },
  ])
}

// A launch URL for a LinearSyntenyView over a stack of genome panels. `tracks`
// is one array per level, or a flat list, which JBrowse puts on level 0 only and
// so suits two panels alone. The whole-genome merge config is built from the
// panels' assemblies. Single source for every synteny-view launch.
export function syntenyViewUrl(
  views: SyntenySubView[],
  tracks: (string | string[])[],
  options: SyntenyViewOptions = {},
) {
  return specUrl(mergeConfig(views.map(v => v.assembly)), [
    {
      type: 'LinearSyntenyView',
      views,
      tracks,
      ...SYNTENY_VIEW_DEFAULTS,
      ...options,
    },
  ])
}
