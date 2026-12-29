// Every /pangenomes dataset is on one pipeline: a Minigraph-Cactus graph, its
// walk file on the reference (`gfa-to-tabix --walks`), and the callset
// `mcSvCallset.sh` cuts from the graph's own wave VCF. The page reads its
// forms, its graph and its lanes from those, so a dataset built another way
// draws by other rules. `pangenomePipeline.test.ts` holds every dataset to
// this shape, in CI; the datasets still on minigraph sidecars are listed
// here, and the list only shrinks.

import { bucketUrl } from './pangenomeBucket.ts'
import { pangenomeExamples } from './pangenomeExamples.ts'
import { listsGapsOf } from './pangenomeReferenceGaps.ts'

import type { PangenomeDataset } from './pangenomeDataset.ts'

const WALKS_TODO = 'agent-docs/todo/walks-and-genes-for-every-pangenome.md'

// The datasets whose page still reads a minigraph sidecar, each until its
// Minigraph-Cactus rebuild lands. A dataset here that gains a `walksUrl`
// fails until it leaves the list, and a dataset not here, a new one
// included, meets the whole shape. The test names the only ids it may hold.
export const ON_MINIGRAPH: Readonly<
  Record<string, { reason: string; todo: string }>
> = {
  mouse: {
    reason:
      'Its graph is `minigraph -cxggs`, which records no paths, so the page reads a `minigraph --call` sidecar; the rebuild waits on a chr1 pilot that measures peak memory against 125 GB.',
    todo: WALKS_TODO,
  },
  bovine: {
    reason:
      "Leonard et al.'s minigraph graphs, read through a `vg deconstruct` sidecar. Their Cactus graph revisits 181,357 reference nodes on chr29 alone, so the rebuild is ours, last in the build order.",
    todo: WALKS_TODO,
  },
  tomato: {
    reason:
      "Its graph is `minigraph -cxggs`, read through a `minigraph --call` sidecar; the rebuild comes last, after a one-chromosome pilot that measures each genome's clipped fraction.",
    todo: WALKS_TODO,
  },
}

// Each thing the walk datasets share, by the name a finding is filed under
export type WalkRule =
  | 'walks'
  | 'cactus'
  | 'callset'
  | 'lanes'
  | 'haplotypes'
  | 'files'
  | 'tutorial'
  | 'alleles'
  | 'examples'

// The part of a JBrowse config the shape reads
export interface GraphConfig {
  assemblies: { name: string; aliases?: string[] }[]
  tracks: {
    trackId: string
    adapter: {
      type: string
      uri?: string
      walksUri?: string
      movedCopies?: string
      eventsLocation?: { uri?: string }
      coarse?: { uri?: string }
      assemblyNames?: string[]
      assemblyNameToPanSN?: Record<string, string>
    }
  }[]
  aggregateTextSearchAdapters?: unknown[]
}

// The files a walk dataset's config reads that are neither the graph's, its
// callset, its own bucket's nor its reference assembly's, each by url with
// its role. A url here the config no longer reads fails, and a url the
// config reads that is no graph file and not here fails, a minigraph VCF on
// a VcfTabixAdapter included.
export const REFERENCE_FILES: Readonly<
  Record<string, Readonly<Record<string, string>>>
