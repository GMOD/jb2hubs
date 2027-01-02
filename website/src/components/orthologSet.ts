// A gene's ortholog rows (coords + strand) from one NCBI Datasets call, and the
// lookups the gene, gene-order and protein pages share: a symbol to its GeneID
// or gene report (Datasets, then eutils esearch), and a species name to its
// taxon (eutils esearch and esummary).

import {
  checked,
  isAbsentOr,
  isArrayOf,
  isRecord,
  isShape,
  isString,
  isStringArray,
} from 'hubtools/guards'

import {
  datasetsGeneShape,
  isDatasetsGeneReports,
  placements,
  taxonIdOf,
} from './genePlacements.ts'
import {
  DATASETS,
  EUTILS,
  fetchOrthologReports,
  ncbiFetch,
  ncbiJson,
} from './ncbiFetch.ts'
import { knownTaxon } from './referenceSpecies.ts'

import type { DatasetsGene } from './genePlacements.ts'
import type { TaxonNode } from './multiSyntenyTaxonTree.ts'
import type { Guard } from 'hubtools/guards'

export interface OrthologRow {
  taxonId: number
  assembly: string // GCF accession
  symbol: string
  geneId: string
  refName: string // genomic_accession_version, e.g. NC_000017.11
  chromosome: string // human-friendly sequence name, e.g. 17
  start: number // 1-based
  end: number
  strand: 1 | -1
  // NCBI's gene report's names for the species, for a taxon its tree lacks
  scientificName?: string
  commonName?: string
}

// One row per placement of each ortholog gene, so a species annotated on two
// assemblies yields two rows for the same gene; oneAssemblyPerSpecies picks
// between them once every anchor's rows are in.
export function buildRows(
  reports: { gene?: DatasetsGene | null }[],
): OrthologRow[] {
  const rows: OrthologRow[] = []
  for (const { gene } of reports) {
    const taxonId = taxonIdOf(gene)
    if (gene?.gene_id && Number.isFinite(taxonId)) {
      for (const p of placements(gene)) {
        rows.push({
          taxonId,
          assembly: p.assembly,
          symbol: gene.symbol ?? gene.gene_id,
          geneId: gene.gene_id,
          refName: p.refName,
          chromosome: p.sequenceName ?? p.refName,
          start: p.start,
          end: p.end,
          strand: p.strand,
          scientificName: gene.taxname ?? undefined,
          commonName: gene.common_name ?? undefined,
        })
      }
    }
  }
  return rows
}

// Keep one assembly per species across every anchor, so a row's coordinates
// all come from the same genome. Taking the first placement per gene
// independently per anchor let a species annotated on two assemblies mix them
// in one row (1 of 873 BRCA1 rows, measured 2026-09-01), and a JBrowse launch
// built from such a row navigates one assembly with another's coordinates.
//
// The assembly is the one carrying the species' query ortholog (its first
// placement, which is also what the reference locus is read from); a species
// without the query ortholog keeps the assembly most of its anchors are placed
// on. The assembler has no hosted-assembly index to consult, so "the one we
// host" is not an option here. Within the chosen assembly, one placement per
// anchor: a second location is an alt locus or patch, not a second gene.
export function oneAssemblyPerSpecies(
  rowsByAnchor: Map<string, OrthologRow[]>,
  queryAnchorId: string,
) {
  const chosen = new Map<number, string>()
  for (const r of rowsByAnchor.get(queryAnchorId) ?? []) {
    if (!chosen.has(r.taxonId)) {
      chosen.set(r.taxonId, r.assembly)
    }
  }
  const votes = new Map<number, Map<string, number>>()
  for (const rows of rowsByAnchor.values()) {
    for (const r of rows) {
      if (!chosen.has(r.taxonId)) {
        const tally = votes.get(r.taxonId) ?? new Map<string, number>()
        tally.set(r.assembly, (tally.get(r.assembly) ?? 0) + 1)
        votes.set(r.taxonId, tally)
      }
    }
  }
  for (const [taxonId, tally] of votes) {
    let best: [string, number] | undefined
    for (const entry of tally) {
      best = best && best[1] >= entry[1] ? best : entry
    }
    if (best) {
      chosen.set(taxonId, best[0])
    }
  }
  return new Map(
    [...rowsByAnchor].map(([anchorId, rows]): [string, OrthologRow[]] => {
      const seen = new Set<number>()
      return [
        anchorId,
        rows.filter(r => {
          const keep =
            chosen.get(r.taxonId) === r.assembly && !seen.has(r.taxonId)
          if (keep) {
            seen.add(r.taxonId)
          }
          return keep
        }),
      ]
    }),
  )
}

