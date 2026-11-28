// SPDX-License-Identifier: GPL-3.0-or-later
// The one module that imports @jbrowse/bandage-core, which is GPL-3.0, and
// only PangenomeGraph.tsx starts it: the site as deployed is distributed under
// GPL terms, and its source is public.

import { figureSvg } from '@jbrowse/bandage-core/figure'
import { walkLayers } from '@jbrowse/bandage-core/figureData'
import { layoutEngine } from '@jbrowse/bandage-core/layoutEngines'
import { pathOrigin } from '@jbrowse/bandage-core/pathAnchoring'
import {
  engineSettingsOf,
  forceLayout,
  loadGraph,
} from '@jbrowse/bandage-core/pipeline'
import {
  filterSamples,
  rowHaplotype,
  walkRows,
} from '@jbrowse/bandage-core/layout/walkRows'
import { walkRowLayoutOf } from '@jbrowse/bandage-core/layout/walkRowLayout'
import { foldThreads } from '@jbrowse/bandage-core/threadFold'
import { encodingSwatchCss } from '@jbrowse/bandage-core/walkEncoding'
import { panSNHaplotype } from '@gmod/gfa-tabix'

import { FOLD_BELOW_BP, windowKey } from './pangenomeGraphLayout.ts'
import {
  abridgedWalks,
  cutWalks,
  splitByRows,
  walkFile,
} from './pangenomeWalkCut.ts'
import { serve } from './pangenomeWorkerClient.ts'

import type {
  DrawingRequest,
  Drawn,
  GraphRequest,
  WalkRowsRequest,
} from './pangenomeGraphLayout.ts'
import type { ParsedRegion, WindowGene } from './pangenomeRegion.ts'

const SPEC = {
  // Plain JS: the reference drawn straight, an allele as a lens and a deletion
  // as an arch. FMMM is 434 KB of wasm and draws a tangle at this size.
  engine: 'stress',
  nodeWidth: 'depth',
  colorScheme: 'grey',
  // half bandage-core's 6: Colin found the thick paths distracting (2026-11-25)
  contigThickness: 3,
  // A lit thread is as wide as its share of the haplotypes. At the log of its
  // count, CFH's deletion on 137 haplotypes drew 12.8 px and the 314 on the
  // reference would have drawn 14.5: the arc took all the emphasis and
  // nothing said how many follow the reference. A node's share would be of
  // the haplotypes drawn, GRCh38's walk among them, where the map's are of
  // the haplotypes it places, so the graph states none.
  countLaneWidth: 'share',
  nodeShares: false,
  compactKey: true,
  // the map's rows are the only key to the lit lanes and give every count, so
  // the graph's key counts no haplotypes and has no thickness scale
  keyCounts: false,
  // twice bandage-core's 0.3, so a row past the four lit still shows at this
  // node width: Colin found the unlit branches "super dim grey" (2026-11-25)
  liftFade: 0.6,
  width: 900,
  // room for a loop to draw across the width; a flat cut still draws 160 px
  height: 400,
} as const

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

const figureRegion = ({ chrom, start, end }: ParsedRegion) => ({
  refName: chrom,
  start,
  end,
})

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

const cuts = memo<Awaited<ReturnType<typeof cutWalks>>>()
const layouts = memo<Awaited<ReturnType<typeof layOut>>>()

const cutKey = (
  walksUrl: string,
  region: ParsedRegion,
  expand: string[],
  haplotypes: string[],
) =>
  `${windowKey(walksUrl, region)} ${expand.join(' ')} of ${haplotypes.join(' ')}`

const cutOf = (
  walksUrl: string,
  region: ParsedRegion,
  expand: string[],
  haplotypes: string[],
) =>
  cuts(cutKey(walksUrl, region, expand, haplotypes), () =>
    cutWalks(walkFile(walksUrl), region, expand, haplotypes),
  )

// The most nodes a folded cut may hold. AMY1's window folds to 158 nodes in
// 172 threads, at 1 kb and at 10 kb alike, and draws a tangle; the largest
// that reads, FCGR's, folds to 21.
const FOLDED_NODE_LIMIT = 60

