// Gene-symbol type-ahead. mygene.info indexes every species by NCBI taxon id and
// answers a prefix query in one call, which is why the suggestions come from
// there rather than from E-utils: NCBI's own search would cost a throttled
// request per keystroke out of the same ~3/s budget the gene resolution needs.
//
// It is suggestions only. Nothing downstream trusts these strings — the gene is
// still resolved through NCBI Datasets, which is what decides whether it exists.
//
// A hit carries the NCBI GeneID where mygene knows one, because the synteny
// picker needs an id to resolve the ortholog in the second taxon. The picker
// used to run its own E-utils typeahead for that (esearch + esummary, two
// throttled calls per query); mygene answers the same question in one call that
// costs NCBI's budget nothing.

import {
  checked,
  isAbsentOr,
  isArrayOf,
  isEither,
  isNumber,
  isShape,
  isString,
} from 'hubtools/guards'

import { HttpError, isTimeout, withDeadline } from '../lib/fetchJson.ts'
import { hostedPlacements, taxonIdOf } from './genePlacements.ts'
import { fetchOrthologReports } from './ncbiFetch.ts'
import { SYNTENY_FLANK_BP, flankLoc, isSameGenome } from './orthologLaunches.ts'
import { isNcbiOrthologResponse } from './orthologResults.ts'

import type { AssemblyStore } from './orthologDb.ts'
import type { NcbiOrthologReport } from './orthologResults.ts'
import type { Guard } from 'hubtools/guards'

const MYGENE = 'https://mygene.info/v3'

interface GeneHit {
  symbol: string
  // absent for a record mygene holds from Ensembl only — see searchGenes
  geneId?: string
}

// A picked gene as one string, "<NCBI GeneID>:<symbol>" — the id is what an
// ortholog lookup needs and the symbol is what the reader sees, so a link can
// carry both and re-resolve the ortholog on load without a search. GeneIDs are
// numeric, so the first colon is the divider whatever the symbol holds.
export function encodeGeneRef(geneId: string, symbol: string) {
  return `${geneId}:${symbol}`
}

export function parseGeneRef(ref: string) {
  const match = /^(\d+):(.+)$/.exec(ref)
  return match ? { geneId: match[1]!, symbol: match[2]! } : undefined
}

interface MyGeneHit {
  symbol?: string | null
  entrezgene?: string | number | null
}

interface MyGeneQuery {
  hits?: MyGeneHit[] | null
}

export const isMyGeneQuery: Guard<MyGeneQuery> = isShape({
  hits: isAbsentOr(
    isArrayOf(
      isShape({
        symbol: isAbsentOr(isString),
        entrezgene: isAbsentOr(isEither(isString, isNumber)),
      }),
    ),
  ),
})

// mygene's prefix search does not rank the obvious answer first: `symbol:TP5*`
// in human returns TP53TG3C, TP53TG1, TP53RK… and buries TP53. So rank here —
// an exact hit, in the typed case first (fly Dl is Delta, dl is dorsal), then
// shortest (the base symbol, before any suffix), then alphabetically to keep the
// order stable between identical-length siblings.
export function rankSymbols(symbols: string[], query: string): string[] {
  const typed = query.trim()
  const lower = typed.toLowerCase()
  const exactness = (s: string) =>
    Number(s === typed) + Number(s.toLowerCase() === lower)
  return [...new Set(symbols)].toSorted((a, b) => {
    const exact = exactness(b) - exactness(a)
    return exact || a.length - b.length || a.localeCompare(b)
  })
}

// One hit per symbol, keeping whichever carries an NCBI GeneID. mygene returns a
// record per source, so a symbol Ensembl and NCBI both know comes back twice —
// human `symbol:BRCA*` yields BRCA1P1 as both `ENSG00000267595` (no
// `entrezgene`) and `394269` (with one). Taking the first would show the symbol
// twice and half the time hand the synteny picker no id to resolve with.
// A symbol with `@` is NCBI's record of a gene cluster, HOXA@ for the HOXA
// genes, which has no position of its own: picked, a launch searched hg38 for
// the text "HOXA@".
export function dedupeHits(hits: MyGeneHit[]): GeneHit[] {
  const bySymbol = new Map<string, GeneHit>()
  for (const h of hits) {
    if (
      h.symbol &&
      !h.symbol.includes('@') &&
      !bySymbol.get(h.symbol)?.geneId
    ) {
      bySymbol.set(h.symbol, {
        symbol: h.symbol,
        geneId:
          h.entrezgene === undefined || h.entrezgene === null
            ? undefined
            : String(h.entrezgene),
      })
    }
  }
  return [...bySymbol.values()]
}

// mygene parses the query as Lucene, so what a symbol may hold (E(spl), HLA-A)
// is escaped, and a whole symbol is quoted, since AND, OR and NOT are operators
// bare. A typed * or ? stays the wildcard it is.
function wholeSymbol(symbol: string) {
  return `symbol:"${symbol.replaceAll(/["\\]/g, String.raw`\$&`)}"`
}

function symbolPrefix(prefix: string) {
  return `symbol:${prefix.replaceAll(/[\s+\-=&|<>!(){}[\]^"~:\\/]/g, String.raw`\$&`)}*`
}

// Symbols starting with the typed prefix, in the species. The whole symbol is
// asked for too: a prefix scores every gene alike, and human AR and MET are not
// among the first 20 of theirs. Rejects when mygene
// cannot be reached or answers with an error, so a caller can tell an outage
// from "no gene starts with that" — the two read identically as an empty list.
export async function queryGenes(
  query: string,
  taxId: number,
  limit = 10,
): Promise<GeneHit[]> {
  const typed = query.trim()
  const hits = await symbolHits(
    typed
      ? `${wholeSymbol(typed)} OR ${symbolPrefix(typed)}`
      : symbolPrefix(typed),
    taxId,
    limit * 2,
  )
  const bySymbol = new Map(hits.map(h => [h.symbol, h]))
  return rankSymbols([...bySymbol.keys()], query)
    .map(s => bySymbol.get(s)!)
    .slice(0, limit)
}

