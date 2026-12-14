import assert from 'node:assert'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { WalkFile } from '@gmod/gfa-tabix'

import {
  drawEveryOrPlaced,
  graphHaplotypes,
  paleBands,
  readGroupsOf,
  threadsShareANode,
} from './pangenomeGraphLayout.ts'
import {
  abridgedWalks,
  cutWalks,
  readWindow,
  splitByRows,
} from './pangenomeWalkCut.ts'
import { walkFileForms } from './pangenomeWalkForms.ts'

import type { GraphTables } from '@gmod/gfa-tabix'

// gfa-to-tabix 5.0.0 (walk format 8) `--walks --refs GRCh38` over its
// docs/figures/walks.gfa, bubble.GRCh38.gfa here (fixtures/build.sh):
// GRCh38 >1>2>3>4, HG002#1 takes a 15 bp insertion (node 5) in place of node
// 3, HG002#2 is the reference, and CHM13 deletes node 3.
const walkFileOf = (file: string) => () =>
  new WalkFile({
    walksPath: fileURLToPath(new URL(`fixtures/${file}`, import.meta.url)),
  })
const bubble = walkFileOf('bubble.GRCh38.walks.gz')

// gfa-to-tabix's tests/data/ecoli_pggb_subgraph.gfa, ecoli_pggb.K12.gfa here,
// on K12, with and without `--abridge-steps 20`, which abridges IAI39 and
// Sakai
const ecoli = walkFileOf('ecoli_pggb.K12.walks.gz')
const ecoliAbridged = walkFileOf('ecoli_pggb_abridged.K12.walks.gz')
const ecoliWindow = { chrom: 'chr', start: 1_004_500, end: 1_004_961 }

const walkPasses = ({ nodes, walks }: GraphTables) =>
  walks.names.map(
    (n, p) =>
      [
        n,
        Array.from(
          walks.steps.slice(walks.offsets[p], walks.offsets[p + 1]),
          (s, i) =>
            `${walks.reversed[walks.offsets[p]! + i] ? '<' : '>'}${nodes.names[s]}`,
        ).join(''),
      ] as const,
  )

const walkSteps = (tables: GraphTables) =>
  Object.fromEntries(walkPasses(tables))

test('a cut holds every walk through the window, with its nodes and links', async () => {
  const tables = await cutWalks(bubble(), {
    chrom: 'chr1',
    start: 15,
    end: 25,
  })
  const { nodes, links } = tables
  const name = (i: number) => nodes.names[i]
  const lengths = Object.fromEntries(
    nodes.names.map((n, i) => [n, nodes.lengths[i]]),
  )
  assert.deepEqual(lengths, { 1: 10, 2: 10, 3: 10, 4: 10, 5: 15 })

  assert.deepEqual(walkSteps(tables), {
    'GRCh38#0#chr1': '>1>2>3>4',
    'CHM13#0#chr1': '>1>2>4',
    'HG002#1#chr1': '>1>2>5>4',
    'HG002#2#chr1': '>1>2>3>4',
  })

  // `<4<5` is the link `>5>4` read from its other end.
  const edges = Array.from(links.from, (f, i) => {
    const [from, to] = [name(f), name(links.to[i]!)]
    const strands = links.strands[i]
    return strands === 0
      ? `${from}>${to}`
      : strands === 3
        ? `${to}>${from}`
        : ''
  }).toSorted()
  assert.deepEqual(edges, ['1>2', '2>3', '2>4', '2>5', '3>4', '5>4'])
})

test("a cut given haplotypes holds their walks and the reference's, and no others", async () => {
  const tables = await cutWalks(
    bubble(),
    { chrom: 'chr1', start: 15, end: 25 },
    [],
    ['HG002#1', 'HG002#2'],
  )
  assert.deepEqual(Object.keys(walkSteps(tables)).toSorted(), [
    'GRCh38#0#chr1',
    'HG002#1#chr1',
    'HG002#2#chr1',
  ])
})

