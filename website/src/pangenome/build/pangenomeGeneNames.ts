// Names for the genes whose near-identical copies CAT mixes up, read from the
// haplotype's own sequence. CAT names a model by the GRCh38 gene it projected,
// and can project one copy's gene onto the other.
//
// A family is here only where a published definition reads the name from stated
// bases. A model those bases do not name takes the family's name, which is true
// of every copy: `SMN`, `C4`, `RHD/RHCE`, `CYP2D6/CYP2D7`, `FCGR2`, `FCGR3`,
// `UGT2B17/UGT2B15`, `CFHR3/CFHR4`, `TPSAB1/TPSB2`.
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
  // the family's loci, where a copy's name depends on the haplotype's others:
  // `withHaplotypeNames`. `once` is one that a chromosome has one copy at
  loci?: { names: string[]; once: string }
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

// One base two genes differ at, between bases they share: `sites` on the gene's
// own strand as `left first/second right`
const tellingBases = (sites: string[]) =>
  sites.map(site => {
    const [, left, first, second, right] =
      /^(\w+) (\w)\/(\w) (\w+)$/.exec(site) ?? []
    return { pattern: new RegExp(`${left}(\\w)${right}`, 'g'), first, second }
  })

// How many of the sites read as each gene, of those found once
function votes(bases: string, sites: ReturnType<typeof tellingBases>) {
  const read = sites.map(({ pattern, first, second }) => {
    const base = only([...bases.matchAll(pattern)].map(m => m[1]!))
    return base === first ? 'first' : base === second ? 'second' : undefined
  })
  return {
    first: read.filter(r => r === 'first').length,
    second: read.filter(r => r === 'second').length,
  }
}

// The gene whose bases more of the sites have; none where they are as many
function nearer(
  bases: string,
  sites: ReturnType<typeof tellingBases>,
  [a, b]: [string, string],
) {
  const { first, second } = votes(bases, sites)
  return first > second ? a : second > first ? b : undefined
}

// Exon 1, CYP2D6's base then CYP2D7's. CYP2D7 also has a T more at c.137, but
// CYP2D6*15 has it too, and one CYP2D7 does not
const CYP2D_EXON_1 = tellingBases([
  'CCCCTGGCC G/A TGATAGTGGC',
  'GCACCGGC G/A CCAACGCTGG',
  'CCAGG C/T CCCCTGCCAC',
])
// CYP2D6*36 has CYP2D7's exon 9, here from residue 467 to 486, and a T at c.100
// (Gaedigk et al. 2006, https://doi.org/10.1124/dmd.105.008292). A CYP2D6*4 can
// have both. It has an A at the end of intron 3, where every other copy has a G
const CYP2D6_36 = [
  /TTCTCCGTGGCCGCCGGACAGCCCCGGCCCAGCCACTCTCGTGTCGTCAGCTTTCTGGTGACC/,
  /GCACGCTACTCACC/,
  /CC[AC]ACCCCCAGGACGCC/,
]

// A model has the name of the gene that aligns best over the whole copy. A hybrid
// has the other's exon 1: CYP2D6*68, CYP2D6 up to there and CYP2D7 from there, and
// *13, the other way round, are neither gene
function readCyp2d(model: GeneModel, bases: string) {
  const own = sense(model, bases)
  const gene = nearer(own, CYP2D_EXON_1, ['CYP2D6', 'CYP2D7'])
  return gene !== model.name
    ? undefined
    : gene === 'CYP2D6' && CYP2D6_36.every(p => p.test(own))
      ? 'CYP2D6*36'
      : gene
}

// The first and last coding exons of UGT2B17 and UGT2B15, UGT2B17's base first
const UGT2B_HEAD = tellingBases([
  'TCTGAAATGGA T/C GTCAGTCTTT',
  'CTGCTGAT G/A CAGCTCAGTT',
  'AAAGGTGCT G/A GTGTGGCCCA',
  'CATGAGGTGA T/C TGTGTTGACA',
  'CGGCTTCTA T/C TCTTGTCAAT',
])
const UGT2B_TAIL = tellingBases([
  'TAAAGAGAAT A/G TCATGAAATT',
  'GTCATGCGCCA T/C AAAGGAGCCA',
  'AGCACCTTCG G/A GTCGCAGC',
  'GCCTGCGTGGCAACT A/G TGATATTTAT',
  'GCTTGCCAAAA C/A AGGAAAGAAG',
])

