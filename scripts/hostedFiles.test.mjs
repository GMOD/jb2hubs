// A fault planted for each rule of hostedFiles.mjs, in facts that pass without it.
// checkHostedFiles.test.mjs plants what can go wrong in gathering them.
// Run: node --test scripts/hostedFiles.test.mjs

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'

import {
  filesOffered,
  filesRead,
  judge,
  report,
  table,
} from './hostedFiles.mjs'

const demos = 'https://jbrowse.org/demos'
const fly = `${demos}/fly/fly`
const mouse = `${demos}/mouse/mouse`
const flyConfig = 'https://jbrowse.org/pangenome/fly/config.json'
const mouseConfig = `${demos}/mouse/config.json`
const page = 'jb2hubs/website/src/dataset.ts'
const plugin = 'the graph plugin at …/latest'

const changes = table(`# kinds and versions as gfa-to-tabix's table has them
kind	version	gfa-tabix	bandage-core	graph-plugin	change
index	6.0.0	.	.	.	turned segments
walks	6.8.0	14.5.0	40.1.0	14.5.0	lines end at gaps
tier	6.8.0	.	.	.	no links at gaps
bubbles	6.8.0	.	.	.	no alleles with a gap
events	6.8.0	.	.	.	none over a gap
from-gaf	6.8.1	none	40.1.3	.	a base between two alignments
bubbles	6.8.2	.	40.1.5	.	alleles with a gap counted
`)
const row = (hosted_url, builder, command, source = 'graph.gfa.gz') => ({
  hosted_url,
  builder,
  command,
  source,
  evidence: '',
})
const graphTrack = (walksUri, uri) => ({
  trackId: 'graph',
  adapter: {
    type: 'GfaTabixAdapter',
    walksUri,
    coarse: { uri, aboveBpPerPx: 1000 },
  },
})
const bubbleTrack = uri => ({
  trackId: 'bubbles',
  adapter: { type: 'MinigraphBubbleAdapter', uri },
})
const tierTrack = (uri, coarse) => ({
  trackId: 'tier',
  adapter: { type: 'GfaTabixAdapter', uri, coarse },
})
const place = (name, reader, text, base) => ({
  name,
  base,
  reader,
  texts: [text],
  reads: [...filesRead(text, base).keys()],
})
const config = (name, ...tracks) =>
  place(name, plugin, JSON.stringify({ tracks }), name)

// Two graphs whose files were made by different releases, the second a minigraph one,
// whose walks are from-gaf's and whose bubbles are gfatools', all of them up to date
const good = () => ({
  places: [
    config(
      flyConfig,
      graphTrack(`${fly}.dm6`, `${fly}.fold10000`),
      tierTrack(`${fly}.fold10000`, {
        uri: 'https://jbrowse.org/pangenome/../demos/fly/fly.fold10000',
        aboveBpPerPx: 0,
      }),
      bubbleTrack(`${fly}.bubbles.bed.gz`),
    ),
    config(
      mouseConfig,
      graphTrack(`${mouse}.mm39`, 'mouse.fold10000'),
      bubbleTrack('mouse.bubbles.bed.gz'),
    ),
    place(
      page,
      'the site',
      `walksUrl: '${fly}.dm6.walks.gz', movedCopiesUrl: '${fly}.dm6.moved-copies.v1.bed.gz'`,
    ),
  ],
  rows: [
    row(`${fly}.dm6.walks.gz`, 'gfa-to-tabix 6.8.0', '--walks --gaps gaps.bed'),
    row(`${fly}.fold10000.graph.bed.gz`, 'gfa-to-tabix 6.8.0', 'fold'),
    row(`${fly}.bubbles.bed.gz`, 'gfa-to-tabix 6.8.2 (release)', 'bubbles'),
    row(`${fly}.dm6.moved-copies.v1.bed.gz`, 'movedCopies.py', 'list'),
    row(
      `${mouse}.mm39.walks.gz`,
      'gfa-to-tabix 6.8.1',
      'gfa-to-tabix from-gaf ; --walks --gaps gaps.bed',
    ),
    row(`${mouse}.fold10000.graph.bed.gz`, 'gfa-to-tabix 6.8.2', 'fold'),
    row(`${mouse}.bubbles.bed.gz`, 'gfatools 0.5-r296-dirty', 'bubble'),
  ],
  changes,
  headers: {
    [`${fly}.dm6.walks.gz`]: '#walks\tformat:i:8\tnRuns:i:7',
    [`${mouse}.mm39.walks.gz`]: '#walks\tformat:i:8\tnRuns:i:9620',
  },
  readers: {
    'the site': { 'gfa-tabix': '14.5.0', 'bandage-core': '40.1.1' },
    [plugin]: {
      'graph-plugin': '14.5.2',
      'gfa-tabix': '14.5.0',
      'bandage-core': '40.1.3',
    },
  },
  published: {
    'gfa-tabix': '14.5.0',
    'bandage-core': '40.1.4',
    'graph-plugin': '14.5.2',
  },
  readmes: Object.fromEntries([
    ...[
      'dm6.walks.gz',
      'fold10000.graph.bed.gz',
      'bubbles.bed.gz',
      'dm6.moved-copies.v1.bed.gz',
    ].map(end => [
      `${fly}.${end}`,
      '  fly.dm6.walks.gz (+ .idx)  the walks\n  fly.fold10000.graph.bed.gz\n  fly.bubbles.bed.gz.\n  fly.dm6.moved-copies.v1.bed.gz',
    ]),
    ...['mm39.walks.gz', 'fold10000.graph.bed.gz', 'bubbles.bed.gz'].map(
      end => [
        `${mouse}.${end}`,
        'The mouse files:\n    .mm39.walks.gz and its .idx\n    .fold10000.graph.bed.gz\n    .bubbles.bed.gz\n',
      ],
    ),
  ]),
  exceptions: [],
})