> = {
  hprc: {
    'https://jbrowse.org/ucsc/hg38/ncbiRefSeq.gff.gz': 'reference genes',
    'https://jbrowse.org/ucsc/hg38/trix/hg38.ix': 'reference gene search',
    'https://jbrowse.org/ucsc/hg38/trix/hg38.ixx': 'reference gene search',
    'https://jbrowse.org/demos/hprc/hprc_curated_vntrs.bed':
      'curated VNTR catalogue on GRCh38',
    'https://jbrowse.org/demos/hprc/hprc_samples.tsv':
      "each sample's population and sex",
    'https://ftp.1000genomes.ebi.ac.uk/vol1/ftp/data_collections/1000G_2504_high_coverage/working/20210124.SV_Illumina_Integration/1KGP_3202.Illumina_ensemble_callset.freeze_V1.vcf.gz':
      'short-read SV callset to compare against (1KGP)',
    'https://ftp.1000genomes.ebi.ac.uk/vol1/ftp/data_collections/HGSVC3/release/Variant_Calls/1.0/GRCh38/variants_GRCh38_sv_insdel_sym_HGSVC2024v1.0.vcf.gz':
      'long-read SV callset to compare against (HGSVC3)',
    'https://jbrowse.org/demos/ucsc/gbdb/hg38/hprcArrV1/hprcArrInvV1.bb':
      "UCSC's HPRC inversion track",
    'https://jbrowse.org/demos/ucsc/gbdb/hg38/hprcArrV1/hprcArrDupV1.bb':
      "UCSC's HPRC duplication track",
  },
  arabidopsis: {
    'https://jbrowse.org/demos/ucsc/hubs/GCF/000/001/735/GCF_000001735.4/bbi/GCF_000001735.4_TAIR10.1.ncbiRefSeqCurated.bb':
      'reference genes',
    'https://jbrowse.org/hubs/genark/GCF/000/001/735/GCF_000001735.4/trix/GCF_000001735.4.ix':
      'reference gene search',
    'https://jbrowse.org/hubs/genark/GCF/000/001/735/GCF_000001735.4/trix/GCF_000001735.4.ixx':
      'reference gene search',
    'https://jbrowse.org/demos/arabidopsis_pangenome/syri_regions.bed.gz':
      'SyRI structural annotation on TAIR10',
  },
  fly: {
    'https://jbrowse.org/ucsc/dm6/ncbiRefSeq.gff.gz': 'reference genes',
    'https://jbrowse.org/ucsc/dm6/trix/dm6.ix': 'reference gene search',
    'https://jbrowse.org/ucsc/dm6/trix/dm6.ixx': 'reference gene search',
  },
  rice: {
    'https://jbrowse.org/demos/ucsc/hubs/GCF/034/140/825/GCF_034140825.1/bbi/GCF_034140825.1_ASM3414082v1.ncbiRefSeq.bb':
      'reference genes',
    'https://jbrowse.org/hubs/genark/GCF/034/140/825/GCF_034140825.1/trix/GCF_034140825.1.ix':
      'reference gene search',
    'https://jbrowse.org/hubs/genark/GCF/034/140/825/GCF_034140825.1/trix/GCF_034140825.1.ixx':
      'reference gene search',
  },
  dog: {
    'https://jbrowse.org/ucsc/canFam4/ncbiRefSeq.gff.gz': 'reference genes',
    'https://jbrowse.org/ucsc/canFam4/trix/canFam4.ix': 'reference gene search',
    'https://jbrowse.org/ucsc/canFam4/trix/canFam4.ixx':
      'reference gene search',
  },
}

// Every file url under `node`: a string at a `uri`, a `…Uri` or a
// `chromSizes` key, at any depth
function fileUrls(node: unknown, key = ''): string[] {
  if (typeof node === 'string') {
    return /^(uri|\w+Uri|chromSizes)$/.test(key) ? [node] : []
  }
  if (node && typeof node === 'object') {
    return Object.entries(node).flatMap(([k, v]) =>
      fileUrls(v, Array.isArray(node) ? key : k),
    )
  }
  return []
}

const shellValue = (script: string, name: string) =>
  new RegExp(`^${name}=(\\S*)$`, 'm').exec(script)?.[1]

const basename = (url: string) => url.slice(url.lastIndexOf('/') + 1)

// The callset a `build*SvCallset.sh` that sources `mcSvCallset.sh` publishes:
// `$(basename "${VCF%.wave.vcf.gz}").sv.$FORMAT.vcf.gz` under its DEST, which
// names the bucket path past `jbrowse-data:jbrowse.org/`
export function mcCallsetUrl(script: string) {
  const vcf = shellValue(script, 'VCF')
  const format = shellValue(script, 'FORMAT')
  const dest = /^DEST=jbrowse-data:jbrowse\.org\/(\S+)$/m.exec(script)?.[1]
  return /^source mcSvCallset\.sh$/m.test(script) &&
    vcf?.endsWith('.wave.vcf.gz') &&
    format &&
    dest
    ? `https://jbrowse.org/${dest}/${basename(vcf).slice(0, -'.wave.vcf.gz'.length)}.sv.${format}.vcf.gz`
    : undefined
}

