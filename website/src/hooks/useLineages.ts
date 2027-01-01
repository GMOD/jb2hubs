import { fetchTaxonAncestors } from '../components/multiSyntenyTaxonTree.ts'
import { within } from '../lib/delay.ts'
import { LIVE_QUERY, useSWRImmutable } from '../lib/swr.ts'

import type { GeneIdentity } from '../components/geneHub.ts'
import type { OrthologScope } from '../components/orthologClades.ts'
import type { OrthologResult } from '../components/orthologResults.ts'

// How long a page waits for the clade lineages before drawing its rows
// ungrouped. It used to draw them flat at once and regroup a second later,
// which moved every row out from under the reader.
const LINEAGE_WAIT_MS = 3000

// Root-to-taxon lineages for the species in an ortholog answer, which is what
// cuts the rows into clades: about a second of NCBI, and none asked for without
// `results`. Past LINEAGE_WAIT_MS, or on a failure, the rows are drawn as one
// flat group, and stay that way until the reader retries. The wait running out
// is an error, not an answer: as an answer SWR kept it, and the gene stayed
// ungrouped for the session with nothing saying why. The reference's lineage is
// asked for by its own taxon: its clade leads, and it has no row where the
// scope leaves it out or we host no genome of it.
export function useLineages(
  { geneId, refTaxId }: GeneIdentity,
  scope: OrthologScope,
  results: OrthologResult[] | undefined,
) {
  const wanted = results !== undefined && results.length > 0
  const { data, error, mutate } = useSWRImmutable(
    wanted ? ['lineages', geneId, scope.id] : null,
    () =>
      within(
        fetchTaxonAncestors([
          refTaxId,
          ...(results ?? []).map(r => r.assembly.taxonId),
        ]),
        LINEAGE_WAIT_MS,
        'NCBI Taxonomy',
      ),
    LIVE_QUERY,
  )
  return {
    lineages: data,
    error,
    waiting: wanted && data === undefined && error === undefined,
    retry: () => {
      void mutate()
    },
  }
}
