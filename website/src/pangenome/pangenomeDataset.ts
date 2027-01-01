// Everything that ties the pages to one pangenome graph and its reference. A
// new graph is another PangenomeDataset; the components and link builders read
// only this shape.

import { genarkConfigPath, ucscConfigPath } from '../config/jbrowse.ts'
import {
  ARABIDOPSIS_KNOWN_ALLELES,
  ARABIDOPSIS_PANGENOME_LOCI,
} from './pangenomeArabidopsisLoci.ts'
import {
  BOVINE_KNOWN_ALLELES,
  BOVINE_PANGENOME_LOCI,
} from './pangenomeBovineLoci.ts'
import { bucketUrl, inBucket } from './pangenomeBucket.ts'
import { GWAS_CATALOG, omiaCattle } from './pangenomeCatalogs.ts'
import { DOG_KNOWN_ALLELES, DOG_PANGENOME_LOCI } from './pangenomeDogLoci.ts'
import { FLY_KNOWN_ALLELES, FLY_PANGENOME_LOCI } from './pangenomeFlyLoci.ts'
import { HAPLOTYPE_COUNTS } from './pangenomeHaplotypeCounts.generated.ts'
import { HUMAN_KNOWN_ALLELES, PANGENOME_LOCI } from './pangenomeLoci.ts'
import {
  MOUSE_KNOWN_ALLELES,
  MOUSE_PANGENOME_LOCI,
} from './pangenomeMouseLoci.ts'
import { RICE_KNOWN_ALLELES, RICE_PANGENOME_LOCI } from './pangenomeRiceLoci.ts'
import {
  TOMATO_KNOWN_ALLELES,
  TOMATO_PANGENOME_LOCI,
} from './pangenomeTomatoLoci.ts'

import type { InBucket } from './pangenomeBucket.ts'
import type { CatalogTrack } from './pangenomeCatalogs.ts'
import type { GraphSource } from './pangenomeGraphSource.ts'
import type { HaplotypeCounts } from './pangenomeHaplotypeCounts.ts'
import type { KnownAllele } from './pangenomeKnownAlleles.ts'
import type { PangenomeLocus } from './pangenomeLoci.ts'
import type { MemberNames } from './pangenomeMemberNames.ts'
import type { GraphSequence } from './pangenomeRegion.ts'

interface PangenomeReference {
  assembly: string
  // A hosted JBrowse config that already defines `assembly` and its gene track.
  configUrl: string
  label: string
  // What the gene rows call it, where that isn't `label`
  rowsLabel?: string
  geneTrackId: string
  // The reference's own CSI-indexed gene GFF3 on jbrowse.org, which the map's
  // gene row reads: UCSC's `ncbiRefSeq.gff.gz` or a GenArk hub's NCBI GFF.
  geneGffUrl: string
  // The reference's trix search index on jbrowse.org, without `.ix`/`.ixx`,
  // which places a gene the region box names.
  geneIndexUrl: string
}

interface PangenomeGraphVcf {
  trackId: string
  name: string
  // CORS-open, tabix-indexed VCF (a co-located .tbi lets JBrowse stream it).
  url: string
  // Split each sample into haplotype rows. True only for genuinely phased
  // genotypes (HPRC); a haploid-per-assembly `vg deconstruct` callset draws
  // every second row empty if phased.
  phased?: boolean
  // A `name`-keyed sample table, whose columns `rows.color` and `rowGroups`
  // name. It lists every sample of the VCF: JBrowse draws no row for one it
  // lacks.
  samplesTsvUrl?: string
  // The sample table column that bands the rows, each group in its hue, top to
  // bottom as listed. A window's row order holds inside each band, so a band
  // reads as how much of its group carries each change.
  rowGroups?: { field: string; hues: Record<string, string> }
  // Bytes the adapter may fetch for one view, over VcfTabixAdapter's 5 MB.
  fetchSizeLimit?: number
  rows?: {
    sort: string[]
    labels: Record<string, string>
    color?: { field: string; scale: { domain: string[]; range: string[] } }
  }
}

// Hues for a panel's sample groups, which sit beside the cells' svType red,
// purple and orange: five that pass the data-viz validator's colour vision
// checks against each other.
const GROUP_HUES = {
  blue: '#0b5fa5',
  sky: '#4aaeea',
  green: '#00805a',
  gold: '#c4ab00',
  pink: '#d678b0',
}

// The hosted config that draws the graph. Separate from `reference.configUrl`:
// only it declares the graph plugin, so a dead plugin url costs these launches
// alone.
export interface PangenomeGraphBrowser extends InBucket {
  configUrl: string
  // The graph track a graph launch opens: the walk file where the graph has
  // one, else the segment index
  segmentsTrackId: string
  bubblesTrackId: string
  geneTrackId: string
  // One node per top-level bubble, which draws a whole chromosome in a few
  // hundred nodes.
  tierTrackId: string
  // Segments per bubble, drawn beside the tier.
  bubbleScoreTrackId: string
  // The sequences the graph holds, with their lengths, and the names the
  // reference's gene files give them where those differ (NCBI's NC_).
  chromosomes: GraphSequence[]
  // One lane per haplotype walk, each in its own contig's coordinates, read
  // from the walk file at query time.
  haplotypeLanesTrackId?: string
  // the gene tracks the lanes' config names, and what the lanes draw of each
  // gene, for the Method fold
  laneGenes?: { trackIds: string[]; drawn: string }
  // The folder of each haplotype's own genes, `<sample>.<haplotype>.genes.bed.gz`,
  // which name the graph's loops
  haplotypeGenesUrl?: string
  // Optional rearrangements called between assemblies, opened under the lanes
  // (the Arabidopsis chromosome 4 inversion has no bubble; SyRI's rows show
  // it).
  rearrangementTrack?: { trackId: string; height: number }
}

interface PangenomePublishedFile {
  suffix: string
  what: string
  bytes: number
}

// The files a graph in this stack can publish, in table order: the graph, the
// projections gfa-to-tabix builds, and the callset.
const GRAPH_FILE_KINDS: { suffix: string; what: string }[] = [
  { suffix: '.rgfa.gz', what: 'the graph itself' },
  { suffix: '.gfa.gz', what: "the graph itself, with each haplotype's path" },
  {
    suffix: '.anchored.graph.bed.gz',
    what: 'one row per node and per link, filed under the reference interval its bubble hangs from',
  },
  {
    suffix: '.graph.bed.gz',
    what: 'one row per node and per link, under its own coordinate',
  },
  { suffix: '.bubbles.bed.gz', what: 'gfatools bubble output' },
  { suffix: '.inside.bubbles.bed.gz', what: 'gfatools bubble output' },
  {
    suffix: '.joined.fold10000.graph.bed.gz',
    what: 'the graph with variants under 10 kb folded into the reference, so a chromosome is drawable',
  },
  {
    suffix: '.gapmarks.fold10000.graph.bed.gz',
    what: 'the graph with variants under 10 kb folded into the reference, so a chromosome is drawable',
  },
  { suffix: '.vcf.gz', what: 'the reference-projected callset' },
]

