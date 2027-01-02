import assert from 'node:assert/strict'
import { test } from 'node:test'

import { optionNamed } from './rankOptions.ts'

const options = [
  { value: '7158:TP53BP1', label: 'TP53BP1' },
  { value: '7157:TP53', label: 'TP53' },
  {
    value: 'hg38:chr1:1000-2000',
    label: 'chr1:1000-2000',
    typed: 'chr1:1,000-2,000',
  },
]

test('text that is an option in full names it', () => {
  assert.equal(optionNamed(' tp53 ', options)?.value, '7157:TP53')
  assert.equal(
    optionNamed('chr1:1,000-2,000', options)?.label,
    'chr1:1000-2000',
  )
})

test('part of an option, or nothing, names none', () => {
  assert.equal(optionNamed('TP5', options), undefined)
  assert.equal(optionNamed('', options), undefined)
})
