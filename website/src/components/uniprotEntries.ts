// The UniProt entry a gene's structure and map come from: the entries that name
// the gene, and which of them describes the isoform a session launches.

import {
  type Guarded,
  checked,
  isAbsentOr,
  isArrayOf,
  isNumber,
  isShape,
  isString,
} from 'hubtools/guards'
import { searchUniProtEntries } from 'p2s_mapper'

import { bareAccession } from '../lib/accession.ts'
import {
  HttpError,
  fetchServiceJson,
  fetchText,
  isGone,
  withDeadline,
} from '../lib/fetchJson.ts'

import type { Isoform } from './geneStructure.ts'

export const UNIPROT = 'https://rest.uniprot.org/uniprotkb'

// UniProt answers 400 for an accession it does not recognise, and 404 or 410
// for one it no longer serves; any other failure rejects, for the page to
// retry.
function noSuchEntry(e: unknown) {
  return isGone(e) || (e instanceof HttpError && e.status === 400)
}

export async function fetchUniProtSequence(
  accession: string,
  signal?: AbortSignal,
) {
  const fasta = await fetchText(`${UNIPROT}/${accession}.fasta`, signal).catch(
    (e: unknown) => {
      if (!noSuchEntry(e)) {
        throw e
      }
      return ''
    },
  )
  return fasta.split('\n').slice(1).join('') || undefined
}

// A UniProt entry that cross-references the gene, and the RefSeq proteins it
// says it describes. `canonical` marks a protein UniProt maps to the entry's
// displayed isoform (an `isoformId` ending -1), or to the entry as a whole when
// it names no isoform; `named` marks one it maps to an isoform at all.
interface RefSeqXref {
  protein: string
  canonical: boolean
  named: boolean
}

interface UniProtCandidate {
  accession: string
  reviewed: boolean
  referenceProteome: boolean
  // residues of its displayed isoform
  length: number
  refseq: RefSeqXref[]
}

const isUniProtSearch = isShape({
  results: isAbsentOr(
    isArrayOf(
      isShape({
        primaryAccession: isAbsentOr(isString),
        entryType: isAbsentOr(isString),
        sequence: isAbsentOr(isShape({ length: isAbsentOr(isNumber) })),
        keywords: isAbsentOr(isArrayOf(isShape({ id: isAbsentOr(isString) }))),
        uniProtKBCrossReferences: isAbsentOr(
          isArrayOf(
            isShape({
              database: isAbsentOr(isString),
              id: isAbsentOr(isString),
              isoformId: isAbsentOr(isString),
            }),
          ),
        ),
      }),
    ),
  ),
})

type UniProtSearch = Guarded<typeof isUniProtSearch>

// An accession merged into another entry answers as an `Inactive` stub.
export function parseUniProtCandidates(json: UniProtSearch) {
  return (json.results ?? []).flatMap((r): UniProtCandidate[] =>
    r.primaryAccession && r.entryType !== 'Inactive'
      ? [
          {
            accession: r.primaryAccession,
            reviewed: !!r.entryType?.includes('Swiss-Prot'),
            referenceProteome: !!r.keywords?.some(k => k.id === 'KW-1185'),
            length: r.sequence?.length ?? 0,
            refseq: (r.uniProtKBCrossReferences ?? []).flatMap(x =>
              x.database === 'RefSeq' && x.id
                ? [
                    {
                      protein: x.id,
                      canonical: !x.isoformId || x.isoformId.endsWith('-1'),
                      named: !!x.isoformId,
                    },
                  ]
                : [],
            ),
          },
        ]
      : [],
  )
}

async function searchUniProt(query: string, signal?: AbortSignal) {
  const url = `${UNIPROT}/search?query=${encodeURIComponent(query)}&fields=accession,reviewed,keyword,length,xref_refseq&format=json&size=25`
  return parseUniProtCandidates(
    checked(
      await fetchServiceJson(
        url,
        'UniProt',
        'its entries for the gene',
        signal,
      ),
      isUniProtSearch,
      url,
    ),
  )
}

// Every entry naming the GeneID or named by NCBI's gene record, since either can
// miss one the other has (DDIT3's P0DPQ6 names no GeneID); where none does, the reviewed entry for the
// symbol in the taxon or below. UniProt cross-references fission yeast to
// PomBase, not NCBI (cdc25, cdc13), and a TrEMBL entry found by name alone
// could be another gene's. The symbol is quoted because UniProt answers 400 to
// a bare one holding `:`.
export async function fetchUniProtCandidates(
  gene: { geneId: string; symbol: string; swissProt: string[] },
  taxId: number,
  signal?: AbortSignal,
) {
  const byGeneId = await searchUniProt(
    [
      `xref:geneid-${gene.geneId}`,
      ...gene.swissProt.map(accession => `accession:${accession}`),
    ].join(' OR '),
    signal,
  )
  return byGeneId.length > 0
    ? byGeneId
    : searchUniProt(
        `gene_exact:"${gene.symbol.replaceAll('"', '\\"')}" AND taxonomy_id:${taxId} AND reviewed:true`,
        signal,
      )
}

