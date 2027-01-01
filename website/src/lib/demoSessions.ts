// The JBrowse sessions /demos links to. Each figure there is a screenshot of its
// own link, so a change here needs the picture retaken.

import { specUrl } from '../components/jbrowseLinks.ts'
import { hostedUrl } from '../config/jbrowse.ts'

// One transcript a gene: TNNT3 alone stacks 40, which took the height from the
// inversion the figure is about. NCBI's own GFF on both rows, because hs1's
// RefSeq Curated is a bigBed and drew every transcript under the same setting
// (2027-01-01). `geneLike` leaves out the enhancers that file also holds.
const genes = (db: string) => ({
  trackId: `${db}-ncbiRefSeqGff`,
  transcripts: { mode: 'representative' },
  filter: [{ field: 'geneLike', equal: true }],
  height: 90,
})

export const hg38T2tSession = specUrl(hostedUrl('/ucsc/hg38/config.json'), [
  {
    type: 'LinearSyntenyView',
    views: [
      {
        assembly: 'hg38',
        loc: 'chr11:1,873,803-1,964,403',
        tracks: [genes('hg38')],
      },
      {
        assembly: 'hs1',
        loc: 'chr11:1,968,195-2,058,794',
        tracks: [genes('hs1')],
      },
    ],
    tracks: ['hg38_to_hs1_liftOver'],
    levelHeights: [190],
    encoding: { color: { field: 'strand' } },
    mark: { interpolate: 'bump' },
  },
])

export const tomatoSession = specUrl(
  hostedUrl('/demos/gene_rows/tomato/config.json'),
  [
    {
      type: 'LinearGenomeView',
      assembly: 'pimpinellifolium_LA2093',
      loc: 'chr3:60,581,000-60,763,655',
      trackLabels: 'hidden',
      tracks: ['fw32_rows'],
    },
  ],
)
