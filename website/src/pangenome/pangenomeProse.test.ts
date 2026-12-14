import assert from 'node:assert'
import { test } from 'node:test'

import {
  BOVINE_DATASET,
  FLY_DATASET,
  HPRC_DATASET,
  MOUSE_DATASET,
} from './pangenomeDataset.ts'
import { FOLD_BELOW_BP } from './pangenomeGraphLayout.ts'
import { structuralPanel } from './pangenomePanels.ts'
import {
  THREADS_CAPTION,
  abridgedSummary,
  bp,
  carriersHere,
  countRows,
  foldCaption,
  longBandKey,
  headline,
  leftOutRowName,
  leftOutTitle,
  percent,
  readingSentence,
  readGroupsText,
  rowsOnlyCaption,
  readingStage,
  referenceRowLabel,
  spoken,
} from './pangenomeProse.ts'
import { parseSvStateRow, structuralForms } from './pangenomeSvStates.ts'

import type { Reading, RegionAnswer } from './pangenomeAnswer.ts'
import type { KnownAllele } from './pangenomeKnownAlleles.ts'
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

test('a nonzero share under 1% reads <1%', () => {
  assert.equal(percent(0, 462), '0%')
  assert.equal(percent(3, 462), '<1%')
  assert.equal(percent(55, 462), '12%')
})

const allele = (
  label: string,
  inPanel = 'none',
  gain = false,
): KnownAllele => ({
  id: 'x',
  name: 'X',
  chrom: 'chr1',
  start: 120,
  end: 180,
  about: '',
  inPanel,
  drawn: [{ gain, bp: 1716, label }],
  citations: [],
})

// `carriers` of `haplotypes` carry a 1.7 kb deletion the allele is drawn as
function panelOf(haplotypes: string[], carriers: number) {
  const genotypes = haplotypes.map((_, i) => (i < carriers ? '1' : '0'))
  return structuralPanel(
    structuralForms(
      [parseSvStateRow(`chr1\t100\t200\tid\t1:-1700\t${genotypes.join('')}`)],
      haplotypes,
      1,
    ),
    { alleles: [allele('no X')] },
  )!
}

test("a small panel names an allele's carriers", () => {
  const haplotypes = ['ANG', 'BSW', 'HIG', 'PIE', 'SIM']
  assert.equal(
    carriersHere(
      BOVINE_DATASET,
      allele('no X'),
      panelOf(haplotypes, 2),
      haplotypes,
    ),
    'Here, no X: Angus and Brown Swiss.',
  )
  assert.equal(
    carriersHere(
      BOVINE_DATASET,
      allele('no X'),
      panelOf([...haplotypes, 'OBV'], 3),
      [...haplotypes, 'OBV'],
    ),
    'Here, no X: Angus, Brown Swiss and Highland.',
  )
})

test('a mouse strain gets its slash back and a fly stock keeps its underscore', () => {
  const mice = ['CAST_EiJ_T2T', 'C57BL_6NJ', 'BALB_cJ']
  assert.equal(
    carriersHere(MOUSE_DATASET, allele('no X'), panelOf(mice, 1), mice),
    'Here, no X: CAST/EiJ (T2T).',
  )
  const flies = ['BDSC_156', 'KSA2', 'QI2']
  assert.equal(
    carriersHere(FLY_DATASET, allele('no X'), panelOf(flies, 1), flies),
    'Here, no X: BDSC_156.',
  )
})

test('a small panel names the few who lack an allele most carry', () => {
  const haplotypes = ['ANG', 'BSW', 'HIG', 'PIE', 'SIM']
  assert.equal(
    carriersHere(
      BOVINE_DATASET,
      allele('no X'),
      panelOf(haplotypes, 4),
      haplotypes,
    ),
    'Here, no X: all but Simmental.',
  )
})

test('a large panel counts the carriers among those aligned', () => {
  const haplotypes = Array.from({ length: 40 }, (_, i) => `HG${i}#1`)
  assert.equal(
    carriersHere(
      HPRC_DATASET,
      allele('no X'),
      panelOf(haplotypes, 10),
      haplotypes,
    ),
    'Here, no X: 10 of the 40 haplotypes (25%).',
  )
})

