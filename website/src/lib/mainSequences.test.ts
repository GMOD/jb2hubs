import assert from 'node:assert/strict'
import { test } from 'node:test'

import { mainSequences, parseChromSizes } from './mainSequences.ts'

const names = (text: string) => mainSequences(parseChromSizes(text))?.names

test('the chromosomes are the axes, in their usual order', () => {
  assert.deepEqual(
    names(
      'chr1\t248\nchr2\t242\nchrX\t156\nchr10\t133\nchr1_KI270706v1_random\t9\nchr6_GL000250v2_alt\t8\nchrUn_KI270302v1\t2\nchrM\t1\n',
    ),
    ['chr1', 'chr2', 'chr10', 'chrX'],
  )
})

test('numerals are read as numbers only where all are', () => {
  assert.deepEqual(names('chrIX\t40\nchrV\t50\nchrIV\t90\nchrI\t20\n'), [
    'chrI',
    'chrIV',
    'chrV',
    'chrIX',
  ])
  assert.deepEqual(names('chrX\t40\nchr2\t50\nchr1\t90\n'), [
    'chr1',
    'chr2',
    'chrX',
  ])
})

test('unplaced sequence is left out by either naming, and kept where it is all there is', () => {
  assert.deepEqual(names('chr2L\t23\nchrU\t15\nchrX\t17\n'), ['chr2L', 'chrX'])
  assert.deepEqual(names('NC_052532.1\t196\nNW_024095932.1\t10\n'), [
    'NC_052532.1',
  ])
  assert.deepEqual(names('NW_2.1\t60\nNW_1.1\t50\n'), ['NW_1.1', 'NW_2.1'])
})

test('a genome in too many pieces has no axes', () => {
  assert.equal(
    names(Array.from({ length: 5000 }, (_, i) => `s${i}\t10`).join('\n')),
    undefined,
  )
  assert.equal(names(''), undefined)
})
