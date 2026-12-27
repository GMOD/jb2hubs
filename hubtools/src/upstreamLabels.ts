import type { RaStanza } from '@gmod/ucsc-hub'

// UCSC's hubs label every TOGA2 track of a mammal "using zebrafinch taeGut5 as
// reference", the bird one's label, on ~350 genomes that each have four of them
// (2026-12-27). Each track's name and file say what its reference is, as do its
// transcripts (ENSMUST, ENSBTAT) and contrib/TOGAv2/TOGAv2.html. The spelling is
// that of the labels UCSC has right: "TOGA2 crow annotations".
const TOGA2_REFERENCES: Record<string, [species: string, assembly: string]> = {
  HLTOGAannotvsHg38v2: ['human', 'hg38'],
  HLTOGAannotvsMm10v2: ['mouse', 'mm10'],
  HLTOGAannotvsHLbosTau10v2: ['cow', 'HLbosTau10'],
  HLTOGAannotvsHLeleMaxInd3Av2: ['elephant', 'HLeleMaxInd3A'],
}

/** A track's trackDb settings, with a label UCSC has wrong put right. */
export function withCorrectLabels(data: RaStanza['data']): RaStanza['data'] {
  const [species, assembly] = TOGA2_REFERENCES[data.track ?? ''] ?? []
  return species && data.shortLabel === 'TOGA2 zebrafinch annotations'
    ? {
        ...data,
        shortLabel: `TOGA2 ${species} annotations`,
        longLabel: `TOGA 2.0 annotations using ${species} ${assembly} as reference`,
      }
    : data
}
