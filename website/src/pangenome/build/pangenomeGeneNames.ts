// Names for the genes whose near-identical copies CAT mixes up, read from the
// haplotype's own sequence. CAT names a model by the GRCh38 gene it projected,
// and can project one copy's gene onto the other.
//
// A family is here only where a published definition reads the name from stated
// bases. A model those bases do not name takes the family's name, which is true
// of every copy: `SMN`, `C4`, `RHD/RHCE`, `CYP2D6/CYP2D7`.
import type { GeneModel, Placement } from './pangenomeGeneModels.ts'

interface Family {
  names: RegExp
  // what a copy is called where its own name cannot be read
  family: string
  // the gene the copy's sequence says it is
  read: (model: GeneModel, bases: string) => string | undefined
  // where each gene lies on GRCh38, 0-based, for a family whose sequence alone
  // can mislead: the place has to agree with it
  places?: Record<string, Placement>
  // for a family whose models are named by the gene that aligns best over the
  // whole copy: a hybrid reads as one gene and aligns best to the other
  matchesName?: true
}

const COMPLEMENT: Record<string, string> = { A: 'T', C: 'G', G: 'C', T: 'A' }

const reverseComplement = (bases: string) =>
  Array.from(bases, b => COMPLEMENT[b] ?? 'N')
    .toReversed()
    .join('')

// The model's bases on its own strand
const sense = (model: GeneModel, bases: string) =>
  model.strand === '-' ? reverseComplement(bases) : bases

// The one gene the matches name; none where there is no match, or two
function only(found: string[]) {
  return found.length === 1 ? found[0] : undefined
}

// The end of intron 6 and exon 7 up to c.858. c.840, the captured base, is C in
// SMN1 and T in SMN2 (https://pmc.ncbi.nlm.nih.gov/articles/PMC9943720). The
// pattern stops before c.859, where some SMN2 genes have a C.
const SMN_EXON_7 = /CAGGGTTT([CT])AGACAAAATCAAAAAGAA/g

// Exon 26's residues 1101 to 1106: PCPVLD in C4A, LSPVIH in C4B
// (https://pmc.ncbi.nlm.nih.gov/articles/PMC8577214), as codons
const C4_EXON_26 =
  /GA[CT](?:(CC[ACGT]TG[CT]CC[ACGT]GT[ACGT](?:CT[ACGT]|TT[AG])GA[CT])|((?:CT[ACGT]|TT[AG])(?:TC[ACGT]|AG[CT])CC[ACGT]GT[ACGT]AT[ACT]CA[CT]))(?:CG[ACGT]|AG[AG])(?:TC[ACGT]|AG[CT])/g

// Exon 1 at c.137, where CYP2D7 has a T that CYP2D6 lacks
// (https://a.storyblok.com/f/70677/x/23b673ba0c/cyp2d6_structural-variation_v3-5.pdf)
const CYP2D_EXON_1 = /GGCAACCT(T?)GCTGCA/g

// The 44 bases where the coding exons of GRCh38's RHD and RHCE differ
// (ENST00000328664 and ENST00000294413, whose exons are the same lengths):
// offset in the exon, RHD's base, RHCE's
export const RH_EXONS = [
  { length: 148, sites: '47GC' },
  { length: 187, sites: '1TC 29AC 52GA 54GA 158TC' },
  { length: 151, sites: '25TA 44TC 47AG 119AC' },
  { length: 148, sites: '18AC 22TG 27AT 57TA 90GA 107AT 115CG' },
  { length: 167, sites: '32TG 62GC 77GA 98GC 109CT 152GA 165AT' },
  { length: 138, sites: '114GA 130AG' },
  {
    length: 134,
    sites:
      '1GT 28CA 34GT 39AG 45GC 46GA 49AC 52AT 85TC 108GC 113CT 117GT 119AG 120GA 121CA',
  },
  { length: 80, sites: '62TC' },
  { length: 74, sites: '16TC 39AT' },
  { length: 27, sites: '' },
].map(({ length, sites }) => ({
  length,
  sites: sites
    .split(' ')
    .filter(Boolean)
    .map(s => ({ at: parseInt(s), rhd: s.at(-2)!, rhce: s.at(-1)! })),
}))

function codingExons(model: GeneModel, bases: string) {
  const exons = model.cds
    .toSorted((a, b) => a[0] - b[0])
    .map(([s, e]) => bases.slice(s - model.start, e - model.start))
  return model.strand === '-'
    ? exons.toReversed().map(reverseComplement)
    : exons
}

