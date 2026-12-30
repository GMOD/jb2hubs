import assert from 'node:assert'
import { test } from 'node:test'

import { FOLD_BELOW_BP } from './pangenomeGraphLayout.ts'
import {
  THREADS_CAPTION,
  abridgedSummary,
  bp,
  foldCaption,
  graphCaption,
  readGroupsText,
  readingStage,
  referenceRowLabel,
  rowsOnlyCaption,
  spoken,
  unitsTied,
} from './pangenomeProse.ts'

import type { RegionAnswer } from './pangenomeAnswer.ts'
import type { WalkFormsProgress } from './pangenomeWalkForms.ts'

test('sizes read to two figures, in the unit that fits', () => {
  assert.equal(bp(79), '79 bp')
  assert.equal(bp(18_446), '18 kb')
  assert.equal(bp(1_567_699), '1.6 Mb')
})

test('the reading status names the phase, and the width read where it runs past the window', () => {
  const heard: (WalkFormsProgress | undefined)[] = [
    undefined,
    { stage: 'reading', phase: 'records' },
    { stage: 'reading', phase: 'fetching' },
    { stage: 'reading', phase: 'cutting', widenedBp: 114_642 },
    { stage: 'reading', phase: 'departures', widenedBp: 114_642 },
    { stage: 'edges', done: 1, total: 2 },
    { stage: 'placing' },
  ]
  assert.deepEqual(
    heard.map(p => readingStage(p)),
    [
      "Reading the haplotypes' walks",
      "Finding where the window's changes end",
      "Reading the haplotypes' walks",
      "Decoding the haplotypes' walks over the 110 kb their changes span",
      "Tracing each haplotype's walk over the 110 kb their changes span",
      "Reading past the window's edges, 1 of 2",
      'Placing the haplotypes',
    ],
  )
})

test('the live region reads the title, and why a window could not be read', () => {
  const answer = (a: Partial<RegionAnswer>): RegionAnswer => ({
    region: { chrom: 'chr1', start: 100, end: 2000 },
    genes: [],
    codes: false,
    named: [],
    alleles: [],
    launches: [],
    ...a,
  })
  assert.equal(spoken(answer({})), 'chr1:101-2,000.')
  assert.equal(spoken(answer({ title: 'AMY1' })), 'AMY1.')
  assert.equal(
    spoken(
      answer({
        title: 'HLA',
        formsError: { name: 'WalkFormsTooSlow', zoomHelps: true },
      }),
    ),
    'HLA. Reading this window had not finished after 2 min. Narrow it to map it here, or open it in JBrowse.',
  )
})

// AMY1's rows, whose last "Mb" stood alone on a line
test("a row's name is drawn with each number and its unit on one line", () => {
  const drawn = (name: string) => unitsTied(name).replaceAll('\u00A0', '~')
  assert.equal(
    drawn('unknown at 103.621, 103.684 and 103.715 Mb'),
    'unknown at 103.621, 103.684 and 103.715~Mb',
  )
  assert.equal(
    drawn('4 bp replaced by 5.4 kb, skips 2 kb'),
    '4~bp replaced by 5.4~kb, skips 2~kb',
  )
  assert.equal(
    drawn('adds 14 kb at 42.126–42.134 Mb, and 3 more changes'),
    'adds 14~kb at 42.126–42.134~Mb, and 3 more changes',
  )
  assert.equal(
    drawn('Same length as GRCm39 (within 50 bp)'),
    'Same length as GRCm39 (within 50~bp)',
  )
  assert.equal(drawn('qSW5, no deletion'), 'qSW5, no deletion')
})

test('the reference row says no change of the floor or more, at 50 bp too', () => {
  assert.equal(
    referenceRowLabel({ floorBp: 1000 }, 'GRCh38'),
    'No change of 1 kb or more',
  )
  assert.equal(
    referenceRowLabel({ floorBp: 50 }, 'GRCh38'),
    'No change of 50 bp or more',
  )
  assert.equal(
    referenceRowLabel({ floorBp: undefined }, 'GRCh38'),
    'Same length as GRCh38 (within 50 bp)',
  )
})

test("the graph's caption states the threshold the worker folded under", () => {
  assert.equal(foldCaption(FOLD_BELOW_BP), 'Changes under 1 kb are left out.')
  assert.equal(foldCaption(500), 'Changes under 500 bp are left out.')
  assert.equal(
    foldCaption(FOLD_BELOW_BP, 1000),
    'Changes under 1 kb are left out.',
  )
})

test('a fold caption names both floors where the rows split changes out at another size', () => {
  assert.equal(
    foldCaption(FOLD_BELOW_BP, 50),
    'The graph leaves out changes under 1 kb, which the rows count from 50 bp.',
  )
  assert.equal(
    foldCaption(FOLD_BELOW_BP, 10_000),
    'The graph leaves out changes under 1 kb; the rows split out only changes of 10 kb or more.',
  )
})

test('a graph nothing was folded in has no fold caption', () => {
  assert.equal(foldCaption(0), undefined)
})

test('the threads caption says what a thread is', () => {
  assert.equal(
    THREADS_CAPTION,
    'Each thread is one route through the graph and the haplotypes that take it.',
  )
})

// chr22:18,682,622-18,782,622 holds more steps than the reader cuts at once
// with all 462 haplotypes, and draws the 119 with a call
test("a graph of the rows' haplotypes alone says how many it draws of all", () => {
  assert.equal(
    rowsOnlyCaption({ drawn: 119, others: 343 }),
    'Drawn from the 119 haplotypes read here; with all 462 the graph is too large to draw.',
  )
})

// chr16:14,932,805-14,952,805: "108 haplotypes are only partly loaded here"
// beside the map's "not read whole here: 145" read as two counts of one
// thing; none of the 108 is among the 145, which the line's hover says
test("the abridged walks are said to be drawn in part by length, the map's groups in the hover", () => {
  assert.equal(
    abridgedSummary(108),
    '108 haplotypes are drawn in part by length alone',
  )
  assert.equal(
    abridgedSummary(1),
    '1 haplotype is drawn in part by length alone',
  )
  assert.equal(
    readGroupsText({ called: 17, notReadWhole: 0, noCall: 91 }),
    '17 read here, 0 not read whole here and 91 unknown here',
  )
})

test("a graph's caption is the same words whether it is drawn or is a line", () => {
  const line = { foldedBelowBp: FOLD_BELOW_BP, threadsShare: false, lit: [] }
  assert.equal(
    graphCaption(line, { listed: true }),
    'Changes under 1 kb are left out.',
  )
  const rowsOnly = { drawn: 5, others: 2 }
  assert.equal(
    graphCaption({ ...line, rowsOnly }, { listed: true }),
    'Changes under 1 kb are left out. Drawn from the 5 haplotypes read here; with all 7 the graph is too large to draw.',
  )
  assert.equal(
    graphCaption({ ...line, rowsOnly }, { listed: false }),
    'Changes under 1 kb are left out.',
  )
})
