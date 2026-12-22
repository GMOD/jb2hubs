import assert from 'node:assert'
import { test } from 'node:test'

import {
  GRAPH_SHOWN_NOTE,
  NOT_DRAWN,
  NOT_LISTED,
  alignedIn,
  answerParts,
  changeWithoutBranch,
  compared,
  graphLeavesOutMany,
  graphRefused,
  tooManyNodesAlone,
  refusedPicks,
  showsAlternativePath,
  tooManyUnplaced,
} from './pangenomeComplex.ts'
import { MAX_LANES } from './pangenomeLinks.ts'
import { sizedChange } from './pangenomeMarks.ts'
import { structuralPanel } from './pangenomePanels.ts'

import type { StructuralForm } from './pangenomeSvStates.ts'
import type { HaplotypeDepartures } from '@gmod/gfa-tabix'

const window = { start: 100, end: 200 }

const refused = Object.assign(new Error('too large'), {
  regionTooLarge: true,
})

const covering = (
  haplotype: string,
  covered: [number, number][],
): HaplotypeDepartures => ({ haplotype, covered, departures: [] })

const members = (n: number, tag: string) =>
  Array.from({ length: n }, (_, i) => `${tag}${i}#1`)

test('a tenth of the haplotypes aligned here in no row is too many', () => {
  const aligned = members(100, 'A')
  const rows = (n: number) => [{ members: aligned.slice(n) }]
  assert.strictEqual(tooManyUnplaced(aligned, rows(9)), false)
  assert.strictEqual(tooManyUnplaced(aligned, rows(10)), true)
})

test('haplotypes not aligned in the window are not counted', () => {
  const read = [
    ...members(80, 'A').map(h => covering(h, [[0, 300]])),
    ...members(20, 'B').map(h => covering(h, [[300, 400]])),
  ]
  const aligned = alignedIn(read, window)
  assert.deepStrictEqual(aligned, members(80, 'A'))
  assert.strictEqual(
    tooManyUnplaced(aligned, [{ members: members(80, 'A') }]),
    false,
  )
})

const form = (haplotypes: string[], marks: StructuralForm['marks']) => ({
  members: haplotypes,
  key: marks.map(m => `${m.kind}@${m.start}`).join('|'),
  deltas: [],
  inversions: 0,
  uncalled: 0,
  marks,
})

const insertedAt = (spot: number, haplotypes: string[]) =>
  form(haplotypes, [
    sizedChange('insertion', { site: 0, start: spot, end: spot }, 14_000),
  ])

const invertedAt = (spot: number, haplotypes: string[]) =>
  form(haplotypes, [
    sizedChange('inversion', { site: 0, start: spot, end: spot + 5000 }, 0),
  ])

const rowsOf = (forms: StructuralForm[]) =>
  structuralPanel({
    sites: 1,
    informative: 1,
    informativeSites: [{ start: 0, end: 100_000, aligned: 100 }],
    forms,
    unplaced: [],
    pastEdge: [],
    rareCarriers: [],
    nonReferenceMajority: 0,
    minCarriers: 5,
    floorBp: 50,
    written: { start: 0, end: 100_000 },
  })?.rows ?? []

const aligned = (forms: StructuralForm[]) => forms.flatMap(f => f.members)

test("an inversion form's haplotypes are in its row, not among those in no row", () => {
  const forms = (inverted: number) => [
    form(members(80, 'REF'), []),
    insertedAt(5000, members(10, 'INS')),
    invertedAt(20_000, members(inverted, 'INV')),
  ]
  assert.strictEqual(rowsOf(forms(30)).length, 3)
  assert.strictEqual(
    tooManyUnplaced(aligned(forms(30)), rowsOf(forms(30))),
    false,
  )
})

test('haplotypes in forms under minCarriers count as in no row', () => {
  const forms = (rare: number) => [
    form(members(80, 'REF'), []),
    insertedAt(5000, members(10, 'INS')),
    ...Array.from({ length: rare }, (_, i) =>
      insertedAt(10_000 + i * 1000, members(2, `RARE${i}x`)),
    ),
  ]
  assert.strictEqual(
    tooManyUnplaced(aligned(forms(4)), rowsOf(forms(4))),
    false,
  )
  assert.strictEqual(tooManyUnplaced(aligned(forms(5)), rowsOf(forms(5))), true)
})

