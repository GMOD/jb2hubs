import assert from 'node:assert'
import { test } from 'node:test'

import {
  BadLanesQuery,
  lanesHash,
  lanesQueryString,
  parseLanesQuery,
} from './lanesQuery.ts'

import type { LanesQuery } from './lanesQuery.ts'

const query = {
  config: 'https://jbrowse.org/pangenome/hprc-grch38/config.json',
  trackId: 'hprc_v2_1_walk_lanes',
  loc: 'chr1:196740001-196850000',
  lanes: [
    {
      haplotype: 'HG00126#2',
      label: 'skips 6.4 kb · 217 haplotypes · HG00126#2',
    },
    { haplotype: 'HG00097#1', label: 'GRCh38 · HG00097#1' },
  ],
}

test('a query reads back as written, with and without a picked lane', () => {
  assert.deepEqual(parseLanesQuery(lanesQueryString(query)), {
    ...query,
    first: undefined,
  })
  const picked = { ...query, first: 'HG00097#1' }
  assert.deepEqual(parseLanesQuery(lanesQueryString(picked)), picked)
})

test('a config off the pangenome bucket, or a query missing a part, is refused', () => {
  for (const bad of [
    { ...query, config: 'https://evil.example/config.json' },
    { ...query, trackId: '' },
    { ...query, loc: '' },
    { ...query, lanes: [] },
  ]) {
    assert.throws(() => parseLanesQuery(lanesQueryString(bad)), BadLanesQuery)
  }
  assert.throws(
    () => parseLanesQuery(`${lanesQueryString(query)}&lane=HG002%231`),
    BadLanesQuery,
  )
})

test('a config that climbs out of the bucket by dot segments or another origin is refused', () => {
  for (const config of [
    'https://jbrowse.org/pangenome/../anything/config.json',
    'https://jbrowse.org/pangenome/%2e%2e/anything/config.json',
    'https://jbrowse.org.evil.test/pangenome/config.json',
    'https://jbrowse.org@evil.test/pangenome/config.json',
    'http://jbrowse.org/pangenome/config.json',
  ]) {
    assert.throws(
      () => parseLanesQuery(lanesQueryString({ ...query, config })),
      BadLanesQuery,
      config,
    )
  }
})

test('an order and spans read back as written', () => {
  const spanned = {
    ...query,
    sort: ['HG00097#1', 'HG00126#2'],
    spans: {
      'HG00126#2': 'CM089383.1:103859431-104109631',
      'HG00097#1': 'CM094060.1:104056620-104234395[rev]',
    },
  }
  assert.deepEqual(parseLanesQuery(lanesQueryString(spanned)), {
    ...spanned,
    first: undefined,
  })
})

// a span keyed by something other than a lane may be the reference's, which
// only the config names: lanesConfig refuses one that is neither
test('a span with no stretch, or an order naming a lane not asked for, is refused', () => {
  const bads: LanesQuery[] = [
    { ...query, spans: { 'HG00126#2': '' } },
    { ...query, sort: ['HG00001#1'] },
  ]
  for (const bad of bads) {
    assert.throws(
      () => parseLanesQuery(lanesQueryString(bad)),
      BadLanesQuery,
      JSON.stringify(bad),
    )
  }
})

test('what the rows are compared with reads back as written', () => {
  assert.equal(
    parseLanesQuery(lanesQueryString({ ...query, against: 'hg38' })).against,
    'hg38',
  )
  assert.equal(parseLanesQuery(lanesQueryString(query)).against, undefined)
})

test('a row height reads back as written; one off the page or not whole is refused', () => {
  assert.deepEqual(
    parseLanesQuery(lanesQueryString({ ...query, rowHeight: 50 })),
    {
      ...query,
      first: undefined,
      rowHeight: 50,
    },
  )
  assert.equal(parseLanesQuery(lanesQueryString(query)).rowHeight, undefined)
  for (const bad of ['0', '9', '201', '50.5', 'tall', '']) {
    assert.throws(
      () => parseLanesQuery(`${lanesQueryString(query)}&rowheight=${bad}`),
      BadLanesQuery,
      bad,
    )
  }
})

