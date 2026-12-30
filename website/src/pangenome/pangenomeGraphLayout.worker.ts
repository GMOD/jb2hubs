// SPDX-License-Identifier: GPL-3.0-or-later
// The one module that imports @jbrowse/bandage-core, which is GPL-3.0, and
// only PangenomeGraph.tsx starts it: the site as deployed is distributed under
// GPL terms, and its source is public.

import { ownRuns, panSNHaplotype } from '@gmod/gfa-tabix'
import { figureSvg } from '@jbrowse/bandage-core/figure'
import { siteGenes } from '@jbrowse/bandage-core/genes/siteGenes'
import { NODE_PX, widthAt } from '@jbrowse/bandage-core/grammar/channels'
import { MISSING_COLOR } from '@jbrowse/bandage-core/grammar/scale'
import { layoutEngine } from '@jbrowse/bandage-core/layoutEngines'
import { pathOrigin } from '@jbrowse/bandage-core/pathAnchoring'
import { forceLayout, loadGraph } from '@jbrowse/bandage-core/pipeline'
import { foldThreads } from '@jbrowse/bandage-core/threadFold'
import { foldThreadRuns } from '@jbrowse/bandage-core/threadFoldRuns'
import { encodingSwatchCss } from '@jbrowse/bandage-core/walkEncoding'

import { showsAlternativePath } from './pangenomeComplex.ts'
import {
  FOLD_BELOW_BP,
  drawEveryOrPlaced,
  threadsShareANode,
  windowKey,
} from './pangenomeGraphLayout.ts'
import { loopGenes } from './pangenomeHaplotypeGenes.ts'
import {
  abridgedWalks,
  pathsOfWindow,
  readWindow,
  splitByRows,
  turnedContigs,
  walkFile,
} from './pangenomeWalkCut.ts'
import { serve } from './pangenomeWorkerClient.ts'

import type {
  Drawn,
  GraphLayout,
  GraphRequest,
} from './pangenomeGraphLayout.ts'
import type { ParsedRegion, WindowGene } from './pangenomeRegion.ts'
import type { GraphSpec } from '@jbrowse/bandage-core/grammar/spec'
import type { GraphNode, SiteCarrier } from '@jbrowse/bandage-core/types'

// half bandage-core's: Colin found the thick paths distracting (2026-11-25)
const PATH_PX = NODE_PX / 2

export const SPEC = {
  transform: [{ type: 'fold', threshold: FOLD_BELOW_BP }],
  // Plain JS: the reference drawn straight, an allele as a lens and a deletion
  // as an arch. The page opens on it; FMMM is a click away.
  layout: { engine: 'stress' },
  nodes: {
    encoding: {
      color: { value: MISSING_COLOR },
      strokeWidth: widthAt(
        { field: 'depth', scale: { type: 'sqrt' } },
        PATH_PX,
      ),
      // twice bandage-core's 0.3, so a row past the four lit still shows at
      // this node width: Colin found the unlit branches "super dim grey"
      // (2026-11-25)
      opacity: { field: 'lifted', scale: { range: [0.6, 1] } },
    },
  },
  links: {
    encoding: {
      strokeWidth: widthAt(
        { field: 'depth', scale: { type: 'linear' } },
        PATH_PX,
      ),
    },
  },
  // A lit thread is as wide as its share of the haplotypes. At the log of its
  // count, CFH's deletion on 137 haplotypes drew 12.8 px and the 314 on the
  // reference would have drawn 14.5: the arc took all the emphasis and
  // nothing said how many follow the reference.
  threads: {
    encoding: { strokeWidth: { field: 'count', scale: { type: 'linear' } } },
  },
  // the map's rows are the only key to the lit lanes and give every count and
  // size, so the graph's key counts no haplotypes and has no thickness scale,
  // and no node states its length or share: a fold groups lengths its own
  // way, HBA drew "3.8-4.3 kb" beside a row named −α3.7, and a node's share
  // would be of the haplotypes drawn, GRCh38's walk among them, where the
  // map's are of the haplotypes it places. A gene on a loop is its name alone
  labels: {
    lengths: { show: false },
    loops: { show: false },
    shares: { show: false },
    carriers: { show: false },
  },
  legend: { compact: true, counts: false },
  width: 900,
  // room for a loop to draw across the width; a flat cut still draws 160 px
  height: 400,
} as const satisfies GraphSpec

