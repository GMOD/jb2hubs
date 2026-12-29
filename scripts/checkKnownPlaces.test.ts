// A fault planted for each surface of checkKnownPlaces.ts: each surface's raw
// input goes through the code that turns it into statements, then the judge.
// No network: the unreadable files are on a closed port.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import test from 'node:test'

import { PANGENOME_DATASETS } from '../website/src/pangenome/pangenomeDataset.ts'
import { structuralForms } from '../website/src/pangenome/pangenomeSvStates.ts'
import { countedOf } from '../website/src/pangenome/pangenomeWalkForms.ts'
import {
  COLUMNS,
  READERS,
  TABLE,
  checkPlaces,
  eventStatements,
  exitCode,
  parsePlaces,
  parseShared,
  rowStatements,
  showsNothing,
  stripStatements,
  tableStatements,
  withShared,
} from './checkKnownPlaces.ts'

import type { PangenomeDataset } from '../website/src/pangenome/pangenomeDataset.ts'
import type { Statement } from './checkKnownPlaces.ts'

const HAPS = ['A#1', 'B#1', 'C#1', 'D#1']

// A loss of `bp` at 1-based `start` carried by the first `n` haplotypes
const SOURCES: Record<
  'rows' | 'table' | 'events',
  (start: number, bp: number, n: number) => Statement[]
> = {
  rows: (start, bp, n) =>
    rowStatements(
      structuralForms(
        [
          {
            chrom: 'chr1',
            start: start - 1,
            end: start - 1 + bp,
            id: 'x',
            states: `1:-${bp}`,
            genotypes: HAPS.map((_, i) => (i < n ? '1' : '0')).join(''),
          },
        ],
        HAPS,
        1,
      ),
    ),
  table: (start, bp, n) =>
    tableStatements(
      `##x\n#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\tFORMAT\tA\tB`,
      [
        `chr1\t${start - 1}\t.\t${'A'.repeat(bp + 1)}\tA\t.\t.\t.\tGT\t${n > 0 ? 1 : 0}|${n > 1 ? 1 : 0}\t${n > 2 ? 1 : 0}|${n > 3 ? 1 : 0}`,
      ],
    ),
  events: (start, bp, n) =>
    eventStatements(
      [
        {
          start: start - 1,
          end: start + bp,
          leavePos: start - 1,
          leaveStrand: '+',
          rejoinPos: start + bp,
          rejoinStrand: '+',
          ownBp: 0,
          haps: HAPS.map((_, i) => i).slice(0, n),
        },
      ],
      HAPS,
    ),
}

const table = (...rows: string[][]) =>
  parsePlaces([COLUMNS.join('\t'), ...rows.map(r => r.join('\t'))].join('\n'))
const none = (surface: string, until = '') => [
  'n',
  'hprc',
  surface,
  'chr1:9,000-20,000',
  '*',
  'none',
  '',
  '',
  '',
  '',
  '',
  'why',
  until,
]
const states = (surface: string) => [
  's',
  'hprc',
  surface,
  'chr1:9,000-20,000',
  '*',
  'states',
  'deletion',
  '10000',
  '14999',
  '100',
  '3',
  'why',
  '',
]

async function run(row: string[], statements: Statement[]) {
  const read = () => Promise.resolve(statements)
  const results = await checkPlaces(table(row), PANGENOME_DATASETS, {
    rows: read,
    table: read,
    events: read,
  })
  return exitCode(results)
}

for (const [surface, stated] of Object.entries(SOURCES)) {
  test(`${surface}: a false loss at a none place fails`, async () => {
    assert.equal(await run(none(surface), stated(10_000, 500, 4)), 0)
    assert.equal(await run(none(surface), stated(10_000, 5000, 1)), 1)
  })

  test(`${surface}: a states place holds, and fails on each fault`, async () => {
    const row = states(surface)
    assert.equal(await run(row, stated(10_000, 5000, 3)), 0, 'clean')
    assert.equal(await run(row, []), 1, 'missing')
    assert.equal(await run(row, stated(10_000, 5200, 3)), 1, 'end moved')
    assert.equal(await run(row, stated(10_000, 5000, 2)), 1, 'too few')
  })

  test(`${surface}: an until note on a row that passes fails`, async () => {
    const row = none(surface, 'a fix')
    assert.equal(await run(row, stated(10_000, 5000, 1)), 0, 'waiting')
    assert.equal(await run(row, []), 1, 'note outlived its reason')
  })

  test(`${surface}: a file that cannot be read gives 2`, async () => {
    const gone = 'http://127.0.0.1:9/gone'
    const hprc = PANGENOME_DATASETS.find(d => d.id === 'hprc')!
    const broken = {
      ...hprc,
      walksUrl: gone,
      graphVcf: { ...hprc.graphVcf!, url: gone },
      graphBrowser: { ...hprc.graphBrowser, configUrl: gone },
    } as PangenomeDataset
    const results = await checkPlaces(table(none(surface)), [broken], READERS)
    assert.equal(exitCode(results), 2, results[0]?.line)
  })
}