// GSTM1: the rows hold 305 and 82 with the deletion, where the sidecar said
// 390, and other combinations hold the rest
test("a cited allele's carriers are the members of the rows that carry it, and an exact panel with no such row states no count", () => {
  const haplotypes = Array.from({ length: 40 }, (_, i) => `HG${i}#1`)
  const panel = panelOf(haplotypes, 10)
  const [reference, carrying] = panel.rows
  const rows = [
    reference!,
    { ...carrying!, members: carrying!.members.slice(0, 7) },
  ]
  const told = (label: string) => ({
    ...allele('unused'),
    drawn: [],
    told: [{ gain: false, bp: 1716, label }],
  })
  assert.equal(
    carriersHere(
      HPRC_DATASET,
      told('a 1.7 kb deletion'),
      { ...panel, rows },
      haplotypes,
    ),
    'Here, a 1.7 kb deletion: 7 of the 40 haplotypes (18%).',
  )
  assert.equal(
    carriersHere(
      HPRC_DATASET,
      allele('an insertion', 'from the sidecar', true),
      { ...panel, exact: true },
      haplotypes,
    ),
    '',
  )
})

// GSTM1: 82 haplotypes delete 18,445 bp and insert a copy of 18,447 bp 20 bp
// past it, a row's one change, which the card counts by both; of the 307 with
// no copy, 2 join the deletion to another departure, so none is "alone"
test("the allele card counts an owner by each of its departures, in the allele's words for one without the rest", () => {
  const haplotypes = Array.from({ length: 40 }, (_, i) => `HG${i}#1`)
  const deletion = {
    start: 30_000,
    end: 48_445,
    refLength: 18_445,
    altLength: 0,
  }
  const copy = { start: 48_465, end: 48_465, refLength: 0, altLength: 18_447 }
  const owner = (haplotype: string, parts: (typeof deletion)[]) => ({
    haplotype,
    start: 30_000,
    end: parts.at(-1)?.end ?? 30_000,
    refLength: parts.reduce((n, p) => n + p.refLength, 0),
    altLength: parts.reduce((n, p) => n + p.altLength, 0),
    delta: parts.reduce((n, p) => n + p.altLength - p.refLength, 0),
    past: false,
    parts,
  })
  const owned = haplotypes
    .slice(0, 15)
    .map((h, i) => owner(h, i < 10 ? [deletion, copy] : [deletion]))
  assert.equal(
    carriersHere(
      HPRC_DATASET,
      {
        ...allele('unused'),
        start: 30_000,
        end: 48_445,
        drawn: [],
        told: [
          {
            gain: false,
            bp: 18_445,
            label: 'the deletion',
            without: 'the deletion without a copy beside it',
          },
          {
            gain: true,
            bp: 18_447,
            label: 'an insertion of a copy beside it',
            at: 48_505,
          },
        ],
      },
      { ...panelOf(haplotypes, 10), exact: true, owned },
      haplotypes,
    ),
    'Here, the deletion without a copy beside it: 5 of the 40 haplotypes (13%); the deletion with an insertion of a copy beside it: 10 of the 40 haplotypes (25%).',
  )
})

// UGT2B17 at chr4:68.46 Mb: the card said its entry's "229 of the 462
// haplotypes" where the read counted none
test("an allele no read haplotype carries states no count, not even its entry's", () => {
  const haplotypes = ['ANG', 'BSW']
  assert.equal(
    carriersHere(
      BOVINE_DATASET,
      allele('an insertion', 'two of eleven', true),
      panelOf(haplotypes, 1),
      haplotypes,
    ),
    '',
  )
  assert.equal(
    carriersHere(BOVINE_DATASET, allele('no X', 'one'), undefined, []),
    '',
  )
})

test('where some haplotypes are not read whole the card counts no carriers, and says why', () => {
  const haplotypes = Array.from({ length: 40 }, (_, i) => `HG${i}#1`)
  const unread =
    'Not every haplotype is read whole in this window, so no total of its carriers is given here.'
  assert.equal(
    carriersHere(
      HPRC_DATASET,
      allele('no X'),
      panelOf(haplotypes, 10),
      haplotypes,
      3,
    ),
    unread,
  )
  assert.equal(
    carriersHere(HPRC_DATASET, allele('no X'), undefined, [], 229),
    unread,
  )
})

const reading = (r: Partial<Reading>): Reading => ({
  source: 'walks',
  haplotypes: 462,
  pastEdge: 0,
  notReadWhole: [],
  leftOut: { inside: 0, past: 0, partly: 0 },
  setApart: [],
  rareCarriers: [],
  nonReferenceMajority: 0,
  matrixRows: { order: [], omitted: [] },
  ...r,
})

