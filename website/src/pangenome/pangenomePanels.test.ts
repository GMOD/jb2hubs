import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { HPRC_GRAPH_BROWSER } from './pangenomeDataset.ts'
import { diffuse, gains, sizedChange } from './pangenomeMarks.ts'
import {
  COMPLETE_PANEL_SIZE,
  PANEL_SIZE,
  allotLanes,
  annotatedHaplotypes,
  changeKey,
  changeWindow,
  describeForm,
  formLabel,
  graphRow,
  leadHaplotype,
  litRows,
  plainName,
  structuralPanel,
} from './pangenomePanels.ts'
import {
  HPRC_MIN_CARRIERS,
  minCarriersFor,
  parseSvStateRow,
  structuralForms,
} from './pangenomeSvStates.ts'
import { formsOfWalks } from './pangenomeWalkForms.ts'

import type { FormMark } from './pangenomeMarks.ts'
import type { LaneConfig } from './pangenomePanels.ts'
import type { StructuralForm } from './pangenomeSvStates.ts'
import type { Departure } from '@gmod/gfa-tabix'

// n forms of `share` haplotypes, each with a change of its own, and
// `unchanged` haplotypes with none
function forms(n: number, share = 5, unchanged = 0) {
  const haplotypes = Array.from(
    { length: n * share + unchanged },
    (_, i) => `HG${i}#1`,
  )
  const sites = Array.from({ length: n }, (_, site) =>
    parseSvStateRow(
      `chr1\t${10_000 * site}\t${10_000 * site + 1700}\tsite${site}\t1:-1700\t${haplotypes
        .map((_haplotype, i) => (Math.floor(i / share) === site ? '1' : '0'))
        .join('')}`,
    ),
  )
  return structuralForms(sites, haplotypes, HPRC_MIN_CARRIERS)
}

test('a window with few forms draws every one, a busier one the largest', () => {
  assert.equal(
    structuralPanel(forms(COMPLETE_PANEL_SIZE))!.lanes.length,
    COMPLETE_PANEL_SIZE,
  )
  assert.equal(
    structuralPanel(forms(COMPLETE_PANEL_SIZE + 1))!.lanes.length,
    PANEL_SIZE,
  )
})

test('a map draws up to ten rows, the one with no change among them, and of more the eight largest', () => {
  const drawn = (n: number, unchanged: number) =>
    structuralPanel(forms(n, 5, unchanged))!.rows.length
  assert.equal(drawn(COMPLETE_PANEL_SIZE, 0), COMPLETE_PANEL_SIZE)
  assert.equal(drawn(COMPLETE_PANEL_SIZE - 1, 1), COMPLETE_PANEL_SIZE)
  assert.equal(drawn(COMPLETE_PANEL_SIZE + 1, 0), PANEL_SIZE)
  assert.equal(drawn(COMPLETE_PANEL_SIZE, 1), PANEL_SIZE)
})

test('a lane says how many haplotypes it stands for, largest first', () => {
  const haplotypes = [
    'A#1',
    'A#2',
    'B#1',
    'B#2',
    'C#1',
    'C#2',
    'D#1',
    'D#2',
    'E#1',
    'E#2',
  ]
  const panel = structuralPanel(
    structuralForms(
      [parseSvStateRow(`chr1\t100\t200\tid\t1:-1700\t1111100000`)],
      haplotypes,
      HPRC_MIN_CARRIERS,
    ),
  )!
  // five carry the deletion and five do not; the reference-like form leads an
  // equal-sized pair
  assert.deepEqual(panel.lanes, [
    {
      haplotype: 'C#2',
      shares: 5,
      structure: 'ref',
      label: '',
      marks: [],
    },
    {
      haplotype: 'A#1',
      shares: 5,
      structure: '1.7 kb shorter',
      label: '1.7 kb shorter',
      marks: [sizedChange('net', { site: 0, start: 100, end: 200 }, -1700)],
    },
  ])
  assert.equal(panel.forms, 2)
  assert.equal(panel.placed, 10)
  assert.deepEqual(panel.changes, [
    {
      mark: sizedChange('net', { site: 0, start: 100, end: 200 }, -1700),
      members: ['A#1', 'A#2', 'B#1', 'B#2', 'C#1'],
      carriers: 5,
    },
  ])
  assert.deepEqual(panel.alleleNames, {})
})