// The strip counts every haplotype, where a row takes five
test('strip: one false loss fails, and what a haplotype is unknown for is none', async () => {
  const strip = (
    bp: number,
    n: number,
    more: { altLength?: number; gap?: true; loaded?: false } = {},
  ) =>
    stripStatements(
      countedOf(
        HAPS.map((haplotype, i) => ({
          haplotype,
          covered: [[0, 30_000]],
          departures:
            i < n
              ? [
                  {
                    refStart: 9999,
                    refEnd: 9999 + bp,
                    altLength: 0,
                    invertedBp: 0,
                    repeatedBp: 0,
                    ...more,
                  },
                ]
              : [],
        })),
        { start: 8999, end: 20_000 },
        [],
      ),
    )
  assert.equal(await run(none('rows'), strip(500, 4)), 0)
  assert.equal(await run(none('rows'), strip(5000, 1)), 1)
  assert.equal(await run(none('rows'), strip(5000, 4, { altLength: 4990 })), 0)
  assert.equal(
    await run(none('rows'), strip(5000, 4, { gap: true, loaded: false })),
    0,
  )
  assert.equal(await run(states('rows'), strip(5000, 3)), 0)
  assert.equal(await run(states('rows'), strip(5000, 2)), 1)
})

test('a change that no row lists is held on a page with a strip, up to the widest window it reads', () => {
  const [walks, sidecar] = ['hprc', 'tomato'].map(id =>
    PANGENOME_DATASETS.find(d => d.id === id)!,
  )
  const [unlisted] = table(
    states('rows').map(cell => (cell === 'states' ? 'unlisted' : cell)),
  )
  assert.equal(showsNothing(walks!, unlisted!), undefined)
  assert.equal(showsNothing(sidecar!, unlisted!), 'why')
  const [withheld] = table(
    states('rows').map(cell => (cell === 'states' ? 'withheld' : cell)),
  )
  assert.equal(showsNothing(walks!, withheld!), 'why')
  const [shared] = table(states('rows'))
  const of = (bp: number) => ({
    ...shared!,
    name: 'shared s',
    states: { ...shared!.states!, end: 10_000 + bp },
  })
  assert.equal(showsNothing(walks!, of(400_000)), undefined)
  assert.match(showsNothing(walks!, of(500_001))!, /widest window/)
})

test('the shipped table parses and names datasets that have its surface', () => {
  for (const place of parsePlaces(fs.readFileSync(TABLE, 'utf8'))) {
    const dataset = PANGENOME_DATASETS.find(d => d.id === place.dataset)
    assert.ok(dataset, place.name)
    assert.ok(place.surface !== 'table' || dataset.graphVcf, place.name)
  }
})

const sharedRows = (...rows: string[]) =>
  parseShared(
    [
      '# page\tsequence\tstart\tend\tfold\texpect\tfrom\tto\thaplotypes\tuntil\twhat',
      ...rows,
    ].join('\n'),
  )
const shared = (expect: string, fold = '100') =>
  `human\tGRCh38#0#chr1\t1\t2\t${fold}\t${expect}\t10000\t14999\t${expect === 'deleted' ? 3 : '.'}\t.\twhy`

async function runShared(expect: string, statements: Statement[]) {
  const read = () => Promise.resolve(statements)
  return exitCode(
    await checkPlaces(sharedRows(shared(expect)), PANGENOME_DATASETS, {
      rows: read,
      table: read,
      events: read,
    }),
  )
}

