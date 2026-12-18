// Every /pangenomes dataset is on one pipeline: a Minigraph-Cactus graph, its
// walk file on the reference (`gfa-to-tabix --walks`), and the callset
// `mcSvCallset.sh` cuts from the graph's own wave VCF. The page reads its
// forms, its graph and its lanes from those, so a dataset built another way
// draws by other rules. `pangenomePipeline.test.ts` holds every dataset to
// this shape, in CI; the datasets still on minigraph sidecars are listed
// here, and the list only shrinks.

import { bucketUrl } from './pangenomeBucket.ts'
import { pangenomeExamples } from './pangenomeExamples.ts'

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

// What a walk dataset still lacks of the shape, by rule, each with why. Like
// the list above it only shrinks: the test names the only entries it may hold,
// and an entry whose rule the dataset now meets fails until it is removed.
export const WALK_SHAPE_OWED: Readonly<
  Record<string, Partial<Record<WalkRule, string>>>
> = {
  dog: {
    tutorial:
      'No jbrowse-components tutorial covers the dog pangenome yet (no website/docs/tutorials/pangenome_dog.md), so the page links none.',
  },
}

// The part of a JBrowse config the shape reads
export interface GraphConfig {
  assemblies: { name: string; aliases?: string[] }[]
  tracks: {
    trackId: string
    adapter: {
      type: string
      uri?: string
      walksUri?: string
      coarse?: { uri?: string }
      assemblyNames?: string[]
      assemblyNameToPanSN?: Record<string, string>
    }
  }[]
}

// The graph plugin's adapters, whose files are the graph's own
const GRAPH_ADAPTERS = new Set([
  'GfaTabixAdapter',
  'MinigraphBubbleAdapter',
  'GfaWalksSyntenyAdapter',
])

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
  const { graphBrowser: g, walksUrl, filePrefix } = dataset
  const trackOf = (id: string | undefined) =>
    config.tracks.find(t => t.trackId === id)

  // The type allows a walk file or a sidecar, never both
  if (walksUrl === undefined) {
    fail('walks', `reads the sidecar ${dataset.svStatesUrl}, not walks`)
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
  } else if (!callsetScripts.some(s => mcCallsetUrl(s) === callset)) {
    fail(
      'callset',
      `no build*SvCallset.sh that sources mcSvCallset.sh publishes ${callset}`,
    )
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
  for (const track of config.tracks.filter(t =>
    GRAPH_ADAPTERS.has(t.adapter.type),
  )) {
    const { uri, walksUri, coarse } = track.adapter
    for (const url of [uri, walksUri, coarse?.uri]) {
      if (url !== undefined && !url.startsWith(filePrefix)) {
        fail('files', `${track.trackId} reads ${url}, outside ${filePrefix}`)
      }
    }
  }
  if (walksUrl !== undefined && !walksUrl.startsWith(filePrefix)) {
    fail('files', `its walk file ${walksUrl} is outside ${filePrefix}`)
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
