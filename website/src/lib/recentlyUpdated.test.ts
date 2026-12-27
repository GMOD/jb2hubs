import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { formatDate, linkEntries } from './recentlyUpdated.ts'

describe('formatDate', () => {
  it('formats the UTC day a hub was first seen', () => {
    assert.equal(formatDate('2026-09-01T02:30:00.000Z'), 'Sep 1, 2026')
    assert.equal(formatDate('2026-09-01T23:59:59.000Z'), 'Sep 1, 2026')
  })

  it('formats a date-only NCBI release date as that day', () => {
    assert.equal(formatDate('2015-01-07'), 'Jan 7, 2015')
  })
})

describe('linkEntries', () => {
  const jbrowse = (hub: { accession: string; ucscDb?: string }) =>
    decodeURIComponent(linkEntries(hub)[0]![0])

  it('opens an assembly UCSC hosts as its UCSC genome', () => {
    assert.match(
      jbrowse({ accession: 'GCF_000001405.40', ucscDb: 'hg38' }),
      /\/ucsc\/hg38\/config/,
    )
  })

  it('opens any other from its GenArk hub', () => {
    assert.match(
      jbrowse({ accession: 'GCF_000298275.1' }),
      /\/hubs\/genark\/GCF\/000\/298\/275\/GCF_000298275\.1\/config\.json/,
    )
  })
})
