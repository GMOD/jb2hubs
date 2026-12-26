import assert from 'node:assert'
import { test } from 'node:test'

import {
  backwardWalks,
  invertedAlleles,
  packRecord,
  parseShown,
  stateKey,
} from './pangenomeSvStatesWriter.ts'

test('an allele near the reference length is the reference structure', () => {
  assert.equal(stateKey(0, false), '0')
  assert.equal(stateKey(-46, false), '0')
  assert.equal(stateKey(49, false), '0')
  // an inversion moves no length, so nothing else would record it
  assert.equal(stateKey(0, true), 'v')
})

test('a larger change keys on its size, to two significant figures', () => {
  assert.equal(stateKey(-1716, false), '-1700')
  assert.equal(stateKey(-1740, false), '-1700')
  assert.equal(stateKey(-84_684, false), '-85000')
  assert.equal(stateKey(5600, false), '+5600')
  // two repeat units is a different state from one
  assert.notEqual(stateKey(11200, false), stateKey(5600, false))
})

test('a record packs to one character per haplotype, commonest state first', () => {
  const packed = packRecord({
    refLength: 1716,
    alleleLengths: [1716, 1, 1716, 5600],
    inverted: false,
    calls: ['0|1', '1|1', '0|0', '2|3', '.'],
  })
  // allele 1 deletes 1715 bp and three haplotypes carry it, allele 3 adds 3884
  // and one does; allele 2 changes no length, so it is the reference structure
  assert.equal(packed.states, '1:-1700,2:+3900')
  assert.equal(packed.genotypes, ['01', '11', '00', '02', '..'].join(''))
})

test('an inversion is its own state, however its alleles are called', () => {
  const packed = packRecord({
    refLength: 300,
    alleleLengths: [300, 300],
    inverted: true,
    calls: ['0|1'],
  })
  assert.equal(packed.states, 'v:inv')
  assert.equal(packed.genotypes, '0v')
})

// cattle's callset: vg deconstruct writes one haploid column per assembly
test('a haploid callset packs one character per sample', () => {
  const packed = packRecord({
    refLength: 6618,
    alleleLengths: [6618, 1058, 6618],
    inverted: false,
    calls: ['1', '0', '.', '2'],
    ploidy: 1,
  })
  assert.equal(packed.states, '1:-5600')
  assert.equal(packed.genotypes, '10.0')
})

test('an ALT walking a node against the reference is an inversion', () => {
  assert.deepEqual(invertedAlleles('>1>2>4,>1<3>4,>1>4'), [false, true, false])
  assert.deepEqual(invertedAlleles('<9<7<5,<9>8<5'), [false, true])
  const packed = packRecord({
    refLength: 300,
    alleleLengths: [300, 300, 1],
    inverted: invertedAlleles('>1>2>4,>1<2>4,>1>4'),
    calls: ['1', '2', '0'],
    ploidy: 1,
  })
  assert.equal(packed.states, '1:-300,v:inv')
  assert.equal(packed.genotypes, 'v10')
})

// Arabidopsis's merge2vcf walks: `*` is an empty allele, and an inversion
// steps through TAIR10's segments, or a new one, backwards. At tomato
// chr2:16,565,639 it is Micro-Tom's own assembly that was called with one, and
// pimpinellifolium_LA1589 took the reference's three segments
test('a minigraph walk that runs backwards is an inversion, the first one too', () => {
  assert.deepEqual(backwardWalks('>s23579,<s23579'), [false, true])
  assert.deepEqual(backwardWalks('>s4789,<s188391'), [false, true])
  assert.deepEqual(backwardWalks('*,>s143101>s143102>s143103'), [false, false])
  const packed = packRecord({
    refLength: 117,
    alleleLengths: [120, 117],
    inverted: backwardWalks('<s1615436,>s108321>s108322>s108323'),
    calls: ['0', '1'],
    ploidy: 1,
  })
  assert.equal(packed.genotypes, 'v0')
})

// mouse chr12:23,864,871, where C57BL_6NJ's route is 130 kb short over N, and
// tomato chr1:12,244,784, where habrochaites has bases its route lacks
test("each call is stated as the haplotype's own sequence shows it", () => {
  const packed = packRecord({
    refLength: 129_917,
    alleleLengths: [129_917, 1, 129_917],
    inverted: [false, false, true],
    calls: ['1', '1', '1', '0', '0', '.', '2'],
    ploidy: 1,
    shown: parseShown(['=', '.', '7790', '.', '-2198', '=', '=']),
  })
  assert.equal(packed.states, '1:+7800,2:-130000,3:-2200,v:inv')
  assert.equal(packed.genotypes, '2.1.3.v')
})

test('an inverted route is an inversion only where the haplotype has its sequence', () => {
  const packed = packRecord({
    refLength: 6000,
    alleleLengths: [6000, 6000, 300],
    inverted: [false, true, true],
    calls: ['1', '1', '2', '2', '2'],
    ploidy: 1,
    shown: parseShown(['=', '-20', '=', '10', '-5000']),
  })
  assert.equal(packed.states, '1:-5000,2:-5700,v:inv')
  assert.equal(packed.genotypes, 'v.2.1')
})

// mouse chr11:34,561,728, a site of 0 bp, where mm39's own assembly was called
// with 2,521 bp. PWK_PhJ read "2.5 kb shorter" by it
test("a site's length is the reference's, not that of the reference assembly's call", () => {
  const packed = packRecord({
    refLength: 0,
    alleleLengths: [2521, 0],
    inverted: false,
    calls: ['0', '1', '1'],
    ploidy: 1,
    shown: parseShown(['=', '=', '-430']),
  })
  assert.equal(packed.states, '1:+2500,2:-430')
  assert.equal(packed.genotypes, '102')
})

test('an answer is an equals sign, a dot or a whole number', () => {
  assert.throws(() => parseShown(['x']), /no answer/)
  assert.throws(() => parseShown(['']), /no answer/)
})