test('a change that is a known allele takes its name', () => {
  const haplotypes = ['A#1', 'A#2', 'B#1', 'B#2']
  const panel = structuralPanel(
    structuralForms(
      [parseSvStateRow(`chr1\t100\t200\tid\t1:-1700\t1100`)],
      haplotypes,
      1,
    ),
    {
      alleles: [
        {
          id: 'x',
          name: 'X duplication',
          chrom: 'chr1',
          start: 120,
          end: 180,
          about: '',
          inPanel: '',
          drawn: [{ gain: false, bp: 1716, label: 'no X' }],
          citations: [],
        },
      ],
    },
  )!
  assert.deepEqual(
    panel.lanes.map(l => l.label),
    ['', 'no X'],
  )
})

test('a known allele names its row before a larger change beside it', () => {
  const panel = structuralPanel(
    structuralForms(
      [
        parseSvStateRow(`chr1\t100\t1050\tqsw5\t1:+260\t1100`),
        parseSvStateRow(`chr1\t3000\t3001\tins\t1:+370\t1100`),
      ],
      ['A#1', 'A#2', 'B#1', 'B#2'],
      1,
    ),
    {
      alleles: [
        {
          id: 'qsw5',
          name: 'qSW5 deletions',
          chrom: 'chr1',
          start: 100,
          end: 1050,
          about: '',
          inPanel: '',
          drawn: [{ gain: true, bp: 260, label: 'qSW5, 950 bp deletion' }],
          citations: [],
        },
      ],
    },
  )!
  assert.deepEqual(
    panel.lanes.map(l => l.label),
    ['', 'qSW5, 950 bp deletion +1 more'],
  )
  assert.deepEqual(
    panel.rows.map(r => r.label),
    ['', 'qSW5, 950 bp deletion +1 more'],
  )
})

test('a gain and a loss of one size at one site are two changes', () => {
  const panel = structuralPanel(
    structuralForms(
      [parseSvStateRow(`chr1\t100\t9100\tid\t1:+5600,2:-5600\t112200`)],
      ['A#1', 'A#2', 'B#1', 'B#2', 'C#1', 'C#2'],
      1,
    ),
    {
      alleles: [
        {
          id: 'x',
          name: 'X',
          chrom: 'chr1',
          start: 100,
          end: 9100,
          about: '',
          inPanel: '',
          drawn: [{ gain: true, bp: 5600, label: 'X gain' }],
          citations: [],
        },
      ],
    },
  )!
  assert.deepEqual(
    panel.changes.map(c => [gains(c.mark), c.members]),
    [
      [true, ['A#1', 'A#2']],
      [false, ['B#1', 'B#2']],
    ],
  )
  assert.deepEqual(Object.values(panel.alleleNames), ['X gain'])
  assert.equal(panel.lanes.filter(l => l.label === 'X gain').length, 1)
})

const mark = (
  kind: FormMark['kind'],
  bp = 0,
  start = 100,
  end = start + Math.max(bp, 1),
) =>
  kind === 'uncalled'
    ? { site: 0, start, end, kind }
    : sizedChange(
        kind,
        { site: 0, start, end },
        kind === 'deletion' ? -bp : kind === 'inversion' ? 0 : bp,
      )

// a site's bases replaced by sequence `bp` shorter
const shorter = (bp: number, start: number, end: number) =>
  sizedChange('replacement', { site: 0, start, end }, -bp)

test('a form is described by its largest changes against the reference', () => {
  assert.equal(describeForm({ marks: [] }), 'ref')
  assert.equal(
    describeForm({
      marks: [
        mark('deletion', 85_000),
        mark('insertion', 300, 100, 101),
        mark('inversion'),
        mark('uncalled'),
        mark('uncalled'),
      ],
    }),
    'skips 85 kb, adds 300 bp +3 more',
  )
  assert.equal(
    describeForm({
      marks: [
        mark('deletion', 6100),
        mark('insertion', 5000, 100, 101),
        mark('deletion', 2700),
      ],
    }),
    'skips 6.1 kb, adds 5 kb +1 more',
  )
  assert.equal(
    describeForm({ marks: [mark('inversion'), mark('uncalled')] }),
    '1 bp inversion, unknown',
  )
})

test('a size change across a much wider site has no place of its own', () => {
  // SMN's restored 1.6 Mb parent: routes 240 kb shorter, somewhere in it
  assert.ok(diffuse(shorter(240_000, 69_713_780, 71_281_479)))
  // RHD's site is 97 kb, and its forms keep 27 kb of it
  assert.ok(!diffuse(shorter(70_000, 0, 97_000)))
  assert.ok(!diffuse(mark('insertion', 26_000, 100, 101)))
  assert.ok(!diffuse(mark('deletion', 18_000)))
})