// The gene the coding sequence has fewer differences from. An exon CAT split
// moves the ones after it along, so exons are paired from both ends for as long
// as their lengths agree.
function readRh(model: GeneModel, bases: string) {
  const exons = codingExons(model, bases)
  const shift = exons.length - RH_EXONS.length
  const agree = (i: number, by: number) =>
    exons[i + by]?.length === RH_EXONS[i]!.length
  let head = 0
  while (head < RH_EXONS.length && agree(head, 0)) {
    head++
  }
  let tail = RH_EXONS.length
  while (tail > head && agree(tail - 1, shift)) {
    tail--
  }
  let rhd = 0
  let rhce = 0
  for (const [i, { sites }] of RH_EXONS.entries()) {
    const exon = i < head ? exons[i]! : i >= tail ? exons[i + shift]! : ''
    for (const s of sites) {
      rhd += Number(exon[s.at] === s.rhd)
      rhce += Number(exon[s.at] === s.rhce)
    }
  }
  return rhd > rhce ? 'RHD' : rhce > rhd ? 'RHCE' : undefined
}

const FAMILIES: Family[] = [
  {
    // CYP2D6*36, a CYP2D6 with CYP2D7's exon 9, is CYP2D6 by both. *68, exon 1
    // of CYP2D6 on the rest of CYP2D7, and *13, the other way round, are neither
    names: /^CYP2D[67]$/,
    family: 'CYP2D6/CYP2D7',
    read: (model, bases) =>
      only(
        [...sense(model, bases).matchAll(CYP2D_EXON_1)].map(m =>
          m[1] ? 'CYP2D7' : 'CYP2D6',
        ),
      ),
    matchesName: true,
  },
  {
    names: /^SMN[12]$/,
    family: 'SMN',
    read: (model, bases) =>
      only(
        [...sense(model, bases).matchAll(SMN_EXON_7)].map(m =>
          m[1] === 'C' ? 'SMN1' : 'SMN2',
        ),
      ),
  },
  {
    names: /^C4[AB]$/,
    family: 'C4',
    read: (model, bases) =>
      only(
        [...sense(model, bases).matchAll(C4_EXON_26)].map(m =>
          m[1] ? 'C4A' : 'C4B',
        ),
      ),
  },
  {
    // The two swap stretches of sequence. Some RHD genes have RHCE's exons 4 to
    // 7 and are RHD by their place, so neither the place nor the sequence names
    // one alone.
    names: /^RH(D|CE)$/,
    family: 'RHD/RHCE',
    read: readRh,
    places: {
      RHD: { refName: 'chr1', start: 25_272_508, end: 25_330_445 },
      RHCE: { refName: 'chr1', start: 25_362_248, end: 25_430_192 },
    },
  },
]

// AMY1A, AMY1B and AMY1C are GRCh38's three places for one gene, which no base
// tells apart (https://pmc.ncbi.nlm.nih.gov/articles/PMC11890787), so on a
// haplotype the letter would say more than anyone can check
const ONE_GENE: [RegExp, string][] = [[/^AMY1[ABC]$/, 'AMY1']]

const familyOf = (model: GeneModel) =>
  FAMILIES.find(f => f.names.test(model.name))

export const namedBySequence = (model: GeneModel) => !!familyOf(model)

// The GRCh38 spans to place in the graph for these models, by gene
export function spansToPlace(models: GeneModel[]) {
  return new Map(models.flatMap(m => Object.entries(familyOf(m)?.places ?? {})))
}

// The model's name, given its bases on the forward strand where
// `namedBySequence`, and the genes whose GRCh38 span the haplotype's walk
// crosses at it, empty where the walk crosses none there or was not read
export function geneName(
  model: GeneModel,
  bases?: string,
  placed: string[] = [],
) {
  const family = familyOf(model)
  if (!family) {
    return ONE_GENE.find(([names]) => names.test(model.name))?.[1] ?? model.name
  }
  if (bases?.length !== model.end - model.start) {
    throw new Error(
      `${model.name} at ${model.refName}:${model.start}-${model.end} was given ${bases?.length ?? 'no'} bases`,
    )
  }
  const read = family.read(model, bases.toUpperCase())
  return read &&
    placed.every(gene => gene === read) &&
    (!family.matchesName || read === model.name)
    ? read
    : family.family
}