// A lit row's colour, by its place: the reference's blue, the row a visit
// opens on or a click picks orange, then the next two commonest, each the
// middle of a bandage-core family. Every lane of a row takes its row's colour
// as a value, which a fifth lane lifted would otherwise shade; bandage-core
// has four families, so a fifth row is seen by clicking it.
const LIT_COLOURS = (['blue', 'red', 'purple', 'green'] as const).map(
  scheme => {
    const css = encodingSwatchCss({ field: 'walk', scheme })
    const hex = `#${(css.match(/\d+/g) ?? [])
      .slice(0, 3)
      .map(n => Number(n).toString(16).padStart(2, '0'))
      .join('')}`
    return { css, hex }
  },
)

// Where a lit row is inverted, its line lifts off the others under stress and
// its arrow points back. FMMM bends an inverted stretch into a loop or squashes
// it, and there `step` marks nothing: the table names it.
const specOf = (layout: GraphLayout) =>
  ({
    ...SPEC,
    layout: { engine: layout },
    threads: { ...SPEC.threads, reversed: 'step' },
  }) satisfies GraphSpec

// Beside an inverted row every lit line is at least 3 px wide, so RHD's
// inversion, 9 of 463 haplotypes, shows; elsewhere a line is as wide as its
// share of them
const INVERTED_WIDTH = {
  field: 'count',
  scale: { type: 'linear', rangeMin: 3 },
} as const

const dataRegion = ({ chrom, start, end }: ParsedRegion) =>
  `${chrom}:${start}-${end}`

// The latest cuts and layouts, each of a window with some haplotypes read in
// full, so another row's highlight redraws without fetching. The worker drops
// a failed one, so the next click tries again.
const KEPT = 8

function memo<T>() {
  const kept = new Map<string, Promise<T>>()
  const forgetOnFailure = (key: string, p: Promise<T>) => {
    p.catch(() => {
      if (kept.get(key) === p) {
        kept.delete(key)
      }
    })
    return p
  }
  return (key: string, make: () => Promise<T>) => {
    const p = kept.get(key) ?? forgetOnFailure(key, make())
    kept.delete(key)
    kept.set(key, p)
    for (const stale of [...kept.keys()].slice(0, -KEPT)) {
      kept.delete(stale)
    }
    return p
  }
}

const reads = memo<Awaited<ReturnType<typeof readOf>>>()
const layouts = memo<Awaited<ReturnType<typeof layOut>>>()
const loops = memo<Awaited<ReturnType<typeof loopGenes<SiteCarrier>>>>()

// The drawing waits no longer than this for its loops' names
const NAMES_MS = 4000

// The genes to name on the loops: none where half of the haplotypes read or
// fewer have it, whose `?` the page's key does not explain
async function namesOnLoops(
  key: string,
  url: string,
  nodes: readonly GraphNode[],
  genes: WindowGene[],
) {
  const read = await loops(key, () =>
    loopGenes(url, nodes, AbortSignal.timeout(NAMES_MS)),
  )
  const held = siteGenes(
    read,
    genes.map(({ symbol }) => ({ name: symbol })),
  )
  return new Map(
    [...held].map(
      ([id, on]) => [id, on.filter(gene => !gene.partial)] as const,
    ),
  )
}

type Source = Pick<GraphRequest, 'walksUrl' | 'eventsUrl' | 'region'>

const readKey = (
  { walksUrl, region }: Source,
  expand: string[],
  haplotypes: string[],
) =>
  `${windowKey(walksUrl, region)} ${expand.join(' ')} of ${haplotypes.join(' ')}`

const layoutKey = (
  source: Source,
  expand: string[],
  haplotypes: string[],
  layout: GraphLayout,
) => `${layout} ${readKey(source, expand, haplotypes)}`

const nameOf = ({ chrom, start, end }: ParsedRegion) =>
  `${chrom}:${start}-${end}`