test('a reading with no panel says what the haplotypes share', () => {
  assert.equal(
    readingSentence(reading({ source: 'callset' }), 'GRCh38'),
    "The callset's 462 haplotypes here are the same length as GRCh38 (within 50 bp).",
  )
  assert.equal(
    readingSentence(
      reading({ nonReferenceMajority: 2, rareCarriers: ['HG01#1'] }),
      'GRCh38',
    ),
    "461 of the graph's 462 haplotypes share one structure here, which differs from GRCh38 at 2 sites. The other, HG01#1, has a structure here that fewer than 1% share.",
  )
  assert.equal(
    readingSentence(
      reading({ source: 'callset', rareCarriers: ['A#1', 'B#1', 'C#1'] }),
      'GRCh38',
    ),
    "459 of the callset's 462 haplotypes here are the same length as GRCh38 (within 50 bp). The other 3 have a structure here that fewer than 1% share.",
  )
})

test('a reading that states its floor says how many have no change of it or more, sets apart those with a rarer structure, and names the one it sets apart', () => {
  assert.equal(
    readingSentence(
      reading({ floorBp: 1000, rareCarriers: ['A#1', 'B#1'] }),
      'GRCh38',
    ),
    "460 of the graph's 462 haplotypes here have no change of 1 kb or more. The other 2 have a structure here that fewer than 1% share.",
  )
  assert.equal(
    readingSentence(
      reading({
        floorBp: 1000,
        leftOut: { inside: 1, past: 0, partly: 0 },
        setApart: [{ haplotype: 'HG04115#2', change: '2.88 kb deletion' }],
      }),
      'GRCh38',
    ),
    "461 of the graph's 462 haplotypes here have no change of 1 kb or more. The other, HG04115#2, has a 2.88 kb deletion.",
  )
  assert.equal(
    readingSentence(
      reading({
        floorBp: 1000,
        leftOut: { inside: 1, past: 0, partly: 0 },
        setApart: [{ haplotype: 'HG01#1', change: '18.4 kb insertion' }],
      }),
      'GRCh38',
    ),
    "461 of the graph's 462 haplotypes here have no change of 1 kb or more. The other, HG01#1, has an 18.4 kb insertion.",
  )
  assert.equal(
    readingSentence(
      reading({
        floorBp: 1000,
        leftOut: { inside: 1, past: 0, partly: 0 },
        setApart: [{ haplotype: 'C0#1', change: '2 kb replaced by 500 bp' }],
      }),
      'GRCh38',
    ),
    "461 of the graph's 462 haplotypes here have no change of 1 kb or more. The other, C0#1, has 2 kb replaced by 500 bp.",
  )
  assert.equal(
    readingSentence(
      reading({
        floorBp: 1000,
        leftOut: { inside: 1, past: 0, partly: 0 },
        setApart: [{ haplotype: 'HG01#1' }],
      }),
      'GRCh38',
    ),
    "461 of the graph's 462 haplotypes here have no change of 1 kb or more. The other, HG01#1, has a change of 1 kb or more inside this window.",
  )
})

test('a reading with no panel counts apart the haplotypes with no call, and sets apart those not read whole among those it compares', () => {
  const omitted = Array.from({ length: 440 }, (_, i) => `HG${i}#1`)
  assert.equal(
    readingSentence(
      reading({ floorBp: 1000, matrixRows: { order: [], omitted } }),
      'GRCh38',
    ),
    'The 22 haplotypes the graph calls here have no change of 1 kb or more. The graph has no call for 440.',
  )
  assert.equal(
    readingSentence(
      reading({
        floorBp: 1000,
        pastEdge: 439,
        matrixRows: { order: [], omitted },
      }),
      'GRCh38',
    ),
    '22 of the 461 haplotypes the graph calls here have no change of 1 kb or more. The other 439 are not read whole here. The graph has no call for 1.',
  )
  assert.equal(
    readingSentence(
      reading({
        haplotypes: 3,
        nonReferenceMajority: 1,
        matrixRows: { order: [], omitted: ['A#1', 'A#2'] },
      }),
      'GRCh38',
    ),
    'The 1 haplotype the graph calls here has one structure, which differs from GRCh38 at 1 site. The graph has no call for 2.',
  )
})

test('the live region reads the title and the headline, or the reading', () => {
  const answer = (a: Partial<RegionAnswer>): RegionAnswer => ({
    region: { chrom: 'chr1', start: 100, end: 2000 },
    genes: [],
    named: [],
    alleles: [],
    launches: [],
    ...a,
  })
  assert.equal(spoken(answer({}), 'GRCh38'), 'chr1:101-2,000.')
  assert.equal(
    spoken(
      answer({ title: 'AMY1', reading: reading({ floorBp: 1000 }) }),
      'GRCh38',
    ),
    "AMY1. The graph's 462 haplotypes here have no change of 1 kb or more.",
  )
  assert.equal(
    spoken(
      answer({
        title: 'HLA',
        formsError: { name: 'WalkFormsTooSlow', zoomHelps: true },
      }),
      'GRCh38',
    ),
    'HLA. Reading this window took longer than 18 s on this device.',
  )
  const haplotypes = ['A#1', 'A#2', 'B#1', 'B#2']
  const panel = structuralPanel(
    structuralForms(
      [parseSvStateRow(`chr1\t100\t200\tid\t1:-1700\t1100`)],
      haplotypes,
      1,
    ),
  )!
  assert.equal(
    spoken(answer({ title: 'X', reading: reading({ panel }) }), 'GRCh38'),
    'X. 50% of haplotypes here are the same length as GRCh38 (within 50 bp).',
  )
})