export function publishedFiles(
  dataset: PangenomeDataset,
): PangenomePublishedFile[] {
  return GRAPH_FILE_KINDS.flatMap(kind => {
    const bytes = dataset.sizes[kind.suffix]
    return bytes === undefined ? [] : [{ ...kind, bytes }]
  })
}

// Where the page reads a window's structural forms: the graph's haplotype walks
// on the reference (`gfa-to-tabix --walks`, its `.idx` directory beside it),
// which the page's graph also cuts from, or for a graph without them the
// structural-state sidecar of its callset, built by
// `pangenome-config/build*SvStates.sh` under its format's version from
// `svStatesCalls`: each assembly mapped back with `minigraph --call`, or
// `vg deconstruct` over a graph whose paths were published.
type FormsSource =
  | {
      walksUrl: string
      // The events file beside the walk file, which holds each haplotype's path
      // without its changes under 1 kb. The page's graph is drawn from it
      eventsUrl: string
      // The graph's hosted list of moved copies (pangenomeMovedCopies.ts). A
      // dataset without one goes by the list built into the site
      movedCopiesUrl?: string
      svStatesUrl?: undefined
      svStatesCalls?: undefined
    }
  | {
      walksUrl?: undefined
      eventsUrl?: undefined
      movedCopiesUrl?: undefined
      svStatesUrl: string
      svStatesCalls: 'minigraph --call' | 'vg deconstruct'
    }

// How the graph was made, each value as the build's README states it
interface PangenomeBuild {
  tool: string
  version?: string
  builtBy: string
  // Where `reference.assembly` is a UCSC name the README gives an accession for
  referenceAccession?: string
  // Samples the build left out, beyond `EXCLUDED_SAMPLES`
  leftOut?: string
  readmeUrl: string
}

export type PangenomeDataset = PangenomeDatasetFields & FormsSource

interface PangenomeDatasetFields {
  id: string
  heading: string
  reference: PangenomeReference
  // The assemblies the graph adds to its reference: a noun phrase with no
  // terminal punctuation or em-dash and without the reference, since callers
  // end the sentence on `reference.label`.
  panelDescription: string
  // The reference-projected callset, where the graph has one. Absent for a
  // graph that records no haplotype paths (`minigraph -cxggs`), so it cannot
  // say which strain carries an allele.
  graphVcf?: PangenomeGraphVcf
  // Other callsets' structural variants in `graphBrowser.configUrl`, opened
  // under the matrix as a cross-check by another method or on other genomes.
  svTrackIds?: string[]
  graphBrowser: PangenomeGraphBrowser
  build: PangenomeBuild
  // Read from the forms source's header by
  // `build/generatePangenomeHaplotypeCounts.ts`
  haplotypeCounts: HaplotypeCounts
  loci: PangenomeLocus[]
  knownAlleles: KnownAllele[]
  catalogs?: CatalogTrack[]
  // Where a sidecar gives the rows: the walks the page's graph alone is drawn
  // from, as JBrowse's is. The rows are held to each assembly's own sequence,
  // and these walks are not, so at a few places the two can differ
  graphWalks?: GraphSource
  // What a reader calls each sample, by its name in the files, or how those
  // names are spelled: the page's rows are called by these. None for human, whose rows
  // stand for hundreds of people
  memberNames?: MemberNames
  // Haplotypes the lane track draws without gene models
  // (`generatePangenomeHaplotypes.ts` prints HPRC's), so a form is not
  // represented by one.
  haplotypesWithoutGenes?: string[]
  filePrefix: string
  // Bytes per suffix, stated so a static build needs no network. A suffix
  // absent here is absent from the table. `pnpm check-pangenome-assets` catches
  // a moved file; a grown one shows a stale size until re-measured.
  sizes: Record<string, number>
  // Absent until the graph has a jbrowse-components tutorial.
  tutorialUrl?: string
}

// The config is ours: `website/pangenome-config/hprc-grch38.json`, published by
// `upload.sh` to the jbrowse.org bucket (our site sends no CORS headers).
// Upload before deploying. The plugin url is the unversioned entry point, not a
// content-hashed build: the plugin links an unreleased @jbrowse/render-core, so
// old bundles stop booting. Every launch goes to `main` (`JBROWSE_BASE`); no
// released host reads the plugin.
const minigraphTracks = (prefix: string) => ({
  segmentsTrackId: `${prefix}_minigraph_segments`,
  bubblesTrackId: `${prefix}_minigraph_bubbles`,
  tierTrackId: `${prefix}_minigraph_tier`,
  bubbleScoreTrackId: `${prefix}_bubble_score`,
})

export const HPRC_GRAPH_BROWSER: PangenomeGraphBrowser = {
  ...inBucket('hprc-grch38'),
  ...minigraphTracks('hprc'),
  geneTrackId: 'hg38_ncbiRefSeq_ucsc',
  haplotypeLanesTrackId: 'hprc_v2_1_walk_lanes',
  laneGenes: {
    trackIds: ['hg38_gencode_canonical'],
    drawn:
      "One canonical coding model per gene: GENCODE v48's on GRCh38, CAT's by the same rules on each haplotype, and JHU's Liftoff of RefSeq on HG002; a gene that CAT left out is added only where the haplotype's own sequence has it whole",
  },
  haplotypeGenesUrl: bucketUrl({ bucketDir: 'hprc-grch38' }, 'genes'),
  // hg38.chrom.sizes, primary chromosomes only: the graph's rGFA has no
  // alts or unplaced contigs to draw.
  chromosomes: [
    { name: 'chr1', length: 248_956_422 },
    { name: 'chr2', length: 242_193_529 },
    { name: 'chr3', length: 198_295_559 },
    { name: 'chr4', length: 190_214_555 },
    { name: 'chr5', length: 181_538_259 },
    { name: 'chr6', length: 170_805_979 },
    { name: 'chr7', length: 159_345_973 },
    { name: 'chr8', length: 145_138_636 },
    { name: 'chr9', length: 138_394_717 },
    { name: 'chr10', length: 133_797_422 },
    { name: 'chr11', length: 135_086_622 },
    { name: 'chr12', length: 133_275_309 },
    { name: 'chr13', length: 114_364_328 },
    { name: 'chr14', length: 107_043_718 },
    { name: 'chr15', length: 101_991_189 },
    { name: 'chr16', length: 90_338_345 },
    { name: 'chr17', length: 83_257_441 },
    { name: 'chr18', length: 80_373_285 },
    { name: 'chr19', length: 58_617_616 },
    { name: 'chr20', length: 64_444_167 },
    { name: 'chr21', length: 46_709_983 },
    { name: 'chr22', length: 50_818_468 },
    { name: 'chrX', length: 156_040_895 },
    { name: 'chrY', length: 57_227_415 },
  ],
}