const rowOf = (known, end) => known.rows.find(r => r.hosted_url.endsWith(end))
const except = (known, file, allows) =>
  known.exceptions.push({ file, allows, reason: 'why' })
const withdraw = known =>
  (known.changes = changes.map(c =>
    c.version === '6.8.2' ? { ...c, change: `withdrawn: ${c.change}` } : c,
  ))

test('files made by different releases are up to date where no later one changed their kind', () => {
  const { faults, needless, waits } = judge(good())
  assert.deepEqual([faults, needless], [[], []])
  // neither a reader to come nor one that no version is yet fails anything
  assert.deepEqual(waits, [
    '@jbrowse/bandage-core 40.1.5, which shows what gfa-to-tabix 6.8.2 changed in bubbles files, is to come',
    'no @gmod/gfa-tabix shows what gfa-to-tabix 6.8.1 changed in from-gaf files yet',
  ])
})

test('a release that changes walks alone puts every walk file out of date, and no other', () => {
  const known = good()
  known.changes = [...changes, { ...changes[1], version: '6.10.0' }]
  assert.deepEqual(
    [...new Set(judge(known).faults.map(f => `${f.file} ${f.what}`))],
    [
      [`${fly}.dm6`, '6.8.0'],
      [`${mouse}.mm39`, '6.8.1'],
    ].map(
      ([stem, version]) =>
        `${stem}.walks.gz out of date: gfa-to-tabix ${version} made it, and 6.10.0 changed walks: lines end at gaps`,
    ),
  )
})

