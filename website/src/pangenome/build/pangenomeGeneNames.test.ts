import assert from 'node:assert'
import { test } from 'node:test'

import {
  RH_EXONS,
  geneName,
  namedBySequence,
  spansToPlace,
  withHaplotypeNames,
} from './pangenomeGeneNames.ts'

import type { GeneModel } from './pangenomeGeneModels.ts'

const COMPLEMENT: Record<string, string> = { A: 'T', C: 'G', G: 'C', T: 'A' }
const flip = (s: string) =>
  Array.from(s, b => COMPLEMENT[b] ?? b)
    .toReversed()
    .join('')

// A model whose exons, in its own reading order, are `exons`, 10 bases apart
function gene(name: string, strand: string, exons: string[]) {
  const gap = 'N'.repeat(10)
  const sense = exons.join(gap)
  const bases = strand === '-' ? flip(sense) : sense
  const forward = strand === '-' ? exons.toReversed() : exons
  let at = 100
  const ranges = forward.map(e => {
    const range: [number, number] = [at, at + e.length]
    at += e.length + gap.length
    return range
  })
  const model: GeneModel = {
    id: 't',
    name,
    refName: 'ctg',
    start: 100,
    end: 100 + bases.length,
    strand,
    exons: ranges,
    cds: ranges,
  }
  return { model, bases }
}

// The coding exons of a gene that has, exon by exon, RHD's bases (D) or RHCE's
// (E) wherever the two differ
const rh = (from: string) =>
  RH_EXONS.map(({ length, sites }, i) => {
    const exon = Array.from({ length }, () => 'N')
    for (const s of sites) {
      exon[s.at] = from[i] === 'D' ? s.rhd : s.rhce
    }
    return exon.join('')
  })

const named = ({ model, bases }: ReturnType<typeof gene>, placed?: string[]) =>
  geneName(model, bases, placed)

const smn = (base: string, c859 = 'G') =>
  `TTACAGGGTTT${base}AGACAAAATCAAAAAGAA${c859}GAAGG`

test('SMN1 and SMN2 are told apart by c.840, on either strand', () => {
  for (const strand of ['+', '-']) {
    assert.equal(named(gene('SMN2', strand, [smn('C')])), 'SMN1')
    assert.equal(named(gene('SMN1', strand, [smn('T')])), 'SMN2')
  }
})

test('an SMN2 with c.859G>C still has its exon 7 read', () => {
  assert.equal(named(gene('SMN2', '+', [smn('T', 'C')])), 'SMN2')
})

test('an SMN gene without exon 7, or over two of them, is SMN', () => {
  assert.equal(named(gene('SMN2', '+', ['ACGTACGT'])), 'SMN')
  assert.equal(named(gene('SMN2', '+', [smn('C'), smn('T')])), 'SMN')
})

test('C4A and C4B are told apart by six residues of exon 26', () => {
  const c4a = 'GACCCCTGTCCAGTGTTAGACAGGAGC'
  const c4b = 'GACCTCTCTCCAGTGATACATAGGAGC'
  assert.equal(named(gene('C4B', '+', [c4a])), 'C4A')
  assert.equal(named(gene('C4A', '-', [c4b])), 'C4B')
  assert.equal(named(gene('C4A', '+', ['ACGT'])), 'C4')
})

test('RHD and RHCE that CAT swapped across an inversion get their own names back', () => {
  // HG01884#1, chr1:25.26-25.37 Mb
  assert.equal(named(gene('RHCE', '+', rh('DDDDDDDEDD')), ['RHD']), 'RHD')
  assert.equal(named(gene('RHD', '-', rh('EEEEEEEEEE')), ['RHCE']), 'RHCE')
})

test("an RHCE with RHD's exon 2, as the C antigen has, stays RHCE", () => {
  assert.equal(named(gene('RHCE', '-', rh('EDEEEEEEEE')), ['RHCE']), 'RHCE')
})

test("a gene in RHD's place with RHCE's exons 4 to 7 is named neither", () => {
  assert.equal(named(gene('RHD', '+', rh('DDDEEEEEDD')), ['RHD']), 'RHD/RHCE')
})