// AMY1's "94.2 kb deletion" row, 52 haplotypes, lit a thread of 364, most of
// whom carry their own copy past the skip; HBA's deletion row of 30 takes two
// routes, 29 on one and 1 on another
test('a row lights its own haplotypes on each route they take, and no others', () => {
  const paths = [
    {
      name: 'GRCh38#0#chr1',
      nodeIds: ['1', '2'],
      members: ['GRCh38#0#chr1'],
      count: 1,
    },
    {
      name: 'A#1#c1',
      nodeIds: ['1', '3'],
      members: ['A#1#c1', 'B#1#c2', 'X#1#c9'],
      count: 3,
    },
    { name: 'C#1#c3', nodeIds: ['1', '4'], members: ['C#1#c3'], count: 1 },
    { name: 'Y#1#c8', nodeIds: ['1', '2'], members: ['Y#1#c8'], count: 1 },
  ]
  const edges = [
    { pathIds: ['GRCh38#0#chr1', 'Y#1#c8'] },
    { pathIds: ['A#1#c1'] },
    {},
  ]
  const {
    paths: split,
    edges: links,
    lanes,
  } = splitByRows(paths, edges, [
    { members: ['A#1', 'B#1', 'C#1'] },
    { members: ['Z#1'] },
  ])
  assert.deepEqual(
    split.map(p => [p.name, p.members, p.count, p.nodeIds.join()]),
    [
      ['GRCh38#0#chr1', ['GRCh38#0#chr1'], 1, '1,2'],
      ['A#1#c1 · 0', ['A#1#c1', 'B#1#c2'], 2, '1,3'],
      ['A#1#c1 · other', ['X#1#c9'], 1, '1,3'],
      ['C#1#c3 · 0', ['C#1#c3'], 1, '1,4'],
      ['Y#1#c8', ['Y#1#c8'], 1, '1,2'],
    ],
  )
  assert.deepEqual(lanes, [
    { row: 0, name: 'A#1#c1 · 0', haplotypes: ['A#1', 'B#1'] },
    { row: 0, name: 'C#1#c3 · 0', haplotypes: ['C#1'] },
  ])
  assert.deepEqual(
    links.map(e => e.pathIds),
    [['GRCh38#0#chr1', 'Y#1#c8'], ['A#1#c1 · 0', 'A#1#c1 · other'], undefined],
  )
})

// chr16:14,932,805-14,952,805: the haplotypes that walk NPIPA1 twice have no
// call in any row, and without them the graph's 59 nodes drew as a bar of 7
test('the graph cuts the walk of a haplotype no row of the map holds', async () => {
  const copies = walkFileOf('copies.R.walks.gz')()
  const region = { chrom: 'c', start: 195_000, end: 215_000 }
  const forms = await walkFileForms(copies, region)
  const order = forms.forms.flatMap(f => f.members)
  assert.deepEqual(order, ['DEL#1', 'DEL#2', 'REF#1', 'REF#2'])
  assert.deepEqual(forms.unplaced, ['COPY#1'])
  const { haplotypes, placed } = graphHaplotypes({
    order,
    omitted: forms.unplaced,
  })
  assert.deepEqual(placed, order)
  assert.deepEqual(
    walkPasses(await cutWalks(copies, region, [], haplotypes))
      .filter(([name]) => name === 'COPY#1#c')
      .map(([, steps]) => steps)
      .toSorted(),
    ['<7<13<6', '>6>13>7'],
  )
})

test('a window too large to draw with every haplotype draws those of the rows', async () => {
  const tooLarge = Object.assign(new Error('too large'), {
    regionTooLarge: true,
  })
  const draw = (haplotypes: string[]) =>
    haplotypes.length > 2
      ? Promise.reject(tooLarge)
      : Promise.resolve(haplotypes)
  const request = { haplotypes: ['A#1', 'B#1', 'C#1'], placed: ['A#1'] }
  assert.deepEqual(await drawEveryOrPlaced(draw, request), ['A#1'])
  assert.deepEqual(
    await drawEveryOrPlaced(draw, { haplotypes: ['A#1'], placed: ['A#1'] }),
    ['A#1'],
  )
  await assert.rejects(
    drawEveryOrPlaced(draw, { ...request, placed: request.haplotypes }),
    tooLarge,
  )
  await assert.rejects(
    drawEveryOrPlaced(() => Promise.reject(new Error('unreachable')), request),
    { message: 'unreachable' },
  )
})

test("a drawing of the rows' haplotypes alone counts those it draws and those it leaves out", async () => {
  const tooLarge = Object.assign(new Error('too large'), {
    regionTooLarge: true,
  })
  const draw = (haplotypes: string[], rowsOnly?: unknown) =>
    haplotypes.length > 2 ? Promise.reject(tooLarge) : Promise.resolve(rowsOnly)
  assert.deepEqual(
    await drawEveryOrPlaced(draw, {
      haplotypes: ['A#1', 'B#1', 'C#1'],
      placed: ['A#1'],
    }),
    { drawn: 1, others: 2 },
  )
  assert.equal(
    await drawEveryOrPlaced(draw, { haplotypes: ['A#1'], placed: ['A#1'] }),
    undefined,
  )
})

test("haplotypes are counted by the map's groups, a called one never as not read whole", () => {
  assert.deepEqual(
    readGroupsOf(['A#1', 'B#1', 'C#1', 'D#1'], ['A#1', 'D#1'], ['B#1', 'D#1']),
    { called: 2, notReadWhole: 1, noCall: 1 },
  )
})

// chr16:14,932,805-14,952,805 drew a node of the reference with six lanes of
// the lit rows on it, each passing it once, and no key or caption said why
test('a node two threads pass is shared, one thread passing a node twice is not', () => {
  assert.equal(
    threadsShareANode([
      { count: 3, nodeIds: ['1', '2'] },
      { count: 1, nodeIds: ['1', '5'] },
    ]),
    true,
  )
  assert.equal(
    threadsShareANode([{ count: 2, nodeIds: ['1', '2', '1'] }]),
    false,
  )
  assert.equal(
    threadsShareANode([{ nodeIds: ['1', '2'] }, { count: 1, nodeIds: ['1'] }]),
    false,
  )
})