// The HPRC minigraph-cactus v2.1 (release 2) graph projected onto GRCh38.
export const HPRC_DATASET: PangenomeDataset = {
  id: 'hprc',
  reference: {
    assembly: 'hg38',
    configUrl: ucscConfigPath('hg38'),
    label: 'GRCh38',
    rowsLabel: 'hg38',
    geneTrackId: 'hg38-ncbiRefSeq',
    geneIndexUrl: 'https://jbrowse.org/ucsc/hg38/trix/hg38',
    geneGffUrl: 'https://jbrowse.org/ucsc/hg38/ncbiRefSeq.gff.gz',
  },
  panelDescription:
    '231 phased diploid assemblies from diverse human populations',
  graphVcf: {
    trackId: 'hprc-v2.1-mc-grch38-pangenome-vcf',
    name: 'HPRC pangenome structural variants, normalized with vcfwave (minigraph-cactus v2.1, GRCh38)',
    // The release's normalized callset
    // (`pangenome-config/buildHprcSvCallset.sh`): one allele per record,
    // vcfwave-realigned so a deletion spans the bases it removes and an
    // insertion sits at one. pgbi.vcf.gz has whole bubble alleles that draw an
    // insertion as a block, and merged records color as "Other / mixed".
    url: bucketUrl(
      HPRC_GRAPH_BROWSER,
      'sv-callset/hprc-v2.1-mc-grch38.sv.v6.vcf.gz',
    ),
    phased: true,
    // 1000 Genomes' code for each sample's population, blank for the four whose
    // population it lacks (jbrowse-components scripts/build_hprc_samples.sh).
    samplesTsvUrl: 'https://jbrowse.org/demos/hprc/hprc_samples.tsv',
    rowGroups: {
      field: 'superpopulation',
      hues: {
        AFR: GROUP_HUES.gold,
        AMR: GROUP_HUES.pink,
        EAS: GROUP_HUES.green,
        EUR: GROUP_HUES.blue,
        SAS: GROUP_HUES.sky,
      },
    },
    fetchSizeLimit: 20_000_000,
  },
  // Short reads on the 1000 Genomes samples, then 65 other people's
  // assemblies: both call RHD's and UGT2B17's deletions, which the callset
  // dropped (`agent-docs/reference/PANGENOME_PAGES.md`).
  svTrackIds: [
    'hg38-1KGP_3202.Illumina_ensemble_callset.freeze_V1',
    'hg38-HGSVC3-sv-insdel',
    'hg38-hprcArrInvBedV1',
    'hg38-hprcArrDupBedV1',
  ],
  build: {
    tool: 'Minigraph-Cactus',
    version: 'release 2 (v2.1)',
    builtBy: 'the Human Pangenome Reference Consortium',
    readmeUrl: 'https://jbrowse.org/demos/hprc/README.txt',
  },
  haplotypeCounts: HAPLOTYPE_COUNTS.hprc,
  graphBrowser: HPRC_GRAPH_BROWSER,
  walksUrl:
    'https://jbrowse.org/demos/hprc/hprc-v2.1-mc-grch38.gapmarks.GRCh38.walks.gz',
  eventsUrl:
    'https://jbrowse.org/demos/hprc/hprc-v2.1-mc-grch38.gapmarks.GRCh38.walks.gz.confirmed.paths.events.gz',
  movedCopiesUrl:
    'https://jbrowse.org/demos/hprc/hprc-v2.1-mc-grch38.gapmarks.GRCh38.moved-copies.v1.bed.gz',
  loci: PANGENOME_LOCI,
  knownAlleles: HUMAN_KNOWN_ALLELES,
  catalogs: [GWAS_CATALOG],
  heading: 'Human pangenome (HPRC release 2)',
  filePrefix: 'https://jbrowse.org/demos/hprc/hprc-v2.1-mc-grch38',
  // Measured 2026-10-07 against v2.1, the graph file 2026-10-30. No `.rgfa.gz` or `.vcf.gz` row: the graph
  // is release 2's own `sv.gfa.gz` on S3 and the callset is the release's, at
  // its own url.
  sizes: {
    '.anchored.graph.bed.gz': 28_644_429,
    '.bubbles.bed.gz': 61_453_085,
    '.joined.fold10000.graph.bed.gz': 1_029_239,
  },
  tutorialUrl: 'https://jbrowse.org/jb2/docs/tutorials/pangenome_hprc/',
}

// Both non-human graphs are hosted and configured like HPRC's, so one component
// renders all three. Configs: `website/pangenome-config/mouse-mm39.json` and
// `bovine-arsucd12.json`, uploaded by `upload.sh` and checked by `pnpm
// check-pangenome-assets`. The adapters ship in the graphgenomeviewer plugin,
// so the linear lanes need it too.
const MOUSE_GRAPH_BROWSER: PangenomeGraphBrowser = {
  ...inBucket('mouse-mm39'),
  ...minigraphTracks('mouse'),
  geneTrackId: 'mm39_ncbiRefSeq_ucsc',
  // The 20 sequences the graph holds, from the tier file's refNames, not mm39's
  // chrom.sizes: no chrY or chrM is aligned, so launching one draws an empty
  // pane.
  chromosomes: [
    { name: 'chr1', length: 195_154_279 },
    { name: 'chr2', length: 181_755_017 },
    { name: 'chr3', length: 159_745_316 },
    { name: 'chr4', length: 156_860_686 },
    { name: 'chr5', length: 151_758_149 },
    { name: 'chr6', length: 149_588_044 },
    { name: 'chr7', length: 144_995_196 },
    { name: 'chr8', length: 130_127_694 },
    { name: 'chr9', length: 124_359_700 },
    { name: 'chr10', length: 130_530_862 },
    { name: 'chr11', length: 121_973_369 },
    { name: 'chr12', length: 120_092_757 },
    { name: 'chr13', length: 120_883_175 },
    { name: 'chr14', length: 125_139_656 },
    { name: 'chr15', length: 104_073_951 },
    { name: 'chr16', length: 98_008_968 },
    { name: 'chr17', length: 95_294_699 },
    { name: 'chr18', length: 90_720_763 },
    { name: 'chr19', length: 61_420_004 },
    { name: 'chrX', length: 169_476_592 },
  ],
}