test('an exon CAT split leaves the other exons to name the gene', () => {
  const exons = rh('DDDDDDDEDD')
  const split = [
    ...exons.slice(0, 3),
    exons[3]!.slice(0, 9),
    exons[3]!.slice(9),
    ...exons.slice(4),
  ]
  assert.equal(named(gene('RHCE', '+', split), ['RHD']), 'RHD')
})

test('where the walk places neither gene the sequence names it', () => {
  assert.equal(named(gene('RHD', '+', rh('DDDDDDDEDD'))), 'RHD')
})

// Exon 1 of GRCh38's CYP2D6 and CYP2D7
const EXON_1_OF_6 =
  'ATGGGGCTAGAAGCACTGGTGCCCCTGGCCGTGATAGTGGCCATCTTCCTGCTCCTGGTGGACCTGATGCACCGGCGCCAACGCTGGGCTGCACGCTACCCACCAGGCCCCCTGCCACTGCCCGGGCTGGGCAACCTGCTGCATGTGGACTTCCAGAACACACCATACTGCTTCGACCAG'
const EXON_1_OF_7 =
  'ATGGGGCTAGAAGCACTGGTGCCCCTGGCCATGATAGTGGCCATCTTCCTGCTCCTGGTGGACCTGATGCACCGGCACCAACGCTGGGCTGCACGCTACCCGCCAGGTCCCCTGCCACTGCCCGGGCTGGGCAACCTTGCTGCATGTGGACTTCCAGAACACACCATACTGCTTCGACCAG'
const cyp2d = (name: string, strand: string, ...exons: string[]) =>
  named(gene(name, strand, exons))

test('a CYP2D6 or CYP2D7 whose exon 1 is the other gene is named neither', () => {
  assert.equal(cyp2d('CYP2D6', '-', EXON_1_OF_6), 'CYP2D6')
  assert.equal(cyp2d('CYP2D7', '-', EXON_1_OF_7), 'CYP2D7')
  assert.equal(cyp2d('CYP2D7', '-', EXON_1_OF_6), 'CYP2D6/CYP2D7')
  assert.equal(cyp2d('CYP2D6', '+', EXON_1_OF_7), 'CYP2D6/CYP2D7')
})

test('the T that CYP2D7 has more in exon 1 does not name a copy alone', () => {
  // CYP2D6*15 has it, on NA19240#1, and the CYP2D7 of NA18976#1 lacks it
  const more = EXON_1_OF_6.replace('GCAACCTGC', 'GCAACCTTGC')
  const less = EXON_1_OF_7.replace('GCAACCTTGC', 'GCAACCTGC')
  assert.equal(more.length, EXON_1_OF_7.length)
  assert.equal(cyp2d('CYP2D6', '-', more), 'CYP2D6')
  assert.equal(cyp2d('CYP2D7', '-', less), 'CYP2D7')
})

test('a CYP2D6 with the exon 9 of CYP2D7 and a T at c.100 is CYP2D6*36, unless it is a CYP2D6*4', () => {
  const T100 = EXON_1_OF_6.replace('GCTACCCACC', 'GCTACTCACC')
  // the end of intron 3, before exon 4
  const intron3 = (base: string) => `CCCACCCCCA${base}GACGCCCCTTTCG`
  const exon9 = {
    of6: 'TTCAGCTTCTCGGTGCCCACTGGACAGCCCCGGCCCAGCCACCATGGTGTCTTTGCTTTCCTGGTGAGCC',
    of7: 'TTCAGCTTCTCCGTGGCCGCCGGACAGCCCCGGCCCAGCCACTCTCGTGTCGTCAGCTTTCTGGTGACCC',
  }
  assert.notEqual(T100, EXON_1_OF_6)
  for (const strand of ['+', '-']) {
    assert.equal(
      cyp2d('CYP2D6', strand, T100, intron3('G'), exon9.of7),
      'CYP2D6*36',
    )
  }
  assert.equal(cyp2d('CYP2D6', '-', T100, intron3('G'), exon9.of6), 'CYP2D6')
  assert.equal(cyp2d('CYP2D6', '-', T100, intron3('A'), exon9.of7), 'CYP2D6')
  assert.equal(
    cyp2d('CYP2D6', '-', EXON_1_OF_6, intron3('G'), exon9.of7),
    'CYP2D6',
  )
  // a CYP2D7, though it had that T
  assert.equal(
    cyp2d(
      'CYP2D7',
      '-',
      EXON_1_OF_7.replace('GCTACCCGCC', 'GCTACTCACC'),
      intron3('G'),
      exon9.of7,
    ),
    'CYP2D7',
  )
  // CYP2D6*68, which aligns best to CYP2D7
  assert.equal(
    cyp2d('CYP2D7', '-', T100, intron3('G'), exon9.of7),
    'CYP2D6/CYP2D7',
  )
  // the name stands in a file that is read again
  assert.equal(geneName(gene('CYP2D6*36', '-', [exon9.of7]).model), 'CYP2D6*36')
})

