// Where a hub opens. UCSC's defaultPos is 10 kb at the middle of the largest
// sequence, whatever lies there: of 72 RefSeq animals, plants and fungi sampled
// on 2027-01-01, 23 opened on no gene, and 18 of those had one within 100 kb.

export interface GeneSpan {
  start: number
  end: number
  coding: boolean
}

// How far either side a gene is looked for
export const SEARCH_BP = 1_000_000

// A longer gene is mostly intron at the width that shows all of it
const LONG_GENE_BP = 200_000

export interface Region {
  refName: string
  start: number
  end: number
}

export function parseRegion(text: string): Region | undefined {
  const [, refName, start, end] =
    /^(.+):([\d,]+)-([\d,]+)$/.exec(text.trim()) ?? []
  return refName && start && end
    ? {
        refName,
        start: Number(start.replaceAll(',', '')),
        end: Number(end.replaceAll(',', '')),
      }
    : undefined
}

// The `gene` and `pseudogene` lines of a GFF3
export function geneSpans(gff: string): GeneSpan[] {
  return gff.split('\n').flatMap(line => {
    const [, , type = '', start, end, , , , attributes = ''] = line.split('\t')
    return type.endsWith('gene')
      ? [
          {
            start: Number(start),
            end: Number(end),
            coding: /(^|;)gene_biotype=protein_coding(;|$)/.test(attributes),
          },
        ]
      : []
  })
}

// The nearest gene to a default region that holds none, coding before not and a
// short one before a long, at no less than the default's width. undefined where
// the default holds a gene already or none is near.
export function regionOfNearestGene(
  { refName, start, end }: Region,
  genes: GeneSpan[],
) {
  if (genes.some(g => g.start <= end && g.end >= start)) {
    return undefined
  }
  const distance = (g: GeneSpan) => Math.max(g.start - end, start - g.end)
  const isLong = (g: GeneSpan) => g.end - g.start > LONG_GENE_BP
  const [gene] = genes.toSorted(
    (a, b) =>
      Number(b.coding) - Number(a.coding) ||
      Number(isLong(a)) - Number(isLong(b)) ||
      distance(a) - distance(b),
  )
  if (!gene) {
    return undefined
  }
  const span = gene.end - gene.start
  const flank = Math.round(Math.max(1_000, span / 10, (end - start - span) / 2))
  return `${refName}:${Math.max(1, gene.start - flank)}-${gene.end + flank}`
}