// `ownRuns` puts the haplotypes that take each loop on its node, with where it
// lies on their contigs, which the names of the genes there are read by
const foldRuns = (
  runs: Parameters<typeof foldThreadRuns>[0] & Parameters<typeof ownRuns>[0],
  name: string,
) => foldThreadRuns(runs, FOLD_BELOW_BP, { name, ownRuns: ownRuns(runs) })

// The window folded from the haplotypes' paths, or undefined where they can't
// be read or a fold refuses them, as it does over a gap in the reference
async function foldedPaths(
  { walksUrl, eventsUrl, region }: Source,
  haplotypes: string[],
) {
  try {
    const paths = await pathsOfWindow(
      walkFile(walksUrl, eventsUrl),
      region,
      FOLD_BELOW_BP,
      haplotypes,
    )
    const fold = paths && foldRuns(paths, nameOf(region))
    if (fold?.folded) {
      return fold
    }
    console.warn(
      `the graph is drawn without ${eventsUrl}: ${fold ? fold.reason : 'it has no paths to fold at this size'}`,
    )
  } catch (e) {
    console.warn(`the graph is drawn without ${eventsUrl}`, e)
  }
  return undefined
}

// The window folded from the haplotypes' paths, else the walk file's cut, or
// its runs where the cut is refused, still to fold. The paths have every walk
// whole, so `expand` asks nothing of them
async function readOf(source: Source, expand: string[], haplotypes: string[]) {
  const fold = await foldedPaths(source, haplotypes)
  return fold
    ? { fold }
    : readWindow(
        walkFile(source.walksUrl, source.eventsUrl),
        source.region,
        expand,
        haplotypes,
      )
}

const read = (source: Source, expand: string[], haplotypes: string[]) =>
  reads(readKey(source, expand, haplotypes), () =>
    readOf(source, expand, haplotypes),
  )

// The walks a read has abridged: none in the haplotypes' paths, or in runs
const abridgedIn = (window: Awaited<ReturnType<typeof readOf>>) =>
  'tables' in window && window.tables ? abridgedWalks(window.tables) : []

// The most nodes a folded window may hold. HLA class II's folds to 66 and
// KIR's to 43, and both read; AMY1's folds to 130 in 158 threads, from 122 to
// 143 at any threshold from 1 to 50 kb, and draws a tangle.
const FOLDED_NODE_LIMIT = 100

class TooTangled extends Error {
  readonly regionTooLarge = true
  constructor(nodes: number) {
    super(
      `Even with differences under 1 kb left out, this window's graph has ${nodes} nodes, too tangled to read; the page draws at most ${FOLDED_NODE_LIMIT}.`,
    )
    this.name = 'TooTangled'
  }
}

class NotFolded extends Error {
  readonly regionTooLarge = true
  constructor(reason: string) {
    super(reason)
    this.name = 'NotFolded'
  }
}

// The folded cut is placed once, for every row's highlight
async function layOut(
  source: Source,
  expand: string[],
  haplotypes: string[],
  layout: GraphLayout,
) {
  const window = await read(source, expand, haplotypes)
  const { graph, folded } = foldOf(window, nameOf(source.region))
  if (graph.nodes.length > FOLDED_NODE_LIMIT) {
    throw new TooTangled(graph.nodes.length)
  }
  return {
    graph,
    foldedBelowBp: folded ? FOLD_BELOW_BP : 0,
    layout: (await forceLayout(graph, specOf(layout), layoutEngine)).result,
    abridged: abridgedIn(window),
    fromPaths: 'fold' in window,
  }
}

function foldOf(window: Awaited<ReturnType<typeof readOf>>, name: string) {
  if ('fold' in window) {
    return window.fold
  }
  const { tables, runs } = window
  return tables
    ? foldThreads(loadGraph(tables, name), FOLD_BELOW_BP)
    : foldedRuns(runs, name)
}

function foldedRuns(runs: Parameters<typeof foldRuns>[0], name: string) {
  const fold = foldRuns(runs, name)
  if (!fold.folded) {
    throw new NotFolded(fold.reason)
  }
  return fold
}