test('a shared deleted row holds only with both ends within 1 kb', async () => {
  assert.equal(await runShared('deleted', SOURCES.rows(10_000, 5000, 3)), 0)
  assert.equal(await runShared('deleted', SOURCES.rows(11_500, 5000, 3)), 1)
  assert.equal(await runShared('deleted', SOURCES.rows(10_000, 5000, 2)), 1)
  // one more is as wrong as one less
  assert.equal(await runShared('deleted', SOURCES.rows(10_000, 5000, 4)), 1)
})

test('a shared not row fails on its own loss and no other beside it', async () => {
  assert.equal(await runShared('not', SOURCES.rows(10_000, 5000, 1)), 1)
  assert.equal(await runShared('not', SOURCES.rows(10_000, 9000, 4)), 0)
})

test('shared tier and bubbles rows are left, and ours take a row over', () => {
  const rows = sharedRows(
    shared('deleted'),
    shared('deleted', 'tier'),
    shared('not', 'bubbles'),
  )
  assert.equal(rows.length, 1)
  assert.equal(withShared(table(states('rows')), rows).length, 1)
  assert.equal(withShared(table(states('table')), rows).length, 2)
})

// The workflow's own verdict step, run over every pair of the two checks' exits
test('the issue opens on a finding of either and closes when both are clean', () => {
  const workflow = fs.readFileSync(
    new URL('../.github/workflows/known-variants.yml', import.meta.url),
    'utf8',
  )
  const script =
    /\n        id: verdict\n[\s\S]*?\n        run: \|\n([\s\S]*?)\n\n/.exec(
      workflow,
    )?.[1]
  assert.ok(script, 'no verdict step')
  const verdict = (graphs: string, pages: string) => {
    const said = execFileSync('bash', ['-ec', script], {
      env: { GRAPHS: graphs, PAGES: pages, GITHUB_OUTPUT: '/dev/null' },
      encoding: 'utf8',
    })
    return /: (\w+)$/m.exec(said)?.[1]
  }
  const exits = ['0', '1', '2']
  assert.deepEqual(
    exits.map(g => exits.map(p => verdict(g, p))),
    [
      ['close', 'open', 'keep'],
      ['open', 'open', 'open'],
      ['keep', 'open', 'keep'],
    ],
  )
  // a check that gave no answer closes nothing and hides no finding
  assert.equal(verdict('', '0'), 'keep')
  assert.equal(verdict('1', ''), 'open')
})

// Reads the hosted files: each reader's own answer to a sequence its file lacks,
// which once passed a `none` row on the rows surface
test('a sequence no file has gives 2 on every surface', async () => {
  const planted = [
    ['hprc', 'rows'],
    ['mouse', 'rows'],
    ['bovine', 'rows'],
    ['tomato', 'rows'],
    ['bovine', 'table'],
    ['hprc', 'events'],
  ].map(([dataset, surface]) => {
    const row = none(surface!)
    row[1] = dataset!
    row[3] = 'chrNOSUCH:88,800,000-88,825,000'
    return row
  })
  const results = await checkPlaces(table(...planted))
  assert.deepEqual(
    results.map(r => r.status),
    planted.map(() => 'unread'),
    results.map(r => r.line).join('\n'),
  )
})

test('a shared skipped row reads as not, and an unknown word is an error', async () => {
  assert.equal(await runShared('skipped', SOURCES.rows(10_000, 5000, 1)), 1)
  assert.equal(await runShared('skipped', []), 0)
  assert.throws(() => sharedRows(shared('deleted'), shared('moved')), /unknown/)
})

test("a shared row's until, which the graph waits for, changes nothing here", () => {
  const [row] = sharedRows(shared('deleted').replace('\t.\t', '\ta release\t'))
  assert.equal(row?.until, '')
})

test('a table row with ends fails on a record that long, whatever it keeps', async () => {
  const row = none('table')
  row[4] = 'A#1,B#1'
  row.splice(7, 3, '10000', '14999', '100')
  const stated = [
    { start: 10_000, end: 14_999, refLength: 5000, altLength: 4900 },
  ]
  const of = (haplotype: string) => stated.map(s => ({ ...s, haplotype }))
  assert.equal(await run(row, of('B#1')), 1)
  assert.equal(await run(row, of('C#1')), 0)
})
