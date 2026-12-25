import fs from 'fs'
import path from 'path'

import { bareCommonName } from 'hubtools/commonName'

import { EVERYDAY_NAMES } from './src/lib/everydayNames.ts'
import { releaseYear } from './src/lib/releaseYear.ts'
import { encodeOtherAccessions, ncbiStatusOf } from './src/lib/searchIndex.ts'
import {
  parseCuratedAccessions,
  ucscSearchAccessions,
} from './src/lib/ucscSearchAccessions.ts'
import { isProcessedHubList, readUcscGenomes } from './src/utils/hubListings.ts'
import { readCheckedJson } from './src/utils/readJson.ts'
import { mapAccessionsToUcsc } from './src/utils/ucscMapping.ts'

import type { IndexEntry } from './src/lib/searchIndex.ts'

const allHubsPath = path.join(import.meta.dirname, 'processedHubJson/all.json')
const outputPath = path.join(import.meta.dirname, 'public/searchIndex.json')
const ucscAliasesPath = path.join(import.meta.dirname, 'src/ucscAliases.json')

const allHubs = readCheckedJson(allHubsPath, isProcessedHubList)
const ucscGenomes = readUcscGenomes()
const curatedPath = path.join(
  import.meta.dirname,
  '../ucsc2jbrowse/ncbiRefSeqAccessions.tsv',
)
const curatedAccessions = parseCuratedAccessions(
  fs.readFileSync(curatedPath, 'utf-8'),
)
if (curatedAccessions.size === 0) {
  throw new Error(`${curatedPath} names no accession; hg19 and hs1 need it`)
}
const searchAccessions = ucscSearchAccessions(
  ucscGenomes,
  curatedAccessions,
  allHubs,
)

// UCSC packs "<date> (<assembly>/<db>)" into `description`, e.g.
// "Dec. 2013 (GRCh38/hg38)". The assembly name is the last parenthetical up to
// its final slash, which also covers the dateless viral entries
// ("MPXV-… (MT903340.1/GCF_014621545.1)" -> MT903340.1).
function ucscSearchAssemblyName(description: string | null | undefined) {
  // The trailing [^(]* anchors this to the *last* parenthetical.
  const inner = /\(([^)]*)\)[^(]*$/.exec(description ?? '')?.[1] ?? ''
  const slash = inner.lastIndexOf('/')
  return slash > 0 ? inner.slice(0, slash) : inner
}

// UCSC's own `orderKey` ranks every db it serves in one global list, so it is
// only meaningful within a species. Densify it per organism into 1 = the db UCSC
// puts first (hs1 for human, mm39 for mouse), which is what the search needs as
// a last-resort tiebreak between same-year dbs. 0 means "unranked" (GenArk).
function buildUcscRanks() {
  const byOrganism = new Map<string, { db: string; orderKey: number }[]>()
  for (const [db, genome] of Object.entries(ucscGenomes)) {
    const organism = genome.organism
    const group = byOrganism.get(organism) ?? []
    group.push({ db, orderKey: genome.orderKey })
    byOrganism.set(organism, group)
  }
  const ranks = new Map<string, number>()
  for (const group of byOrganism.values()) {
    group.sort((a, b) => a.orderKey - b.orderKey)
    group.forEach(({ db }, i) => ranks.set(db, i + 1))
  }
  return ranks
}

const ucscRanks = buildUcscRanks()

const genarkCount = allHubs.filter(h => h.accession).length
const ucscCount = Object.keys(ucscGenomes).length
if (genarkCount === 0 || ucscCount === 0) {
  throw new Error(
    `${genarkCount} GenArk hubs in ${allHubsPath} and ${ucscCount} UCSC genomes in src/list.json; refusing to write a search index missing either`,
  )
}

const hostedTaxa = new Set([
  ...allHubs.map(h => h.taxonId),
  ...Object.values(ucscGenomes).map(g => g.taxId),
])
const unknownTaxa = Object.keys(EVERYDAY_NAMES).filter(
  id => !hostedTaxa.has(Number(id)),
)
if (unknownTaxa.length > 0) {
  throw new Error(
    `src/lib/everydayNames.ts names taxa we host nothing for: ${unknownTaxa.join(', ')}`,
  )
}

// The trailing fields of a GenArk row, left off from the last one it has: most
// of the 55K rows would otherwise carry four empty ones.
function laterFields(
  accessions: string,
  names: string[],
  ucscDb: string | undefined,
): [string[]?, string?, string[]?, string?] {
  return ucscDb
    ? [[], accessions, names, ucscDb]
    : names.length > 0
      ? [[], accessions, names]
      : accessions
        ? [[], accessions]
        : []
}

const ucscDbs = mapAccessionsToUcsc(ucscGenomes, allHubs)

