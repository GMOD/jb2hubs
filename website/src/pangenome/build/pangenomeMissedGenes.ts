// Genes that a haplotype has whole and HPRC's CAT v1.3 annotation leaves out or
// cuts short. A haplotype's walk crosses about 68 coding genes that its file
// lacks. Of others the file has a piece, a short transcript where CAT lost the
// canonical one: NF1 was three exons with 41 coding bases on 400 haplotypes.
// GRCh38's model of such a gene is spliced onto the haplotype's own bases there,
// and is added where all of these hold:
//
// 1. The transcript aligns at 95% identity over 90% of its length, as the genes
//    of `pangenomeLocusGenes.ts` do.
// 2. None of its coding bases are in a coding gene that the file has there.
// 3. Its coding sequence is whole in the haplotype's own bases.
// 4. Its coding bases differ from this gene less than from any other transcript
//    or place on GRCh38, so from any other gene or pseudogene.
// 5. HPRC's second annotation of the assembly, Liftoff's, has the gene there.
//
// It takes the place of the gene's pieces there. They stay where a test fails.

import { gffAttribute } from '../pangenomeGff3.ts'
import { length, sharedBases } from './pangenomeGeneModels.ts'
import { nameHits, spliced } from './pangenomeLocusGenes.ts'

import type { Stretch } from './pangenomeAssemblyBases.ts'
import type { GeneModel } from './pangenomeGeneModels.ts'
import type { WindowHit } from './pangenomeLocusGenes.ts'

const MIN_CODING_LENGTH = 0.98
const MIN_ANNOTATED = 0.5
// The first coding exon of SMIM11 has 12 coding bases, too few to place alone
const UTR = 100
// CAT gives this name to a lone exon of 100 coding bases on 69 haplotypes that
// lack the gene, 19 kb from where their walk crosses it
const STRAY = 'HLA-DRB5'

const isCoding = (m: GeneModel) => m.cds.length > 0

// Whether a coding model is only a piece of the gene it is named for: shorter
// than test 3 asks of the shortest gene that GRCh38 has of that name
export function pieceTest(reference: GeneModel[]) {
  const shortest = new Map<string, number>()
  for (const { name, cds } of reference.filter(isCoding)) {
    shortest.set(name, Math.min(shortest.get(name) ?? Infinity, length(cds)))
  }
  return (m: GeneModel) =>
    isCoding(m) &&
    length(m.cds) < MIN_CODING_LENGTH * (shortest.get(m.name) ?? 0)
}

// GRCh38's coding genes that a haplotype's file has no whole model of. The walk
// file has no walk of chrM, and one of chrY on half the haplotypes
export function lacking(reference: GeneModel[], own: GeneModel[]) {
  const isPiece = pieceTest(reference)
  const drawn = new Set(
    own.filter(m => isCoding(m) && !isPiece(m)).map(m => m.name),
  )
  return reference.filter(
    m => isCoding(m) && !drawn.has(m.name) && !/^chr[MY]$/.test(m.refName),
  )
}

// The genes that share coding bases with this one, by name, itself among them
export const sharing = (gene: GeneModel, models: GeneModel[]) =>
  models
    .filter(m => m.refName === gene.refName && sharedBases(m.cds, gene.cds) > 0)
    .map(m => m.name)

// Where a gene's transcript has its introns, in bases from the start
export function intronsOf({ exons, strand }: GeneModel) {
  const forward = exons.toSorted((a, b) => a[0] - b[0])
  let n = 0
  return (strand === '-' ? forward.toReversed() : forward)
    .slice(0, -1)
    .map(([start, end]) => (n += end - start))
}

// The most bases between two exons
export function longestIntron({ exons }: GeneModel) {
  const forward = exons.toSorted((a, b) => a[0] - b[0])
  return forward
    .slice(1)
    .reduce((n, [start], i) => Math.max(n, start - forward[i]![1]), 0)
}

