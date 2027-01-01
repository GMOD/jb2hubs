// Turns a gene symbol into what a connected JBrowse session needs: the gene on
// a hosted genome, one transcript's coding exons and translation, and the
// best-matching AlphaFold model, all synthesized live from:
// - NCBI Datasets and E-utils: placement, Swiss-Prot accession, MANE/RefSeq
//   Select flags, the gene_table exon structure (a bacterial or viral gene has
//   no table, so its CDS comes off the product_report), and protein sequences
// - a hosted config (genomeTarget.ts): the genome and gene track to open
// - UniProt: entries cross-referencing the GeneID, reviewed or not
// - AlphaFold DB: the prediction API, which says which models exist
// proteinSession.ts builds the session.

import { fetchAlphaFoldModels } from 'p2s_mapper'

import { untilAborted } from '../lib/delay.ts'
import { withDeadline } from '../lib/fetchJson.ts'
import { placements, taxonIdOf } from './genePlacements.ts'
import {
  fetchProductReport,
  geneTableReference,
  orderIsoforms,
  parseGeneTableBlocks,
  parseProductTranscripts,
  selectTags,
  tablePlacement,
} from './geneTranscripts.ts'
import { NotHosted, resolveGenomeTarget } from './genomeTarget.ts'
import { EUTILS, ncbiText } from './ncbiFetch.ts'
import { resolveGeneReport } from './orthologSet.ts'
import {
  canonicalCandidate,
  fetchUniProtCandidates,
  fetchUniProtSequence,
  leadWithEntry,
  pickEntry,
  uniProtForProtein,
} from './uniprotEntries.ts'

import type { Placement } from './genePlacements.ts'
import type { GenomeTarget } from './genomeTarget.ts'
import type { AlphaFoldModel } from 'p2s_mapper'

export interface Exon {
  start: number // 0-based interbase
  end: number
}
export interface CDS extends Exon {
  phase: number
}
export interface Transcript {
  // as the source names it, an NCBI accession (NC_000077.7); buildSessionUrl
  // renames it to the target config's name.
  refName: string
  strand: 1 | -1
  name: string // RefSeq mRNA accession
  geneName: string
  cds: CDS[] // genomic ascending, coding only
}

export type TranscriptTag = 'MANE Select' | 'RefSeq Select'

// One isoform the gene encodes: its exon model, the protein it translates to,
// and whether NCBI flags it as the representative transcript.
export interface Isoform {
  transcript: Transcript
  protein: string // RefSeq protein accession.version
  aaLength: number // residues, stop codon excluded
  tag?: TranscriptTag
}

export interface GeneStructure {
  symbol: string
  geneId: string
  taxId: number
  // the organism as NCBI names it, its common name where it has one
  organism?: string
  // the genome this gene's session opens on, resolved from the accession
  target: GenomeTarget
  transcript: Transcript
  uniprotId?: string
  // The translation of `transcript`, which the ProteinView aligns to the
  // structure's residues. Never the UniProt canonical: that would make the
  // alignment an identity and mis-index the CDS whenever the isoforms differ.
  proteinSequence: string
  // UniProt's canonical sequence for `uniprotId`, as UniProt serves it
  canonical?: string
  // every AlphaFold model the accession has, in the API's order
  alphafold: AlphaFoldModel[]
  // The isoform whose RefSeq protein spells `canonical` letter for letter,
  // where the launched one does not. Its codons carry a canonical residue onto
  // the launched translation exactly; without it the two are aligned.
  canonicalIsoform?: Isoform
}

// The canonical sequence (the coordinate space of the map's regions), else the
// canonical AlphaFold model's. Never the translation: MANE and the canonical
// differ for KMT2A, PLEC and TTN.
export function canonicalSequence(structure: GeneStructure) {
  return (
    structure.canonical ??
    structure.alphafold.find(m => !m.accession.includes('-'))?.sequence
  )
}

// --- gene resolution ---------------------------------------------------------