// Array of arrays to avoid repeating key names 50K times; the fields are
// documented on IndexEntry (src/lib/searchIndex.ts).
const index: IndexEntry[] = allHubs
  .filter(h => h.accession)
  .map((h): IndexEntry => [
    h.accession,
    h.commonName,
    h.scientificName,
    h.ncbiAssemblyName ?? '',
    h.assemblyStatus ?? '',
    h.source,
    h.taxonId,
    ncbiStatusOf(h),
    // GenArk rows carry an ISO release date; commonName repeats the year in a
    // parenthetical ("aardvark (SDZICR_OR568_19922 2012 Broad)") for the few
    // that don't.
    releaseYear(h.seqReleaseDate) || releaseYear(h.commonName),
    0,
    '',
    ...laterFields(
      encodeOtherAccessions(
        h.accession,
        h.pairedAccession ? [h.pairedAccession] : [],
      ),
      EVERYDAY_NAMES[h.taxonId] ?? [],
      ucscDbs.get(h.accession),
    ),
  ])

// UCSC names 50 of its dbs by an abbreviated binomial ("D. melanogaster",
// "S. cerevisiae", "C. elegans"), so "fly", "yeast" and "worm" matched none of
// them. GenArk's rows for the same taxa carry NCBI's common names ("fly
// D.melanogaster", "baker's yeast", "roundworm"), and the db borrows all of
// them as match-only names, here and in the /ucsc table's filter
// (src/ucscAliases.json); /search and /ucsc still show UCSC's own. Only these
// rows borrow, because a db UCSC already calls "Human" would otherwise pick up
// every HPRC sample's population label ("Gambia, Gambia").
//
// Names are pooled per UCSC organism rather than per taxon, so every db of one
// organism borrows the same list: sacCer3 is taxon 559292 and sacCer1 and 2 are
// 4932, and with different names the older two outranked sacCer3 on name length.
function buildBorrowedNames() {
  const genarkNames = new Map<number, string[]>()
  for (const [, commonName, , , , , taxonId] of index) {
    const name = bareCommonName(commonName)
    if (name && taxonId) {
      genarkNames.set(taxonId, [...(genarkNames.get(taxonId) ?? []), name])
    }
  }
  const taxaByOrganism = new Map<string, Set<number>>()
  for (const { organism, taxId } of Object.values(ucscGenomes)) {
    if (organism && taxId && /^[A-Z]\. [a-z]/.test(organism)) {
      taxaByOrganism.set(
        organism,
        (taxaByOrganism.get(organism) ?? new Set()).add(taxId),
      )
    }
  }
  return new Map(
    [...taxaByOrganism].map(([organism, taxa]) => {
      const counts = new Map<string, number>()
      for (const name of [...taxa].flatMap(t => genarkNames.get(t) ?? [])) {
        if (name.toLowerCase() !== organism.toLowerCase()) {
          counts.set(name, (counts.get(name) ?? 0) + 1)
        }
      }
      const names = [...counts]
        .toSorted(([a, m], [b, n]) => n - m || a.localeCompare(b))
        .map(([name]) => name)
      return [organism, names]
    }),
  )
}

const borrowedNames = buildBorrowedNames()

// Add UCSC genomes (hg38, mm39, etc.)
for (const [id, genome] of Object.entries(ucscGenomes)) {
  const altAccession =
    /GC[AF]_\d+(?:\.\d+)?/.exec(genome.sourceName ?? '')?.[0] ?? ''
  index.push([
    id,
    genome.organism,
    genome.scientificName,
    ucscSearchAssemblyName(genome.description),
    '',
    'ucsc',
    genome.taxId,
    0,
    releaseYear(genome.description),
    ucscRanks.get(id) ?? 0,
    altAccession,
    borrowedNames.get(genome.organism) ?? [],
    (searchAccessions.get(id) ?? []).filter(a => a !== altAccession).join(' '),
    EVERYDAY_NAMES[genome.taxId] ?? [],
  ])
}

fs.mkdirSync(path.dirname(outputPath), { recursive: true })
fs.writeFileSync(outputPath, JSON.stringify(index))
fs.writeFileSync(
  ucscAliasesPath,
  JSON.stringify(
    Object.fromEntries(
      Object.entries(ucscGenomes).flatMap(([id, genome]) => {
        const names = [
          ...new Set([
            ...(borrowedNames.get(genome.organism) ?? []),
            ...(EVERYDAY_NAMES[genome.taxId] ?? []),
          ]),
        ]
        return names.length > 0 ? [[id, names]] : []
      }),
    ),
  ),
)

const sizeKB = (fs.statSync(outputPath).size / 1024).toFixed(0)
console.log(
  `Search index: ${index.length} entries (${allHubs.length} genark + ${Object.keys(ucscGenomes).length} ucsc), ${sizeKB} KB`,
)
