// Genes that a haplotype has and HPRC's CAT v1.3 annotation leaves out. A
// haplotype's walk crosses about 68 coding genes that its file lacks. GRCh38's
// model of such a gene is spliced onto the haplotype's own bases there, and is
// added where all of these hold:
//
// 1. The transcript aligns at 95% identity over 90% of its length, as the genes
//    of `pangenomeLocusGenes.ts` do.
// 2. None of its coding bases are in a coding gene that the file has there.
// 3. Its coding sequence is whole in the haplotype's own bases.
// 4. Its coding bases differ from this gene less than from any other transcript
//    or place on GRCh38, so from any other gene or pseudogene.
// 5. HPRC's second annotation of the assembly, Liftoff's, has the gene there.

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

const isCoding = (m: GeneModel) => m.cds.length > 0

// GRCh38's coding genes that a haplotype's file has no coding model of. The
// walk file has no walk of chrM, and one of chrY on half the haplotypes
export function lacking(reference: GeneModel[], own: GeneModel[]) {
  const drawn = new Set(own.filter(isCoding).map(m => m.name))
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

// Reads from GENCODE's GFF3, a line at a time, the places on chr21 that GRCh38
// has twice by mistake: the false copies, which GENCODE types `artifact`, and the
// names of the genes they double, which it gives by id,
// `artif_dupl=real_copy_is_ENSG00000160200`
export function falseCopyReader() {
  const copies: Stretch[] = []
  const names = new Map<string, string>()
  const real: string[] = []
  const add = (line: string) => {
    const [refName, , type, start, end, , , , attributes = ''] =
      line.split('\t')
    if (type === 'gene') {
      const attribute = (key: string) => gffAttribute(attributes, key) ?? ''
      names.set(attribute('gene_id').split('.')[0]!, attribute('gene_name'))
      if (attribute('gene_type') === 'artifact') {
        copies.push({
          refName: refName!,
          start: Number(start) - 1,
          end: Number(end),
        })
        real.push(attribute('artif_dupl').replace('real_copy_is_', ''))
      }
    }
  }
  return {
    add,
    copies,
    doubled: () => new Set(real.flatMap(id => names.get(id) ?? [])),
  }
}