// taxonId -> display names, harvested from every node of the induced tree.
export function collectNames(tree: TaxonNode | undefined) {
  const names = new Map<
    number,
    { scientificName: string; commonName?: string }
  >()
  function walk(node: TaxonNode) {
    names.set(node.taxonId, {
      scientificName: node.name,
      commonName: node.commonName,
    })
    node.children.forEach(walk)
  }
  if (tree) {
    walk(tree)
  }
  return names
}

interface SymbolCandidate {
  gene_id?: string | null
  symbol?: string | null
  synonyms?: string[] | null
  type?: string | null
  taxname?: string | null
}

// The rest of a Datasets gene report, which is what the gene page's header
// reads: the symbol lookup returns it whole, so naming the gene costs no
// request past the one that found it.
export interface GeneReport extends DatasetsGene, SymbolCandidate {
  map_locations?:
    | { map_type?: string | null; map_value?: string | null }[]
    | null
  ensembl_gene_ids?: string[] | null
  swiss_prot_accessions?: string[] | null
}

const isGeneReport: Guard<GeneReport> = isShape({
  ...datasetsGeneShape,
  synonyms: isAbsentOr(isStringArray),
  type: isAbsentOr(isString),
  map_locations: isAbsentOr(
    isArrayOf(
      isShape({
        map_type: isAbsentOr(isString),
        map_value: isAbsentOr(isString),
      }),
    ),
  ),
  ensembl_gene_ids: isAbsentOr(isStringArray),
  swiss_prot_accessions: isAbsentOr(isStringArray),
})

export const isGeneReports = isShape({
  reports: isAbsentOr(isArrayOf(isShape({ gene: isAbsentOr(isGeneReport) }))),
})

export const isEsearch = isShape({
  esearchresult: isAbsentOr(isShape({ idlist: isAbsentOr(isStringArray) })),
})

export const isTaxonSummary = isShape({
  scientificname: isAbsentOr(isString),
  commonname: isAbsentOr(isString),
  rank: isAbsentOr(isString),
})

// Resolve a gene symbol to an NCBI GeneID in the reference taxon (a numeric query
// is already a GeneID).
//
// Both NCBI symbol lookups match aliases as well as symbols, and neither ranks
// the exact match first: `TTN` in human returns 7276 (TTR, transthyretin) ahead
// of 7273 (TTN, titin), on the Datasets symbol endpoint and on an esearch
// `[Gene Name]` alike. So the candidates are ranked here: a gene's own symbol,
// in any case, before another gene's alias. Mouse `FAS` comes back as [Fas,
// Fasn], where `FAS` is an alias of Fasn, fatty acid synthase, and a human
// symbol typed for mouse is always in the wrong case (measured 2026-12-24).
//
// Drosophila is the exception, because its symbols differ by case alone: `Dl` comes
// back as [42313 Delta, 35047 dl], where `Dl` is Delta's synonym and `dl` is
// dorsal's own symbol, so there a case-exact alias goes before a case-blind
// symbol (measured 2026-09-24).
//
// Among aliases a pseudogene goes last: human `p16` is a case-exact alias of
// H3P10, a histone pseudogene, and only `P16` is one of CDKN2A. Falling back to
// the first hit is what keeps an alias working: `p53` returns TP53 and matches
// nothing exactly, which is the right answer.
function isDrosophila(candidate: SymbolCandidate) {
  return !!candidate.taxname?.startsWith('Drosophila ')
}

function isPseudogene(candidate: SymbolCandidate) {
  return !!candidate.type?.startsWith('PSEUDO')
}

