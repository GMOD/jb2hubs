import { mapAccessionsToUcsc, ucscAccessions } from '../utils/ucscMapping.ts'

import type { MappableAssembly, UcscGenomeEntry } from '../utils/ucscMapping.ts'

// db -> accession, off ucsc2jbrowse/ncbiRefSeqAccessions.tsv, whose `-` means
// the db takes no RefSeq annotation.
export function parseCuratedAccessions(tsv: string) {
  return new Map(
    tsv.split('\n').flatMap((line): [string, string][] => {
      const [db, accession] = line.split('\t')
      return db && !db.startsWith('#') && accession && accession !== '-'
        ? [[db, accession]]
        : []
    }),
  )
}

// Every accession that finds a UCSC db in search: what UCSC's own entry names,
// the curated table (hg19 and hs1 are in nothing else), and the GenArk hubs
// that are the same assembly, with the pair of each. Search only: a db whose
// match is ambiguous gets none, and nothing is launched by this map.
export function ucscSearchAccessions(
  genomes: Record<string, UcscGenomeEntry>,
  curated: Map<string, string>,
  assemblies: MappableAssembly[],
) {
  const accessions = new Map(
    Object.entries(genomes).map(([db, genome]) => [
      db,
      new Set([...ucscAccessions(genome), curated.get(db) ?? '']),
    ]),
  )
  const mapping = mapAccessionsToUcsc(genomes, assemblies)
  for (const { accession, pairedAccession } of assemblies) {
    const db = mapping.get(accession)
    if (db) {
      accessions
        .get(db)
        ?.add(accession)
        .add(pairedAccession ?? '')
    }
  }
  return new Map(
    [...accessions].map(([db, set]) => [db, [...set].filter(Boolean)]),
  )
}