// The entry the gene's structure and map come from: reviewed first, then one
// describing a curated RefSeq protein, then a reference-proteome entry, then
// one describing any RefSeq protein.
export function pickUniProt(candidates: UniProtCandidate[]) {
  const rank = (c: UniProtCandidate) =>
    c.reviewed
      ? 0
      : c.refseq.some(r => r.protein.startsWith('NP_'))
        ? 1
        : c.referenceProteome
          ? 2
          : c.refseq.length > 0
            ? 3
            : 4
  return candidates.toSorted((a, b) => rank(a) - rank(b))[0]
}

// The one entry that decides both the lead isoform and the structure. A gene
// can have several reviewed entries, one per unrelated product: PRNP's are the
// prion protein and AltPrP, 73 residues from another frame. So the entry has to
// describe the protein of the flagged transcript, and one that says which of
// its isoforms that is goes first: GNAS's NESP55 also lists the Gs protein, but
// names no isoform for it. With no flag, or no entry describing the flagged
// protein, one describing any of the gene's proteins, the longest first.
// `isoforms` is orderIsoforms' order.
export function pickEntry(
  candidates: UniProtCandidate[],
  isoforms: Pick<Isoform, 'protein' | 'tag'>[],
) {
  const own = new Set(isoforms.map(i => bareAccession(i.protein)))
  const lead = isoforms[0]?.tag ? bareAccession(isoforms[0].protein) : undefined
  const rank = (c: UniProtCandidate) => {
    const leads = c.refseq.filter(r => bareAccession(r.protein) === lead)
    return leads.some(r => r.named)
      ? 0
      : leads.length > 0
        ? 1
        : c.refseq.some(r => own.has(bareAccession(r.protein)))
          ? 2
          : 3
  }
  const reviewed = candidates.filter(c => c.reviewed)
  return reviewed.length > 0
    ? reviewed.toSorted((a, b) => rank(a) - rank(b) || b.length - a.length)[0]
    : pickUniProt(candidates)
}

// Where NCBI flags no representative transcript (everywhere outside human and
// mouse), the isoform the UniProt entry describes leads, canonical first. The
// longest isoform is least likely to match (Dscam1: 2,034 residues against
// UniProt's 2,016).
export function leadWithEntry(
  isoforms: Isoform[],
  entry: UniProtCandidate | undefined,
) {
  if (!entry || isoforms[0]?.tag) {
    return isoforms
  }
  const described = (iso: Isoform) =>
    entry.refseq.find(
      r => bareAccession(r.protein) === bareAccession(iso.protein),
    )
  const lead =
    isoforms.find(i => described(i)?.canonical) ??
    isoforms.find(i => described(i))
  return lead ? [lead, ...isoforms.filter(i => i !== lead)] : isoforms
}

// The isoform to check against UniProt's canonical: one the entry maps to its
// displayed isoform, of the canonical's length. UniProt leaves the isoform off
// some cross-references (five of PKM's ten), so the map alone does not say.
export function canonicalCandidate(
  isoforms: Isoform[],
  refseq: RefSeqXref[],
  canonical: string | undefined,
) {
  return isoforms.find(
    iso =>
      iso.aaLength === canonical?.length &&
      refseq.some(
        r =>
          r.canonical &&
          bareAccession(r.protein) === bareAccession(iso.protein),
      ),
  )
}

// NCBI's gene record names a Swiss-Prot entry for few non-vertebrates, and a
// symbol search misses when the assembly's taxon differs from Swiss-Prot's (E.
// coli MG1655 is 511145, its entries are K-12's, 83333). UniProt
// cross-references the RefSeq protein, which names the entry whatever the
// taxon.
export async function uniProtForProtein(
  protein: string,
  symbol: string,
  taxId: number,
  signal?: AbortSignal,
) {
  const found = await searchUniProtEntries(
    {
      recognizedIds: [bareAccession(protein)],
      geneName: symbol,
      organismId: taxId,
    },
    { signal: withDeadline(signal) },
  )
  const reviewed = found.entries.filter(e => e.isReviewed)
  return (reviewed.length === 1 ? reviewed[0] : found.entries[0])?.accession
}