test('where the rows state a floor, the reference row and headline say no change of it or more, at 50 bp too', () => {
  const panel = (floorBp: number) => ({
    ...structuralPanel(
      structuralForms(
        [parseSvStateRow(`chr1\t100\t200\tid\t1:-1700\t1100`)],
        ['A#1', 'A#2', 'B#1', 'B#2'],
        1,
      ),
    )!,
    floorBp,
    exact: true,
  })
  assert.equal(
    referenceRowLabel(panel(1000), 'GRCh38'),
    'No change of 1 kb or more',
  )
  assert.equal(
    headline(panel(1000), 'GRCh38'),
    '50% of haplotypes here have no change of 1 kb or more.',
  )
  assert.equal(
    headline({ ...panel(1000), reference: 0 }, 'GRCh38'),
    'Every haplotype read in full here has a change of 1 kb or more.',
  )
  assert.equal(
    headline({ ...panel(1000), reference: 1, placed: 462 }, 'GRCh38'),
    'Under 1% of haplotypes here have no change of 1 kb or more.',
  )
  assert.equal(
    referenceRowLabel(panel(50), 'GRCh38'),
    'No change of 50 bp or more',
  )
  assert.equal(
    headline(panel(50), 'GRCh38'),
    '50% of haplotypes here have no change of 50 bp or more.',
  )
  assert.equal(
    referenceRowLabel({ floorBp: undefined }, 'GRCh38'),
    'Same length as GRCh38 (within 50 bp)',
  )
})

// chr16:14,932,805-14,952,805: 62 of 247 placed or not read whole read
// "25% of haplotypes here", where the map's rows now count 462
test("the headline's share is of every haplotype the map counts, those with no call among them", () => {
  const panel = {
    ...structuralPanel(
      structuralForms(
        [parseSvStateRow(`chr1\t100\t200\tid\t1:-1700\t1100`)],
        ['A#1', 'A#2', 'B#1', 'B#2'],
        1,
      ),
    )!,
    floorBp: 50,
    reference: 62,
    placed: 247,
    unplaced: 360,
    pastEdge: 145,
  }
  assert.equal(
    headline(panel, 'GRCh38'),
    '13% of haplotypes here have no change of 50 bp or more.',
  )
})

test('the headline names no change, however many carry it', () => {
  const haplotypes = Array.from({ length: 40 }, (_, i) => `H${i}#1`)
  const panel = structuralPanel(
    structuralForms(
      [
        parseSvStateRow(
          `chr1\t100\t200\tid\t1:-1700\t1${'0'.repeat(haplotypes.length - 1)}`,
        ),
      ],
      haplotypes,
      1,
    ),
  )!
  assert.equal(
    headline(panel, 'GRCh38'),
    '98% of haplotypes here are the same length as GRCh38 (within 50 bp).',
  )
})

test('haplotypes the rows leave out are counted apart, each with words true of it', () => {
  const panel = {
    ...structuralPanel(
      structuralForms(
        [parseSvStateRow(`chr1\t100\t200\tid\t1:-1700\t1100`)],
        ['A#1', 'A#2', 'B#1', 'B#2'],
        1,
      ),
    )!,
    reference: 0,
    leftOut: 2,
    leftOutWhy: { inside: 1, past: 1, partly: 0 },
    floorBp: 1000,
  }
  assert.match(
    headline(panel, 'GRCh38'),
    /^Every haplotype read in full here has a change of 1 kb or more\. 50% have a change of 1 kb or more that no row splits out\.$/,
  )
  assert.equal(
    leftOutTitle(panel),
    'Not split into rows: 1 has a change of 1 kb or more running past this window and 1 has a change of 1 kb or more inside this window. A change running past this window not read whole puts its haplotype among those not read whole here',
  )
})

