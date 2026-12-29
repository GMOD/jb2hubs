import assert from 'node:assert'
import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'

import { PANGENOME_DATASETS } from './pangenomeDataset.ts'
import {
  ON_MINIGRAPH,
  REFERENCE_FILES,
  mcCallsetUrl,
  walkShapeProblems,
} from './pangenomePipeline.ts'

import type { PangenomeDataset } from './pangenomeDataset.ts'
import type { GraphConfig } from './pangenomePipeline.ts'

// The only datasets ever let off the walk shape. It never grows: a new
// dataset is built on the walk pipeline, and one that leaves ON_MINIGRAPH
// leaves this list in the same change.
const EVER_ON_MINIGRAPH = ['mouse', 'bovine', 'tomato']

const CONFIG_DIR = new URL('../../pangenome-config/', import.meta.url)

const configOf = (bucketDir: string) =>
  JSON.parse(
    readFileSync(new URL(`${bucketDir}.json`, CONFIG_DIR), 'utf8'),
  ) as GraphConfig

const callsetScripts = readdirSync(CONFIG_DIR)
  .filter(f => /^build\w+SvCallset\.sh$/.test(f))
  .map(f => readFileSync(new URL(f, CONFIG_DIR), 'utf8'))

const onWalks = PANGENOME_DATASETS.filter(d => !(d.id in ON_MINIGRAPH))

test('the minigraph list only shrinks, and names datasets that exist', () => {
  for (const [id, { reason, todo }] of Object.entries(ON_MINIGRAPH)) {
    assert.ok(
      EVER_ON_MINIGRAPH.includes(id),
      `${id} joined ON_MINIGRAPH; a new dataset is built on the walk pipeline`,
    )
    assert.ok(
      PANGENOME_DATASETS.some(d => d.id === id),
      `${id} is on ON_MINIGRAPH but is no dataset; remove it`,
    )
    assert.ok(reason.length > 0 && todo.length > 0, `${id} states its reason`)
    assert.ok(
      readFileSync(new URL(`../../../${todo}`, import.meta.url), 'utf8'),
      `${id}'s todo ${todo} exists`,
    )
  }
})

test('a dataset on the minigraph list has no walk file until it leaves it', () => {
  for (const dataset of PANGENOME_DATASETS.filter(d => d.id in ON_MINIGRAPH)) {
    assert.equal(
      dataset.walksUrl,
      undefined,
      `${dataset.id} reads walks now; remove it from ON_MINIGRAPH so the walk shape holds it`,
    )
  }
})

// A guard on the gate itself: a derivation that yields none checks nothing
test('the walk shape holds at least one dataset', () => {
  assert.ok(onWalks.length > 0)
})

for (const dataset of onWalks) {
  test(`${dataset.id} keeps the walk dataset's shape`, () => {
    const problems = walkShapeProblems(
      dataset,
      configOf(dataset.graphBrowser.bucketDir),
      callsetScripts,
    )
    assert.deepEqual(
      problems.map(p => `${p.rule}: ${p.problem}`),
      [],
      `${dataset.id} departs from the walk shape`,
    )
  })
}

test('the shape refuses a minigraph dataset', () => {
  const mouse = PANGENOME_DATASETS.find(d => d.id === 'mouse')!
  const rules = new Set(
    walkShapeProblems(
      mouse,
      configOf(mouse.graphBrowser.bucketDir),
      callsetScripts,
    ).map(p => p.rule),
  )
  for (const rule of ['walks', 'cactus', 'callset', 'lanes', 'files']) {
    assert.ok(rules.has(rule as never), `mouse fails "${rule}"`)
  }
})

test('the shape refuses a graph file outside the prefix', () => {
  const rice = PANGENOME_DATASETS.find(d => d.id === 'rice')!
  const config = configOf(rice.graphBrowser.bucketDir)
  const mixed: GraphConfig = {
    ...config,
    tracks: config.tracks.map(t =>
      t.trackId === rice.graphBrowser.bubblesTrackId
        ? {
            ...t,
            adapter: {
              ...t.adapter,
              uri: 'https://jbrowse.org/demos/rice_pangenome/rice-agis1-minigraph.bubbles.bed.gz',
            },
          }
        : t,
    ),
  }
  assert.deepEqual(
    walkShapeProblems(rice, mixed, callsetScripts).map(p => p.rule),
    ['files'],
  )
})

// The rice config with one file swapped or added, judged on files alone
function riceFilesWith(edit: (config: GraphConfig) => GraphConfig) {
  const rice = PANGENOME_DATASETS.find(d => d.id === 'rice')!
  const config = configOf(rice.graphBrowser.bucketDir)
  return walkShapeProblems(rice, edit(config), callsetScripts)
    .filter(p => p.rule === 'files')
    .map(p => p.problem)
}

test("the shape refuses a sibling build's file that shares the prefix", () => {
  const problems = riceFilesWith(config => ({
    ...config,
    tracks: config.tracks.map(t =>
      t.trackId === 'rice_minigraph_bubbles'
        ? {
            ...t,
            adapter: {
              ...t.adapter,
              uri: 'https://jbrowse.org/demos/rice_pangenome/rice-agis1-mc-minigraph-v1.bubbles.bed.gz',
            },
          }
        : t,
    ),
  }))
  assert.equal(problems.length, 1)
  assert.match(problems[0]!, /rice-agis1-mc-minigraph-v1\.bubbles/)
})