// A copy with the start of one and the end of the other is a hybrid of the two
function readUgt2b(model: GeneModel, bases: string) {
  const own = sense(model, bases)
  const genes: [string, string] = ['UGT2B17', 'UGT2B15']
  const start = nearer(own, UGT2B_HEAD, genes)
  return start === nearer(own, UGT2B_TAIL, genes) ? start : undefined
}

// The last coding exon of CFHR3 and CFHR4, CFHR3's base first
const CFHR_LAST = tellingBases([
  'AAAATAACATA A/C AGTTAAAAGG',
  'AAAAGGAA G/A AAGTGACA',
  'GGGATATAATGC A/G AATACATCA',
  'AATACATCA A/G TTCTATCATT',
  'TTCAAGCAGTGTGT C/A GGGAAGG',
  'GGGAAGG G/C ATAGTGGAAT',
])

// c.440, c.472, c.608 and c.700, FCGR3A's base then FCGR3B's
// (https://pmc.ncbi.nlm.nih.gov/articles/PMC6786274). Exon 3 also differs, but
// between FCGR3B's alleles
const FCGR3_SITES = tellingBases([
  'AATGGCAAAG G/A CAGGAAGTAT',
  'TTCTGACTTC T/C ACATTCCAAA',
  'TCATCATTCT T/C TCCACCTGGG',
  'GACAAACATT C/T GAAGCTCAAC',
])

function readFcgr3(model: GeneModel, bases: string) {
  const { first, second } = votes(sense(model, bases), FCGR3_SITES)
  // a variant beside one of the four can hide it, and a gene with some of each
  // is neither
  return first >= 3 && second === 0
    ? 'FCGR3A'
    : second >= 3 && first === 0
      ? 'FCGR3B'
      : undefined
}

// FCGR2C is FCGR2B up to its last exons and FCGR2A from there, so a gene is read
// at both ends. The head is exon 3, whose start all three share, at the bases
// GRCh38's FCGR2A has apart from the other two: offset, FCGR2A's, theirs
const FCGR2_EXON_3 = /CAGCTCCCCCAAAGGCTGTGCTGAAACT\w{230}/g
const FCGR2_HEAD = [
  [28, 'T', 'C'],
  [36, 'C', 'A'],
  [81, 'A', 'G'],
  [86, 'G', 'A'],
  [90, 'G', 'A'],
  [256, 'C', 'T'],
] as const
// The last coding exon of FCGR2B, and the one FCGR2A and FCGR2C share but for
// c.818, T in FCGR2A
const FCGR2B_LAST = /AACACAATCACCTATTCACTTCTCATG/g
const FCGR2AC_LAST = /CATCAGAAAGAGACAAC(\w)TGAAGAAACCAACA/g
// Bases in the 500 before that exon where GRCh38's FCGR2A and FCGR2C differ,
// which bear c.818 out: one base alone may be a variant of the gene it is in
const FCGR2AC_TAIL = tellingBases([
  'GGCTATTTTAAA A/G CTGGTTAAAGTT',
  'GACAGGAATAGG A/G AAACAGAATAAT',
  'TGGCCTGTTTGG G/A AAATTAGATTTT',
  'AGTTTCTGTTTG A/G TGACTTGAAACT',
  'TGCTTTCCTGCA G/C CCACCTGGACGT',
])

function readFcgr2(model: GeneModel, bases: string) {
  const own = sense(model, bases)
  const exon3 = only([...own.matchAll(FCGR2_EXON_3)].map(m => m[0]))
  const like = (at: 1 | 2) =>
    FCGR2_HEAD.filter(site => exon3?.[site[0]] === site[at]).length
  const head =
    like(1) > like(2) ? 'FCGR2A' : like(2) > like(1) ? 'FCGR2C' : undefined
  const c818 = only([...own.matchAll(FCGR2AC_LAST)].map(m => m[1]!))
  const before = votes(own, FCGR2AC_TAIL)
  if (c818 === undefined) {
    return head === 'FCGR2C' && [...own.matchAll(FCGR2B_LAST)].length === 1
      ? 'FCGR2B'
      : undefined
  }
  // the end is the other gene's where c.818 and most of the bases before it say so
  return head === 'FCGR2A'
    ? c818 === 'C' && before.second > before.first
      ? 'FCGR2A/FCGR2C'
      : head
    : head === 'FCGR2C' && c818 === 'T' && before.first > before.second
      ? 'FCGR2C/FCGR2A'
      : head
}