// What each plant is, how it is put in, the file or place at fault, the rule an exception
// for it names, and what the fault says
const plants = [
  [
    'a tier of 6.4.1, which 6.8.0 changed',
    k =>
      (rowOf(k, 'mouse.fold10000.graph.bed.gz').builder = 'gfa-to-tabix 6.4.1'),
    `${mouse}.fold10000.graph.bed.gz`,
    '6.8.0',
    /out of date: gfa-to-tabix 6\.4\.1 made it, and 6\.8\.0 changed tier: no links at gaps/,
  ],
  [
    "walks read by a new release from an old from-gaf's GFA",
    k =>
      (rowOf(k, 'mm39.walks.gz').source =
        "a graph 9.9.9 ; W lines by gfa-to-tabix 6.6.0's from-gaf"),
    `${mouse}.mm39.walks.gz`,
    '6.8.1',
    /6\.6\.0 made it, and 6\.8\.1 changed from-gaf/,
  ],
  [
    'walks read from a from-gaf GFA of no named release',
    k =>
      Object.assign(rowOf(k, 'mm39.walks.gz'), {
        source: 'walks.gfa.gz from from-gaf',
        command: '--walks --gaps gaps.bed',
      }),
    `${mouse}.mm39.walks.gz`,
    'recorded',
    /names no release of gfa-to-tabix that made its from-gaf/,
  ],
  [
    'a row that names no release',
    k => (rowOf(k, 'fly.bubbles.bed.gz').builder = 'gfa-to-tabix main 16724b8'),
    `${fly}.bubbles.bed.gz`,
    'recorded',
    /names no release of gfa-to-tabix that made its bubbles: gfa-to-tabix main 16724b8/,
  ],
  [
    'a tier that gfatools is said to have made',
    k => (rowOf(k, 'fly.fold10000.graph.bed.gz').builder = 'gfatools 0.5-r296'),
    `${fly}.fold10000.graph.bed.gz`,
    'recorded',
    /names no release/,
  ],
  [
    'a file with no row',
    k => k.rows.splice(1, 1),
    `${fly}.fold10000.graph.bed.gz`,
    'recorded',
    /no row in hosted-files\.tsv says how it was built/,
  ],
  [
    'a list of moved copies with no row',
    k => k.rows.splice(k.rows.indexOf(rowOf(k, 'moved-copies.v1.bed.gz')), 1),
    `${fly}.dm6.moved-copies.v1.bed.gz`,
    'recorded',
    /no row in hosted-files\.tsv says how it was built/,
  ],
  [
    'a file with two rows',
    k => k.rows.push({ ...k.rows[0] }),
    `${fly}.dm6.walks.gz`,
    'recorded',
    /two rows in hosted-files\.tsv/,
  ],
  [
    'a kind that the table lacks',
    k => (k.changes = changes.filter(c => c.kind !== 'from-gaf')),
    `${mouse}.mm39.walks.gz`,
    'dated',
    /has no row for from-gaf/,
  ],
  [
    'a file of a release whose files are withdrawn, up to the next change',
    k => {
      withdraw(k)
      rowOf(k, 'fly.bubbles.bed.gz').builder = 'gfa-to-tabix 6.8.4'
    },
    `${fly}.bubbles.bed.gz`,
    'withdrawn',
    /not to be read: gfa-to-tabix 6\.8\.4 made it, and the bubbles output of 6\.8\.2 is withdrawn: alleles/,
  ],
  [
    'a walk file with no nRuns that its row says has the gaps marked',
    k => (k.headers[`${fly}.dm6.walks.gz`] = '#walks\tformat:i:8'),
    `${fly}.dm6.walks.gz`,
    'header',
    /its header has no nRuns:i:, and its row's command read a list of gaps/,
  ],
  [
    'a walk file made anew with no list of gaps',
    k => {
      k.headers[`${fly}.dm6.walks.gz`] = '#walks\tformat:i:8'
      rowOf(k, 'dm6.walks.gz').command = '--walks --refs dm6'
    },
    `${fly}.dm6.walks.gz`,
    'header',
    /read no list of gaps, and its evidence doesn't say/,
  ],
  [
    'a README that names only the file made from it',
    k =>
      (k.readmes[`${fly}.dm6.walks.gz`] =
        'fly.dm6.walks.gz.confirmed.events.gz'),
    `${fly}.dm6.walks.gz`,
    'readme',
    /no README hosted beside it names it/,
  ],
  [
    'a site locked to a gfa-tabix that ignores the marks',
    k => (k.readers['the site']['gfa-tabix'] = '14.4.2'),
    page,
    'readers',
    /the site has @gmod\/gfa-tabix 14\.4\.2, and what gfa-to-tabix 6\.8\.0 changed in walks files needs 14\.5\.0/,
  ],
  [
    'a config that pins an old graph plugin',
    k => {
      k.places[0].reader = 'the graph plugin at …/14.4.0'
      k.readers['the graph plugin at …/14.4.0'] = {
        ...k.readers[plugin],
        'graph-plugin': '14.4.0',
      }
    },
    flyConfig,
    'readers',
    /has jbrowse-plugin-graphgenomeviewer 14\.4\.0, and what gfa-to-tabix 6\.8\.0 changed in walks files needs 14\.5\.0/,
  ],
  [
    'a graph plugin built with a bandage-core that is behind, once it is published',
    k => (k.published['bandage-core'] = '40.1.5'),
    flyConfig,
    'readers',
    /has @jbrowse\/bandage-core 40\.1\.3, and what gfa-to-tabix 6\.8\.2 changed in bubbles files needs 40\.1\.5/,
  ],
  ...[
    ['with no coarse', undefined],
    ['with its coarse from some zoom on', 1000, `${fly}.fold10000`],
    ["with another tier's", 0, `${mouse}.fold10000`],
  ].map(([what, aboveBpPerPx, uri]) => [
    `a tier ${what}`,
    k =>
      k.places.push(
        config(
          `${demos}/new/config.json`,
          tierTrack(`${fly}.fold10000`, uri && { uri, aboveBpPerPx }),
        ),
      ),
    `${demos}/new/config.json`,
    'whole',
    /tier does not name its tier as its coarse/,
  ]),
]
for (const [what, plant, file, rule, says] of plants) {
  test(`fails: ${String(what)}`, () => {
    const known = good()
    plant(known)
    const { faults, needless } = judge(known)
    assert.deepEqual(
      [...new Set(faults.map(f => `${f.file} ${f.rule}`))],
      [[file, rule].join(' ')],
    )
    assert.match([...new Set(faults.map(f => f.what))].join('\n'), says)
    assert.deepEqual(needless, [])
    // an exception lets that be, and one that names another rule does not
    except(known, file, rule)
    assert.deepEqual([judge(known).faults, judge(known).needless], [[], []])
    known.exceptions[0].allows = '6.1.0'
    assert.deepEqual(judge(known).faults, faults)
    assert.deepEqual(judge(known).needless, known.exceptions)
  })
}