test('the shape refuses a minigraph VCF on a non-graph adapter', () => {
  const problems = riceFilesWith(config => ({
    ...config,
    tracks: [
      ...config.tracks,
      {
        trackId: 'rice_mg_calls',
        adapter: {
          type: 'VcfTabixAdapter',
          uri: 'https://jbrowse.org/demos/rice_pangenome/rice-agis1-minigraph.call.vcf.gz',
        },
      },
    ],
  }))
  assert.equal(problems.length, 1)
  assert.match(problems[0]!, /rice_mg_calls reads/)
})

test('the shape refuses a VCF in the bucket that is not the callset', () => {
  const problems = riceFilesWith(config => ({
    ...config,
    tracks: [
      ...config.tracks,
      {
        trackId: 'rice_old_calls',
        adapter: {
          type: 'VcfTabixAdapter',
          uri: 'sv-callset/rice-agis1-mc.sv.v3.vcf.gz',
        },
      },
    ],
  }))
  assert.equal(problems.length, 1)
})

test('the shape refuses a callset with its gaps from another walk file', () => {
  const rice = onWalks.find(d => d.id === 'rice')!
  const problems = walkShapeProblems(
    rice,
    configOf(rice.graphBrowser.bucketDir),
    callsetScripts.map(s => s.replace('.gapmarks.Nipponbare.', '.Nipponbare.')),
  )
  assert.deepEqual(
    problems.map(p => p.rule),
    ['callset'],
  )
  assert.match(problems[0]!.problem, /rice-agis1-mc\.Nipponbare\.walks\.gz/)
})

test("the shape refuses a list of moved copies that is another walk file's, or that a JBrowse track does not share with the page", () => {
  const human = onWalks.find(d => d.id === 'hprc')!
  const config = configOf(human.graphBrowser.bucketDir)
  const rulesOf = (movedCopiesUrl: string | undefined, shown = config) =>
    walkShapeProblems(
      { ...human, movedCopiesUrl } as PangenomeDataset,
      shown,
      callsetScripts,
    ).map(p => p.rule)
  const list = human.movedCopiesUrl!
  assert.deepEqual(rulesOf(list), [])
  assert.deepEqual(rulesOf(undefined), ['lanes', 'lanes'])
  assert.deepEqual(rulesOf(list.replace('.gapmarks.', '.')), [
    'walks',
    'lanes',
    'lanes',
  ])
  const lanesWithout: GraphConfig = {
    ...config,
    tracks: config.tracks.map(t =>
      t.trackId === human.graphBrowser.haplotypeLanesTrackId
        ? { ...t, adapter: { ...t.adapter, movedCopies: undefined } }
        : t,
    ),
  }
  assert.deepEqual(rulesOf(list, lanesWithout), ['lanes'])
})

test("the shape refuses a paths file that is another walk file's, or that a JBrowse track does not share with the page", () => {
  const human = onWalks.find(d => d.id === 'hprc')!
  const config = configOf(human.graphBrowser.bucketDir)
  const rulesOf = (eventsUrl: string, shown = config) =>
    walkShapeProblems(
      { ...human, eventsUrl } as PangenomeDataset,
      shown,
      callsetScripts,
    ).map(p => p.rule)
  const paths = human.eventsUrl!
  assert.deepEqual(rulesOf(paths), [])
  assert.deepEqual(rulesOf(paths.replace('.gapmarks.', '.')), [
    'walks',
    'lanes',
    'lanes',
  ])
  const lanesWithout: GraphConfig = {
    ...config,
    tracks: config.tracks.map(t =>
      t.trackId === human.graphBrowser.haplotypeLanesTrackId
        ? { ...t, adapter: { ...t.adapter, eventsLocation: undefined } }
        : t,
    ),
  }
  assert.deepEqual(rulesOf(paths, lanesWithout), ['lanes'])
})

test('the reference file list names walk datasets and files they read', () => {
  for (const id of Object.keys(REFERENCE_FILES)) {
    assert.ok(
      onWalks.some(d => d.id === id),
      `${id} is no walk dataset`,
    )
  }
  const problems = riceFilesWith(config => ({
    ...config,
    tracks: config.tracks.filter(t => t.adapter.type !== 'BigBedAdapter'),
  }))
  assert.deepEqual(problems.length, 1)
  assert.match(problems[0]!, /no longer reads/)
})

test('a callset build names the url it publishes', () => {
  assert.equal(
    mcCallsetUrl(
      [
        'FORMAT=v6',
        'DEST=jbrowse-data:jbrowse.org/pangenome/fly-dm6/sv-callset',
        'VCF=https://jbrowse.org/demos/fly_pangenome/fly-dm6-mc3.wave.vcf.gz',
        'source mcSvCallset.sh',
      ].join('\n'),
    ),
    'https://jbrowse.org/pangenome/fly-dm6/sv-callset/fly-dm6-mc3.sv.v6.vcf.gz',
  )
  assert.equal(
    mcCallsetUrl('FORMAT=v2\nDEST=jbrowse-data:jbrowse.org/x\nVCF=a.vcf.gz'),
    undefined,
  )
})
