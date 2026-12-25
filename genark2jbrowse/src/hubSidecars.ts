import { isRecord, isString, mirrorAssemblySidecars } from 'hubtools'

import type { AssemblySidecarTarget, JBrowseConfig } from 'hubtools'

// A hub with a chain to a UCSC database, in its own hub.txt, is a genome a
// UCSC browser launches a synteny view against. That view needs the hub's
// chrom.sizes and chromAlias and not its 2bit, so these hubs carry both beside
// config.json and the launch works while hgdownload does not. The other 99% of
// hubs read theirs from UCSC's bucket (ADR 0003).
const UCSC_CHAIN = /^liftOver\.(?!GC[AF]_\d+\.\d+\s)\S+\s/m

export function hasUcscChain(hubFileText: string) {
  return UCSC_CHAIN.test(hubFileText)
}

function isSidecarTarget(value: unknown): value is AssemblySidecarTarget {
  return isRecord(value) && isString(value.name)
}

/**
 * Points a hub's config at its mirrored sidecars, in place. Without `fetch` it
 * only names files already on disk, so a rebuild from local files and an
 * --out-root comparison ask hgdownload nothing.
 */
export async function mirrorHubSidecars({
  config,
  hubFileText,
  hubDir,
  fetch,
  download,
}: {
  config: JBrowseConfig
  hubFileText: string
  hubDir: string
  fetch: boolean
  download?: (url: string, dest: string) => Promise<void>
}) {
  const assembly = config.assemblies?.[0]
  return hasUcscChain(hubFileText) && isSidecarTarget(assembly)
    ? mirrorAssemblySidecars({
        assembly,
        dir: hubDir,
        reuseOnly: !fetch,
        force: !!process.env.FETCH_UPDATES,
        ...(download ? { download } : {}),
      })
    : undefined
}
