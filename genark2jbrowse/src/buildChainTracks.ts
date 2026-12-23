import { isAccession, normalizeAssemblyName } from 'hubtools'

import type { ChainTrack, Track } from 'hubtools'

// The target of `<source>To<Target>` or `<source>.<target>`, where the source is
// this hub under its asmId or its bare accession. Both names hold dots
// (GCF_000001735.4_TAIR10.1.Col-CEN_v1.2), so only the hub's own name says where
// the target starts. A file whose source is another assembly has none: the
// TAIR10 hub's Col-CEN_v1.2.GCF_000001735.4_TAIR10.1 runs from Col-CEN.
export function parseTargetAssembly(
  pifBaseName: string,
  { accession, asmId }: { accession: string; asmId: string },
) {
  for (const source of [asmId, accession]) {
    if (pifBaseName.startsWith(`${source}To`)) {
      return normalizeAssemblyName(pifBaseName.slice(source.length + 2))
    }
    if (pifBaseName.startsWith(`${source}.`)) {
      // only the To form capitalizes its target
      const target = pifBaseName.slice(source.length + 1)
      return isAccession(target) ? normalizeAssemblyName(target) : target
    }
  }
  return undefined
}

// The names the Hubs plugin looks a mate up by (its configUrls.ts). It answers
// any other with no url, so a track to one, TAIR10's Col-CEN_v1.2, never opens.
const LOOKED_UP = /^[\w.]+$/

export function buildChainTracks({
  sourceAccession,
  sourceAsmId,
  sourceCommonName,
  pifFiles,
  targetCommonName,
}: {
  sourceAccession: string
  sourceAsmId: string
  sourceCommonName: string
  pifFiles: string[]
  // '' when the target has no known display name
  targetCommonName: (target: string, isGenArk: boolean) => string
}) {
  const tracks: (ChainTrack & Track)[] = []
  for (const pifFile of pifFiles) {
    const target = parseTargetAssembly(pifFile.replace('.pif.gz', ''), {
      accession: sourceAccession,
      asmId: sourceAsmId,
    })
    if (target && LOOKED_UP.test(target)) {
      const targetCommon = targetCommonName(target, isAccession(target))
      tracks.push({
        type: 'SyntenyTrack',
        trackId: `${sourceAccession}_to_${target}_liftOver`,
        name: targetCommon
          ? `${sourceAccession} (${sourceCommonName}) to ${targetCommon} liftOver`
          : `${sourceAccession} to ${target} liftOver`,
        category: ['Pairwise alignments', 'liftOver'],
        assemblyNames: [sourceAccession, target],
        adapter: {
          type: 'PairwiseIndexedPAFAdapter',
          targetAssembly: sourceAccession,
          queryAssembly: target,
          pifGzLocation: { uri: `liftOver/${pifFile}` },
          index: {
            location: { uri: `liftOver/${pifFile}.csi` },
            indexType: 'CSI',
          },
        },
      })
    } else {
      console.warn(
        `${sourceAccession}: no track for ${pifFile}, ${target ? `no hub can supply ${target}` : 'not its chain'}`,
      )
    }
  }
  return tracks
}