test('a change is named by what the path does', () => {
  assert.equal(plainName(mark('deletion', 18_400)), 'skips 18.4 kb')
  assert.equal(plainName(mark('insertion', 300, 100, 101)), 'adds 300 bp')
  assert.equal(
    plainName(shorter(240_000, 69_713_780, 71_281_479)),
    '240 kb shorter',
  )
  assert.equal(plainName(shorter(70_000, 0, 97_000)), '97 kb replaced by 27 kb')
  assert.equal(plainName(mark('net', -15_000, 100, 14_805)), '15 kb shorter')
  assert.equal(plainName(mark('net', 17_000, 100, 20_722)), '17 kb longer')
  assert.equal(
    plainName(mark('inversion', 0, 100, 37_700)),
    '37.6 kb inversion',
  )
  assert.equal(
    plainName({
      ...sizedChange(
        'duplication',
        { site: 0, start: 100, end: 94_200 },
        94_100,
      ),
      refLength: 0,
      altLength: 94_100,
    }),
    '94.1 kb duplication',
  )
  assert.equal(
    plainName({
      ...sizedChange(
        'duplication',
        { site: 0, start: 100, end: 94_200 },
        94_100,
      ),
      refLength: 113_369,
      altLength: 207_423,
    }),
    '113 kb replaced by 207 kb',
  )
  // a walk's mark has a state and names its route, however wide its site
  const walkWide = { ...shorter(20_000, 0, 100_000), state: '-20000' }
  assert.ok(diffuse(walkWide))
  assert.equal(plainName(walkWide), '100 kb replaced by 80 kb')
  assert.equal(
    plainName({
      ...sizedChange('net', { site: 0, start: 0, end: 100_000 }, -20_000),
      state: '-20000',
    }),
    '20 kb shorter',
  )
  assert.equal(plainName(mark('uncalled')), 'unknown')
})

test("a lane's name is its largest change, and a count of the rest", () => {
  assert.equal(formLabel([]), '')
  assert.equal(
    formLabel([mark('insertion', 300, 100, 101), mark('deletion', 18_000)]),
    'skips 18 kb +1 more',
  )
  assert.equal(formLabel([mark('net', -18_000, 100, 18_100)]), '18 kb shorter')
  assert.equal(formLabel([mark('uncalled')]), 'unknown')
})

// An inversion's form is a row like any other, named by the stretch it turns
test('a form with an inversion gets its own row', () => {
  const haplotypes = Array.from({ length: 8 }, (_, i) => `H${i}#1`)
  const panel = structuralPanel(
    structuralForms(
      [
        parseSvStateRow(`chr1\t100\t200\ta\t1:-1700\t11000000`),
        parseSvStateRow(`chr1\t300\t900\tb\tv:inv\t00vv0000`),
      ],
      haplotypes,
      1,
    ),
  )!
  assert.deepEqual(
    panel.rows.map(r => r.members.toSorted()),
    [
      ['H4#1', 'H5#1', 'H6#1', 'H7#1'],
      ['H2#1', 'H3#1'],
      ['H0#1', 'H1#1'],
    ],
  )
  assert.deepEqual(
    panel.rows.map(r => r.label),
    ['', '600 bp inversion', '1.7 kb shorter'],
  )
})

test('the form the graph places at no site gets no lane', () => {
  const haplotypes = Array.from({ length: 20 }, (_, i) => `HG${i}#1`)
  const row = (genotypes: string) =>
    parseSvStateRow(`chrX\t100\t200\tsite\t1:-1700\t${genotypes}`)
  const panel = structuralPanel(
    structuralForms(
      [
        row('0'.repeat(7) + '1'.repeat(7) + '.'.repeat(6)),
        row('1'.repeat(7) + '0'.repeat(7) + '.'.repeat(6)),
      ],
      haplotypes,
      HPRC_MIN_CARRIERS,
    ),
  )!
  assert.deepEqual(
    panel.lanes.map(l => l.shares),
    [7, 7],
  )
  assert.equal(panel.forms, 2)
  assert.equal(panel.unplaced, 6)
})