// Whole from start codon to stop codon, with no stop inside, and about as long
// as GRCh38's
export function isWhole(coding: string, referenceLength: number) {
  const stop = coding.match(/.{3}/g)?.findIndex(c => /^T(AA|AG|GA)$/.test(c))
  return (
    coding.startsWith('ATG') &&
    stop !== undefined &&
    (stop + 1) * 3 === coding.length &&
    coding.length >= MIN_CODING_LENGTH * referenceLength
  )
}

const meet = (a: Stretch, b: Stretch) =>
  a.refName === b.refName && a.start < b.end && b.start < a.end

// Whether a piece of a gene leaves a haplotype's file, given the genes added to
// the file and where the haplotype's walk crosses that gene of GRCh38 from end to
// end. A whole gene takes the place of the pieces in its stretch of the walk. They
// need not overlap it: NF1's is of a transcript that starts 1.2 kb past the end of
// the one drawn
export function leaves(
  piece: GeneModel,
  added: GeneModel[],
  crossed: Stretch[],
) {
  const here = crossed.filter(s => meet(s, piece))
  return here.length
    ? added.some(m => m.name === piece.name && here.some(s => meet(s, m)))
    : piece.name === STRAY
}

// The pieces for which `leaves` needs the walk
export const mayLeave = (piece: GeneModel, added: GeneModel[]) =>
  piece.name === STRAY || added.some(m => m.name === piece.name)

export interface MissedGene {
  model: GeneModel
  // the genes that share coding bases with it on GRCh38
  sharers: string[]
  // its transcript as the haplotype has it, from UTR bases before the coding part
  // to as many after it, and the coding part of that
  bases: string
  cds: [number, number]
}

// A copy of a gene as `model` has it in a stretch of the haplotype whose bases
// from `offset` are given
function copyAt(model: GeneModel, bases: string, offset: number) {
  const s = spliced(model, (a, b) => bases.slice(a - offset, b - offset))
  const from = Math.max(0, s.cds[0] - UTR)
  return {
    model,
    bases: s.bases.slice(from, s.cds[1] + UTR),
    cds: [s.cds[0] - from, s.cds[1] - from] as [number, number],
  }
}

// The copies of a gene that pass tests 1 to 3 in a stretch of the haplotype,
// given the gene's transcript spliced onto it, its bases from `offset`, the
// models of the haplotype's file, and the genes that share coding bases with
// this one on GRCh38, which may share them here
export function missedHere(
  gene: GeneModel,
  hits: WindowHit[],
  bases: string,
  offset: number,
  own: GeneModel[],
  sharers: string[],
): MissedGene[] {
  return nameHits(hits)
    .map(({ model }) => ({ sharers, ...copyAt(model, bases, offset) }))
    .filter(
      copy =>
        isWhole(copy.bases.slice(...copy.cds), length(gene.cds)) &&
        sharing(copy.model, own).every(name => sharers.includes(name)),
    )
}

// Where on GRCh38 a copy's coding part aligns
export interface CodingPlace extends Stretch {
  // coding bases that match none there, and bases there that it skips
  differences: number
  // whose transcript it is, where it is one and not a place on a chromosome
  gene?: string
}