const BOVINE_GRAPH_BROWSER: PangenomeGraphBrowser = {
  ...inBucket('bovine-arsucd12'),
  ...minigraphTracks('bovine'),
  geneTrackId: 'bosTau9_ncbiRefSeq_ucsc',
  // Leonard et al. published one graph per autosome and no sex chromosome, so
  // the tier holds chr1-29 and nothing else.
  chromosomes: [
    { name: 'chr1', length: 158_534_110 },
    { name: 'chr2', length: 136_231_102 },
    { name: 'chr3', length: 121_005_158 },
    { name: 'chr4', length: 120_000_601 },
    { name: 'chr5', length: 120_089_316 },
    { name: 'chr6', length: 117_806_340 },
    { name: 'chr7', length: 110_682_743 },
    { name: 'chr8', length: 113_319_770 },
    { name: 'chr9', length: 105_454_467 },
    { name: 'chr10', length: 103_308_737 },
    { name: 'chr11', length: 106_982_474 },
    { name: 'chr12', length: 87_216_183 },
    { name: 'chr13', length: 83_472_345 },
    { name: 'chr14', length: 82_403_003 },
    { name: 'chr15', length: 85_007_780 },
    { name: 'chr16', length: 81_013_979 },
    { name: 'chr17', length: 73_167_244 },
    { name: 'chr18', length: 65_820_629 },
    { name: 'chr19', length: 63_449_741 },
    { name: 'chr20', length: 71_974_595 },
    { name: 'chr21', length: 69_862_954 },
    { name: 'chr22', length: 60_773_035 },
    { name: 'chr23', length: 52_498_615 },
    { name: 'chr24', length: 62_317_253 },
    { name: 'chr25', length: 42_350_435 },
    { name: 'chr26', length: 51_992_305 },
    { name: 'chr27', length: 45_612_108 },
    { name: 'chr28', length: 45_940_150 },
    { name: 'chr29', length: 51_098_607 },
  ],
}

export const ARABIDOPSIS_GRAPH_BROWSER: PangenomeGraphBrowser = {
  ...inBucket('arabidopsis-tair10'),
  ...minigraphTracks('arabidopsis'),
  geneTrackId: 'GCF_000001735.4-ncbiRefSeqCurated',
  haplotypeLanesTrackId: 'arabidopsis_mc_walk_lanes',
  rearrangementTrack: { trackId: 'arabidopsis_syri_regions', height: 644 },
  chromosomes: [
    { name: 'Chr1', length: 30_427_671, aliases: ['NC_003070.9'] },
    { name: 'Chr2', length: 19_698_289, aliases: ['NC_003071.7'] },
    { name: 'Chr3', length: 23_459_830, aliases: ['NC_003074.8'] },
    { name: 'Chr4', length: 18_585_056, aliases: ['NC_003075.7'] },
    { name: 'Chr5', length: 26_975_502, aliases: ['NC_003076.8'] },
  ],
}

// The mouse strain graph: UCSC mm39 plus 18 Mouse Genomes Project strain
// assemblies (CAST/EiJ twice), aligned with `minigraph -cxggs` and projected onto GRCm39. Built
// in jbrowse-components (`scripts/build_mouse_pangenome.sh`), hosted under
// `demos/mouse_pangenome/`. The graph has no `P` or `W` lines, so
// `buildMouseSvStates.sh` maps each strain back with `minigraph --call`. No
// `graphVcf`: that VCF is not published.
export const MOUSE_DATASET: PangenomeDataset = {
  id: 'mouse',
  memberNames: 'strain',
  reference: {
    assembly: 'mm39',
    configUrl: ucscConfigPath('mm39'),
    label: 'GRCm39',
    geneTrackId: 'mm39-ncbiRefSeq',
    geneIndexUrl: 'https://jbrowse.org/ucsc/mm39/trix/mm39',
    geneGffUrl: 'https://jbrowse.org/ucsc/mm39/ncbiRefSeq.gff.gz',
  },
  panelDescription:
    '18 assemblies of 17 inbred and wild-derived Mouse Genomes Project strains',
  build: {
    tool: 'minigraph',
    version: '0.21-r606',
    builtBy: 'the JBrowse team',
    readmeUrl: 'https://jbrowse.org/demos/mouse_pangenome/README.txt',
  },
  haplotypeCounts: HAPLOTYPE_COUNTS.mouse,
  svStatesCalls: 'minigraph --call',
  graphBrowser: MOUSE_GRAPH_BROWSER,
  loci: MOUSE_PANGENOME_LOCI,
  knownAlleles: MOUSE_KNOWN_ALLELES,
  graphWalks: {
    walksUrl:
      'https://jbrowse.org/demos/mouse_pangenome/mouse-mm39-minigraph.parted.mm39.walks.gz',
    eventsUrl:
      'https://jbrowse.org/demos/mouse_pangenome/mouse-mm39-minigraph.parted.mm39.walks.gz.paths.events.gz',
    haplotype: '#1',
  },
  svStatesUrl: bucketUrl(
    MOUSE_GRAPH_BROWSER,
    'sv-states/mouse-mm39-minigraph.sv-states.v3.tsv.gz',
  ),
  heading: 'Mouse strain pangenome',
  filePrefix: 'https://jbrowse.org/demos/mouse_pangenome/mouse-mm39-minigraph',
  // Measured 2026-09-09, the graph file 2026-10-30. No `.vcf.gz` row: no callset.
  sizes: {
    '.rgfa.gz': 911_079_492,
    '.graph.bed.gz': 62_213_868,
    '.bubbles.bed.gz': 173_746_998,
    '.joined.fold10000.graph.bed.gz': 644_425,
  },
  tutorialUrl: 'https://jbrowse.org/jb2/docs/tutorials/pangenome_mouse/',
}

// The bovine super-pangenome: 12 assemblies on ARS-UCD1.2 (Leonard et al. 2023,
// Zenodo 7737904, CC-BY 4.0), projected from their minigraph graphs. The GFAs
// carry one `P` line per assembly, so `vg deconstruct` gives a callset; eleven
// haploid columns, so `phased` is unset. No lane track or walk file, so a
// focused row opens no lanes.
const BOVINE_ROWS = {
  sort: [
    'ANG',
    'BSW',
    'HIG',
    'OBV',
    'PIE',
    'SIM',
    'BRA',
    'NEL',
    'GAU',
    'BIS',
    'YAK',
  ],
  labels: {
    ANG: 'Angus',
    BSW: 'Brown Swiss',
    HIG: 'Highland',
    OBV: 'Original Braunvieh',
    PIE: 'Piedmontese',
    SIM: 'Simmental',
    BRA: 'Brahman',
    NEL: 'Nellore',
    GAU: 'Gaur',
    BIS: 'Bison',
    YAK: 'Yak',
  },
  color: {
    field: 'lineage',
    scale: {
      domain: ['taurine', 'indicine', 'gaur', 'bison', 'yak'],
      range: ['#0072B2', '#E69F00', '#009E73', '#CC79A7', '#D55E00'],
    },
  },
}

