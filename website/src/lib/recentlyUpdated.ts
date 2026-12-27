import { genomeConfigPath, jbrowseUrl } from '../config/jbrowse.ts'
import { ncbiGenomeUrl, ucscGenArkUrl } from './externalLinks.ts'
import { utcDate } from './utcDate.ts'

import type { HostedGenomeRef } from '../config/jbrowse.ts'

// What the recently-updated table renders. The three outbound links follow from
// the accession and the UCSC db recentFor adds, so no row carries a URL.
export interface HubEntry {
  accession: string
  createdDate: string
  scientificName: string
  commonName: string
  source: string
  taxonId: number
  seqReleaseDate?: string
  assemblyStatus?: string
}

// The wire shape of the generated src/recentlyUpdated.json: a rendered row plus
// the key it is ordered by. generateRecentlyUpdated.ts is the only writer and
// emits exactly these fields, so a field added here has to be added there to
// exist at all.
export interface HubRecord extends HubEntry {
  createdTimestamp: number
}

// The rows each category's page shows, and so the most the generator writes
// per category
export const PER_CATEGORY = 500

export function formatDate(isoString: string): string {
  return utcDate.format(new Date(isoString))
}

// Ordered [href, label] pairs for the links cell.
export function linkEntries(hub: HostedGenomeRef): [string, string][] {
  return [
    [jbrowseUrl(genomeConfigPath(hub)), 'JBrowse'],
    [ucscGenArkUrl(hub.accession), 'UCSC'],
    [ncbiGenomeUrl(hub.accession), 'NCBI'],
  ]
}