test('a file from before a change asks nothing of its readers for it', () => {
  const known = good()
  known.published['bandage-core'] = '40.1.5'
  rowOf(known, 'fly.bubbles.bed.gz').builder = 'gfa-to-tabix 6.8.0'
  except(known, `${fly}.bubbles.bed.gz`, '6.8.2')
  assert.deepEqual([judge(known).faults, judge(known).needless], [[], []])
  // nor does one whose files are withdrawn
  const withdrawn = good()
  withdrawn.published['bandage-core'] = '40.1.5'
  withdraw(withdrawn)
  assert.deepEqual(
    [...new Set(judge(withdrawn).faults.map(f => f.rule))],
    ['withdrawn'],
  )
})

test('an exception for one release lets no later change be', () => {
  const known = good()
  rowOf(known, 'fly.fold10000.graph.bed.gz').builder = 'gfa-to-tabix 6.4.1'
  except(known, `${fly}.fold10000.graph.bed.gz`, '6.8.0')
  assert.deepEqual(judge(known).faults, [])
  known.changes = [...changes, { ...changes[2], version: '6.8.3' }]
  const { faults, needless } = judge(known)
  assert.deepEqual(
    [...new Set(faults.map(f => `${f.file} ${f.rule}`))],
    [
      `${fly}.fold10000.graph.bed.gz 6.8.3`,
      `${mouse}.fold10000.graph.bed.gz 6.8.3`,
    ],
  )
  assert.deepEqual(needless, known.exceptions)
})

test('a change in the table counts once its release is out', () => {
  const known = good()
  known.changes = [...changes, { ...changes[2], version: '6.8.4' }]
  known.released = '6.8.3'
  assert.deepEqual(judge(known).faults, [])
  assert.equal(
    judge(known).waits[0],
    'gfa-to-tabix 6.8.4, which changes tier, is to come',
  )
  known.released = '6.8.4'
  assert.deepEqual(
    [...new Set(judge(known).faults.map(f => f.rule))],
    ['6.8.4'],
  )
})

test('no exception lets a file be gone or resized, or a config be gone', () => {
  const known = good()
  known.sizes = { [`${fly}.dm6.walks.gz`]: 'is not hosted' }
  known.unserved = [mouseConfig]
  except(known, `${fly}.dm6.walks.gz`, 'all')
  except(known, mouseConfig, 'all')
  assert.deepEqual(
    judge(known).faults.map(f => f.rule),
    ['served', 'size'],
  )
  assert.equal(judge(known).needless.length, 2)
})

test('an exception for a config lets be what it reads there and nowhere else', () => {
  const known = good()
  rowOf(known, 'dm6.walks.gz').builder = 'gfa-to-tabix 6.7.0'
  except(known, flyConfig, 'all')
  assert.deepEqual(
    judge(known).faults.map(f => f.place),
    [page],
  )
})

