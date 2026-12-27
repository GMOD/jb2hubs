import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { bedColumns, bedRow } from './tableToBed.ts'

describe('bedColumns', () => {
  it('leaves out the bin UCSC indexes a BED table by', () => {
    assert.deepEqual(bedColumns(['bin', 'chrom', 'chromStart', 'chromEnd']), {
      header: ['chrom', 'chromStart', 'chromEnd'],
      columns: [1, 2, 3],
    })
  })

  it('keeps every column of a table with no bin', () => {
    assert.deepEqual(
      bedColumns(['chrom', 'chromStart', 'chromEnd', 'name']).columns,
      [0, 1, 2, 3],
    )
  })

  it("puts a RepeatMasker table in BED's order, its repName as the name", () => {
    const table =
      'bin swScore milliDiv milliDel milliIns genoName genoStart genoEnd genoLeft strand repName repClass repFamily repStart repEnd repLeft id'
    const { header, columns } = bedColumns(table.split(' '))
    assert.deepEqual(header.slice(0, 5), [
      'genoName',
      'genoStart',
      'genoEnd',
      'name',
      'strand',
    ])
    assert.deepEqual(columns.slice(0, 5), [5, 6, 7, 10, 9])
  })

  it('refuses a table that is neither', () => {
    assert.throws(() => bedColumns(['bin', 'name', 'chrom']), /not a BED table/)
    assert.throws(() => bedColumns(['genoName', 'genoStart']), /no genoEnd/)
  })
})

describe('bedRow', () => {
  it('reads an escaped tab as part of its field', () => {
    assert.equal(
      bedRow('0\tchr1\t1\t2\ta\\\tb', [1, 2, 3, 4]),
      'chr1\t1\t2\ta b',
    )
  })
})