// c.83, c.158 and c.734 of alpha- and beta-tryptase, by coding exon and offset:
// the second exon is 172 bases, from c.62, and the last is 165, from c.664.
//
// Trivedi et al. 2009 (https://pmc.ncbi.nlm.nih.gov/articles/PMC2783561) have
// the four types and their loci. Alpha is at TPSAB1 alone and has Gly215Asp;
// they print it as c.733G>C, but their own GenBank records (FJ931116 beside
// FJ931117) have c.734G>A, GGC to GAC, and no change at c.733. Beta III is at
// TPSB2 alone and has c.158G, where beta I and beta II have C and alpha has
// either. Beta I is at TPSAB1 and beta II at TPSB2 on most chromosomes, but on
// 16% they are at the other, so their bases name no gene.
//
// They found no chromosome with two beta III. HG02109#2 and HG03516#2 have two,
// and nothing says which is TPSB2, so neither is named. Two alphas are both
// TPSAB1, which some chromosomes have two or more copies of: hereditary
// alpha-tryptasemia (Lyons et al. 2016, https://doi.org/10.1038/ng.3696)
//
// Alpha has c.83G>A too, Arg to Gln in its propeptide, rs146223687
// (https://pmc.ncbi.nlm.nih.gov/articles/PMC10857577). Both are asked for: on
// NA18959#1 and NA18960#2 a beta II has c.734A alone
function readTryptase(model: GeneModel, bases: string) {
  const exons = codingExons(model, bases)
  const second = exons[1]
  const last = exons.at(-1)
  if (second?.length !== 172 || last?.length !== 165) {
    return undefined
  }
  const c83 = second[83 - 62]
  const c158 = second[158 - 62]
  const c734 = last[734 - 664]
  return c83 === 'A' && c734 === 'A'
    ? 'TPSAB1'
    : c83 === 'G' && c734 === 'G' && c158 === 'G'
      ? 'TPSB2'
      : undefined
}

const FAMILIES: Family[] = [
  {
    names: /^TPS(AB1|B2)$/,
    family: 'TPSAB1/TPSB2',
    read: readTryptase,
    loci: { names: ['TPSAB1', 'TPSB2'], once: 'TPSB2' },
  },
  { names: /^CYP2D[67]$/, family: 'CYP2D6/CYP2D7', read: readCyp2d },
  { names: /^UGT2B1[57]$/, family: 'UGT2B17/UGT2B15', read: readUgt2b },
  {
    names: /^CFHR[34]$/,
    family: 'CFHR3/CFHR4',
    read: (model, bases) =>
      nearer(sense(model, bases), CFHR_LAST, ['CFHR3', 'CFHR4']),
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
  { names: /^FCGR3[AB]$/, family: 'FCGR3', read: readFcgr3 },
  { names: /^FCGR2[ABC]$/, family: 'FCGR2', read: readFcgr2 },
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
  return read && placed.every(gene => gene === read) ? read : family.family
}

// A haplotype's models, each named by `geneName`, with the names that depend on
// its other copies. It sees the copies that have a model, on any contig of the
// haplotype's file, and:
//
// 1. Where the bases of two or more copies name the locus that a chromosome has
//    one copy at, none of them is named: two beta III
// 2. The one copy that is then unnamed has the locus that the others leave,
//    where all of them have a name and exactly one locus is left: a beta I or
//    beta II beside an alpha, which is TPSAB1, is TPSB2. Two that the first rule
//    left unnamed are two, so nothing beside them is named by it
export function withHaplotypeNames(models: GeneModel[]) {
  return FAMILIES.reduce((named, { family, loci }) => {
    if (!loci) {
      return named
    }
    const { names, once } = loci
    const twice = named.filter(m => m.name === once).length > 1
    const all = named.map(m =>
      twice && m.name === once ? { ...m, name: family } : m,
    )
    const unnamed = all.filter(m => m.name === family)
    const taken = new Set(all.map(m => m.name))
    const left = only(names.filter(locus => !taken.has(locus)))
    return left && unnamed.length === 1
      ? all.map(m => (m.name === family ? { ...m, name: left } : m))
      : all
  }, models)
}
