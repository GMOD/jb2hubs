import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { addRelativeUris } from '@jbrowse/core/util/addRelativeUris'
import { lanePitch } from 'hubtools/lanePitch'

import {
  ConfigLacksLanes,
  bareNamesCss,
  fetchConfig,
  lanesConfig,
} from './lanesConfig.ts'

import type { LanesQuery } from './lanesQuery.ts'

const CONFIG_URL = 'https://jbrowse.org/pangenome/hprc-grch38/config.json'

const served = () => {
  const json: unknown = JSON.parse(
    readFileSync(
      new URL('../../pangenome-config/hprc-grch38.json', import.meta.url),
      'utf8',
    ),
  )
  addRelativeUris(
    typeof json === 'object' && json !== null ? { config: json } : null,
    new URL(CONFIG_URL),
  )
  return json
}

const query = {
  config: CONFIG_URL,
  trackId: 'hprc_v2_1_walk_lanes',
  loc: 'chr1:196740001-196850000',
  lanes: [
    {
      haplotype: 'HG00126#2',
      label: 'skips 6.4 kb · 217 haplotypes · HG00126#2',
    },
    { haplotype: 'HG002#1', label: 'GRCh38 · HG002#1' },
  ],
  first: 'HG002#1',
}

test('the trimmed config holds the reference and the lanes asked for, each with its genes', () => {
  const config = lanesConfig(served(), query)
  assert.deepEqual(
    config.assemblies.map(a => a.name),
    ['hg38', 'HG00126.2', 'HG002.1'],
  )
  const ids = config.tracks.map(t => t.trackId)
  for (const id of [
    'hg38_ncbiRefSeq_ucsc',
    'HG00126.2_cat_genes',
    'HG002.1_liftoff_genes',
    query.trackId,
  ]) {
    assert.ok(ids.includes(id), id)
  }
  assert.ok(!ids.includes('HG00097.1_cat_genes'))
  assert.deepEqual(
    config.plugins.map(p => p.name),
    ['GraphGenomeView'],
  )
})

test('the lane track opens only its lanes display, set to the lanes, labels and pick', () => {
  const lanes = lanesConfig(served(), query).tracks.at(-1)
  assert.ok(lanes)
  assert.deepEqual(lanes.assemblyNames, ['hg38', 'HG00126.2', 'HG002.1'])
  assert.equal(lanes.displays?.length, 1)
  const [display] = lanes.displays ?? []
  assert.deepEqual(display && 'rows' in display ? display.rows : undefined, {
    field: 'assembly',
    kept: ['HG00126#2', 'HG002#1'],
    labels: {
      'HG00126#2': 'skips 6.4 kb · 217 haplotypes · HG00126#2',
      'HG002#1': 'GRCh38 · HG002#1',
    },
    sort: ['HG002#1'],
  })
})

test('the lanes show no key of their own and no ticks', () => {
  for (const q of [query, amy1Query]) {
    const [display] = lanesConfig(served(), q).tracks.at(-1)?.displays ?? []
    assert.ok(display && 'legend' in display && 'axis' in display)
    assert.deepEqual(display.legend, { show: false })
    assert.deepEqual(display.axis, { show: false })
  }
})

test('a band is salmon, and blue where a lane is turned round, unless the track has colours of its own', () => {
  const color = (trackId: string, haplotype: string) => {
    const [display] =
      lanesConfig(served(), {
        ...query,
        trackId,
        lanes: [{ haplotype, label: haplotype }],
        first: undefined,
      }).tracks.at(-1)?.displays ?? []
    const json: unknown = JSON.parse(JSON.stringify(display))
    return json
  }
  const range = (json: unknown) =>
    /"range":(\[[^\]]*\])/.exec(JSON.stringify(json))?.[1]
  assert.equal(
    range(color('hprc_v2_1_walk_lanes', 'HG00126#2')),
    '["#ffd0c8","cornflowerblue"]',
  )
  assert.notEqual(
    range(color('hprc_c4_copies', 'HG00438#1')),
    '["#ffd0c8","cornflowerblue"]',
  )
})

