// Which residues two isoforms of a gene share, read off the genome: a residue
// of one is a residue of the other where both translate the same three bases
// as one codon. Paralogous mutually exclusive exons spell alike and share no
// codon (PKM's exons 9 and 10, FGFR2's IIIb and IIIc), which an alignment of
// the two proteins cannot tell.

import type { Transcript } from './geneStructure.ts'

type Coding = Pick<Transcript, 'cds' | 'strand'>

function codons({ cds, strand }: Coding) {
  const ascending = cds
    .toSorted((a, b) => a.start - b.start)
    .flatMap(c =>
      Array.from({ length: c.end - c.start }, (_, i) => c.start + i),
    )
  const bases = strand === 1 ? ascending : ascending.toReversed()
  return Array.from({ length: Math.floor(bases.length / 3) }, (_, residue) =>
    bases.slice(3 * residue, 3 * residue + 3).join(','),
  )
}

// 0-based residue of `from` -> 0-based residue of `to`
export function sharedCodons(from: Coding, to: Coding) {
  const onTo = new Map(codons(to).map((codon, residue) => [codon, residue]))
  return new Map(
    codons(from).flatMap((codon, residue): [number, number][] => {
      const other = onTo.get(codon)
      return other === undefined ? [] : [[residue, other]]
    }),
  )
}

// Where residues of a transcript's protein, 1-based, are coded: a span in each
// exon they reach into, 0-based interbase.
export function residueSpans(
  { cds, strand }: Coding,
  { start, end }: { start: number; end: number },
) {
  const coding = cds.toSorted((a, b) => strand * (a.start - b.start))
  let read = 0
  return coding.flatMap(exon => {
    const length = exon.end - exon.start
    const from = Math.max(3 * (start - 1) - read, 0)
    const to = Math.min(3 * end - read, length)
    read += length
    return from >= to
      ? []
      : [
          strand === 1
            ? { start: exon.start + from, end: exon.start + to }
            : { start: exon.end - to, end: exon.end - from },
        ]
  })
}