interface ResolvedGene {
  symbol: string
  geneId: string
  // the gene's own taxon: a GeneID names a gene of one species whatever the
  // species asked for
  taxId: number
  organism?: string
  // Every location NCBI places the gene at, not just the first: the exon table
  // covers one that need not lead (zebrafish tp53 is on GRCz12ab and GRCz12tu,
  // 386 kb apart). placedTranscripts keeps the table's.
  placements: Placement[]
  // Every Swiss-Prot entry NCBI lists, in accession order, which ranks nothing
  swissProt: string[]
}

// NCBI knows no such gene in the species, which the page words for a reader and
// answers with another species to try.
export class NoSuchGene extends Error {
  query: string
  constructor(query: string, taxId: number) {
    super(`No gene "${query}" in taxon ${taxId}`)
    this.name = 'NoSuchGene'
    this.query = query
  }
}

// Gene symbol or GeneID -> the gene, its placements and Swiss-Prot, by the
// lookup /gene uses (resolveGeneReport), so the two pages open the same gene.
// Coordinates are in the reported annotation's space, which the matching
// assembly's 2bit uses.
async function resolveGene(
  query: string,
  taxId: number,
  signal?: AbortSignal,
): Promise<ResolvedGene> {
  const { gene } = await resolveGeneReport(query, taxId, signal)
  if (!gene?.gene_id) {
    throw new NoSuchGene(query, taxId)
  }
  const placed = placements(gene)
  if (placed.length === 0) {
    throw new Error(
      `NCBI places ${gene.symbol ?? query} on no assembly, so there is no genome to open`,
    )
  }
  return {
    symbol: gene.symbol ?? query,
    geneId: gene.gene_id,
    taxId: taxonIdOf(gene) || taxId,
    organism: gene.common_name ?? gene.taxname ?? undefined,
    placements: placed,
    swissProt: gene.swiss_prot_accessions ?? [],
  }
}

// The protein a RefSeq transcript encodes, off its NP_/XP_ record. NCBI can
// answer a 200 with an empty body or a line of error text, which is no sequence.
async function fetchProteinSequence(accession: string, signal?: AbortSignal) {
  const text = await ncbiText(
    `${EUTILS}/efetch.fcgi?db=protein&id=${accession}&rettype=fasta&retmode=text`,
    { signal },
  )
  const [header = '', ...seq] = text.trim().split('\n')
  return (header.startsWith('>') && seq.join('')) || undefined
}

// --- assembling a GeneStructure ----------------------------------------------

// The genome the exon table's assembly opens on, or why there is none.
async function hostedTarget(symbol: string, placement: Placement) {
  return resolveGenomeTarget(placement.assembly).catch((e: unknown) => {
    if (!(e instanceof NotHosted)) {
      throw e
    }
    throw new Error(
      `No hosted genome for "${symbol}": NCBI's exon table is on ${placement.assembly}, which this site does not serve`,
      { cause: e },
    )
  })
}

// The transcripts of the exon table, or of the product report where the gene
// has no table, on the placement whose sequence they are on.
async function placedTranscripts(gene: ResolvedGene, signal?: AbortSignal) {
  const report = await fetchProductReport(gene.geneId, signal)
  const text = await ncbiText(
    `${EUTILS}/efetch.fcgi?db=gene&id=${gene.geneId}&rettype=gene_table&retmode=text`,
    { signal },
  )
  const reference = geneTableReference(text)
  const untabled = reference ? [] : parseProductTranscripts(report)
  const placement = tablePlacement(
    gene.symbol,
    gene.placements,
    reference ??
      untabled.find(t => gene.placements.some(p => p.refName === t.refName))
        ?.refName,
  )
  return {
    placement,
    tags: selectTags(report),
    transcripts: reference
      ? parseGeneTableBlocks(text, placement.strand)
      : untabled.filter(t => t.refName === placement.refName),
    target: await hostedTarget(gene.symbol, placement),
  }
}

async function structureOf(
  accession: string | undefined,
  signal?: AbortSignal,
) {
  if (!accession) {
    return { alphafold: [], canonical: undefined }
  }
  const [alphafold, canonical] = await Promise.all([
    fetchAlphaFoldModels(accession, { signal: withDeadline(signal) }),
    fetchUniProtSequence(accession, signal),
  ])
  return { alphafold, canonical }
}

