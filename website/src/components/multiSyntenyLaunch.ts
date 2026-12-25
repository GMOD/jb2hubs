// The /synteny page's launch of three genomes or more: the first assembly's
// multi-way star over one gene or region, a lane per other assembly.

import { GC_BAND, lanePitch } from 'hubtools/lanePitch'

import { genomeAssemblyName, ucscV5ConfigPath } from '../config/jbrowse.ts'
import {
  NCBI_FIRST,
  multiWayDisplay,
  orthologPaf,
  placedStarUrl,
} from './geneOrderStar.ts'
import { hostedPlacements, taxonIdOf } from './genePlacements.ts'
import { geneWindow } from './geneSearch.ts'
import { specUrl } from './jbrowseLinks.ts'
import { isSameGenome } from './orthologLaunches.ts'

import type { OrthologLane } from './geneOrderStar.ts'
import type { NcbiGene } from './geneSearch.ts'
import type { PlacedGene } from './neighborhood.ts'
import type { AssemblyStore } from './orthologDb.ts'

// A view of ten lanes and the reference fills a laptop window
export const MAX_GENOMES = 10

// The other assemblies a link names, `also=canFam4,galGal6`: those the first
// assembly's star has a lane for, each once and never one of the pair, and the
// rest, which the page says it left out.
export function parseAlso(text: string, pair: string[], lanes: string[]) {
  const asked = [...new Set(text.split(',').filter(Boolean))].filter(
    id => !pair.includes(id),
  )
  const kept = asked
    .filter(id => lanes.includes(id))
    .slice(0, MAX_GENOMES - pair.length)
  return { kept, ignored: asked.filter(id => !kept.includes(id)) }
}

function placedGene(
  gene: NcbiGene | undefined,
  store: AssemblyStore,
  assembly?: string,
): { placed: PlacedGene; genome: string; accession: string } | undefined {
  const p = hostedPlacements(gene, store).find(
    ({ hosted }) =>
      hosted.exact &&
      (assembly === undefined || isSameGenome(assembly, hosted)),
  )
  return p
    ? {
        placed: {
          // one gene and its orthologs are one anchor
          anchorId: 'gene',
          symbol: gene?.symbol ?? '',
          assembly: p.assembly,
          refName: p.refName,
          chromosome: p.sequenceName ?? '',
          start: p.start,
          end: p.end,
          strand: p.strand,
        },
        genome: genomeAssemblyName(p.hosted),
        accession: p.hosted.accession,
      }
    : undefined
}

// A fifth of the gene each side, as geneLocus gives a gene, and 5 kb at least,
// so its neighbors show
// The species whose chains can miss the gene, whichever of their builds is a
// lane
const NCBI_FIRST_TAXA = new Set(Object.values(NCBI_FIRST))
export const isNcbiFirst = (taxonId: number | undefined) =>
  taxonId !== undefined && NCBI_FIRST_TAXA.has(taxonId)

const flankOf = (gene: NcbiGene, store: AssemblyStore, assembly: string) => {
  const placed = placedGene(gene, store, assembly)?.placed
  return placed
    ? Math.max(5000, Math.round((placed.end - placed.start) / 5))
    : 5000
}

export interface MultiLaunch {
  url: string
  // lanes drawn on another assembly than the one picked, where NCBI places the
  // gene
  moved: { picked: string; drawn: string }[]
}

// Undefined where nothing says which stretch to open on.
//
// The config's star draws every lane by its chain. Chicken's and zebrafish's
// chains miss genes NCBI places (NCBI_FIRST): human TP53's put chicken's lane
// on TP73. Where NCBI places the gene in one of them, the view is a star of its
// own, with that lane drawn from the ortholog.
export function planMultiLaunch({
  anchor,
  lanes,
  chains,
  genes = [],
  region,
  store,
}: {
  anchor: { id: string; taxonId?: number; geneTrack: string }
  lanes: { id: string; taxonId?: number }[]
  // each lane's chain file, as the anchor's config names it
  chains: Record<string, string | undefined>
  // the gene and its orthologs in the genomes' taxa
  genes?: NcbiGene[]
  region?: { assembly: string; loc: string }
  store?: AssemblyStore
}): MultiLaunch | undefined {
  const inTaxon = (taxonId: number | undefined) =>
    genes.find(g => taxonIdOf(g) === taxonId)
  const gene = inTaxon(anchor.taxonId)
  const loc =
    region?.assembly === anchor.id
      ? region.loc
      : gene && store
        ? (geneWindow(gene, anchor.id, store, flankOf(gene, store, anchor.id))
            ?.loc ?? gene.symbol)
        : undefined
  if (!loc) {
    return undefined
  }
  const reference =
    gene && store && !region
      ? placedGene(gene, store, anchor.id)?.placed
      : undefined
  const orthologs = new Map<string, OrthologLane>()
  const placedByNcbi = new Set<string>()
  const moved: MultiLaunch['moved'] = []
  if (reference && store) {
    for (const { id, taxonId } of lanes) {
      const found = isNcbiFirst(taxonId)
        ? placedGene(inTaxon(taxonId), store)
        : undefined
      if (found) {
        // two builds of one species are both drawn where NCBI places the gene,
        // which is one lane
        if (![...orthologs.values()].some(o => o.name === found.genome)) {
          orthologs.set(id, {
            name: found.genome,
            paf: orthologPaf([found.placed], [reference], 'gene'),
          })
        }
        if (id !== found.genome && id !== found.accession) {
          moved.push({ picked: id, drawn: found.genome })
        }
        placedByNcbi.add(id)
      }
    }
  }
  const drawn = lanes.filter(
    l => !placedByNcbi.has(l.id) || orthologs.has(l.id),
  )
  const panel = drawn.flatMap(({ id: mate }) => {
    const chain = chains[mate]
    return chain === undefined ? [] : [{ mate, chain }]
  })
  const url =
    orthologs.size > 0 && panel.length === drawn.length && panel.length > 1
      ? placedStarUrl({
          ref: anchor.id,
          loc,
          geneTrack: anchor.geneTrack,
          panel,
          orthologs,
        })
      : specUrl(ucscV5ConfigPath(anchor.id), [
          {
            type: 'LinearGenomeView',
            assembly: anchor.id,
            loc,
            tracks: [
              multiWayDisplay(
                `${anchor.id}_liftOver_multiway`,
                lanes.map(l => l.id),
                lanePitch(true, [GC_BAND]),
              ),
            ],
          },
        ])
  return { url, moved }
}