test('haplotypes in rows past those drawn count as in no row', () => {
  const forms = (rows: number) => [
    form(members(40, 'REF'), []),
    ...Array.from({ length: rows }, (_, i) =>
      insertedAt(5000 + i * 5000, members(20 - i, `ROW${i}x`)),
    ),
  ]
  assert.strictEqual(rowsOf(forms(10)).length, 11)
  assert.strictEqual(
    tooManyUnplaced(aligned(forms(10)), rowsOf(forms(10))),
    false,
  )
  assert.strictEqual(rowsOf(forms(11)).length, 8)
  assert.strictEqual(
    tooManyUnplaced(aligned(forms(11)), rowsOf(forms(11))),
    true,
  )
})

test('a callset window, with no alignment read, is not judged', () => {
  assert.strictEqual(tooManyUnplaced(undefined, []), false)
})

test('a graph is refused by its reader or worker, not by a failure', () => {
  assert.strictEqual(graphRefused(refused), true)
  assert.strictEqual(graphRefused(new Error('timed out')), false)
  assert.strictEqual(graphRefused(), false)
})

test('a graph alone reads to 25 nodes', () => {
  assert.strictEqual(tooManyNodesAlone(25), false)
  assert.strictEqual(tooManyNodesAlone(26), true)
  assert.strictEqual(tooManyNodesAlone(), false)
})

// KIR's window folds to 43 nodes beside nine rows
test('rows sound and a graph the worker drew: rows and graph at any node count, no note', () => {
  for (const nodes of [25, 26, 43, 100]) {
    assert.deepStrictEqual(
      answerParts({ unplaced: false, nodes, pending: false }),
      { rows: true, graph: true, note: undefined },
    )
  }
})

test('rows sound and graph refused: rows, no graph, a note in its place', () => {
  assert.deepStrictEqual(
    answerParts({ unplaced: false, error: refused, pending: false }),
    { rows: true, graph: false, note: NOT_DRAWN },
  )
  assert.strictEqual(NOT_DRAWN, 'The graph is not drawn here.')
})

test('rows refused and graph over 25 nodes: neither, and changes not listed', () => {
  assert.deepStrictEqual(
    answerParts({ unplaced: true, nodes: 26, branches: true, pending: false }),
    { rows: false, graph: false, note: NOT_LISTED },
  )
})

test('rows refused and graph within the limit: the graph and no rows', () => {
  assert.deepStrictEqual(
    answerParts({
      unplaced: true,
      nodes: 11,
      branches: true,
      pending: false,
    }),
    { rows: false, graph: true, note: GRAPH_SHOWN_NOTE },
  )
})

test('rows refused and a graph of one path: neither, and changes not listed', () => {
  assert.deepStrictEqual(
    answerParts({
      unplaced: true,
      nodes: 2,
      branches: false,
      pending: false,
    }),
    { rows: false, graph: false, note: NOT_LISTED },
  )
  assert.deepStrictEqual(
    answerParts({
      unplaced: true,
      nodes: 4,
      branches: true,
      pending: false,
    }),
    { rows: false, graph: true, note: GRAPH_SHOWN_NOTE },
  )
})

test('rows sound and a graph of one path: rows and graph, as before', () => {
  assert.deepStrictEqual(
    answerParts({
      unplaced: false,
      nodes: 2,
      branches: false,
      pending: false,
    }),
    { rows: true, graph: true, note: undefined },
  )
})

test('a change the drawing gives no branch refuses the graph, with the note of its case', () => {
  assert.deepStrictEqual(
    answerParts({
      unplaced: false,
      nodes: 12,
      branches: true,
      unbranched: true,
      pending: false,
    }),
    { rows: true, graph: false, note: NOT_DRAWN },
  )
  assert.deepStrictEqual(
    answerParts({
      unplaced: true,
      nodes: 11,
      branches: true,
      unbranched: true,
      pending: false,
    }),
    { rows: false, graph: false, note: NOT_LISTED },
  )
})