export const BOVINE_DATASET: PangenomeDataset = {
  id: 'bovine',
  reference: {
    assembly: 'bosTau9',
    configUrl: ucscConfigPath('bosTau9'),
    label: 'ARS-UCD1.2',
    geneTrackId: 'bosTau9-ncbiRefSeq',
    geneIndexUrl: 'https://jbrowse.org/ucsc/bosTau9/trix/bosTau9',
    geneGffUrl: 'https://jbrowse.org/ucsc/bosTau9/ncbiRefSeq.gff.gz',
  },
  panelDescription:
    'Eight taurine and indicine cattle breeds, yak, bison and gaur',
  graphVcf: {
    trackId: 'bovine-arsucd12-minigraph-vcf',
    name: 'Bovine super-pangenome variants (minigraph, ARS-UCD1.2)',
    url: 'https://jbrowse.org/demos/bovine_pangenome/bovine-arsucd12-minigraph.vcf.gz',
    samplesTsvUrl:
      'https://jbrowse.org/demos/bovine_pangenome/bovine-arsucd12-minigraph.samples.tsv',
    rows: BOVINE_ROWS,
  },
  build: {
    tool: 'minigraph',
    builtBy: 'Leonard et al. 2023',
    readmeUrl: 'https://jbrowse.org/demos/bovine_pangenome/README.txt',
  },
  memberNames: BOVINE_ROWS.labels,
  haplotypeCounts: HAPLOTYPE_COUNTS.bovine,
  svStatesCalls: 'vg deconstruct',
  graphBrowser: BOVINE_GRAPH_BROWSER,
  loci: BOVINE_PANGENOME_LOCI,
  knownAlleles: BOVINE_KNOWN_ALLELES,
  catalogs: [omiaCattle(BOVINE_GRAPH_BROWSER)],
  graphWalks: {
    walksUrl:
      'https://jbrowse.org/demos/bovine_pangenome/bovine-arsucd12-minigraph.bosTau9.walks.gz',
    eventsUrl:
      'https://jbrowse.org/demos/bovine_pangenome/bovine-arsucd12-minigraph.bosTau9.walks.gz.paths.events.gz',
    haplotype: '#0',
  },
  svStatesUrl: bucketUrl(
    BOVINE_GRAPH_BROWSER,
    'sv-states/bovine-arsucd12-minigraph.sv-states.v2.tsv.gz',
  ),
  heading: 'Bovine super-pangenome',
  filePrefix:
    'https://jbrowse.org/demos/bovine_pangenome/bovine-arsucd12-minigraph',
  sizes: {
    '.rgfa.gz': 759_848_507,
    '.graph.bed.gz': 19_779_752,
    '.bubbles.bed.gz': 50_466_192,
    '.joined.fold10000.graph.bed.gz': 171_634,
    '.vcf.gz': 88_349_570,
  },
  tutorialUrl: 'https://jbrowse.org/jb2/docs/tutorials/pangenome_cattle/',
}

// 26 1001 Genomes Plus Phase 1 accessions on TAIR10, built with
// Minigraph-Cactus (`scripts/build_arabidopsis_pangenome_cactus.sh` in
// jbrowse-components) and hosted under `demos/arabidopsis_pangenome/` (its
// arabidopsis-tair10-mc.README.txt says how). The page reads the walk file;
// the callset is `buildArabidopsisSvCallset.sh`'s.
export const ARABIDOPSIS_DATASET: PangenomeDataset = {
  id: 'arabidopsis',
  reference: {
    assembly: 'GCF_000001735.4',
    configUrl: genarkConfigPath('GCF_000001735.4'),
    label: 'TAIR10.1',
    geneTrackId: 'GCF_000001735.4-ncbiRefSeqCurated',
    geneIndexUrl:
      'https://jbrowse.org/hubs/genark/GCF/000/001/735/GCF_000001735.4/trix/GCF_000001735.4',
    geneGffUrl:
      'https://jbrowse.org/hubs/genark/GCF/000/001/735/GCF_000001735.4/GCF_000001735.4_TAIR10.1_genomic.gff.gz',
  },
  panelDescription: '26 1001 Genomes Plus Phase 1 accessions',
  graphVcf: {
    trackId: 'arabidopsis-tair10-mc-sv-callset',
    name: 'Arabidopsis 1001G+ pangenome structural variants, normalized with vcfwave (Minigraph-Cactus, TAIR10)',
    url: bucketUrl(
      ARABIDOPSIS_GRAPH_BROWSER,
      'sv-callset/arabidopsis-tair10-mc.sv.v6.vcf.gz',
    ),
  },
  build: {
    tool: 'Minigraph-Cactus',
    version: '(cactus v4.0.0)',
    builtBy: 'the JBrowse team',
    readmeUrl:
      'https://jbrowse.org/demos/arabidopsis_pangenome/arabidopsis-tair10-mc.README.txt',
  },
  memberNames: 'line',
  haplotypeCounts: HAPLOTYPE_COUNTS.arabidopsis,
  graphBrowser: ARABIDOPSIS_GRAPH_BROWSER,
  walksUrl:
    'https://jbrowse.org/demos/arabidopsis_pangenome/arabidopsis-tair10-mc.gapmarks.TAIR10.walks.gz',
  eventsUrl:
    'https://jbrowse.org/demos/arabidopsis_pangenome/arabidopsis-tair10-mc.gapmarks.TAIR10.walks.gz.confirmed.paths.events.gz',
  loci: ARABIDOPSIS_PANGENOME_LOCI,
  knownAlleles: ARABIDOPSIS_KNOWN_ALLELES,
  heading: 'Arabidopsis 1001 Genomes Plus pangenome',
  filePrefix:
    'https://jbrowse.org/demos/arabidopsis_pangenome/arabidopsis-tair10-mc',
  // Measured 2026-12-15.
  sizes: {
    '.gfa.gz': 662_243_931,
    '.graph.bed.gz': 922_933_086,
    '.inside.bubbles.bed.gz': 48_471_328,
    '.gapmarks.fold10000.graph.bed.gz': 313_196,
    '.vcf.gz': 262_410_861,
  },
  tutorialUrl: 'https://jbrowse.org/jb2/docs/tutorials/pangenome_arabidopsis/',
}

// The graph's sequences: dm6's eight chromosomes. chrY holds dm6 alone, since
// cactus left out CantonS_Yunnan's, the panel's one Y.
const FLY_GRAPH_BROWSER: PangenomeGraphBrowser = {
  ...inBucket('fly-dm6'),
  ...minigraphTracks('fly'),
  geneTrackId: 'dm6_ncbiRefSeq_ucsc',
  haplotypeLanesTrackId: 'fly_mc_walk_lanes',
  chromosomes: [
    { name: 'chr2L', length: 23_513_712 },
    { name: 'chr2R', length: 25_286_936 },
    { name: 'chr3L', length: 28_110_227 },
    { name: 'chr3R', length: 32_079_331 },
    { name: 'chr4', length: 1_348_131 },
    { name: 'chrX', length: 23_542_271 },
    { name: 'chrY', length: 3_667_352 },
    { name: 'chrM', length: 19_524 },
  ],
}