// The gene's entries, and the structures of the one reviewed entry most genes
// have: pickEntry takes that one whatever the isoforms are, so it need not wait
// for NCBI to list them.
async function candidatesAndOnlyEntry(
  gene: ResolvedGene,
  signal?: AbortSignal,
) {
  const candidates = await fetchUniProtCandidates(gene, gene.taxId, signal)
  const [first, ...others] = candidates.filter(c => c.reviewed)
  return {
    candidates,
    only:
      first && others.length === 0
        ? {
            uniprotId: first.accession,
            ...(await structureOf(first.accession, signal)),
          }
        : undefined,
  }
}

export function fetchGeneStructure(
  symbol: string,
  taxId: number,
  signal?: AbortSignal,
) {
  const lookup = () => assembleStructure(symbol, taxId, signal)
  return signal ? untilAborted(lookup, signal) : lookup()
}

async function assembleStructure(
  symbol: string,
  refTaxId: number,
  signal?: AbortSignal,
): Promise<GeneStructure> {
  const gene = await resolveGene(symbol, refTaxId, signal)
  const { taxId } = gene
  // UniProt and AlphaFold sit outside NCBI's throttle, so they run beside it.
  const [{ placement, tags, transcripts, target }, { candidates, only }] =
    await Promise.all([
      placedTranscripts(gene, signal),
      candidatesAndOnlyEntry(gene, signal),
    ])
  const ordered = orderIsoforms(transcripts, tags, {
    refName: placement.refName,
    strand: placement.strand,
    geneName: gene.symbol,
  })
  const entry = pickEntry(candidates, ordered)
  const isoforms = leadWithEntry(ordered, entry)
  const picked = isoforms[0]
  if (!picked) {
    throw new Error(`No coding transcript in gene_table for ${symbol}`)
  }
  const structure = async () => {
    const uniprotId =
      entry?.accession ??
      (await uniProtForProtein(picked.protein, gene.symbol, taxId, signal))
    return only && only.uniprotId === uniprotId
      ? only
      : { uniprotId, ...(await structureOf(uniprotId, signal)) }
  }
  const [proteinSequence, { uniprotId, alphafold, canonical }] =
    await Promise.all([
      fetchProteinSequence(picked.protein, signal),
      structure(),
    ])
  if (!proteinSequence) {
    throw new Error(
      `NCBI returned no sequence for the protein ${picked.protein}`,
    )
  }
  const candidate =
    proteinSequence === canonical
      ? undefined
      : canonicalCandidate(isoforms.slice(1), entry?.refseq ?? [], canonical)
  const spelled = candidate
    ? await fetchProteinSequence(candidate.protein, signal)
    : undefined
  return {
    symbol: gene.symbol,
    geneId: gene.geneId,
    taxId,
    organism: gene.organism,
    target,
    uniprotId,
    proteinSequence,
    transcript: picked.transcript,
    canonical,
    alphafold,
    canonicalIsoform: spelled === canonical ? candidate : undefined,
  }
}

// --- collapsed-intron geometry -----------------------------------------------

const EXON_PADDING = 40

export function blockBounds(blocks: Exon[]) {
  return {
    start: Math.min(...blocks.map(b => b.start)),
    end: Math.max(...blocks.map(b => b.end)),
  }
}

// Pads each CDS, merges overlaps, and emits one locstring per block;
// space-separated regions squeeze the introns out (the LGV has no
// collapseIntrons option). `flip` adds core's `[rev]` suffix and reverses the
// order, so a minus-strand gene reads 5'->3' left to right, as
// CollapseIntronsDialog does.
export function collapsedLoc(
  { refName, cds }: Pick<Transcript, 'refName' | 'cds'>,
  { flip = false }: { flip?: boolean } = {},
) {
  const merged: Exon[] = []
  for (const c of cds.toSorted((a, b) => a.start - b.start)) {
    const start = Math.max(0, c.start - EXON_PADDING)
    const end = c.end + EXON_PADDING
    const last = merged.at(-1)
    if (last && start <= last.end) {
      last.end = Math.max(last.end, end)
    } else {
      merged.push({ start, end })
    }
  }
  const suffix = flip ? '[rev]' : ''
  const locs = merged.map(e => `${refName}:${e.start + 1}-${e.end}${suffix}`)
  return (flip ? locs.toReversed() : locs).join(' ')
}