// The records matching a Lucene query on the symbol
async function symbolHits(q: string, taxId: number, size: number) {
  const url = `${MYGENE}/query?q=${encodeURIComponent(q)}&species=${taxId}&fields=symbol,entrezgene&size=${size}`
  const res = await fetch(url, { signal: withDeadline() })
  if (!res.ok) {
    throw new HttpError(
      `mygene.info answered ${res.status} for ${q}`,
      res.status,
    )
  }
  const json = checked(await res.json(), isMyGeneQuery, url)
  return dedupeHits(json.hits ?? [])
}

// queryGenes, best-effort: an unreachable or erroring service means no
// suggestions — someone can always type the whole symbol. Any other error is a
// bug and rethrows.
export async function searchGenes(query: string, taxId: number, limit = 10) {
  return queryGenes(query, taxId, limit).catch((e: unknown): GeneHit[] => {
    if (
      e instanceof HttpError ||
      e instanceof TypeError ||
      e instanceof SyntaxError ||
      isTimeout(e)
    ) {
      return []
    }
    throw e
  })
}

// One suggester per taxon for a GeneCombobox, so a box's suggestions keep
// their identity across renders.
const taxonSuggesters = new Map<number, (query: string) => Promise<string[]>>()

export function taxonSymbols(taxId: number) {
  const suggest =
    taxonSuggesters.get(taxId) ??
    (async (query: string) =>
      (await searchGenes(query, taxId)).map(hit => hit.symbol))
  taxonSuggesters.set(taxId, suggest)
  return suggest
}

export type NcbiGene = NcbiOrthologReport['gene']

// A synteny pair's gene in its own taxon and its ortholog in the partner's,
// each with the id, symbol and placements NCBI reports. In one taxon the gene
// is its own ortholog. The gene is of either taxon, since a swap leaves it on
// the second row, and the ortholog is the report in the other one. A gene of
// neither taxon, which a link can name, is no gene of the pair: taking the
// first other report as its ortholog paired human TP53 with mouse or rat by
// the order NCBI listed them.
interface GenePair {
  gene?: NcbiGene
  ortholog?: NcbiGene
}

export function pairGenes(
  reports: NcbiOrthologReport[],
  geneId: string,
  taxon1: number,
  taxon2: number,
): GenePair {
  const genes = reports.map(r => r.gene)
  const gene = genes.find(
    g => g.gene_id === geneId && [taxon1, taxon2].includes(taxonIdOf(g)),
  )
  const partner = gene && taxonIdOf(gene) === taxon1 ? taxon2 : taxon1
  return {
    gene,
    ortholog:
      gene && taxon1 !== taxon2
        ? genes.find(g => taxonIdOf(g) === partner)
        : gene,
  }
}

// One request for both halves of a synteny pair: the taxon filter unions, and
// the gene's own taxon returns the gene itself. Rejects on a failed request,
// since "NCBI answered and there is no ortholog" and "NCBI did not answer" are
// different facts: the synteny picker shows the first as no ortholog and the
// second as an error to retry.
export async function resolveGenePair(
  geneId: string,
  taxon1: number,
  taxon2: number,
): Promise<GenePair> {
  return pairGenes(
    await orthologsIn(geneId, [taxon1, taxon2]),
    geneId,
    taxon1,
    taxon2,
  )
}

async function orthologsIn(geneId: string, taxa: number[]) {
  const json = checked(
    await fetchOrthologReports(geneId, [...new Set(taxa)]),
    isNcbiOrthologResponse,
    `the orthologs of ${geneId}`,
  )
  return json.reports ?? []
}

// The gene and its orthologs in the given taxa.
export async function resolveGenesIn(geneId: string, taxa: number[]) {
  return (await orthologsIn(geneId, taxa)).map(r => r.gene)
}

// The gene a link names by symbol alone, `gene=TP53`, which a person or an
// agent can write without NCBI's id. Asked for whole: a prefix search holds too
// many genes to reach AR or T.
export async function geneBySymbol(symbol: string, taxonId: number) {
  const hits = await symbolHits(wholeSymbol(symbol), taxonId, 10)
  const hit =
    hits.find(h => h.symbol === symbol) ??
    hits.find(h => h.symbol.toLowerCase() === symbol.toLowerCase())
  return hit?.geneId ? { geneId: hit.geneId, symbol: hit.symbol } : undefined
}

export interface GeneWindow {
  loc: string
  strand: 1 | -1
}

// The gene's neighborhood on a synteny panel's assembly, by the gene page's
// rule: only a placement on exactly the version the panel opens counts, since
// NCBI's refName is unknown to, or elsewhere on, any other version (see
// agent-docs/reference/SYNTENY_PAIR_NAMES.md). Undefined when NCBI placed the
// gene on no such assembly, as for every pre-RefSeq UCSC build.
export function geneWindow(
  gene: NcbiGene,
  panel: string,
  store: AssemblyStore,
  flankBp = SYNTENY_FLANK_BP,
): GeneWindow | undefined {
  const p = hostedPlacements(gene, store).find(
    ({ hosted }) => hosted.exact && isSameGenome(panel, hosted),
  )
  return p
    ? { loc: flankLoc(p.refName, p.start, p.end, flankBp), strand: p.strand }
    : undefined
}