test('fails: an exception that nothing needs, or that others make needless', () => {
  const known = good()
  except(known, `${fly}.dm6.walks.gz`, '6.8.0 readme')
  const allows = () => judge(known).needless.map(e => `${e.file} ${e.allows}`)
  assert.deepEqual(allows(), [
    `${fly}.dm6.walks.gz 6.8.0`,
    `${fly}.dm6.walks.gz readme`,
  ])
  assert.match(
    report(judge(known), known.rows).join('\n'),
    /needs no exception for `readme` any more/,
  )
  rowOf(known, 'dm6.walks.gz').builder = 'gfa-to-tabix 6.7.0'
  assert.deepEqual(allows(), [`${fly}.dm6.walks.gz readme`])
  except(known, flyConfig, 'all')
  except(known, page, '6.8.0')
  assert.deepEqual(allows(), [
    `${fly}.dm6.walks.gz 6.8.0`,
    `${fly}.dm6.walks.gz readme`,
  ])
})

test('the report gives a file to rebuild once, with who reads it and how it was built', () => {
  const known = good()
  Object.assign(rowOf(known, 'dm6.walks.gz'), { builder: 'gfa-to-tabix 6.7.0' })
  assert.deepEqual(report(judge(known), known.rows).slice(2, -3), [
    '',
    `${fly}.dm6.walks.gz`,
    '  out of date: gfa-to-tabix 6.7.0 made it, and 6.8.0 changed walks: lines end at gaps',
    `  read by ${flyConfig}`,
    `  read by ${page}`,
    '  source: graph.gfa.gz',
    '  command: --walks --gaps gaps.bed',
  ])
})

test('a file is found by its url, by a prefix, beside its config and inside a link', () => {
  const session = encodeURIComponent(`{"walksUri":"${fly}.dm6"}`)
  const found = filesRead(
    `uri: '${fly}', "uri": "fly.bubbles.bed.gz", "uri": "samples.tsv" "uri": "fly.fold5"
     { type: 'GfaTabixAdapter', uri: '${fly}.anchored' } "uri": "a.paths.bed.gz"
     https://x.org/?session=${session} WALKS=${fly}.gapmarks.dm6.walks.gz %s 100%
     "uri": "https://example.com/other" ${fly}.vcf.gz ${fly}.dm6.walks.gz.events.gz`,
    `${demos}/fly/config.json`,
  )
  assert.deepEqual(Object.fromEntries(found), {
    [`${fly}.gapmarks.dm6.walks.gz`]: false,
    [`${fly}.dm6.walks.gz.events.gz`]: false,
    // a guess, since nothing beside it says that this is a graph's prefix
    [`${fly}.graph.bed.gz`]: true,
    [`${fly}.bubbles.bed.gz`]: false,
    [`${fly}.fold5.graph.bed.gz`]: false,
    [`${fly}.anchored.graph.bed.gz`]: false,
    [`${demos}/fly/a.paths.bed.gz`]: false,
    [`${fly}.dm6.walks.gz`]: false,
  })
})

test('a file is found where a script puts its name together', () => {
  const names = [
    `NAME = 'fly'\nHOSTED = f'${demos}/fly/{NAME}'\nx = {'walksUri': f'{HOSTED}.dm6'}\n`,
    `NAME=fly\nHOSTED="${demos}/fly/$NAME"\ncurl "\${HOSTED}.dm6.walks.gz"\n`,
    `const hosted = '${demos}/fly/fly'\nread(\`\${hosted}.dm6.walks.gz\`)\n`,
  ].map(script => [...filesRead(script).keys()])
  const [name] = names
  assert.deepEqual(name, [`${fly}.dm6.walks.gz`])
  assert.deepEqual(names, [name, name, name])
})

test("each dataset's downloads are found in the site's own source", () => {
  const source = readFileSync(
    path.join(
      import.meta.dirname,
      '../website/src/pangenome/pangenomeDataset.ts',
    ),
    'utf8',
  )
  const offered = filesOffered(source)
  const prefixes = [...source.matchAll(/filePrefix:\s*'([^']+)'/g)].map(
    m => m[1],
  )
  assert.ok(prefixes.length > 6)
  for (const prefix of prefixes) {
    assert.ok(
      offered.some(url => url.startsWith(`${prefix}.`)),
      prefix,
    )
  }
})