export function pickBySymbol(query: string, candidates: SymbolCandidate[]) {
  const typed = query.trim()
  const lower = typed.toLowerCase()
  const byAnyCase = candidates.find(c => c.symbol?.toLowerCase() === lower)
  const genes = candidates.filter(c => !isPseudogene(c))
  const aliased = genes.length > 0 ? genes : candidates
  const byAlias = aliased.find(c => c.synonyms?.includes(typed))
  const picked =
    candidates.find(c => c.symbol === typed) ??
    (candidates.some(isDrosophila)
      ? (byAlias ?? byAnyCase)
      : (byAnyCase ?? byAlias)) ??
    aliased[0]
  return picked?.gene_id ?? undefined
}

// Datasets answers a symbol it does not know with `{}`, and one it cannot route
// (`a/b`) with a 404; both mean "no candidates". Any other failure throws.
// Reading a 5xx as "no candidates" sent the query on to esearch's single best
// guess, which is exactly the TTN→TTR answer pickBySymbol exists to prevent,
// and the assembler Lambda then cached that wrong gene under the right name.
async function symbolCandidates(
  symbol: string,
  refTaxonId: number,
  signal?: AbortSignal,
) {
  const res = await ncbiFetch(
    `${DATASETS}/gene/symbol/${encodeURIComponent(symbol)}/taxon/${refTaxonId}`,
    { signal },
  )
  if (res.status === 400 || res.status === 404) {
    return []
  }
  if (!res.ok) {
    throw new Error(`NCBI request failed (${res.status})`)
  }
  const json = checked(await res.json(), isGeneReports, res.url)
  return (json.reports ?? [])
    .map(r => r.gene)
    .filter((g): g is GeneReport => !!g)
}

// Datasets knows symbols and aliases; esearch also reaches descriptions, so it
// stays as the wider net for a query Datasets has no candidate for.
async function searchGeneId(
  query: string,
  refTaxonId: number,
  signal?: AbortSignal,
) {
  const term = `${encodeURIComponent(query)}[Gene+Name]+AND+${refTaxonId}[taxid]`
  const url = `${EUTILS}/esearch.fcgi?db=gene&term=${term}&retmode=json&retmax=1`
  const json = checked(await ncbiJson(url, { signal }), isEsearch, url)
  return json.esearchresult?.idlist?.[0]
}

// One GeneID's report. Datasets follows a replaced record to its replacement
// (102724788 answers as 5625, PRODH), and answers an id it does not know with
// `{}`, which is undefined here.
async function geneReport(geneId: string, signal?: AbortSignal) {
  const url = `${DATASETS}/gene/id/${geneId}`
  const json = checked(await ncbiJson(url, { signal }), isGeneReports, url)
  return json.reports?.[0]?.gene ?? undefined
}

// A RefSeq transcript or protein, or an Ensembl gene, names its gene in
// whichever species has it, so the reference taxon is not asked about.
async function geneByStableId(query: string, signal?: AbortSignal) {
  if (/^[NX][MRP]_\d+(\.\d+)?$/i.test(query)) {
    const url = `${DATASETS}/gene/accession/${query.toUpperCase()}`
    const json = checked(await ncbiJson(url, { signal }), isGeneReports, url)
    return json.reports?.[0]?.gene ?? undefined
  }
  const [, ensembl] = /^(ENS[A-Z]*G\d+)(?:\.\d+)?$/i.exec(query) ?? []
  if (ensembl) {
    const url = `${EUTILS}/esearch.fcgi?db=gene&term=${ensembl.toUpperCase()}&retmode=json&retmax=1`
    const json = checked(await ncbiJson(url, { signal }), isEsearch, url)
    const id = json.esearchresult?.idlist?.[0]
    return id ? geneReport(id, signal) : undefined
  }
  return undefined
}

export async function resolveGeneId(query: string, refTaxonId: number) {
  const trimmed = query.trim()
  if (/^\d+$/.test(trimmed)) {
    return trimmed
  }
  const candidates = await symbolCandidates(trimmed, refTaxonId)
  return candidates.length > 0
    ? pickBySymbol(trimmed, candidates)
    : searchGeneId(trimmed, refTaxonId)
}

// The other genes a name could have meant: those sharing the alias the picked
// gene was matched by. Human `p38` is an alias of seven genes, so no ranking of
// them is right for every reader. A gene's own symbol is not ambiguous.
export function genesSharingAlias(
  query: string,
  picked: SymbolCandidate,
  candidates: SymbolCandidate[],
) {
  const lower = query.trim().toLowerCase()
  return picked.symbol?.toLowerCase() === lower
    ? []
    : candidates.flatMap(c =>
        c.symbol &&
        c.gene_id !== picked.gene_id &&
        !isPseudogene(c) &&
        c.synonyms?.some(s => s.toLowerCase() === lower)
          ? [c.symbol]
          : [],
      )
}