test('each lane haplotype counts the haplotypes that share its form', () => {
  const haplotypes = Array.from({ length: 20 }, (_, i) => `HG${i}#1`)
  const structural = structuralForms(
    [
      parseSvStateRow(
        `chr4\t100\t200\tsite\t1:-5000\t${'0'.repeat(14)}${'1'.repeat(6)}`,
      ),
    ],
    haplotypes,
    HPRC_MIN_CARRIERS,
  )
  const panel = structuralPanel(structural)!
  const reference = new Set(haplotypes.slice(0, 14))
  assert.deepEqual(
    Object.keys(panel.laneAlike).toSorted(),
    panel.laneHaplotypes.toSorted(),
  )
  for (const h of panel.laneHaplotypes) {
    assert.equal(panel.laneAlike[h], reference.has(h) ? 14 : 6)
  }
})

test('a window where nothing tells the haplotypes apart is no panel', () => {
  const haplotypes = ['A#1', 'A#2', 'B#1']
  assert.equal(
    structuralPanel(structuralForms([], haplotypes, HPRC_MIN_CARRIERS)),
    undefined,
  )
  // one haplotype differing is a rare form, not a way to split the panel
  assert.equal(
    structuralPanel(
      structuralForms(
        [parseSvStateRow(`chr1\t1\t2\tid\t1:-1700\t100`)],
        haplotypes,
        HPRC_MIN_CARRIERS,
      ),
    ),
    undefined,
  )
})

const config = JSON.parse(
  readFileSync(
    new URL('../../pangenome-config/hprc-grch38.json', import.meta.url),
    'utf8',
  ),
) as LaneConfig
const trackId = HPRC_GRAPH_BROWSER.haplotypeLanesTrackId!

// generatePangenomeHaplotypes.ts gives every release 2 haplotype an assembly
// the lane track maps and a gene track: CAT's, or for HG002's two JHU's
// Liftoff. A haplotype missing from either reads "no annotation" on its lane,
// which is what skipping that script or buildHprcGenes.sh looks like.
test('the lane track maps every haplotype, and every one has gene models', () => {
  const lanes = config.tracks.find(t => t.trackId === trackId)!
  const mapped = Object.values(lanes.adapter.assemblyNameToPanSN!).filter(
    (h): h is string => h !== undefined && h !== 'GRCh38#0',
  )
  assert.ok(mapped.length >= 464, `${mapped.length} haplotypes mapped`)
  const annotated = annotatedHaplotypes(config, trackId)
  assert.deepEqual(
    mapped.filter(h => !annotated.has(h)),
    [],
  )
})

// SMN: forms of 4 and 3 haplotypes, under the 5 a lane needs
test('a form fewer than minCarriers share has no lane', () => {
  const haplotypes = Array.from({ length: 20 }, (_, i) => `HG${i}#1`)
  const panel = structuralPanel(
    structuralForms(
      [
        parseSvStateRow(
          `chr1\t100\t4100\ta\t1:-4000,2:+3000,3:-2000\t${'.'.repeat(7)}${'1'.repeat(6)}${'2'.repeat(4)}${'3'.repeat(3)}`,
        ),
      ],
      haplotypes,
      HPRC_MIN_CARRIERS,
    ),
  )!
  assert.deepEqual(
    panel.lanes.map(l => l.label),
    ['4 kb shorter'],
  )
  assert.deepEqual(
    panel.rows.map(r => r.label),
    ['4 kb shorter'],
  )
})

// Mouse's Nlrp1, where no assembly has GRCm39's length, drew "Same length as
// GRCm39 (within 50 bp)" over its rows
test('the row with no change is drawn only where a haplotype is in it', () => {
  const rows = (genotypes: string) =>
    structuralPanel(
      structuralForms(
        [parseSvStateRow(`chr1\t100\t1800\tid\t1:-1700,2:-900\t${genotypes}`)],
        ['A#1', 'A#2', 'B#1', 'B#2'],
        1,
      ),
    )?.rows.map(r => [r.label, r.haplotype, r.shares])
  assert.deepEqual(rows('1112'), [
    ['1.7 kb shorter', 'A#1', 3],
    ['900 bp shorter', 'B#2', 1],
  ])
  assert.deepEqual(rows('1102'), [
    ['', 'B#1', 1],
    ['1.7 kb shorter', 'A#1', 2],
    ['900 bp shorter', 'B#2', 1],
  ])
  // where nobody has a call there is no row, and no map
  assert.equal(rows('....'), undefined)
})