test('the width names print inline from reads back as written; one not a whole number of px is refused', () => {
  assert.equal(
    parseLanesQuery(lanesQueryString({ ...query, inlineFrom: 920 })).inlineFrom,
    920,
  )
  assert.equal(parseLanesQuery(lanesQueryString(query)).inlineFrom, undefined)
  for (const bad of ['0', '-1', '50.5', 'wide', '']) {
    assert.throws(
      () => parseLanesQuery(`${lanesQueryString(query)}&inlinefrom=${bad}`),
      BadLanesQuery,
      bad,
    )
  }
})

test('the order may place the reference, by the name its span has, and nothing else that is not a lane', () => {
  const placed = {
    ...query,
    first: undefined,
    sort: ['HG00126#2', 'hg38', 'HG00097#1'],
    spans: { hg38: 'chr1:1-100', '{HG00126#2}CM1.1': 'CM1.1:1-90' },
  }
  assert.deepEqual(parseLanesQuery(lanesQueryString(placed)), placed)
  assert.throws(
    () => parseLanesQuery(lanesQueryString({ ...query, sort: ['hg38'] })),
    BadLanesQuery,
  )
})

test("the reference's row's name reads back as written, and none is sent where the config's stands", () => {
  const named = { ...query, reference: 'Reference: GRCh38' }
  assert.equal(
    parseLanesQuery(lanesQueryString(named)).reference,
    named.reference,
  )
  assert.ok(!('reference' in parseLanesQuery(lanesQueryString(query))))
})

test('a lane colour goes through the query and comes back', () => {
  const colours = {
    'HG00099#1': 'rgb(221, 125, 50)',
    'HG00320#2': 'rgb(0, 0, 0)',
  }
  const withColours = {
    ...query,
    lanes: [
      { haplotype: 'HG00099#1', label: 'CYP2D6*5' },
      { haplotype: 'HG00320#2', label: 'adds 12 kb' },
    ],
    colours,
  }
  assert.deepEqual(
    parseLanesQuery(lanesQueryString(withColours)).colours,
    colours,
  )
  // a query that names no colour comes back with none, not with an empty one
  assert.equal(
    parseLanesQuery(lanesQueryString({ ...withColours, colours: undefined }))
      .colours,
    undefined,
  )
})

test("each lane's changes read back from after the #, and a bad one is left out", () => {
  const changes = {
    'HG00126#2': [
      { look: 'deletion', start: 10, end: 6410, own: 0 },
      { look: 'replacement gain', start: 7000, end: 7031, own: 53_233 },
      { look: 'uncalled', start: 9000, end: 9400 },
      { look: 'uncalled', start: 9600, end: 9900, gap: true },
    ],
  }
  const search = lanesQueryString({ ...query, changes })
  const hash = `#${lanesHash(changes)}`
  assert.deepEqual(parseLanesQuery(search, hash).changes, changes)
  assert.deepEqual(
    parseLanesQuery(search, `${hash}&change=HG00126%232%3Ddeletion`).changes,
    changes,
  )
  assert.equal(parseLanesQuery(search).changes, undefined)
})

test("each lane's hover reads back from after the #, whatever it holds", () => {
  const about = 'Group 2: qSW5, 950 bp deletion, 1 bp = 2 & more · HG00126#2'
  const lanes = [{ haplotype: 'HG00126#2', label: 'Group 2', about }]
  const search = lanesQueryString({ ...query, lanes })
  assert.ok(!search.includes('qSW5'))
  assert.deepEqual(
    parseLanesQuery(search, `#${lanesHash({}, lanes)}`).lanes,
    lanes,
  )
})

// chr6:32,500,001-32,650,000 sent 115, and the host refused the address
test('no number of changes makes the part of the address that is sent longer', () => {
  const changes = {
    'HG00126#2': Array.from({ length: 500 }, (_, i) => ({
      look: 'replacement gain',
      start: 32_500_000 + i,
      end: 32_500_100 + i,
      own: 5000,
    })),
  }
  assert.equal(lanesQueryString({ ...query, changes }), lanesQueryString(query))
})