test('a gene file named relative to the config reads from beside it', () => {
  const genes = lanesConfig(served(), query).tracks.find(
    t => t.trackId === 'HG00126.2_cat_genes',
  )
  assert.deepEqual(genes && 'adapter' in genes ? genes.adapter : undefined, {
    type: 'BedTabixAdapter',
    uri: 'genes/HG00126.2.genes.bed.gz',
    baseUri: CONFIG_URL,
    csi: true,
  })
})

test('a track the config lacks is refused', () => {
  assert.throws(
    () => lanesConfig(served(), { ...query, trackId: 'nope' }),
    ConfigLacksLanes,
  )
})

// The hosted config has no Cache-Control: read by default, a browser may serve
// a copy from before the lanes track was added, which no reload refreshes.
test('the config is revalidated on every read', async t => {
  const asked: (RequestInit | undefined)[] = []
  t.mock.method(globalThis, 'fetch', (_: string, init?: RequestInit) => {
    asked.push(init)
    return Promise.resolve(Response.json({ assemblies: [], tracks: [] }))
  })
  await fetchConfig(CONFIG_URL)
  assert.equal(asked[0]?.cache, 'no-cache')
})

test('a plugin loads only from under the plugin bucket', () => {
  const plugin = (name: string, esmUrl: string) => ({ name, esmUrl })
  const base = {
    assemblies: [{ name: 'hg38' }],
    tracks: [
      {
        trackId: query.trackId,
        assemblyNames: ['hg38'],
        displays: [{ type: 'MultiWaySyntenyDisplay' }],
      },
    ],
  }
  const config = lanesConfig(
    {
      ...base,
      plugins: [
        plugin('Kept', 'https://jbrowse.org/plugins/graph/index.js'),
        plugin('Climbs', 'https://jbrowse.org/plugins/../code/evil.js'),
        plugin('Encoded', 'https://jbrowse.org/plugins/%2e%2e/code/evil.js'),
        plugin('Subdomain', 'https://jbrowse.org.evil.test/plugins/a.js'),
        plugin('Userinfo', 'https://jbrowse.org@evil.test/plugins/a.js'),
        plugin('Plain', 'http://jbrowse.org/plugins/a.js'),
      ],
    },
    query,
  )
  assert.deepEqual(
    config.plugins.map(p => p.name),
    ['Kept'],
  )
})

// the page's AMY1 query: the haplotype rows kept and sorted, the reference
// spanned under the page's own assembly name
const amy1Query = {
  config: CONFIG_URL,
  trackId: 'hprc_amy1_ribbons',
  loc: 'chr1:103550001-104000000',
  lanes: [
    { haplotype: 'HG00544#2', label: 'HG00544#2' },
    { haplotype: 'HG00329#1', label: 'HG00329#1' },
  ],
  sort: ['HG00544#2', 'HG00329#1'],
  spans: {
    hg38: 'chr1:103550001-103800000',
    'HG00544#2': 'CM089383.1:103859431-104109631',
    'HG00329#1': 'JBIRDP010000050.1:11740480-12187641',
  },
}

test('the rows a page sends are kept whole: lanes, labels, order and spans', () => {
  const lanes = lanesConfig(served(), amy1Query).tracks.at(-1)
  assert.equal(lanes?.trackId, 'hprc_amy1_ribbons')
  const [display] = lanes?.displays ?? []
  assert.deepEqual(display && 'rows' in display ? display.rows : undefined, {
    field: 'assembly',
    kept: ['HG00544#2', 'HG00329#1'],
    labels: {
      hg38: 'GRCh38',
      'HG00544#2': 'HG00544#2',
      'HG00329#1': 'HG00329#1',
    },
    sort: amy1Query.sort,
    spans: amy1Query.spans,
  })
})

