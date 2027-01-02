import assert from 'node:assert/strict'
import { test } from 'node:test'

import { optionNamed } from './rankOptions.ts'

const options = [
  { value: '7158:TP53BP1', label: 'TP53BP1' },
  { value: '7157:TP53', label: 'TP53' },
]

test('text that is an option in full names it', () => {
  assert.equal(optionNamed(' tp53 ', options)?.value, '7157:TP53')
  assert.equal(optionNamed('7158:TP53BP1', options)?.label, 'TP53BP1')
})

test('part of an option, or nothing, names none', () => {
  assert.equal(optionNamed('TP5', options), undefined)
  assert.equal(optionNamed('', options), undefined)
})