// 29 NCBI D. melanogaster assemblies on dm6, built with Minigraph-Cactus on
// the build box (`scripts/build_fly_pangenome_cactus.sh` in
// jbrowse-components) and hosted under `demos/fly_pangenome/` (its
// fly-dm6-mc3.README.txt says how). The page reads the walk file; the callset
// is `buildFlySvCallset.sh`'s.
export const FLY_DATASET: PangenomeDataset = {
  id: 'fly',
  reference: {
    assembly: 'dm6',
    configUrl: ucscConfigPath('dm6'),
    label: 'dm6',
    geneTrackId: 'dm6-ncbiRefSeq',
    geneIndexUrl: 'https://jbrowse.org/ucsc/dm6/trix/dm6',
    geneGffUrl: 'https://jbrowse.org/ucsc/dm6/ncbiRefSeq.gff.gz',
  },
  panelDescription:
    '29 NCBI assemblies: the DSPR founders and Oregon-R, Bloomington marker stocks, three single-fly HiFi strains and Canton S',
  graphVcf: {
    trackId: 'fly-dm6-mc3-sv-callset',
    name: 'Drosophila melanogaster pangenome structural variants, normalized with vcfwave (Minigraph-Cactus, dm6)',
    url: bucketUrl(FLY_GRAPH_BROWSER, 'sv-callset/fly-dm6-mc3.sv.v6.vcf.gz'),
  },
  build: {
    tool: 'Minigraph-Cactus',
    version: '(cactus v4.0.0)',
    builtBy: 'the JBrowse team',
    referenceAccession: 'GCF_000001215.4',
    readmeUrl: 'https://jbrowse.org/demos/fly_pangenome/fly-dm6-mc3.README.txt',
  },
  memberNames: 'line',
  haplotypeCounts: HAPLOTYPE_COUNTS.fly,
  graphBrowser: FLY_GRAPH_BROWSER,
  walksUrl:
    'https://jbrowse.org/demos/fly_pangenome/fly-dm6-mc3.gapmarks.dm6.walks.gz',
  eventsUrl:
    'https://jbrowse.org/demos/fly_pangenome/fly-dm6-mc3.gapmarks.dm6.walks.gz.confirmed.paths.events.gz',
  loci: FLY_PANGENOME_LOCI,
  knownAlleles: FLY_KNOWN_ALLELES,
  heading: 'Drosophila melanogaster pangenome',
  filePrefix: 'https://jbrowse.org/demos/fly_pangenome/fly-dm6-mc3',
  // Measured 2026-12-14.
  sizes: {
    '.gfa.gz': 473_389_309,
    '.graph.bed.gz': 512_196_413,
    '.inside.bubbles.bed.gz': 33_895_534,
    '.gapmarks.fold10000.graph.bed.gz': 235_277,
    '.vcf.gz': 159_061_804,
  },
  tutorialUrl: 'https://jbrowse.org/jb2/docs/tutorials/pangenome_fly/',
}

// The graph's sequences: AGIS-1.0's twelve chromosomes, under the UCSC names
// GenArk's chromAlias gives NC_089035.1 to NC_089046.1. Every member has all
// twelve.
const RICE_GRAPH_BROWSER: PangenomeGraphBrowser = {
  ...inBucket('rice-agis1'),
  ...minigraphTracks('rice'),
  geneTrackId: 'GCF_034140825.1-ncbiRefSeq',
  haplotypeLanesTrackId: 'rice_mc_walk_lanes',
  chromosomes: [
    { name: 'chr1', length: 43_929_697, aliases: ['NC_089035.1'] },
    { name: 'chr2', length: 36_447_916, aliases: ['NC_089036.1'] },
    { name: 'chr3', length: 37_399_924, aliases: ['NC_089037.1'] },
    { name: 'chr4', length: 36_078_568, aliases: ['NC_089038.1'] },
    { name: 'chr5', length: 30_400_764, aliases: ['NC_089039.1'] },
    { name: 'chr6', length: 32_122_276, aliases: ['NC_089040.1'] },
    { name: 'chr7', length: 29_936_421, aliases: ['NC_089041.1'] },
    { name: 'chr8', length: 28_605_474, aliases: ['NC_089042.1'] },
    { name: 'chr9', length: 27_474_823, aliases: ['NC_089043.1'] },
    { name: 'chr10', length: 23_931_887, aliases: ['NC_089044.1'] },
    { name: 'chr11', length: 31_111_469, aliases: ['NC_089045.1'] },
    { name: 'chr12', length: 28_271_460, aliases: ['NC_089046.1'] },
  ],
}

// 47 NCBI rice assemblies on the T2T Nipponbare reference AGIS-1.0, built with
// Minigraph-Cactus (`scripts/build_rice_pangenome_cactus.sh` in
// jbrowse-components) and hosted under `demos/rice_pangenome/`. The page reads
// the walk file; the callset is `buildRiceSvCallset.sh`'s.
export const RICE_DATASET: PangenomeDataset = {
  id: 'rice',
  reference: {
    assembly: 'GCF_034140825.1',
    configUrl: genarkConfigPath('GCF_034140825.1'),
    label: 'AGIS-1.0',
    geneTrackId: 'GCF_034140825.1-ncbiRefSeq',
    geneIndexUrl:
      'https://jbrowse.org/hubs/genark/GCF/034/140/825/GCF_034140825.1/trix/GCF_034140825.1',
    geneGffUrl:
      'https://jbrowse.org/hubs/genark/GCF/034/140/825/GCF_034140825.1/GCF_034140825.1_ASM3414082v1_genomic.gff.gz',
  },
  panelDescription:
    '47 NCBI assemblies: cultivated indica, japonica and aus, weedy and wild rice',
  graphVcf: {
    trackId: 'rice-agis1-mc-sv-callset',
    name: 'Rice pangenome structural variants, normalized with vcfwave (Minigraph-Cactus, AGIS-1.0)',
    url: bucketUrl(RICE_GRAPH_BROWSER, 'sv-callset/rice-agis1-mc.sv.v6.vcf.gz'),
    phased: true,
    samplesTsvUrl: bucketUrl(RICE_GRAPH_BROWSER, 'samples.tsv'),
    rowGroups: {
      field: 'group',
      hues: {
        japonica: GROUP_HUES.blue,
        indica: GROUP_HUES.gold,
        aus: GROUP_HUES.green,
        wild: GROUP_HUES.pink,
        weedy: GROUP_HUES.sky,
      },
    },
  },
  build: {
    tool: 'Minigraph-Cactus',
    version: '(cactus v4.0.0)',
    builtBy: 'the JBrowse team',
    readmeUrl:
      'https://jbrowse.org/demos/rice_pangenome/rice-agis1-mc.README.txt',
  },
  memberNames: 'line',
  haplotypeCounts: HAPLOTYPE_COUNTS.rice,
  graphBrowser: RICE_GRAPH_BROWSER,
  walksUrl:
    'https://jbrowse.org/demos/rice_pangenome/rice-agis1-mc.gapmarks.Nipponbare.walks.gz',
  eventsUrl:
    'https://jbrowse.org/demos/rice_pangenome/rice-agis1-mc.gapmarks.Nipponbare.walks.gz.confirmed.paths.events.gz',
  loci: RICE_PANGENOME_LOCI,
  knownAlleles: RICE_KNOWN_ALLELES,
  heading: 'Rice pangenome',
  filePrefix: 'https://jbrowse.org/demos/rice_pangenome/rice-agis1-mc',
  // Measured 2026-12-14.
  sizes: {
    '.gfa.gz': 2_097_786_680,
    '.graph.bed.gz': 1_822_763_021,
    '.inside.bubbles.bed.gz': 93_615_445,
    '.gapmarks.fold10000.graph.bed.gz': 2_124_718,
    '.vcf.gz': 1_089_839_265,
  },
  tutorialUrl: 'https://jbrowse.org/jb2/docs/tutorials/pangenome_rice/',
}