// The reference over three nodes, 1-5 kb, 5-9 kb and 9-13 kb, and threads over
// them by links: each a haplotype's, named by the haplotype
const on = (id: string, start: number) => ({
  id,
  length: 4000,
  stable: { start },
})
const nodes = [on('r1+', 1000), on('r2+', 5000), on('r3+', 9000)]
const taken = (
  from: string,
  to: string,
  pathIds: string[],
  strands: ['+' | '-', '+' | '-'] = ['+', '+'],
) => ({ from, to, fromStrand: strands[0], toStrand: strands[1], pathIds })
const thread = (name: string, nodeIds: string[]) => ({
  name,
  nodeIds,
  members: [name],
  count: 1,
})
const painted = (
  edges: ReturnType<typeof taken>[],
  threads: ReturnType<typeof thread>[],
) => ({
  nodes,
  edges: [
    taken('r1+', 'r2+', ['GRCh38#0#c']),
    taken('r2+', 'r3+', ['GRCh38#0#c']),
    ...edges,
  ],
  paths: [thread('GRCh38#0#c', ['r1+', 'r2+', 'r3+']), ...threads],
  referencePath: 'GRCh38#0#c',
})
const whole = { start: 1000, end: 13000 }
const departed = (name: string, leavePos: number, rejoinPos: number, ownBp = 0) => ({
  name,
  ownBp,
  leavePos,
  rejoinPos,
})

test('a deletion drawn as a link past the reference passes; one drawn as the line does not', () => {
  const deletion = departed('H#1#c', 5000, 9000)
  assert.strictEqual(
    changeWithoutBranch(
      [deletion],
      painted([taken('r1+', 'r3+', ['H#1#c'])], [thread('H#1#c', ['r1+', 'r3+'])]),
      [],
      whole,
      1000,
    ),
    false,
  )
  assert.strictEqual(
    changeWithoutBranch(
      [deletion],
      painted([], [thread('H#1#c', ['r1+', 'r2+', 'r3+'])]),
      [],
      whole,
      1000,
    ),
    true,
  )
})

test('a change under 1 kb, of a haplotype not drawn, or with both ends outside the window asks for no branch', () => {
  const drawn = painted([], [thread('H#1#c', ['r1+', 'r2+', 'r3+'])])
  for (const d of [
    departed('H#1#c', 5000, 5900, 900),
    departed('G#1#c', 5000, 9000),
    departed('H#1#c', 20_000, 30_000),
  ]) {
    assert.strictEqual(changeWithoutBranch([d], drawn, [], whole, 1000), false)
  }
})

test('an inversion needs its links the other way round: the same nodes taken forward draw no branch', () => {
  const inversion = departed('H#1#c', 5000, 9000)
  const turned = painted(
    [
      taken('r1+', 'r2+', ['H#1#c'], ['+', '-']),
      taken('r2+', 'r3+', ['H#1#c'], ['-', '+']),
    ],
    [thread('H#1#c', ['r1+', 'r2+', 'r3+'])],
  )
  const forward = painted(
    [],
    [thread('H#1#c', ['r1+', 'r2+', 'r3+'])],
  )
  assert.strictEqual(
    changeWithoutBranch([inversion], turned, [], whole, 1000),
    false,
  )
  assert.strictEqual(
    changeWithoutBranch([inversion], forward, [], whole, 1000),
    true,
  )
})

test('a change past the window passes by an arrow at the end of its thread there, and not by one elsewhere', () => {
  const past = departed('H#1#c', 9000, 40_000)
  const stops = painted([], [thread('H#1#c', ['r1+', 'r2+'])])
  assert.strictEqual(
    changeWithoutBranch([past], stops, [{ node: 'r2+', side: 'end' }], whole, 1000),
    false,
  )
  assert.strictEqual(
    changeWithoutBranch([past], stops, [{ node: 'r1+', side: 'start' }], whole, 1000),
    true,
  )
})

test('the second change of a haplotype needs its own branch', () => {
  const nodes5 = painted(
    [taken('r1+', 'r3+', ['H#1#c'])],
    [thread('H#1#c', ['r1+', 'r3+'])],
  )
  assert.strictEqual(
    changeWithoutBranch(
      [departed('H#1#c', 5000, 9000), departed('H#1#c', 12_000, 12_000, 3000)],
      nodes5,
      [],
      { start: 1000, end: 30_000 },
      1000,
    ),
    true,
  )
})

const link = (from: string, to: string, fromStrand?: '-', toStrand?: '-') => ({
  from,
  to,
  ...(fromStrand ? { fromStrand } : {}),
  ...(toStrand ? { toStrand } : {}),
})