// A minimap2 -c --eqx PAF line of a copy on GRCh38, by its coding part alone;
// undefined where the alignment has none of that
export function codingPlace(
  paf: string,
  cds: [number, number],
): CodingPlace | undefined {
  const f = paf.split('\t')
  const [, qlen, qstart, qend, strand, refName, , tstart] = f
  const [from, to] =
    strand === '+' ? cds : [Number(qlen) - cds[1], Number(qlen) - cds[0]]
  let q = strand === '+' ? Number(qstart) : Number(qlen) - Number(qend)
  let t = Number(tstart)
  let start: number | undefined
  let end = t
  let matched = 0
  let skipped = 0
  for (const [, n, op] of f
    .find(c => c.startsWith('cg:Z:'))!
    .matchAll(/(\d+)([=XIDN])/g)) {
    const len = Number(n)
    if (op === '=' || op === 'X') {
      const lo = Math.max(q, from)
      const hi = Math.min(q + len, to)
      if (lo < hi) {
        start ??= t + lo - q
        end = t + hi - q
        matched += op === '=' ? hi - lo : 0
      }
    } else if (op === 'D' && q > from && q < to) {
      skipped += len
    }
    q += op === 'D' || op === 'N' ? 0 : len
    t += op === 'I' ? 0 : len
  }
  return start === undefined
    ? undefined
    : {
        refName: refName!,
        start,
        end,
        differences: to - from - matched + skipped,
      }
}

const least = (places: CodingPlace[]) =>
  places.reduce((n, p) => Math.min(n, p.differences), Infinity)

// Test 4: the copy differs from the gene's transcript less than from any other
// transcript or place on GRCh38, and a tie could be either. `genes` are GRCh38's
// genes of the name, two of them on chrX and chrY. An alignment that overlaps one
// is no other place, though it can run on into the gene beside it. Nor is a false
// copy
export function isNearest(
  name: string,
  places: CodingPlace[],
  genes: Stretch[],
  falseCopies: Stretch[],
) {
  const same = [...genes, ...falseCopies]
  const isOther = (p: CodingPlace) =>
    p.gene
      ? p.gene !== name
      : !same.some(
          s => s.refName === p.refName && s.start < p.end && p.start < s.end,
        )
  return (
    least(places.filter(p => p.gene === name)) < least(places.filter(isOther))
  )
}

// Test 5: Liftoff has a gene of that name on that strand over at least half of
// the coding bases, and no gene over any of them that does not share them on
// GRCh38. A gene that GRCh38 has twice by mistake is not held to it, since
// Liftoff gives that the false copy's name or none
export const isAnnotated = (
  model: GeneModel,
  liftoff: GeneModel[],
  sharers: string[],
  doubled: Set<string>,
) =>
  doubled.has(model.name) ||
  (liftoff.some(
    m =>
      m.name === model.name &&
      m.refName === model.refName &&
      m.strand === model.strand &&
      sharedBases(m.cds, model.cds) >= MIN_ANNOTATED * length(model.cds),
  ) &&
    sharing(model, liftoff).every(name => sharers.includes(name)))

// A copy of a string read from a file. As it is read, it holds on to the text
// around it, which came to 0.5 GB for the names in GENCODE's
export const copied = (s: string) => Buffer.from(s).toString()

// Reads from GENCODE's GFF3, a line at a time, where each gene lies, by name, and
// the places on chr21 that GRCh38 has twice by mistake: the false copies, which
// GENCODE types `artifact`, and the names of the genes they double, which it gives
// by id, `artif_dupl=real_copy_is_ENSG00000160200`
export function gencodeGeneReader() {
  const copies: Stretch[] = []
  const spans = new Map<string, Stretch[]>()
  const names = new Map<string, string>()
  const real: string[] = []
  const add = (line: string) => {
    const [refName, , type, start, end, , , , attributes = ''] =
      line.split('\t')
    if (type === 'gene') {
      const attribute = (key: string) =>
        copied(gffAttribute(attributes, key) ?? '')
      const name = attribute('gene_name')
      const span = {
        refName: refName!,
        start: Number(start) - 1,
        end: Number(end),
      }
      names.set(attribute('gene_id').split('.')[0]!, name)
      spans.set(name, [...(spans.get(name) ?? []), span])
      if (attribute('gene_type') === 'artifact') {
        copies.push(span)
        real.push(attribute('artif_dupl').replace('real_copy_is_', ''))
      }
    }
  }
  return {
    add,
    copies,
    spans,
    doubled: () => new Set(real.flatMap(id => names.get(id) ?? [])),
  }
}
