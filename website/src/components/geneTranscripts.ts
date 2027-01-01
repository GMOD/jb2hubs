// A gene's coding transcripts as NCBI lists them: the gene_table's exon tables,
// or the product_report's intervals for a gene with no table, and which
// transcript NCBI flags as representative.

import {
  type Guarded,
  checked,
  isAbsentOr,
  isArrayOf,
  isNumber,
  isShape,
  isString,
} from 'hubtools/guards'

import { bareAccession } from '../lib/accession.ts'
import { DATASETS, ncbiJson } from './ncbiFetch.ts'

import type { Placement } from './genePlacements.ts'
import type {
  CDS,
  Isoform,
  Transcript,
  TranscriptTag,
} from './geneStructure.ts'

// `efetch db=gene rettype=gene_table` lists, per transcript, an exon table
// whose "Genomic Interval Coding" column gives CDS exon coordinates (1-based
// inclusive) on the one sequence the table's header names.

// The sequence the table's coordinates are on, off its header. Human and mouse
// write `Reference GRCh38.p14 Primary Assembly NC_000017.11  (minus strand)
// from: …`; yeast, fly, worm and plant drop the words and start at the
// accession.
const TABLE_REFERENCE =
  /^(?:.*?\s)?([A-Z]{1,4}_?\d+\.\d+)\s+(?:\([^)\n]*\)\s+)?from:/m

export function geneTableReference(text: string) {
  return TABLE_REFERENCE.exec(text)?.[1]
}

// The placement whose sequence the exon table is on; another assembly's
// coordinates differ and would light the wrong codons without failing.
export function tablePlacement(
  symbol: string,
  placed: Placement[],
  reference: string | undefined,
) {
  const placement = placed.find(p => p.refName === reference)
  if (!placement) {
    throw new Error(
      reference
        ? `NCBI's exon table for "${symbol}" is on ${reference}, which none of its placements (${placed.map(p => p.refName).join(', ')}) name`
        : `NCBI has no exon table for "${symbol}", and its product report gives no coding blocks that spell the protein, so there are no exons to place`,
    )
  }
  return placement
}

// Parse "a-b" with start <= end; minus-strand rows list intervals high-to-low.
function parseInterval(token: string) {
  const m = /^(\d+)-(\d+)$/.exec(token)
  return m
    ? {
        start: Math.min(Number(m[1]), Number(m[2])),
        end: Math.max(Number(m[1]), Number(m[2])),
      }
    : undefined
}

// A row's coding interval is its second genomic interval when that sits inside
// the exon interval; UTR-only rows carry a gene interval there and are skipped.
function codingFromRow(line: string) {
  const tokens = line.split(/\t+/).map(t => t.trim())
  const exon = parseInterval(tokens[0] ?? '')
  const second = parseInterval(tokens[1] ?? '')
  return exon && second && second.start >= exon.start && second.end <= exon.end
    ? second
    : undefined
}

// GFF phase per CDS in translation order (strand-aware): a complete CDS starts
// in frame, so the running coding length before an exon fixes its phase.
function assignPhases(
  cds: { start: number; end: number }[],
  strand: 1 | -1,
): CDS[] {
  const order = strand === 1 ? cds : cds.toReversed()
  let coded = 0
  const phased = order.map(c => {
    const phase = (3 - (coded % 3)) % 3
    coded += c.end - c.start
    return { ...c, phase }
  })
  return strand === 1 ? phased : phased.toReversed()
}

interface ParsedTranscript {
  mrna: string
  protein: string
  // translated residues; the coding intervals include the stop codon, so this
  // is one codon short of their length
  aaLength: number
  cds: CDS[]
}

export function parseGeneTableBlocks(
  text: string,
  strand: 1 | -1,
): ParsedTranscript[] {
  const out: ParsedTranscript[] = []
  for (const block of text.split(/\nExon table for /).slice(1)) {
    const header = /mRNA\s+(\S+)\s+and protein\s+(\S+)/.exec(block)
    const mrna = header?.[1]
    const protein = header?.[2]
    if (mrna && protein) {
      const coding = block
        .split('\n')
        .filter(l => /^\d+-\d+/.test(l.trim()))
        .map(codingFromRow)
        .filter((c): c is { start: number; end: number } => !!c)
        .map(c => ({ start: c.start - 1, end: c.end }))
        .toSorted((a, b) => a.start - b.start)
      if (coding.length > 0) {
        const codons = Math.round(
          coding.reduce((n, c) => n + (c.end - c.start), 0) / 3,
        )
        out.push({
          mrna,
          protein,
          aaLength: Math.max(0, codons - 1),
          cds: assignPhases(coding, strand),
        })
      }
    }
  }
  return out
}