// The graph's sequences: Micro-Tom's twelve chromosomes, under the UCSC names
// GenArk's chromAlias gives NC_090800.1 to NC_090811.1. Every member has all
// twelve.
const TOMATO_GRAPH_BROWSER: PangenomeGraphBrowser = {
  ...inBucket('tomato-microtom'),
  ...minigraphTracks('tomato'),
  geneTrackId: 'GCF_036512215.1-ncbiRefSeq',
  chromosomes: [
    { name: 'chr1', length: 94_708_454, aliases: ['NC_090800.1'] },
    { name: 'chr2', length: 71_710_245, aliases: ['NC_090801.1'] },
    { name: 'chr3', length: 68_736_248, aliases: ['NC_090802.1'] },
    { name: 'chr4', length: 68_494_551, aliases: ['NC_090803.1'] },
    { name: 'chr5', length: 69_564_429, aliases: ['NC_090804.1'] },
    { name: 'chr6', length: 52_172_941, aliases: ['NC_090805.1'] },
    { name: 'chr7', length: 71_053_079, aliases: ['NC_090806.1'] },
    { name: 'chr8', length: 68_473_177, aliases: ['NC_090807.1'] },
    { name: 'chr9', length: 70_139_957, aliases: ['NC_090808.1'] },
    { name: 'chr10', length: 65_184_273, aliases: ['NC_090809.1'] },
    { name: 'chr11', length: 62_371_966, aliases: ['NC_090810.1'] },
    { name: 'chr12', length: 70_164_003, aliases: ['NC_090811.1'] },
  ],
}

// 19 NCBI tomato and wild Solanum assemblies on Micro-Tom SLM_r2.1, aligned
// with `minigraph -cxggs` (`scripts/build_tomato_pangenome.sh` in
// jbrowse-components), hosted under `demos/tomato_pangenome/`. The graph has
// no paths, so `buildTomatoSvStates.sh` maps each assembly back with
// `minigraph --call`. No `graphVcf`: that VCF is not published.
export const TOMATO_DATASET: PangenomeDataset = {
  id: 'tomato',
  reference: {
    assembly: 'GCF_036512215.1',
    configUrl: genarkConfigPath('GCF_036512215.1'),
    label: 'Micro-Tom',
    geneTrackId: 'GCF_036512215.1-ncbiRefSeq',
    geneIndexUrl:
      'https://jbrowse.org/hubs/genark/GCF/036/512/215/GCF_036512215.1/trix/GCF_036512215.1',
    geneGffUrl:
      'https://jbrowse.org/hubs/genark/GCF/036/512/215/GCF_036512215.1/GCF_036512215.1_SLM_r2.1_genomic.gff.gz',
  },
  panelDescription:
    '19 NCBI assemblies: six cultivated lines, their red-fruited wild relatives and seven green-fruited wild species',
  build: {
    tool: 'minigraph',
    version: '0.21-r606',
    builtBy: 'the JBrowse team',
    readmeUrl: 'https://jbrowse.org/demos/tomato_pangenome/README.txt',
  },
  memberNames: 'line',
  haplotypeCounts: HAPLOTYPE_COUNTS.tomato,
  svStatesCalls: 'minigraph --call',
  graphBrowser: TOMATO_GRAPH_BROWSER,
  loci: TOMATO_PANGENOME_LOCI,
  knownAlleles: TOMATO_KNOWN_ALLELES,
  graphWalks: {
    walksUrl:
      'https://jbrowse.org/demos/tomato_pangenome/tomato-microtom-minigraph.parted.MicroTom.walks.gz',
    eventsUrl:
      'https://jbrowse.org/demos/tomato_pangenome/tomato-microtom-minigraph.parted.MicroTom.walks.gz.paths.events.gz',
    haplotype: '#1',
  },
  svStatesUrl: bucketUrl(
    TOMATO_GRAPH_BROWSER,
    'sv-states/tomato-microtom-minigraph.sv-states.v3.tsv.gz',
  ),
  heading: 'Tomato pangenome',
  filePrefix:
    'https://jbrowse.org/demos/tomato_pangenome/tomato-microtom-minigraph',
  // Measured 2026-11-15. No `.vcf.gz` row: no callset.
  sizes: {
    '.rgfa.gz': 569_038_566,
    '.graph.bed.gz': 87_081_266,
    '.bubbles.bed.gz': 330_538_866,
    '.joined.fold10000.graph.bed.gz': 4_436_647,
  },
  tutorialUrl: 'https://jbrowse.org/jb2/docs/tutorials/pangenome_tomato/',
}

// The breeds of the hosted samples.tsv, as people say them
const DOG_NAMES = {
  Alfie: 'Labrador',
  Basenji_China: 'Basenji',
  'Beagle_D2023-6-2': 'Beagle',
  Bernese_BD: 'Bernese mountain dog',
  Bernese_OD: 'Bernese mountain dog',
  Boxer_Tasha_canFam6: 'Boxer',
  Cairn_CA611: 'Cairn terrier',
  Dingo_Cooinda: 'Dingo',
  Dingo_Sandy: 'Dingo',
  GreatDane_Zoey: 'Great Dane',
  Husky_Sorin: 'Siberian husky',
  Labrador_ROS1: 'Labrador',
  Labrador_UMich: 'Labrador',
  Melody: 'New Guinea singing dog',
  MexicanWolf: 'Mexican wolf',
  'MixedBreed_N25-0066': 'Mixed breed',
  ShibaInu_2026: 'Shiba Inu',
  Sonar: 'Australian cattle dog',
  Whippet_Lino: 'Whippet',
  Wolf_GW: 'Greenland wolf',
}