test('a fold offers a choice only where a node end holds two links or a link returns to its node', () => {
  const single: ReturnType<typeof link>[] = []
  const chain = [link('a', 'b')]
  const fork = [link('a', 'b'), link('a', 'c')]
  const bubbleAndChain = [
    link('a', 'b'),
    link('a', 'c'),
    link('b', 'd'),
    link('c', 'd'),
    link('x', 'y'),
  ]
  const twoChains = [link('a', 'b'), link('x', 'y')]
  const selfLoop = [link('a', 'b'), link('b', 'b')]
  const reversedChain = [link('a', 'b', undefined, '-'), link('b', 'c', '-')]
  const parallel = [link('a', 'b'), link('a', 'b')]
  assert.strictEqual(showsAlternativePath(single), false)
  assert.strictEqual(showsAlternativePath(chain), false)
  assert.strictEqual(showsAlternativePath(fork), true)
  assert.strictEqual(showsAlternativePath(bubbleAndChain), true)
  assert.strictEqual(showsAlternativePath(twoChains), false)
  assert.strictEqual(showsAlternativePath(selfLoop), true)
  assert.strictEqual(showsAlternativePath(reversedChain), false)
  assert.strictEqual(showsAlternativePath(parallel), true)
})

test('a window with no compared haplotypes aligned is not judged by its rows', () => {
  assert.strictEqual(tooManyUnplaced([], []), false)
})

test('rows refused: the graph shows only where it leaves out under a tenth of the aligned haplotypes', () => {
  const walked = members(100, 'A')
  const fold = { nodes: 4, branches: true, pending: false }
  const most = graphLeavesOutMany(walked, walked.slice(5))
  const fewer = graphLeavesOutMany(walked, walked.slice(15))
  assert.strictEqual(most, false)
  assert.strictEqual(fewer, true)
  assert.deepStrictEqual(
    answerParts({ unplaced: true, ...fold, leavesOutMany: most }),
    { rows: false, graph: true, note: GRAPH_SHOWN_NOTE },
  )
  assert.deepStrictEqual(
    answerParts({ unplaced: true, ...fold, leavesOutMany: fewer }),
    { rows: false, graph: false, note: NOT_LISTED },
  )
  assert.deepStrictEqual(
    answerParts({ unplaced: false, ...fold, leavesOutMany: fewer }),
    { rows: true, graph: true, note: undefined },
  )
})

test('rows refused and graph refused: neither, and changes not listed', () => {
  for (const drawing of [{ nodes: 26 }, { error: refused }]) {
    assert.deepStrictEqual(
      answerParts({
        unplaced: true,
        ...drawing,
        pending: false,
      }),
      { rows: false, graph: false, note: NOT_LISTED },
    )
  }
})

test('before its drawing settles a window says only that its changes are not listed, where they are not', () => {
  assert.strictEqual(
    answerParts({ unplaced: false, pending: true }).note,
    undefined,
  )
  assert.strictEqual(
    answerParts({ unplaced: true, pending: true }).note,
    NOT_LISTED,
  )
  assert.ok(GRAPH_SHOWN_NOTE.startsWith(NOT_LISTED))
})

test('rows refused where the drawing failed unrefused says only that changes are not listed', () => {
  assert.strictEqual(
    answerParts({
      unplaced: true,
      error: new Error('timed out'),
      pending: false,
    }).note,
    NOT_LISTED,
  )
  assert.strictEqual(
    answerParts({ unplaced: true, pending: false }).note,
    'Changes here are not listed.',
  )
})

test("CHM13's and the reference's walks count neither aligned nor in no row", () => {
  const inRow = members(82, 'A')
  const noRow = members(9, 'B')
  const walked = inRow.concat(noRow, ['CHM13#0'])
  const rows = [{ members: inRow }]
  assert.strictEqual(tooManyUnplaced(walked, rows), true)
  assert.strictEqual(tooManyUnplaced(compared(walked, 'GRCh38'), rows), false)
  assert.deepStrictEqual(compared(['GRCh38#0', 'A0#1'], 'GRCh38'), ['A0#1'])
})

test("a refused window's picks are by name, whatever order its rows come in", () => {
  const order = members(30, 'S').concat(['CHM13#0', 'GRCh38#0'])
  const notReadWhole = ['S0#1']
  const picks = (o: string[]) =>
    refusedPicks(
      { matrixRows: { order: o, omitted: [] }, notReadWhole },
      'GRCh38',
    )
  const forward = picks(order)
  const reversed = picks(order.toReversed())
  assert.deepStrictEqual(forward, reversed)
  assert.strictEqual(forward[0], 'S1#1')
  assert.deepStrictEqual(
    forward.slice(0, MAX_LANES),
    members(30, 'S').slice(1).toSorted().slice(0, MAX_LANES),
  )
})