test('the row of haplotypes left out is named by what is true of each of them', () => {
  assert.equal(
    leftOutRowName({ inside: 37, past: 377, partly: 0 }, 1000),
    'change of 1 kb or more, not split out',
  )
  assert.equal(
    leftOutRowName({ inside: 0, past: 0, partly: 200 }, 1000),
    'no call at part of this window',
  )
  assert.equal(
    leftOutRowName({ inside: 0, past: 21, partly: 1 }, 1000),
    'not split into rows',
  )
})

test('a reading with no panel counts apart, in their own words, the haplotypes the rows would leave out', () => {
  assert.equal(
    readingSentence(
      reading({ leftOut: { inside: 0, past: 0, partly: 200 }, floorBp: 1000 }),
      'GRCh38',
    ),
    "262 of the graph's 462 haplotypes here have no change of 1 kb or more. The other 200 have no call at part of this window.",
  )
  assert.equal(
    readingSentence(
      reading({
        leftOut: { inside: 37, past: 2, partly: 1 },
        floorBp: 1000,
        matrixRows: { order: [], omitted: ['A#1', 'A#2'] },
      }),
      'GRCh38',
    ),
    '420 of the 460 haplotypes the graph calls here have no change of 1 kb or more. Of the other 40, 2 have a change of 1 kb or more running past this window, 37 have a change of 1 kb or more inside this window and 1 has no call at part of this window. The graph has no call for 2.',
  )
  assert.equal(
    readingSentence(reading({ floorBp: 1000 }), 'GRCh38'),
    "The graph's 462 haplotypes here have no change of 1 kb or more.",
  )
})

test('a reading with every called haplotype set apart gives their reasons alone', () => {
  const names = (n: number) => Array.from({ length: n }, (_, i) => `H${i}#1`)
  assert.equal(
    readingSentence(
      reading({
        haplotypes: 465,
        pastEdge: 449,
        leftOut: { inside: 0, past: 0, partly: 10 },
        floorBp: 1000,
        matrixRows: { order: [], omitted: names(455) },
      }),
      'GRCh38',
    ),
    'Of the 459 haplotypes the graph calls here, 10 have no call at part of this window and 449 are not read whole here. The graph has no call for 6.',
  )
  assert.equal(
    readingSentence(
      reading({
        pastEdge: 462,
        floorBp: 1000,
        matrixRows: { order: [], omitted: names(462) },
      }),
      'GRCh38',
    ),
    "The graph's 462 haplotypes are not read whole here.",
  )
})

test("the graph's caption states the threshold the worker folded under", () => {
  assert.equal(foldCaption(FOLD_BELOW_BP), 'Changes under 1 kb are left out.')
  assert.equal(foldCaption(500), 'Changes under 500 bp are left out.')
})

test('a graph nothing was folded in has no fold caption', () => {
  assert.equal(foldCaption(0), undefined)
})

test("a long band's key counts its haplotypes and floors their least length, so the bp it gives is one they all carry", () => {
  assert.equal(
    longBandKey({ haplotypes: 63, leastBp: 151_658 }),
    '63 haplotypes carry 150 kb or more here',
  )
  assert.equal(
    longBandKey({ haplotypes: 1, leastBp: 1_999 }),
    '1 haplotype carries 1.9 kb or more here',
  )
  assert.equal(
    longBandKey({ haplotypes: 2, leastBp: 999 }),
    '2 haplotypes carry 999 bp or more here',
  )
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
    'Drawn from the 119 haplotypes with a call here; with all 462 the graph is too large to draw.',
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
    '17 with a call here, 0 not read whole here and 91 with no call here',
  )
})

// chr16: 62, 31 and 9 placed, 145 not read whole, and "215 with no call
// here" with no count beside them, so nothing showed the 462; then shares of
// the 247 beside a row of 462 read as shares of 462
test("the map's count rows add with its rows to every haplotype of the read, each a share of all of them", () => {
  const panel = {
    rows: [{ shares: 62 }, { shares: 31 }],
    placed: 247,
    unplaced: 360,
    pastEdge: 145,
    leftOut: 0,
    leftOutWhy: { inside: 0, past: 0, partly: 0 },
    floorBp: 50,
  }
  const rows = countRows(panel)
  assert.deepEqual(
    rows.map(r => [r.name, r.count, 'share' in r ? r.share : undefined]),
    [
      ['in no row above', 9, '2%'],
      ['not read whole here', 145, '31%'],
      ['with no call here', 215, '47%'],
      ['all haplotypes here', 462, undefined],
    ],
  )
  assert.equal(
    62 + 31 + rows.slice(0, -1).reduce((n, r) => n + r.count, 0),
    rows.at(-1)?.count,
  )
  assert.deepEqual(
    countRows({ ...panel, unplaced: 145 }).map(r => r.name),
    ['in no row above', 'not read whole here'],
  )
})