test('UGT2B17 and UGT2B15 are read at both ends, and a gene with the ends of two is neither', () => {
  const start = {
    of17: 'ATGTCTCTGAAATGGATGTCAGTCTTTCTGCTGATGCAGCTCAGTTGTTACTTTAGCTCTGGGAGTTGTGGAAAGGTGCTGGTGTGGCCCACAG',
    of15: 'ATGTCTCTGAAATGGACGTCAGTCTTTCTGCTGATACAGCTCAGTTGTTACTTTAGCTCTGGAAGCTGTGGAAAGGTGCTAGTGTGGCCCACAG',
  }
  const end = {
    of17: 'GGCAACTATGATATTTATGATCACAAAATGTTGCCTGTTTTGTTTCCGAAAGCTTGCCAAAACAGGAAAGAAGAAGAAAAGGGATTAG',
    of15: 'GGCAACTGTGATATTTATCATCACAAAATTTTGCCTGTTTTGTTTCCGAAAGCTTGCCAAAAAAGGAAAGAAGAAGAAAAGAGATTAG',
  }
  const ugt2b = (name: string, ...exons: string[]) =>
    named(gene(name, '-', exons))
  assert.equal(ugt2b('UGT2B17', start.of17, end.of17), 'UGT2B17')
  // NA19776#1, whose UGT2B15 CAT names UGT2B17
  assert.equal(ugt2b('UGT2B17', start.of15, end.of15), 'UGT2B15')
  // HG04160#1
  assert.equal(ugt2b('UGT2B17', start.of17, end.of15), 'UGT2B17/UGT2B15')
})

test('CFHR3 and CFHR4 are told by their last exon', () => {
  const last = {
    of3: 'ATGAATAAAAATAACATAAAGTTAAAAGGAAGAAGTGACAGAAAATATTATGCAAAAACAGGGGATACCATTG',
    of4: 'ATGAATAAAAATAACATACAGTTAAAAGGAAAAAGTGACATAAAATATTATGCAAAAACAGGGGATACCATTG',
  }
  assert.equal(named(gene('CFHR3', '+', [last.of3])), 'CFHR3')
  // HG00272#2, whose CFHR4 CAT names CFHR3
  assert.equal(named(gene('CFHR3', '+', [last.of4])), 'CFHR4')
})

test('FCGR3A and FCGR3B are told by four bases, one of which may be hidden, and a gene with some of each is neither', () => {
  const sites = [
    ['AATGGCAAAG', 'G', 'A', 'CAGGAAGTAT'],
    ['TTCTGACTTC', 'T', 'C', 'ACATTCCAAA'],
    ['TCATCATTCT', 'T', 'C', 'TCCACCTGGG'],
    ['GACAAACATT', 'C', 'T', 'GAAGCTCAAC'],
  ]
  const fcgr3 = (read: string) =>
    named(
      gene(
        'FCGR3A',
        '-',
        sites.map(
          ([left, a, b, right], i) =>
            `${left}${read[i] === 'A' ? a : read[i] === 'B' ? b : 'NN'}${right}`,
        ),
      ),
    )
  assert.equal(fcgr3('AAAA'), 'FCGR3A')
  assert.equal(fcgr3('BBBB'), 'FCGR3B')
  assert.equal(fcgr3('B-BB'), 'FCGR3B')
  assert.equal(fcgr3('ABBB'), 'FCGR3')
  assert.equal(fcgr3('B--B'), 'FCGR3')
})