test('a lane naming the reference keeps it once, and the copy tracks come along', () => {
  const config = lanesConfig(served(), {
    ...amy1Query,
    lanes: [{ haplotype: 'GRCh38', label: 'GRCh38' }, ...amy1Query.lanes],
  })
  assert.deepEqual(
    config.assemblies.map(a => a.name),
    ['hg38', 'HG00329.1', 'HG00544.2'],
  )
  const ids = config.tracks.map(t => t.trackId)
  for (const id of [
    'hg38_amy1_copies',
    'HG00544.2_amy1_copies',
    'HG00329.1_amy1_copies',
  ]) {
    assert.ok(ids.includes(id), id)
  }
  const [display] = config.tracks.at(-1)?.displays ?? []
  // two haplotype lanes under the reference's
  assert.equal(
    display && 'height' in display ? display.height : undefined,
    lanePitch(true) * 3,
  )
})

test("the display's own rows settings stay under the page's, its labels merged", () => {
  const base = {
    assemblies: [{ name: 'hg38' }],
    tracks: [
      {
        trackId: 'lanes',
        assemblyNames: ['hg38'],
        displays: [
          {
            type: 'MultiWaySyntenyDisplay',
            rows: {
              field: 'piece',
              sort: ['old'],
              labels: { hg38: 'GRCh38', 'HG00544#2': 'old' },
            },
          },
        ],
      },
    ],
  }
  const [display] =
    lanesConfig(base, {
      ...amy1Query,
      trackId: 'lanes',
    }).tracks.at(-1)?.displays ?? []
  const rows =
    display && 'rows' in display
      ? (display.rows as Record<string, unknown>)
      : {}
  assert.equal(rows.field, 'piece')
  assert.deepEqual(rows.labels, {
    hg38: 'GRCh38',
    'HG00544#2': 'HG00544#2',
    'HG00329#1': 'HG00329#1',
  })
  assert.deepEqual(rows.sort, amy1Query.sort)
  assert.deepEqual(rows.spans, amy1Query.spans)
})

test('a span names a lane asked for or the reference, by any of its names', () => {
  for (const reference of ['hg38', 'GRCh38']) {
    const { [`hg38`]: span, ...rest } = amy1Query.spans
    const rows = lanesConfig(served(), {
      ...amy1Query,
      spans: { ...rest, [reference]: span },
    }).tracks.at(-1)?.displays?.[0]
    assert.ok(rows && 'rows' in rows)
  }
  assert.throws(
    () =>
      lanesConfig(served(), {
        ...amy1Query,
        spans: { ...amy1Query.spans, 'HG00001#1': 'c:1-2' },
      }),
    /a span names HG00001#1, neither a lane asked for nor hg38/,
  )
})

test("a query's row height sets the display's height per row, and none keeps the display's pitch", () => {
  const heightOf = (q: LanesQuery) => {
    const [display] = lanesConfig(served(), q).tracks.at(-1)?.displays ?? []
    return display && 'height' in display ? display.height : undefined
  }
  assert.equal(heightOf({ ...amy1Query, rowHeight: 50 }), 50 * 3)
  assert.equal(heightOf(amy1Query), lanePitch(true) * 3)
  assert.equal(heightOf(query), lanePitch(true) * 3)
})

const pgaQuery: LanesQuery = {
  config: CONFIG_URL,
  trackId: 'hprc_pga_copies',
  loc: 'chr11:61178853-61328852',
  lanes: [{ haplotype: 'HG02602#1', label: 'HG02602: 6 copies' }],
}

test('a narrow page prints the names above their rows and a wide one where the config puts them, the rest of the display as it was', () => {
  const displayOf = (namesAbove: boolean) => {
    const [display] =
      lanesConfig(served(), pgaQuery, namesAbove).tracks.at(-1)?.displays ?? []
    assert.ok(display && 'labels' in display)
    return display
  }
  const { labels: wide, ...asWide } = displayOf(false)
  const { labels: narrow, ...asNarrow } = displayOf(true)
  assert.deepEqual(wide, { lanes: { placement: 'overlay' } })
  assert.deepEqual(narrow, { lanes: { placement: 'above' } })
  assert.deepEqual(asNarrow, asWide)
})