test("forms that differ by changes under a tenth of their largest share a row, after the reference's", () => {
  const haplotypes = Array.from(
    { length: 20 },
    (_, i) => `HG${String(i).padStart(2, '0')}#1`,
  )
  const carriedBy = (from: number, to: number) =>
    haplotypes.map((_, i) => (i >= from && i < to ? '1' : '0')).join('')
  const panel = structuralPanel(
    structuralForms(
      [
        parseSvStateRow(
          `chr1\t1000\t16000\tbig\t1:-15000\t${carriedBy(0, 16)}`,
        ),
        parseSvStateRow(
          `chr1\t30000\t30001\tsmall\t1:+300\t${carriedBy(0, 4)}`,
        ),
        parseSvStateRow(
          `chr1\t60000\t65000\tmid\t1:-5000\t${carriedBy(8, 12)}`,
        ),
        parseSvStateRow(
          `chr1\t200000\t206000\tother\t1:-6000\t${carriedBy(12, 16)}`,
        ),
      ],
      haplotypes,
      2,
    ),
  )!
  assert.equal(panel.lanes.length, 5)
  assert.deepEqual(
    panel.rows.slice(0, 2).map(r => [r.label, r.shares]),
    [
      ['', 4],
      ['15 kb shorter', 8],
    ],
  )
  // two rows of one name take their second change into it
  assert.deepEqual(
    panel.rows
      .slice(2)
      .toSorted((a, b) => a.label.localeCompare(b.label))
      .map(r => [r.label, r.shares, r.marks.length]),
    [
      ['15 kb shorter, 5 kb shorter', 4, 2],
      ['15 kb shorter, 6 kb shorter', 4, 2],
    ],
  )
})

// Mouse chr2:71.50 Mb: all 18 assemblies add 13 kb, and four of them change
// 200-350 bp beside it, under a tenth of that
test('a change that every assembly has is named in each row, and leaves the rows as they are without it', () => {
  const haplotypes = Array.from({ length: 18 }, (_, i) => `S${i + 10}`)
  const beside = parseSvStateRow(
    `chr2\t1000\t1170\ta\t1:+350,2:+200,3:+250\t112300000000000000`,
  )
  const rows = (...sites: string[]) =>
    structuralPanel(
      structuralForms(
        [beside, ...sites.map(parseSvStateRow)],
        haplotypes,
        minCarriersFor(haplotypes.length),
      ),
    )!.rows.map(r => [r.label, r.shares, r.marks.length])
  assert.deepEqual(rows(), [
    ['', 14, 0],
    ['350 bp longer', 2, 1],
    ['200 bp longer', 1, 1],
    ['250 bp longer', 1, 1],
  ])
  assert.deepEqual(rows(`chr2\t5700\t5700\tb\t1:+13000\t${'1'.repeat(18)}`), [
    ['adds 13 kb', 14, 1],
    ['adds 13 kb, 350 bp longer', 2, 2],
    ['adds 13 kb, 200 bp longer', 1, 2],
    ['adds 13 kb, 250 bp longer', 1, 2],
  ])
  // one that all but the last have tells rows apart by its size, as before
  assert.deepEqual(rows(`chr2\t5700\t5700\tb\t1:+13000\t${'1'.repeat(17)}0`), [
    ['', 1, 0],
    ['adds 13 kb', 17, 1],
  ])
})

// Tomato chr11:60.29 Mb, all 19 assemblies 15 kb shorter: two rows with the
// same largest change of their own, and one with no call at a place besides
test('beside a change that all have, a row is named as it is without it', () => {
  const haplotypes = Array.from({ length: 6 }, (_, i) => `T${i}`)
  const sites = [
    `chr11\t1000\t1010\ta\t1:+660\t110000`,
    `chr11\t3000\t3300\tb\t1:+260\t100000`,
    `chr11\t5000\t5300\tc\t1:+190,2:+180\t110200`,
    `chr11\t7000\t7100\td\t1:+70\t010000`,
    `chr11\t9000\t9100\te\t1:+70\t0000.0`,
  ]
  const names = (...more: string[]) =>
    structuralPanel(
      structuralForms([...sites, ...more].map(parseSvStateRow), haplotypes, 1),
    )!
      .rows.map(r => r.label)
      .toSorted()
  assert.deepEqual(names(), [
    '',
    '180 bp longer',
    '660 bp longer, 190 bp longer +1 more',
    '660 bp longer, 260 bp longer +1 more',
    'unknown',
  ])
  assert.deepEqual(names(`chr11\t20000\t35000\tz\t1:-15000\t111111`), [
    '15 kb shorter',
    '15 kb shorter, 180 bp longer',
    '15 kb shorter, 660 bp longer, 190 bp longer +1 more',
    '15 kb shorter, 660 bp longer, 260 bp longer +1 more',
    '15 kb shorter, unknown',
  ])
  // one smaller than a row's own is among those counted
  assert.deepEqual(names(`chr11\t20000\t20100\tz\t1:-60\t111111`), [
    '180 bp longer, 60 bp shorter',
    '60 bp shorter',
    '60 bp shorter, unknown',
    '660 bp longer, 190 bp longer +2 more',
    '660 bp longer, 260 bp longer +2 more',
  ])
})

