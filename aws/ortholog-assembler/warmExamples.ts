// Builds the gene-order page's example genes into the cache. A new cache
// prefix starts it empty, and the page's own example chips then took their
// first readers 7-20 s (2026-12-31). deploy.sh runs this last.

import { EXAMPLES, HUMAN_TAXON } from '../../website/src/components/geneHub.ts'
import {
  DEFAULT_FLANK_BP,
  DEFAULT_MAX_ANCHORS,
} from '../../website/src/components/neighborhood.ts'
import { getNeighborhood } from '../../website/src/components/neighborhoodClient.ts'
import { resolveGeneId } from '../../website/src/components/orthologSet.ts'

for (const symbol of EXAMPLES) {
  const geneId = await resolveGeneId(symbol, HUMAN_TAXON)
  if (!geneId) {
    throw new Error(`NCBI knows no human gene ${symbol}`)
  }
  // The page's own request, so its cache key is the page's
  const { species } = await getNeighborhood(geneId, HUMAN_TAXON, {
    flankBp: DEFAULT_FLANK_BP,
    maxAnchors: DEFAULT_MAX_ANCHORS,
  })
  process.stdout.write(`${symbol}: ${species.length} species\n`)
}