test('an FCGR2 is read at both ends, and a gene with the ends of two is named for both', () => {
  // exon 3 of FCGR2A, and its bases where FCGR2B and FCGR2C differ
  const exon3 =
    'CAGCTCCCCCAAAGGCTGTGCTGAAACTTGAGCCCCCGTGGATCAACGTGCTCCAGGAGGACTCTGTGACTCTGACATGCCAGGGGGCTCGCAGCCCTGAGAGCGACTCCATTCAGTGGTTCCACAATGGGAATCTCATTCCCACCCACACGCAGCCCAGCTACAGGTTCAAGGCCAACAACAATGACAGCGGGGAGTACACGTGCCAGACTGGCCAGACCAGCCTCAGCGACCCTGTGCATCTGACTGTGCTTTCCG'
  const bc = { 28: 'C', 36: 'A', 81: 'G', 86: 'A', 90: 'A', 256: 'T' }
  const headBC = Array.from(
    exon3,
    (base, i) => (bc as Record<number, string>)[i] ?? base,
  ).join('')
  const before = (a: boolean) =>
    `GGCTATTTTAAA${a ? 'A' : 'G'}CTGGTTAAAGTTNNAGTTTCTGTTTG${a ? 'A' : 'G'}TGACTTGAAACT`
  const last = (c818: string) => `CATCAGAAAGAGACAAC${c818}TGAAGAAACCAACA`
  const lastB = 'AACACAATCACCTATTCACTTCTCATG'
  const fcgr2 = (...exons: string[]) => named(gene('FCGR2A', '+', exons))
  assert.equal(fcgr2(exon3, before(true), last('T')), 'FCGR2A')
  assert.equal(fcgr2(headBC, before(false), last('C')), 'FCGR2C')
  assert.equal(fcgr2(headBC, lastB), 'FCGR2B')
  assert.equal(fcgr2(exon3, before(false), last('C')), 'FCGR2A/FCGR2C')
  assert.equal(fcgr2(headBC, before(true), last('T')), 'FCGR2C/FCGR2A')
  // c.818 alone is no fusion
  assert.equal(fcgr2(exon3, before(true), last('C')), 'FCGR2A')
  assert.equal(fcgr2(headBC), 'FCGR2')
  assert.equal(fcgr2(exon3, lastB), 'FCGR2')
})

// The coding exons of a tryptase copy, 61, 172, 266, 164 and 165 bases, by its
// bases at c.83, c.158 and c.734
const tryptase = (
  sites: string,
  { name = 'TPSAB1', strand = '-', second = 172 } = {},
) => {
  const [c83, c158, c734] = Array.from(sites)
  const at = (length: number, bases: Record<number, string | undefined>) =>
    Array.from({ length }, (_, i) => bases[i] ?? 'N').join('')
  return gene(name, strand, [
    at(61, {}),
    at(second, { 21: c83, 96: c158 }),
    at(266, {}),
    at(164, {}),
    at(165, { 70: c734 }),
  ])
}
const ALPHA = 'AGA'
const BETA_III = 'GGG'
// beta I and beta II are alike at these three
const BETA = 'GCG'
// One haplotype's copies, each by its bases, all under the name CAT gives
const tryptases = (...copies: string[]) =>
  withHaplotypeNames(
    copies.map(sites => {
      const copy = tryptase(sites)
      return { ...copy.model, name: named(copy) }
    }),
  ).map(m => m.name)

test('an alpha-tryptase is TPSAB1 and a beta III is TPSB2, whichever CAT says and on either strand', () => {
  for (const strand of ['+', '-']) {
    // HG00126#2's, which CAT names TPSB2
    assert.equal(named(tryptase(ALPHA, { name: 'TPSB2', strand })), 'TPSAB1')
    // three alphas have beta I's and beta II's base at c.158
    assert.equal(named(tryptase('ACA', { name: 'TPSB2', strand })), 'TPSAB1')
    assert.equal(named(tryptase(BETA_III, { strand })), 'TPSB2')
  }
})