test('names above their rows print alone, under every name the display may key the row by', () => {
  const { assemblies, labels } = lanesConfig(served(), pgaQuery, true)
  const css = bareNamesCss(assemblies, labels)
  for (const [lane, label] of [
    ['hg38', 'Reference genome: 3 copies'],
    ['HG02602#1', 'HG02602: 6 copies'],
    ['HG02602.1', 'HG02602: 6 copies'],
  ]) {
    assert.ok(
      css.includes(
        `.names-above [data-testid="multiway-lane-label-${lane}"]::before{font-size:10px;content:"${label}"}`,
      ),
      lane,
    )
  }
})

test("the reference's row takes the name the page gives it, over the config's own", () => {
  const { assemblies, labels } = lanesConfig(
    served(),
    { ...pgaQuery, reference: 'Reference: GRCh38' },
    true,
  )
  assert.equal(labels.hg38, 'Reference: GRCh38')
  assert.ok(
    bareNamesCss(assemblies, labels).includes(
      '.names-above [data-testid="multiway-lane-label-hg38"]::before{font-size:10px;content:"Reference: GRCh38"}',
    ),
  )
})

// FCGR's rows: joined to the reference, each is one contig of its genome
test('a span may name one contig of a lane asked for, whose name prints alone too', () => {
  const asked = {
    config: CONFIG_URL,
    trackId: 'hprc_fcgr_copies',
    loc: 'chr1:161495457-161775456',
    lanes: [{ haplotype: 'HG03540#2', label: 'No FCGR3B' }],
    sort: ['HG03540#2', 'hg38'],
    spans: { '{HG03540#2}JAGYVX020000002.1': 'JAGYVX020000002.1:1-9' },
  }
  const { assemblies, labels, tracks } = lanesConfig(served(), asked, true)
  const [display] = tracks.at(-1)?.displays ?? []
  assert.ok(display && 'rows' in display && 'labels' in display)
  assert.deepEqual(display.rows, {
    field: 'refName',
    kept: ['HG03540#2'],
    labels: { hg38: 'Reference genome', 'HG03540#2': 'No FCGR3B' },
    sort: asked.sort,
    spans: asked.spans,
  })
  assert.ok(
    bareNamesCss(assemblies, labels).includes(
      '.names-above [data-testid^="multiway-lane-label-{HG03540.2}"]::before{font-size:10px;content:"No FCGR3B"}',
    ),
  )
  assert.throws(
    () =>
      lanesConfig(served(), { ...asked, spans: { '{HG00001#1}c': 'c:1-2' } }),
    /neither a lane asked for nor hg38/,
  )
})

// The square of colour a row carries before its name is the one the map beside
// the graph shows for the same row, so a reader can tell which row above is
// which row below. Only the rows the graph lights have one.
test('a lane with a colour carries its square before its name, and one without carries none', () => {
  const assemblies = [{ name: 'HG00099#1' }, { name: 'HG00320#2' }]
  const labels = { 'HG00099#1': 'CYP2D6*5', 'HG00320#2': 'adds 12 kb' }
  const css = bareNamesCss(assemblies, labels, {
    'HG00099#1': 'rgb(221, 125, 50)',
  })
  const lit = css
    .split('\n')
    .filter(line => line.includes('multiway-lane-label-HG00099#1'))
  const unlit = css
    .split('\n')
    .filter(line => line.includes('multiway-lane-label-HG00320#2'))
  assert.ok(lit.length > 0 && unlit.length > 0)
  for (const line of lit) {
    assert.ok(line.includes('"CYP2D6*5"'), line)
    assert.ok(line.includes('padding-left:12px'), line)
    assert.ok(
      line.includes(
        'background:linear-gradient(rgb(221, 125, 50),rgb(221, 125, 50)) left center/8px 8px no-repeat',
      ),
      line,
    )
  }
  for (const line of unlit) {
    assert.ok(line.includes('"adds 12 kb"'), line)
    assert.ok(!line.includes('linear-gradient'), line)
  }
})
