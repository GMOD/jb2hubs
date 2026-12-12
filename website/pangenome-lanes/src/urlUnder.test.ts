import assert from 'node:assert'
import { test } from 'node:test'

import { isUnder } from './urlUnder.ts'

const ROOT = 'https://jbrowse.org/pangenome/'

test('a url under the root is accepted', () => {
  assert.ok(
    isUnder('https://jbrowse.org/pangenome/hprc-grch38/config.json', ROOT),
  )
  assert.ok(isUnder('https://jbrowse.org/pangenome/a/../b/config.json', ROOT))
})

test('a url that leaves the root, or is not the root origin, is refused', () => {
  for (const bad of [
    'https://jbrowse.org/pangenome/../secrets/config.json',
    'https://jbrowse.org/pangenome/%2e%2e/secrets/config.json',
    'https://jbrowse.org/pangenome/%2E%2E/secrets/config.json',
    'https://jbrowse.org/pangenome/.%2e/secrets/config.json',
    'https://jbrowse.org.evil.test/pangenome/config.json',
    'https://jbrowse.org@evil.test/pangenome/config.json',
    'https://user:pass@jbrowse.org/pangenome/config.json',
    'http://jbrowse.org/pangenome/config.json',
    'https://jbrowse.org:8443/pangenome/config.json',
    'https://jbrowse.org/pangenomes/config.json',
    '/pangenome/config.json',
    'not a url',
    '',
  ]) {
    assert.ok(!isUnder(bad, ROOT), bad)
  }
})