// The gene resolveGeneId settles on, as its whole report: the picked symbol
// candidate needs no further request, and a GeneID or an esearch hit needs one.
export async function resolveGeneReport(
  query: string,
  refTaxonId: number,
  signal?: AbortSignal,
) {
  const trimmed = query.trim()
  if (/^\d+$/.test(trimmed)) {
    return { gene: await geneReport(trimmed, signal), sharingAlias: [] }
  }
  const byId = await geneByStableId(trimmed, signal)
  if (byId) {
    return { gene: byId, sharingAlias: [] }
  }
  const candidates = await symbolCandidates(trimmed, refTaxonId, signal)
  if (candidates.length > 0) {
    const id = pickBySymbol(trimmed, candidates)
    const gene = candidates.find(c => c.gene_id === id)
    return {
      gene,
      sharingAlias: gene ? genesSharingAlias(trimmed, gene, candidates) : [],
    }
  }
  const id = await searchGeneId(trimmed, refTaxonId, signal)
  return {
    gene: id ? await geneReport(id, signal) : undefined,
    sharingAlias: [],
  }
}

interface TaxonCandidate {
  uid: string
  scientificname?: string | null
  commonname?: string | null
  rank?: string | null
}

const SPECIES_RANKS = new Set(['species', 'subspecies', 'strain'])

// NCBI's taxonomy search does not rank an exact name first: "platypus" is the
// beetle genus Platypus (122836) ahead of Ornithorhynchus anatinus (9258),
// whose common name it is (measured 2026-09-24). So a candidate named exactly
// what was typed wins, a species over any other rank, and the search's own
// first hit stands only when nothing matches.
export function pickTaxon(query: string, candidates: TaxonCandidate[]) {
  const q = query.trim().toLowerCase()
  const named = candidates.filter(
    c =>
      c.scientificname?.toLowerCase() === q ||
      c.commonname?.toLowerCase() === q,
  )
  const species = named.find(c => SPECIES_RANKS.has(c.rank ?? ''))
  return (species ?? named[0] ?? candidates[0])?.uid
}

// Resolve a free-text reference — a taxon id, a suggested species by any of its
// names, or any other scientific or common name — to an NCBI taxon id, so the
// reference organism is not limited to a fixed list. knownTaxon answers without
// a request; anything else goes through NCBI's taxonomy search, and through
// pickTaxon when that finds more than one.
export async function resolveRefTaxon(input: string): Promise<number> {
  const known = knownTaxon(input)
  if (known !== undefined) {
    return known
  }
  const q = input.trim()
  const url = `${EUTILS}/esearch.fcgi?db=taxonomy&term=${encodeURIComponent(q)}&retmode=json&retmax=20`
  const search = checked(await ncbiJson(url), isEsearch, url)
  const ids = search.esearchresult?.idlist ?? []
  const id = ids.length > 1 ? pickTaxon(q, await taxonSummaries(ids)) : ids[0]
  if (!id) {
    throw new Error(`no NCBI taxon found for "${input}"`)
  }
  return Number(id)
}

async function taxonSummaries(ids: string[]) {
  const url = `${EUTILS}/esummary.fcgi?db=taxonomy&id=${ids.join(',')}&retmode=json`
  const json = checked(
    await ncbiJson(url),
    isShape({ result: isAbsentOr(isRecord) }),
    url,
  )
  return ids.map(uid => {
    const summary = json.result?.[uid]
    return {
      uid,
      ...(summary === undefined || summary === null
        ? undefined
        : checked(summary, isTaxonSummary, url)),
    }
  })
}

// One ortholog gene per species, with coordinates + strand, in a single Datasets
// call. No tree (callers fetch one shared tree over the union of species).
export async function fetchOrthologRows(
  geneId: string,
): Promise<OrthologRow[]> {
  const json = checked(
    await fetchOrthologReports(geneId),
    isDatasetsGeneReports,
    `the orthologs of ${geneId}`,
  )
  return buildRows(json.reports ?? [])
}