// canFam4's chromosomes 1 to 38 and X, under UCSC's names. Three haplotypes
// have no X.
const DOG_GRAPH_BROWSER: PangenomeGraphBrowser = {
  ...inBucket('dog-canfam4'),
  ...minigraphTracks('dog'),
  geneTrackId: 'canFam4_ncbiRefSeq_ucsc',
  haplotypeLanesTrackId: 'dog_mc_walk_lanes',
  chromosomes: [
    { name: 'chr1', length: 123_556_469 },
    { name: 'chr2', length: 84_979_418 },
    { name: 'chr3', length: 92_479_059 },
    { name: 'chr4', length: 89_535_178 },
    { name: 'chr5', length: 89_562_946 },
    { name: 'chr6', length: 78_113_029 },
    { name: 'chr7', length: 81_081_596 },
    { name: 'chr8', length: 76_405_709 },
    { name: 'chr9', length: 61_171_909 },
    { name: 'chr10', length: 70_643_054 },
    { name: 'chr11', length: 74_805_798 },
    { name: 'chr12', length: 72_970_719 },
    { name: 'chr13', length: 64_299_765 },
    { name: 'chr14', length: 61_112_200 },
    { name: 'chr15', length: 64_676_183 },
    { name: 'chr16', length: 60_362_399 },
    { name: 'chr17', length: 65_088_165 },
    { name: 'chr18', length: 56_472_973 },
    { name: 'chr19', length: 55_516_201 },
    { name: 'chr20', length: 58_627_490 },
    { name: 'chr21', length: 51_742_555 },
    { name: 'chr22', length: 61_573_679 },
    { name: 'chr23', length: 53_134_997 },
    { name: 'chr24', length: 48_566_227 },
    { name: 'chr25', length: 51_730_745 },
    { name: 'chr26', length: 39_257_614 },
    { name: 'chr27', length: 46_662_488 },
    { name: 'chr28', length: 41_733_330 },
    { name: 'chr29', length: 42_517_134 },
    { name: 'chr30', length: 40_643_782 },
    { name: 'chr31', length: 39_901_454 },
    { name: 'chr32', length: 40_225_481 },
    { name: 'chr33', length: 32_139_216 },
    { name: 'chr34', length: 42_397_973 },
    { name: 'chr35', length: 28_051_305 },
    { name: 'chr36', length: 31_223_415 },
    { name: 'chr37', length: 30_785_915 },
    { name: 'chr38', length: 24_803_098 },
    { name: 'chrX', length: 124_992_030 },
  ],
}
// 25 haplotypes from NCBI assemblies of 20 dogs, wolves and dingoes on
// canFam4, built with Minigraph-Cactus on the build box and hosted under
// `demos/dog_pangenome/` (its README.txt says how). The page reads the walk
// file; the callset is `buildDogSvCallset.sh`'s. The Greenland wolf mCanLor1
// is left out, being the Wolf_GW pair's wolf again.
export const DOG_DATASET: PangenomeDataset = {
  id: 'dog',
  reference: {
    assembly: 'canFam4',
    configUrl: ucscConfigPath('canFam4'),
    label: 'canFam4',
    geneTrackId: 'canFam4-ncbiRefSeq',
    geneIndexUrl: 'https://jbrowse.org/ucsc/canFam4/trix/canFam4',
    geneGffUrl: 'https://jbrowse.org/ucsc/canFam4/ncbiRefSeq.gff.gz',
  },
  panelDescription: '25 NCBI assemblies of 16 dogs, two wolves and two dingoes',
  graphVcf: {
    trackId: 'dog-canfam4-mc-sv-callset',
    name: 'Dog pangenome structural variants, normalized with vcfwave (Minigraph-Cactus, canFam4)',
    url: bucketUrl(DOG_GRAPH_BROWSER, 'sv-callset/dog-canfam4-mc.sv.v6.vcf.gz'),
    phased: true,
    samplesTsvUrl: bucketUrl(DOG_GRAPH_BROWSER, 'samples.tsv'),
    rowGroups: {
      field: 'canid',
      hues: {
        wolf: GROUP_HUES.pink,
        dingo: GROUP_HUES.gold,
        'New Guinea singing dog': GROUP_HUES.green,
        'mixed-breed dog': GROUP_HUES.sky,
        'breed dog': GROUP_HUES.blue,
      },
    },
  },
  build: {
    tool: 'Minigraph-Cactus',
    version: '(cactus v4.0.0, patched)',
    builtBy: 'the JBrowse team',
    leftOut: 'the Greenland wolf mCanLor1, the same wolf as Wolf_GW',
    readmeUrl:
      'https://jbrowse.org/demos/dog_pangenome/dog-canfam4-mc.README.txt',
  },
  memberNames: DOG_NAMES,
  haplotypeCounts: HAPLOTYPE_COUNTS.dog,
  graphBrowser: DOG_GRAPH_BROWSER,
  walksUrl:
    'https://jbrowse.org/demos/dog_pangenome/dog-canfam4-mc.gapmarks.canFam4.walks.gz',
  eventsUrl:
    'https://jbrowse.org/demos/dog_pangenome/dog-canfam4-mc.gapmarks.canFam4.walks.gz.confirmed.paths.events.gz',
  loci: DOG_PANGENOME_LOCI,
  knownAlleles: DOG_KNOWN_ALLELES,
  heading: 'Dog pangenome',
  filePrefix: 'https://jbrowse.org/demos/dog_pangenome/dog-canfam4-mc',
  // Measured 2026-12-13.
  sizes: {
    '.gfa.gz': 3_193_857_137,
    '.graph.bed.gz': 3_453_948_494,
    '.inside.bubbles.bed.gz': 289_802_375,
    '.gapmarks.fold10000.graph.bed.gz': 294_583,
    '.vcf.gz': 977_902_702,
  },
  tutorialUrl: 'https://jbrowse.org/jb2/docs/tutorials/pangenome_dog/',
}

// Every dataset, in the order /pangenomes lists them.
export const PANGENOME_DATASETS: readonly PangenomeDataset[] = [
  HPRC_DATASET,
  MOUSE_DATASET,
  BOVINE_DATASET,
  ARABIDOPSIS_DATASET,
  FLY_DATASET,
  RICE_DATASET,
  TOMATO_DATASET,
  DOG_DATASET,
]