// chr16's band of 63 haplotypes runs 151,658 to 269,281 bp; a band of one
// group of lengths draws no pale stretch
test('the pale bands count their haplotypes once and the least bp of any', () => {
  assert.deepEqual(
    paleBands([
      {
        siteGroups: [{ minLength: 151_658 }, { minLength: 260_000 }],
        walkedBy: ['A#1', 'B#1'],
      },
      {
        siteGroups: [{ minLength: 2_100 }, { minLength: 3_400 }],
        walkedBy: ['B#1', 'C#2'],
      },
      { siteGroups: [{ minLength: 900 }], walkedBy: ['D#1'] },
      { walkedBy: ['E#1'] },
    ]),
    { haplotypes: 3, leastBp: 2_100 },
  )
  assert.equal(paleBands([{ siteGroups: [{ minLength: 900 }] }]), undefined)
})

test('a contig the walk file lacks is an error, not an empty graph', async () => {
  await assert.rejects(
    cutWalks(bubble(), { chrom: 'chr2', start: 0, end: 10 }),
    /The walk file has no sequence chr2 on GRCh38; it holds GRCh38#0#chr1/,
  )
})

test('a window the cut holds is read as its cut', async () => {
  const { tables, runs } = await readWindow(bubble(), {
    chrom: 'chr1',
    start: 15,
    end: 25,
  })
  assert.equal(runs, undefined)
  assert.deepEqual(tables?.nodes.names, ['1', '2', '3', '4', '5'])
})

test('a window over the node limit of a cut is read as runs, every walk in it', async () => {
  const region = { chrom: 'chr1', start: 15, end: 25 }
  await assert.rejects(
    cutWalks(bubble(), region, [], undefined, undefined, 1),
    { regionTooLarge: true },
  )
  const { tables, runs } = await readWindow(bubble(), region, [], undefined, 1)
  assert.equal(tables, undefined)
  assert.deepEqual(runs?.walks.names.toSorted(), [
    'CHM13#0#chr1',
    'GRCh38#0#chr1',
    'HG002#1#chr1',
    'HG002#2#chr1',
  ])
})

test('runs read for a refused window keep only the haplotypes asked for', async () => {
  const { runs } = await readWindow(
    bubble(),
    { chrom: 'chr1', start: 15, end: 25 },
    [],
    ['HG002#1'],
    1,
  )
  assert.deepEqual(runs?.walks.names.toSorted(), [
    'GRCh38#0#chr1',
    'HG002#1#chr1',
  ])
})

test('a contig the walk file lacks is no cause to read runs', async () => {
  await assert.rejects(
    readWindow(
      bubble(),
      { chrom: 'chr2', start: 0, end: 10 },
      [],
      undefined,
      1,
    ),
    /The walk file has no sequence chr2 on GRCh38/,
  )
})

// IAI39 runs off K12 through ten placeholders, nine of 1 bp and one of 2 bp,
// and Sakai through six of 1 bp; each departure steps on its run's
// placeholder too, which counts once.
test('an abridged walk steps on the reference and a placeholder per run off it', async () => {
  const tables = await cutWalks(ecoliAbridged(), ecoliWindow)
  assert.deepEqual(abridgedWalks(tables), [
    { haplotype: 'IAI39#1', steps: 35, bp: 11 },
    { haplotype: 'Sakai#1', steps: 35, bp: 6 },
  ])
  const { nodes, walks } = tables
  const onReference = new Set(
    walks.steps.subarray(walks.offsets[0], walks.offsets[1]),
  )
  const iai39 = walks.names.indexOf('IAI39#1#chr')
  const offReference = Array.from(
    walks.steps.subarray(walks.offsets[iai39], walks.offsets[iai39 + 1]),
  ).filter(i => !onReference.has(i))
  assert.equal(offReference.length, 10)
  assert.ok(offReference.every(i => nodes.placeholders?.[i] === 1))
})

test('an expanded walk cuts as from a file that did not abridge it', async () => {
  const expanded = await cutWalks(ecoliAbridged(), ecoliWindow, [
    'IAI39#1',
    'Sakai#1',
  ])
  const full = await cutWalks(ecoli(), ecoliWindow)
  assert.deepEqual(abridgedWalks(expanded), [])
  assert.deepEqual(walkSteps(expanded), walkSteps(full))
})

test('expanding one haplotype leaves the other abridged', async () => {
  const tables = await cutWalks(ecoliAbridged(), ecoliWindow, ['Sakai#1'])
  assert.deepEqual(
    abridgedWalks(tables).map(w => w.haplotype),
    ['IAI39#1'],
  )
  const full = walkSteps(await cutWalks(ecoli(), ecoliWindow))
  assert.equal(walkSteps(tables)['Sakai#1#chr'], full['Sakai#1#chr'])
})
