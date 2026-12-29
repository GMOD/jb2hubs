import assert from 'node:assert'
import { test } from 'node:test'

import {
  GRAPH_SHOWN_NOTE,
  NOTHING_DRAWS,
  NOT_DRAWN,
  NOT_LISTED,
  WRONG_COPY,
  alignedIn,
  answerParts,
  asksGraph,
  compared,
  graphLeavesOutMany,
  graphRefused,
  hasNoCall,
  nothingShown,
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

// NPHP1's window of HPRC v2.1, whose graph lacks over 60 kb of 331 haplotypes
test('a haplotype with a gap of the floor or more in the window is told apart', () => {
  const told = (
    refStart: number,
    refEnd: number,
    altLength: number,
    unknown = true,
  ) =>
    hasNoCall(
      {
        departures: [
          {
            refStart,
            refEnd,
            altLength,
            invertedBp: 0,
            repeatedBp: 0,
            ...(unknown ? { gap: true, loaded: false } : {}),
          },
        ],
      },
      window,
      50,
    )
  assert.strictEqual(told(120, 170, 0), true)
  assert.strictEqual(told(120, 169, 0), false)
  assert.strictEqual(told(120, 170, 0, false), false)
  // with no reference between its sides
  assert.strictEqual(told(120, 120, 50), true)
  assert.strictEqual(told(120, 120, 49), false)
  // over the window's edge, and past it
  assert.strictEqual(told(0, 101, 0), true)
  assert.strictEqual(told(0, 99, 0), false)
  assert.strictEqual(told(201, 300, 0), false)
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
    informativeSites: [{ start: 0, end: 100_000 }],
    forms,
    unplaced: [],
    pastEdge: [],
    rareCarriers: [],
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

// DEFB, which opens as nothing in JBrowse
test('rows sound and no graph asked for: rows, no graph, a note in its place', () => {
  assert.deepStrictEqual(
    answerParts({ unplaced: false, asked: false, pending: false }),
    { rows: true, graph: false, note: NOT_DRAWN },
  )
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

test('a page without rows asks for a graph only where it would branch, and one with rows always', () => {
  assert.equal(asksGraph(false, { branches: false }), false)
  assert.equal(asksGraph(false, { branches: true }), true)
  assert.equal(asksGraph(false, undefined), false)
  assert.equal(asksGraph(true, { branches: false }), true)
})

test('a strip shows the changes, so its page does not say that they are not listed', () => {
  const withheld = { unplaced: true, pending: false }
  assert.equal(answerParts(withheld).note, NOT_LISTED)
  assert.equal(answerParts({ ...withheld, strip: true }).note, undefined)
  assert.equal(
    answerParts({
      unplaced: false,
      strip: true,
      pending: false,
      error: refused,
    }).note,
    undefined,
  )
})

// MCM3AP's would have 47 nodes and no row to light in them
test('a page with a strip has a graph only where it reads alone', () => {
  const graph = (drawing: Partial<Parameters<typeof answerParts>[0]>) =>
    answerParts({
      unplaced: false,
      strip: true,
      nodes: 25,
      branches: true,
      pending: false,
      ...drawing,
    }).graph
  assert.equal(graph({}), true)
  assert.equal(graph({ nodes: 26 }), false)
  assert.equal(graph({ branches: false }), false)
  assert.equal(graph({ leavesOutMany: true }), false)
  // beside rows it stays
  assert.equal(graph({ strip: false, nodes: 26 }), true)
})

// SRGAP2's window has no launch, and said that nothing draws there over its strip
test('a page with no launch says why only where it shows neither rows nor a strip', () => {
  const read = { reading: { strip: {} } }
  assert.equal(nothingShown({}, false), NOTHING_DRAWS)
  assert.equal(nothingShown({ wrongCopy: true }, false), WRONG_COPY)
  assert.equal(nothingShown({}, true), undefined)
  assert.equal(nothingShown(read, false), undefined)
  assert.equal(nothingShown({ ...read, wrongGraph: true }, false), undefined)
  // GSTM1 in a window too wide to read
  assert.equal(nothingShown({ wrongGraph: true }, false), WRONG_COPY)
})