// A change of about the size of the one all have, close by, is not taken for it
test('a change like the one that all have, close by, is not said of who lacks it', () => {
  const panel = structuralPanel(
    structuralForms(
      [
        parseSvStateRow(`chr1\t1000\t7600\ta\t1:-6600\t111111`),
        parseSvStateRow(`chr1\t7800\t14300\tb\t1:-6500\t000110`),
        parseSvStateRow(`chr1\t90000\t190000\tc\t1:+99000\t000111`),
      ],
      ['A', 'B', 'C', 'D', 'E', 'F'],
      1,
    ),
  )!
  // F lacks the 6.5 kb, a tenth of the 99 kb, so the row says nothing of it
  assert.deepEqual(
    panel.rows.map(r => [r.label, r.members, r.marks.map(m => m.start)]),
    [
      ['6.6 kb shorter', ['A', 'B', 'C'], [1000]],
      ['99 kb longer, 6.6 kb shorter', ['D', 'E', 'F'], [1000, 90_000]],
    ],
  )
})

test('two inversions of different lengths in one site are two changes', () => {
  const inversion = (refEnd: number) => ({
    ...sizedChange('inversion', { site: 0, start: 100, end: 5000 }, 0),
    refEnd,
  })
  assert.notEqual(changeKey(inversion(2100)), changeKey(inversion(4100)))
})

test("a form's graph is cut around its largest placed change", () => {
  // C4's HERV: 6.4 kb and 2 kb either side
  assert.deepEqual(
    changeWindow([mark('deletion', 6400, 32_017_420, 32_023_788)], 'chr6'),
    {
      mark: mark('deletion', 6400, 32_017_420, 32_023_788),
      region: { chrom: 'chr6', start: 32_015_420, end: 32_025_788 },
    },
  )
  // a net change has no place, and CFH's 85 kb takes a tenth either side
  assert.equal(
    changeWindow([shorter(240_000, 69_713_780, 71_281_479)], 'chr5'),
    undefined,
  )
  assert.deepEqual(changeWindow([mark('deletion', 85_000)], 'chr1'), {
    mark: mark('deletion', 85_000),
    region: { chrom: 'chr1', start: 0, end: 93_600 },
  })
  assert.equal(changeWindow([mark('uncalled')], 'chr1'), undefined)
  // an inversion gains and loses nothing, and is cut over the stretch it turns
  assert.deepEqual(changeWindow([mark('inversion', 0, 5000, 8000)], 'chr1'), {
    mark: mark('inversion', 0, 5000, 8000),
    region: { chrom: 'chr1', start: 3000, end: 10_000 },
  })
})

test('the row lit before a click carries a cited allele, else is the commonest with a change', () => {
  const row = (haplotype: string, marks: FormMark[]) => ({
    haplotype,
    members: [haplotype],
    shares: 1,
    structure: '',
    label: '',
    cited: [],
    marks,
    titles: [],
  })
  const cited = mark('deletion', 6400)
  const rows = [
    row('REF#1', []),
    row('A#1', [mark('deletion', 85_000)]),
    row('B#1', [cited]),
  ]
  assert.equal(graphRow({ rows, alleleNames: {} }, 'chr1')?.haplotype, 'A#1')
  assert.equal(
    graphRow({ rows, alleleNames: { [changeKey(cited)]: 'HERV' } }, 'chr1')
      ?.haplotype,
    'B#1',
  )
  assert.equal(
    graphRow({ rows: rows.slice(0, 1), alleleNames: {} }, 'chr1'),
    undefined,
  )
})