class TooTangled extends Error {
  readonly regionTooLarge = true
  constructor(nodes: number) {
    super(`the window folds to ${nodes} nodes, over ${FOLDED_NODE_LIMIT}`)
    this.name = 'TooTangled'
  }
}

async function layOut(
  walksUrl: string,
  region: ParsedRegion,
  expand: string[],
  haplotypes: string[],
) {
  const tables = await cutOf(walksUrl, region, expand, haplotypes)
  const { graph } = foldThreads(
    loadGraph(tables, `${region.chrom}:${region.start}-${region.end}`),
    FOLD_BELOW_BP,
  )
  if (graph.nodes.length > FOLDED_NODE_LIMIT) {
    throw new TooTangled(graph.nodes.length)
  }
  const { result } = await forceLayout(
    graph,
    engineSettingsOf(SPEC),
    layoutEngine,
  )
  return { graph, layout: result, abridged: abridgedWalks(tables) }
}

// The window's genes as the figure pins them: on the reference as the graph
// names it, each outlined over its whole span, since the page's genes carry
// no exons.
const pinned = (genes: WindowGene[], referencePath: string | undefined) =>
  referencePath
    ? genes.map(({ symbol, start, end }) => ({
        name: symbol,
        refName: pathOrigin(referencePath).name,
        start,
        end,
        strand: 1,
        exons: [{ start, end }],
      }))
    : []

async function drawGraph({
  walksUrl,
  region,
  haplotype,
  haplotypes,
  lit,
  expand,
  genes,
}: GraphRequest): Promise<Drawn> {
  const shown = abridgedWalks(await cutOf(walksUrl, region, [], haplotypes))
  const full = [...new Set(haplotype ? [haplotype, ...expand] : expand)]
    .filter(h => shown.some(w => w.haplotype === h))
    .toSorted()
  const { graph, layout, abridged } = await layouts(
    cutKey(walksUrl, region, full, haplotypes),
    () => layOut(walksUrl, region, full, haplotypes),
  )
  const rows = lit.slice(0, LIT_COLOURS.length)
  const { paths, edges, lanes } = splitByRows(
    graph.paths ?? [],
    graph.edges,
    rows,
  )
  const svg = figureSvg({ ...graph, paths, edges }, layout, {
    ...SPEC,
    region: figureRegion(region),
    genes: pinned(genes, graph.referencePath),
    walks: walkLayers(
      lanes.length > 0
        ? lanes.map(({ row, name }) => ({
            walk: name,
            color: { value: LIT_COLOURS[row]!.hex },
          }))
        : undefined,
    ),
  })
  return {
    image: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
    region,
    abridged,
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

// Walk rows have no fold to merge their nodes, so their cut may hold this
// many: HLA's 90 kb with the panel read in full holds 37,307.
const WALK_ROWS_NODE_LIMIT = 200_000

// The panel's walks, each read in full, as rows under the reference's, in the
// panel's order
async function drawWalkRows({
  walksUrl,
  region,
  panel,
}: WalkRowsRequest): Promise<Drawn> {
  const tables = await cutWalks(walkFile(walksUrl), region, panel, panel, {
    nodeLimit: WALK_ROWS_NODE_LIMIT,
  })
  const graph = loadGraph(
    tables,
    `${region.chrom}:${region.start}-${region.end}`,
  )
  const all = walkRows(graph, region)
  const rows = all && { ...all, rows: filterSamples(all.rows, panel) }
  const layout = rows && walkRowLayoutOf(graph, rows, region)
  if (!rows || !layout) {
    throw new Error('no reference walk in the window')
  }
  const svg = figureSvg(graph, layout, {
    width: SPEC.width,
    height: SPEC.height,
    region: figureRegion(region),
    walkRows: rows,
    colorScheme: 'grey',
  })
  return {
    image: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
    region,
    abridged: [],
    held: rows.rows.map(rowHaplotype),
    lit: [],
  }
}

const draw = (request: DrawingRequest) =>
  request.kind === 'walkRows' ? drawWalkRows(request) : drawGraph(request)

serve(draw)