test('one of the two bases of alpha names no gene', () => {
  // NA18959#1's beta II
  assert.equal(named(tryptase('GCA')), 'TPSAB1/TPSB2')
  // HG00235#2's
  assert.equal(named(tryptase('ACG')), 'TPSAB1/TPSB2')
  // nor is a copy with one of them and c.158G a beta III
  assert.equal(named(tryptase('GGA')), 'TPSAB1/TPSB2')
  assert.equal(named(tryptase('AGG')), 'TPSAB1/TPSB2')
})

test('a beta I or beta II alone on its haplotype is named neither', () => {
  assert.deepEqual(tryptases(BETA), ['TPSAB1/TPSB2'])
})

test('a tryptase whose exons are not of the lengths read is named neither', () => {
  assert.equal(named(tryptase(ALPHA, { second: 171 })), 'TPSAB1/TPSB2')
})

test('the one tryptase the bases leave unnamed has the locus the others leave', () => {
  assert.deepEqual(tryptases(BETA, ALPHA), ['TPSB2', 'TPSAB1'])
  assert.deepEqual(tryptases(BETA_III, BETA), ['TPSB2', 'TPSAB1'])
  assert.deepEqual(tryptases(BETA, ALPHA, ALPHA), ['TPSB2', 'TPSAB1', 'TPSAB1'])
})

test('two unnamed tryptases stay unnamed, whatever is beside them', () => {
  const both = 'TPSAB1/TPSB2'
  assert.deepEqual(tryptases(BETA, BETA), [both, both])
  assert.deepEqual(tryptases(BETA, BETA, ALPHA), [both, both, 'TPSAB1'])
})

test('a tryptase stays unnamed where the others have both loci', () => {
  assert.deepEqual(tryptases(BETA_III, BETA, ALPHA), [
    'TPSB2',
    'TPSAB1/TPSB2',
    'TPSAB1',
  ])
})

test('of two beta III on a haplotype neither is named, nor a copy beside them by what is left', () => {
  const both = 'TPSAB1/TPSB2'
  // HG02109#2's
  assert.deepEqual(tryptases(BETA_III, BETA_III), [both, both])
  assert.deepEqual(tryptases(BETA_III, BETA_III, BETA), [both, both, both])
  assert.deepEqual(tryptases(BETA_III, BETA_III, ALPHA), [both, both, 'TPSAB1'])
})

test('two alphas are both TPSAB1, and the one copy beside them is TPSB2', () => {
  assert.deepEqual(tryptases(ALPHA, ALPHA), ['TPSAB1', 'TPSAB1'])
  // HG00280#2's
  assert.deepEqual(tryptases(BETA, ALPHA, ALPHA), ['TPSB2', 'TPSAB1', 'TPSAB1'])
})

test('a gene of another family is not named by what is left', () => {
  const smn2 = { ...gene('SMN', '+', ['ACGT']).model }
  assert.deepEqual(
    withHaplotypeNames([smn2, { ...smn2, name: 'SMN1' }]).map(m => m.name),
    ['SMN', 'SMN1'],
  )
})

test('a copy of AMY1 has no letter, and other genes keep their names', () => {
  assert.equal(named(gene('AMY1C', '+', ['ACGT'])), 'AMY1')
  for (const name of ['AMY2A', 'SMNDC1', 'C4BPA', 'RHAG', 'RHCG']) {
    const g = gene(name, '+', ['ACGT'])
    assert.equal(namedBySequence(g.model), false)
    assert.equal(named(g), name)
  }
})

test('a model to be read without its bases throws', () => {
  const { model } = gene('SMN1', '+', [smn('C')])
  assert.throws(() => geneName(model), /was given no bases/)
  assert.throws(() => geneName(model, 'ACGT'), /was given 4 bases/)
})

test('only the genes that need a place are placed', () => {
  const { model } = gene('SMN1', '+', ['ACGT'])
  assert.equal(spansToPlace([model]).size, 0)
  assert.deepEqual(
    [...spansToPlace([{ ...model, name: 'RHCE' }]).keys()],
    ['RHD', 'RHCE'],
  )
})