test('the graph lights the row with no change where there is one, and no other in its place', () => {
  const row = (haplotype: string, marks: FormMark[]) => ({
    haplotype,
    members: [haplotype],
    shares: 1,
    structure: '',
    label: '',
    cited: [],
    marks,
    titles: [],
  })
  const changed = [
    row('A#1', [mark('deletion', 85_000)]),
    row('B#1', [mark('inversion', 0, 100, 9000)]),
    row('C#1', [mark('insertion', 2100)]),
    row('D#1', [mark('deletion', 6400)]),
  ]
  const [, picked] = changed
  const rows = [row('REF#1', []), ...changed]
  const lit = (of: typeof rows, focused: boolean) =>
    litRows({ rows: of }, picked!, focused).map(r => r.haplotype)
  assert.deepEqual(lit(rows, true), ['REF#1', 'B#1'])
  assert.deepEqual(lit(rows, false), ['REF#1', 'B#1', 'A#1', 'C#1'])
  assert.deepEqual(lit(changed, true), ['B#1'])
  assert.deepEqual(lit(changed, false), ['B#1', 'A#1', 'C#1', 'D#1'])
  assert.deepEqual(
    litRows({ rows }, picked!, true).map(r => r.inverted),
    [false, true],
  )
})

test('a lanes launch leads with the picked lane, else the first carrying a cited allele', () => {
  const row = (haplotype: string, marks: FormMark[]) => ({
    haplotype,
    members: [haplotype],
    shares: 1,
    structure: '',
    label: '',
    cited: [],
    marks,
    titles: [],
  })
  const cited = mark('deletion', 85_000)
  const panel = {
    rows: [
      row('REF#1', []),
      row('A#1', [mark('insertion', 2100)]),
      row('B#1', [cited]),
    ],
    alleleNames: { [changeKey(cited)]: 'CFHR3–CFHR1 deletion' },
  }
  assert.equal(leadHaplotype(panel), 'B#1')
  assert.equal(leadHaplotype(panel, 'A#1'), 'A#1')
  assert.equal(leadHaplotype({ ...panel, alleleNames: {} }), undefined)
})

const members = (n: number, tag: string) =>
  Array.from({ length: n }, (_, i) => `${tag}${String(i).padStart(3, '0')}#1`)

test('the haplotypes launch shares its lanes over the forms by carriers, one each at least', () => {
  const lanes = allotLanes(
    [
      { members: members(60, 'A') },
      { members: members(30, 'B') },
      { members: members(10, 'C') },
    ],
    10,
    new Set(),
  )
  assert.deepEqual(
    ['A', 'B', 'C'].map(t => lanes.filter(h => h.startsWith(t)).length),
    [5, 3, 2],
  )
})

test('with more forms than lanes, the largest forms get one each', () => {
  const sized = Array.from({ length: 12 }, (_, i) => ({
    members: members(20 - i, `F${i}x`),
  }))
  const lanes = allotLanes(sized, 10, new Set())
  assert.equal(lanes.length, 10)
  assert.deepEqual(
    lanes.map(h => h.split('x')[0]),
    sized.slice(0, 10).map((_, i) => `F${i}`),
  )
})

test('a form gets no more lanes than it has haplotypes', () => {
  const lanes = allotLanes(
    [{ members: members(2, 'A') }, { members: members(2, 'B') }],
    10,
    new Set(),
  )
  assert.equal(lanes.length, 4)
})

test("a form's lanes take the haplotypes with gene models first", () => {
  assert.deepEqual(
    allotLanes([{ members: ['HG002#1', 'HG003#1'] }], 1, new Set(['HG002#1'])),
    ['HG003#1'],
  )
})

// Cattle's 11 assemblies: a yak-only deletion is a form of its own, which
// HPRC's floor of 5 carriers would fold into the majority.
test('a panel of 11 haplotypes draws a form one of them carries', () => {
  const haplotypes = 'ANG BIS BRA BSW GAU HIG NEL OBV PIE SIM YAK'.split(' ')
  const sites = [
    parseSvStateRow('chr6\t100\t2100\t>1>3\t1:-2000\t00000000001'),
    parseSvStateRow('chr6\t5000\t5000\t>3>5\t1:+3000\t01001000001'),
  ]
  const panel = structuralPanel(
    structuralForms(sites, haplotypes, minCarriersFor(haplotypes.length)),
  )!
  assert.deepEqual(
    panel.lanes.map(l => [l.haplotype, l.shares, l.label]),
    [
      ['ANG', 8, ''],
      ['BIS', 2, 'adds 3 kb'],
      ['YAK', 1, 'adds 3 kb +1 more'],
    ],
  )
  assert.equal(
    structuralPanel(structuralForms(sites, haplotypes, HPRC_MIN_CARRIERS)),
    undefined,
  )
})

