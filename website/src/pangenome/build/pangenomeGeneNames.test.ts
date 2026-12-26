import assert from 'node:assert'
import { test } from 'node:test'

import {
  RH_EXONS,
  geneName,
  namedBySequence,
  spansToPlace,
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

test('a CYP2D6 or CYP2D7 whose exon 1 is the other gene is named neither', () => {
  const exon1 = (t: string) => `CTGGGCAACCT${t}GCTGCATGTGG`
  assert.equal(named(gene('CYP2D6', '-', [exon1('')])), 'CYP2D6')
  assert.equal(named(gene('CYP2D7', '-', [exon1('T')])), 'CYP2D7')
  assert.equal(named(gene('CYP2D7', '-', [exon1('')])), 'CYP2D6/CYP2D7')
  assert.equal(named(gene('CYP2D6', '+', [exon1('T')])), 'CYP2D6/CYP2D7')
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