// Which transcripts NCBI flags as representative, by mRNA accession. Only human
// has MANE Select and few others RefSeq Select (zebrafish tp53, zebra finch
// FOXP2 and fly Dscam1 have neither); leadWithEntry then applies, else the
// longest curated.
const isProductReport = isShape({
  reports: isAbsentOr(
    isArrayOf(
      isShape({
        product: isAbsentOr(
          isShape({
            transcripts: isAbsentOr(
              isArrayOf(
                isShape({
                  accession_version: isAbsentOr(isString),
                  select_category: isAbsentOr(isString),
                  genomic_locations: isAbsentOr(
                    isArrayOf(
                      isShape({
                        genomic_accession_version: isAbsentOr(isString),
                        genomic_range: isAbsentOr(
                          isShape({ orientation: isAbsentOr(isString) }),
                        ),
                        exons: isAbsentOr(
                          isArrayOf(
                            isShape({
                              begin: isAbsentOr(isString),
                              end: isAbsentOr(isString),
                            }),
                          ),
                        ),
                      }),
                    ),
                  ),
                  protein: isAbsentOr(
                    isShape({
                      accession_version: isAbsentOr(isString),
                      length: isAbsentOr(isNumber),
                    }),
                  ),
                }),
              ),
            ),
          }),
        ),
      }),
    ),
  ),
})

type ProductReport = Guarded<typeof isProductReport>

export async function fetchProductReport(geneId: string, signal?: AbortSignal) {
  const url = `${DATASETS}/gene/id/${geneId}/product_report`
  return checked(await ncbiJson(url, { signal }), isProductReport, url)
}

export function selectTags(report: ProductReport) {
  const tags = new Map<string, TranscriptTag>()
  for (const t of report.reports?.[0]?.product?.transcripts ?? []) {
    const tag: TranscriptTag | undefined =
      t.select_category === 'MANE_SELECT'
        ? 'MANE Select'
        : t.select_category === 'REFSEQ_SELECT'
          ? 'RefSeq Select'
          : undefined
    if (t.accession_version && tag) {
      tags.set(t.accession_version, tag)
    }
  }
  return tags
}

interface UntabledTranscript extends ParsedTranscript {
  refName: string
}

// A bacterial or viral gene has no gene_table ("no annotated transcribed
// products"), so the product_report's per-protein genomic intervals (1-based
// inclusive, stop codon included) give the coding model, named by the protein
// since no mRNA exists.
export function parseProductTranscripts(
  report: ProductReport,
): UntabledTranscript[] {
  // One per sequence the product is placed on: NCBI lists a gene's placement
  // on each assembly it annotates, and the caller keeps the hosted one.
  return (report.reports?.[0]?.product?.transcripts ?? []).flatMap(t =>
    (t.genomic_locations ?? []).flatMap(location =>
      productTranscript(t, location),
    ),
  )
}

type ProductTranscript = NonNullable<
  NonNullable<
    NonNullable<ProductReport['reports']>[number]['product']
  >['transcripts']
>[number]

function productTranscript(
  t: ProductTranscript,
  location: NonNullable<ProductTranscript['genomic_locations']>[number],
): UntabledTranscript[] {
  const protein = t.protein?.accession_version
  const refName = location.genomic_accession_version
  const coding = (location.exons ?? [])
    .flatMap(e => {
      const begin = Number(e.begin)
      const end = Number(e.end)
      return Number.isInteger(begin) && Number.isInteger(end) && begin > 0
        ? [{ start: Math.min(begin, end) - 1, end: Math.max(begin, end) }]
        : []
    })
    .toSorted((a, b) => a.start - b.start)
  const codons = coding.reduce((n, c) => n + (c.end - c.start), 0) / 3
  const length = t.protein?.length
  // The blocks have to spell the protein: its residues and a stop codon, or its
  // residues alone for a mature peptide cut from a polyprotein. A ribosomal
  // frameshift still does (NCBI lists the slipped base in both blocks,
  // SARS-CoV-2 ORF1ab 13468); a partial gene or edited transcript does not.
  return protein &&
    refName &&
    length !== undefined &&
    length !== null &&
    (codons === length || codons === length + 1)
    ? [
        {
          refName,
          mrna: t.accession_version ?? protein,
          protein,
          aaLength: length,
          cds: assignPhases(
            coding,
            location.genomic_range?.orientation === 'minus' ? -1 : 1,
          ),
        },
      ]
    : []
}

const isoformRank = (iso: Isoform) =>
  iso.tag ? 0 : /^N[MR]_/.test(iso.transcript.name) ? 1 : 2

// Representative first, then curated (NM_) before predicted (XM_), then
// longest. Tags match version-tolerant, since product_report and gene_table may
// drift in version.
export function orderIsoforms(
  transcripts: ParsedTranscript[],
  tags: Map<string, TranscriptTag>,
  base: Omit<Transcript, 'name' | 'cds'>,
): Isoform[] {
  const tagFor = (mrna: string) =>
    tags.get(mrna) ??
    [...tags].find(([acc]) => bareAccession(acc) === bareAccession(mrna))?.[1]
  return transcripts
    .map((t): Isoform => ({
      transcript: { ...base, name: t.mrna, cds: t.cds },
      protein: t.protein,
      aaLength: t.aaLength,
      tag: tagFor(t.mrna),
    }))
    .toSorted(
      (a, b) => isoformRank(a) - isoformRank(b) || b.aaLength - a.aaLength,
    )
}