const walkForm = (haplotypes: string[]): StructuralForm => ({
  members: haplotypes,
  key: '',
  deltas: [],
  inversions: 0,
  uncalled: 0,
  marks: [],
})

const insertedAt = (spot: number, haplotypes: string[]): StructuralForm => {
  const insertion = {
    start: spot,
    end: spot,
    refLength: 0,
    altLength: 14_000,
  }
  return {
    ...walkForm(haplotypes),
    key: `0:adds 14 kb@${spot}`,
    deltas: [14_000],
    marks: [
      {
        kind: 'insertion',
        refStart: spot,
        refEnd: spot,
        refLength: 0,
        altLength: 14_000,
        delta: 14_000,
        site: 0,
        start: spot,
        end: spot,
        state: 'adds 14 kb',
        spot: { start: spot, end: spot },
        owners: haplotypes.map(haplotype => ({
          ...insertion,
          haplotype,
          delta: 14_000,
          past: false,
          parts: [insertion],
        })),
        spread: { refLength: [0, 0], altLength: [14_000, 14_000] },
      },
    ],
  }
}

// CYP2D6: 38 haplotypes insert 14 kb at 42,126,000 and 4 at 42,134,095, one
// place through a deletion spanning both
test('walk lists alike but at two spots of one place are two rows, each saying where', () => {
  const panel = structuralPanel({
    sites: 1,
    informative: 1,
    informativeSites: [{ start: 4000, end: 14_000 }],
    forms: [
      walkForm(members(100, 'REF')),
      insertedAt(5000, members(20, 'LEFT')),
      insertedAt(13_000, members(13, 'RIGHT')),
    ],
    unplaced: [],
    pastEdge: [],
    rareCarriers: [],
    minCarriers: 5,
    floorBp: 50,
    written: { start: 0, end: 20_000 },
  })!
  assert.deepEqual(
    panel.rows.map(r => [r.label, r.shares]),
    [
      ['', 100],
      ['adds 14 kb at 0.005 Mb', 20],
      ['adds 14 kb at 0.013 Mb', 13],
    ],
  )
})

const walked = (n: number, prefix: string, departures: Departure[]) =>
  Array.from({ length: n }, (_, i) => ({
    haplotype: `${prefix}${i}#1`,
    covered: [[0, 100_000]] as [number, number][],
    departures,
  }))

test('a window of walks draws the row with no change only where a haplotype is in it, and no map where no other row is', () => {
  const skips = {
    refStart: 30_000,
    refEnd: 48_000,
    altLength: 0,
    invertedBp: 0,
    repeatedBp: 0,
  }
  const rows = (unchanged: number, skipping: number) =>
    structuralPanel(
      formsOfWalks(
        [...walked(unchanged, 'REF', []), ...walked(skipping, 'SKIP', [skips])],
        { start: 0, end: 100_000 },
      ),
    )?.rows.map(r => [r.label, r.haplotype, r.shares])
  assert.deepEqual(rows(150, 20), [
    ['', 'REF0#1', 150],
    ['skips 18 kb', 'SKIP0#1', 20],
  ])
  assert.deepEqual(rows(0, 20), [['skips 18 kb', 'SKIP0#1', 20]])
  assert.equal(rows(150, 0), undefined)
})

// GSTM1: the hover of 82 haplotypes' 18 kb replaced by 18 kb ended ": a
// deletion at 109,683,913–109,702,357, an insertion at 109,702,377", which
// read as two changes where the row draws one
test("an outline's hover states its sides to the bp and nothing of the departures under it", () => {
  const departure = (refStart: number, refEnd: number, altLength: number) => ({
    refStart,
    refEnd,
    altLength,
    invertedBp: 0,
    repeatedBp: 0,
  })
  const panel = structuralPanel(
    formsOfWalks(
      [
        ...walked(150, 'REF', []),
        ...walked(20, 'COPY', [
          departure(30_000, 48_445, 0),
          departure(48_465, 48_465, 18_447),
        ]),
      ],
      { start: 0, end: 100_000 },
    ),
  )!
  assert.deepEqual(
    panel.rows.map(r => [r.label, r.titles]),
    [
      ['', []],
      ['18 kb replaced by 18 kb', ['18,445 bp replaced by 18,447 bp']],
    ],
  )
})