// Where a walk dataset departs from the shape, each problem under its rule.
// `callsetScripts` are the committed `pangenome-config/build*SvCallset.sh`.
export function walkShapeProblems(
  dataset: PangenomeDataset,
  config: GraphConfig,
  callsetScripts: readonly string[],
): { rule: WalkRule; problem: string }[] {
  const problems: { rule: WalkRule; problem: string }[] = []
  const fail = (rule: WalkRule, problem: string) => {
    problems.push({ rule, problem })
  }
  const {
    graphBrowser: g,
    walksUrl,
    eventsUrl,
    movedCopiesUrl,
    filePrefix,
  } = dataset
  const trackOf = (id: string | undefined) =>
    config.tracks.find(t => t.trackId === id)

  // The type allows a walk file or a sidecar, never both
  if (walksUrl === undefined) {
    fail('walks', `reads the sidecar ${dataset.svStatesUrl}, not walks`)
  } else if (!listsGapsOf(walksUrl)) {
    fail(
      'walks',
      `pangenomeReferenceGaps.generated.ts lists no runs of N for the reference of ${walksUrl}`,
    )
  }

  if (
    movedCopiesUrl !== undefined &&
    movedCopiesUrl !==
      walksUrl.replace(/\.walks\.gz$/, '.moved-copies.v1.bed.gz')
  ) {
    fail('walks', `its list ${movedCopiesUrl} is not named as its walk file is`)
  }

  if (eventsUrl !== undefined && !eventsUrl.startsWith(`${walksUrl}.`)) {
    fail('walks', `its paths ${eventsUrl} are not named as its walk file is`)
  }

  if (dataset.build.tool !== 'Minigraph-Cactus') {
    fail('cactus', `is built with ${dataset.build.tool}`)
  }

  const callset = dataset.graphVcf?.url
  if (callset === undefined) {
    fail('callset', 'has no graphVcf')
  } else if (callset !== bucketUrl(g, `sv-callset/${basename(callset)}`)) {
    fail(
      'callset',
      `its graphVcf ${callset} is not in its bucket's sv-callset/`,
    )
  } else {
    const script = callsetScripts.find(s => mcCallsetUrl(s) === callset)
    const gapsFrom = script && shellValue(script, 'WALKS')
    if (script === undefined) {
      fail(
        'callset',
        `no build*SvCallset.sh that sources mcSvCallset.sh publishes ${callset}`,
      )
    } else if (gapsFrom !== walksUrl) {
      fail(
        'callset',
        `its build takes the gaps in the assemblies from ${gapsFrom}, where the page reads ${walksUrl}`,
      )
    }
  }

  const lanes = trackOf(g.haplotypeLanesTrackId)
  if (g.haplotypeLanesTrackId === undefined) {
    fail('lanes', 'names no haplotypeLanesTrackId')
  } else if (lanes?.adapter.type !== 'GfaWalksSyntenyAdapter') {
    fail(
      'lanes',
      `${g.haplotypeLanesTrackId} is no GfaWalksSyntenyAdapter track in ${g.bucketDir}.json`,
    )
  } else {
    if (`${lanes.adapter.walksUri}.walks.gz` !== walksUrl) {
      fail(
        'lanes',
        `${g.haplotypeLanesTrackId} reads ${lanes.adapter.walksUri}.walks.gz, the page ${walksUrl}`,
      )
    }
    if (lanes.adapter.assemblyNames?.[0] !== dataset.reference.assembly) {
      fail(
        'lanes',
        `${g.haplotypeLanesTrackId} anchors on ${lanes.adapter.assemblyNames?.[0]}, not ${dataset.reference.assembly}`,
      )
    }
  }
  const segments = trackOf(g.segmentsTrackId)
  if (
    segments?.adapter.walksUri === undefined ||
    `${segments.adapter.walksUri}.walks.gz` !== walksUrl
  ) {
    fail(
      'lanes',
      `the graph track ${g.segmentsTrackId} does not cut the page's walk file`,
    )
  }
  for (const track of [segments, lanes]) {
    if (track && track.adapter.movedCopies !== movedCopiesUrl) {
      fail(
        'lanes',
        `${track.trackId} reads the list of moved copies ${track.adapter.movedCopies}, the page ${movedCopiesUrl}`,
      )
    }
    if (track && track.adapter.eventsLocation?.uri !== eventsUrl) {
      fail(
        'lanes',
        `${track.trackId} draws the haplotypes' paths of ${track.adapter.eventsLocation?.uri}, the page's graph those of ${eventsUrl}`,
      )
    }
  }

  if (!config.assemblies.some(a => a.name === dataset.reference.assembly)) {
    fail(
      'haplotypes',
      `${g.bucketDir}.json has no ${dataset.reference.assembly} assembly`,
    )
  }
  const anchor = lanes?.adapter.assemblyNames?.[0]
  const mapped = Object.entries(
    lanes?.adapter.assemblyNameToPanSN ?? {},
  ).filter(([name]) => name !== anchor)
  for (const [name, pansn] of mapped) {
    const assembly = config.assemblies.find(a => a.name === name)
    if (!assembly?.aliases?.includes(pansn)) {
      fail('haplotypes', `no assembly ${name} aliased ${pansn}`)
    }
  }
  const compared = mapped.filter(
    ([, pansn]) =>
      !dataset.haplotypeCounts.excluded.includes(pansn.split('#')[0] ?? ''),
  ).length
  if (compared < dataset.haplotypeCounts.haplotypes) {
    fail(
      'haplotypes',
      `its lanes map ${compared} haplotypes to assemblies, the walks hold ${dataset.haplotypeCounts.haplotypes}`,
    )
  }

  for (const id of [
    g.segmentsTrackId,
    g.tierTrackId,
    g.bubblesTrackId,
    g.bubbleScoreTrackId,
  ]) {
    if (!trackOf(id)) {
      fail('files', `${g.bucketDir}.json has no track ${id}`)
    }
  }
  // Every file the config reads, by its provenance: the graph's (under the
  // prefix then `.`, so a sibling build's `<prefix>-minigraph-v1.bubbles.bed.gz`
  // is no graph file), the callset, the dataset's own bucket (written from
  // pangenome-config by upload.sh and its build scripts; a VCF there is the
  // callset or nothing), the reference assembly's own files, or a reference
  // file listed by role
  const graphPrefix = `${filePrefix}.`
  const isGraphFile = (url: string) => url.startsWith(graphPrefix)
  const ownBucket = bucketUrl(g, '')
  const listed = REFERENCE_FILES[dataset.id] ?? {}
  const read = new Set<string>()
  const judge = (where: string, url: string, referenceAssembly: boolean) => {
    const abs = new URL(url, ownBucket).href
    read.add(abs)
    const own =
      abs.startsWith(ownBucket) &&
      !/\.vcf(\.gz)?$/.test(abs) &&
      !abs.startsWith(bucketUrl(g, 'sv-callset/'))
    if (
      !isGraphFile(abs) &&
      abs !== callset &&
      !own &&
      !referenceAssembly &&
      listed[abs] === undefined
    ) {
      fail(
        'files',
        `${where} reads ${abs}, which is no graph file (${graphPrefix}), not its callset, its bucket's or its reference's, and no listed reference file`,
      )
    }
  }
  for (const assembly of config.assemblies) {
    for (const url of fileUrls(assembly)) {
      judge(
        `assembly ${assembly.name}`,
        url,
        assembly.name === dataset.reference.assembly,
      )
    }
  }
  for (const track of config.tracks) {
    for (const url of fileUrls(track.adapter)) {
      judge(track.trackId, url, false)
    }
  }
  for (const url of fileUrls(config.aggregateTextSearchAdapters)) {
    judge('the text search', url, false)
  }
  for (const url of Object.keys(listed)) {
    if (!read.has(url)) {
      fail(
        'files',
        `REFERENCE_FILES lists ${url}, which its config no longer reads`,
      )
    }
  }
  if (walksUrl !== undefined && !isGraphFile(walksUrl)) {
    fail('files', `its walk file ${walksUrl} is no graph file (${graphPrefix})`)
  }
  // minigraph's graph file; a Minigraph-Cactus graph publishes `.gfa.gz`
  if (dataset.sizes['.rgfa.gz'] !== undefined) {
    fail('files', 'its file table lists an rGFA')
  }

  if (!dataset.tutorialUrl) {
    fail('tutorial', 'has no tutorialUrl')
  }
  if (dataset.knownAlleles.length === 0) {
    fail('alleles', 'has no known alleles')
  }
  if (pangenomeExamples(dataset).length === 0) {
    fail('examples', 'offers no example')
  }
  return problems
}