// The window's genes as the figure pins them: on the reference as the graph
// names it, named and placed and with no exon, since the page's genes carry
// none. An exon from the gene's start to its end said the opposite: it reads
// as a single-exon gene, so the drawing outlined every stretch of node that
// span crosses, and four gold boxes stood at GBA1's foot and three over HBA's
// graph, marking where the span met a node boundary and nothing else. An empty
// list is how the drawing is told there is no exon structure; a gene that has
// one keeps its outline, on each node it crosses.
const pinned = (genes: WindowGene[], referencePath: string | undefined) =>
  referencePath
    ? genes.map(({ symbol, start, end }) => ({
        name: symbol,
        refName: pathOrigin(referencePath).name,
        start,
        end,
        strand: 1,
        exons: [],
      }))
    : []

// What the figure paints for a request: the folded graph turned and split by
// the rows lit, its layout, spec and genes. checkPangenomeChanges reads the
// drawing's geometry off it in node, and whether it is `fromPaths`
export async function painted(request: GraphRequest, haplotypes: string[]) {
  const { region, layout, haplotype, lit, expand, genes, haplotypeGenesUrl } =
    request
  const shown = abridgedIn(await read(request, [], haplotypes))
  const full = [...new Set(haplotype ? [haplotype, ...expand] : expand)]
    .filter(h => shown.some(w => w.haplotype === h))
    .toSorted()
  const {
    graph,
    foldedBelowBp,
    layout: placed,
    abridged,
    fromPaths,
  } = await layouts(layoutKey(request, full, haplotypes, layout), () =>
    layOut(request, full, haplotypes, layout),
  )
  const named =
    haplotypeGenesUrl &&
    (await namesOnLoops(
      readKey(request, full, haplotypes),
      haplotypeGenesUrl,
      graph.nodes,
      genes,
    ))
  const rows = lit.slice(0, LIT_COLOURS.length)
  // after the layout, which the turn leaves where it was
  const turned = turnedContigs(graph)
  const { paths, edges, lanes } = splitByRows(
    turned.paths ?? [],
    turned.edges,
    rows,
  )
  const split = { ...turned, paths, edges }
  const stated = specOf(layout)
  const spec = {
    ...stated,
    threads:
      layout === 'stress' && rows.some(row => row.inverted)
        ? { ...stated.threads, encoding: { strokeWidth: INVERTED_WIDTH } }
        : stated.threads,
    data: { region: dataRegion(region) },
    walks: lanes.map(({ row, name }) => ({
      name,
      encoding: { color: { value: LIT_COLOURS[row]!.hex } },
    })),
  }
  return {
    graph: split,
    placed,
    figure: {
      spec,
      genes: pinned(genes, graph.referencePath),
      ...(named ? { siteGenes: named } : {}),
    },
    folded: graph,
    foldedBelowBp,
    abridged,
    fromPaths,
    rows,
    lanes,
  }
}

async function drawWith(
  request: GraphRequest,
  haplotypes: string[],
  rowsOnly?: Drawn['rowsOnly'],
): Promise<Drawn> {
  const { region } = request
  const {
    graph: split,
    placed,
    figure,
    folded: graph,
    foldedBelowBp,
    abridged,
    rows,
    lanes,
  } = await painted(request, haplotypes)
  const svg = figureSvg(split, placed, figure)
  return {
    image: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
    foldedBelowBp,
    region,
    abridged,
    threadsShare: threadsShareANode(split.paths),
    nodes: graph.nodes.length,
    branches: showsAlternativePath(graph.edges),
    ...(rowsOnly ? { rowsOnly } : {}),
    held: [
      ...new Set(
        (graph.paths ?? []).flatMap(p =>
          p.count === undefined
            ? []
            : (p.members ?? [p.name]).map(w => panSNHaplotype(w) ?? w),
        ),
      ),
    ],
    lit: rows.flatMap((row, i) => {
      const held = [
        ...new Set(
          lanes.filter(lane => lane.row === i).flatMap(lane => lane.haplotypes),
        ),
      ]
      return held.length > 0
        ? [
            {
              haplotype: row.haplotype,
              swatch: LIT_COLOURS[i]!.css,
              haplotypes: held,
            },
          ]
        : []
    }),
  }
}

serve((request: GraphRequest) =>
  drawEveryOrPlaced(
    (haplotypes, rowsOnly) => drawWith(request, haplotypes, rowsOnly),
    request,
  ),
)
