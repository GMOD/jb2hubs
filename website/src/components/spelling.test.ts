import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { editDistance, suggestSpelling } from './spelling.ts'

import type { IndexEntry } from '../lib/searchIndex.ts'

function row(
  accession: string,
  commonName: string,
  scientificName: string,
): IndexEntry {
  return [accession, commonName, scientificName, '', '', 'x', 1, 0, 2020, 0, '']
}

const index = [
  row('danRer11', 'Zebrafish', 'Danio rerio'),
  row('sacCer3', "brewer's yeast", 'Saccharomyces cerevisiae'),
  row('galGal6', 'Chicken', 'Gallus gallus'),
  row('GCF_1', 'giant crab', 'Megalus maximus'),
  row('mm39', 'Mouse', 'Mus musculus'),
  row('GCF_3', 'marmot', 'Marmota marmota'),
  row('GCF_4', 'maize', 'Zea mays'),
  row('GCF_5', 'spider crab', 'Maia squinado'),
  row('GCF_2', 'gray gorilla (zebrafosh 2020)', 'Gorilla gorilla'),
]
const suggest = (query: string) => suggestSpelling(index, query.split(' '))

describe('editDistance', () => {
  it('counts a letter added, dropped, changed or swapped as one', () => {
    assert.equal(editDistance('gorila', 'gorilla', 2), 1)
    assert.equal(editDistance('gorillla', 'gorilla', 2), 1)
    assert.equal(editDistance('gorella', 'gorilla', 2), 1)
    assert.equal(editDistance('gorlila', 'gorilla', 2), 1)
  })

  it('gives up past the most asked for', () => {
    assert.equal(editDistance('gorilla', 'giraffe', 2), Infinity)
    assert.equal(editDistance('go', 'gorilla', 2), Infinity)
  })
})

describe('suggestSpelling', () => {
  it('puts one word right', () => {
    assert.equal(suggest('zebrafsh'), 'zebrafish')
    assert.equal(suggest('gorrila'), 'gorilla')
  })

  it('puts right each word of a query that is wrong', () => {
    assert.equal(suggest('sacharomyces cerevisae'), 'saccharomyces cerevisiae')
    assert.equal(suggest('mus muculus'), 'mus musculus')
  })

  it('puts right a word that is part of another name', () => {
    assert.equal(suggest('gallus galus'), 'gallus gallus')
  })

  it('takes the near word that is beside the others, not the nearest of all', () => {
    assert.equal(suggest('zea mais'), 'zea mays')
  })

  it('takes no word from an assembly label', () => {
    assert.equal(suggest('zebrafoshh'), 'zebrafish')
  })

  it('says nothing of a gene symbol, a short word or a word near none', () => {
    assert.equal(suggest('brca1'), undefined)
    assert.equal(suggest('crob'), undefined)
    assert.equal(suggest('dinosaur'), undefined)
    assert.equal(suggest('mammoth'), undefined)
  })

  it('offers only what the filter in use would show', () => {
    const mouseOnly = (entry: IndexEntry) => entry[0] === 'mm39'
    assert.equal(suggestSpelling(index, ['zebrafsh'], mouseOnly), undefined)
    assert.equal(suggestSpelling(index, ['muculus'], mouseOnly), 'musculus')
  })
})
