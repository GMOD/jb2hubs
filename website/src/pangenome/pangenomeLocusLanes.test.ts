import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { KEY_ROW } from 'hubtools/lanePitch'

import { parseLanesQuery } from '../../pangenome-lanes/src/lanesQuery.ts'
import { parseRowsTsv, rowsModule } from './build/pangenomeAmy1Page.ts'
import { AMY1_ROWS } from './pangenomeAmy1Rows.ts'
import {
  OWN_SYNTENY_TITLE,
  ROWS_SYNTENY_TITLE,
  lanesFold,
  lanesFrameUrl,
  lanesLaunch,
  syntenyLinkTitle,
} from './pangenomeAnswer.ts'
import { PANGENOME_DATASETS, HPRC_DATASET } from './pangenomeDataset.ts'
import { pangenomeExamples, unlistedExamples } from './pangenomeExamples.ts'
import {
  locusLanesRows,
  locusLanesWindow,
  rowSpan,
} from './pangenomeLocusLanes.ts'
import { formatRegion } from './pangenomeRegion.ts'

import type { RegionAnswer } from './pangenomeAnswer.ts'
import type { PangenomeDataset } from './pangenomeDataset.ts'

const amy1 = HPRC_DATASET.loci.find(l => l.id === 'amy1')!
const own = amy1.lanes!
const NAMES = AMY1_ROWS.map(r => r.name)

// rows.tsv as the ribbon build committed it: its snapshot's `row` lines are
// rows.tsv's, and the build fails a run whose rows differ
const committedRowsTsv = () =>
  [
    'order\tname\tcontig\tstart\tend\tdirection\tgenes\thaplotypes_with_genes',
    ...readFileSync(
      new URL(
        '../../pangenome-config/amy1/ribbons-snapshot.tsv',
        import.meta.url,
      ),
      'utf8',
    )
      .split('\n')
      .filter(l => l.startsWith('row\t'))
      .map(l => l.slice('row\t'.length)),
  ].join('\n')

test('the rows file is generated from rows.tsv, every row in its order', () => {
  const rows = parseRowsTsv(committedRowsTsv())
  assert.deepEqual(AMY1_ROWS, rows)
  assert.equal(
    readFileSync(new URL('./pangenomeAmy1Rows.ts', import.meta.url), 'utf8'),
    rowsModule(rows),
  )
  assert.equal(AMY1_ROWS.length, 14)
  assert.equal(AMY1_ROWS[0]?.name, 'GRCh38')
  assert.equal(AMY1_ROWS[0]?.contig, 'chr1')
})

test('a span is 1-based, and a reversed row says [rev]', () => {
  assert.equal(rowSpan(AMY1_ROWS[0]!), 'chr1:103550001-103800000')
  assert.equal(
    rowSpan(AMY1_ROWS.find(r => r.name === 'HG00544#2')!),
    'CM089383.1:103859431-104109631',
  )
  assert.equal(
    rowSpan({ ...AMY1_ROWS[1]!, direction: '-' }),
    'CM089383.1:103859431-104109631[rev]',
  )
  for (const r of AMY1_ROWS) {
    const m = /:(\d+)-(\d+)/.exec(rowSpan(r))!
    assert.equal(Number(m[1]), r.start + 1, r.name)
    assert.equal(Number(m[2]), r.end, r.name)
  }
})

test('the window opens 450 kb wide from the reference row, so the longest row fits', () => {
  const window = locusLanesWindow(own)
  assert.deepEqual(window, {
    chrom: 'chr1',
    start: 103_550_000,
    end: 104_000_000,
  })
  for (const r of AMY1_ROWS) {
    assert.ok(r.end - r.start <= window.end - window.start, r.name)
  }
})

test('the 13 haplotype rows are kept and sorted in order, labelled by name; every row is spanned, the reference under hg38', () => {
  const rows = locusLanesRows(own, HPRC_DATASET.reference.assembly)
  const haplotypes = NAMES.slice(1)
  assert.equal(haplotypes.length, 13)
  assert.ok(!haplotypes.includes('GRCh38'))
  assert.deepEqual(rows.kept, haplotypes)
  assert.deepEqual(rows.sort, haplotypes)
  assert.deepEqual(Object.keys(rows.spans), ['hg38', ...haplotypes])
  assert.equal(rows.spans.hg38, 'chr1:103550001-103800000')
  assert.ok(!('GRCh38' in rows.spans))
  assert.deepEqual(Object.keys(rows.labels), haplotypes)
  for (const [lane, label] of Object.entries(rows.labels)) {
    assert.equal(label, lane)
  }
})

test('the notes: what the rows leave out, then the caption directly above the figure', () => {
  assert.deepEqual(own.about, [
    'The rows are the common arrangements; rarer ones, and assemblies split across contigs, are not shown.',
    "Bands join stretches that align closely: pink in the same direction, blue in the opposite one. Blue does not prove an inversion, and its absence does not rule one out, because copies within a row face both ways. Not every match is drawn. White along a row means no close match was found; past a row's end no sequence is shown. Bands do not show which copy is which; count copies from the genes.",
  ])
  for (const paragraph of own.about) {
    assert.ok(!/\b\d+\b/.test(paragraph), 'no counts')
  }
  // a band is an alignment, not a claim that two gene copies are one
  assert.match(own.about.at(-1)!, /do not show which copy is which/)
})

const answerFor = (dataset: PangenomeDataset, id: string): RegionAnswer => {
  const locus = dataset.loci.find(l => l.id === id)!
  const example = [
    ...pangenomeExamples(dataset),
    ...unlistedExamples(dataset),
  ].find(e => e.id === id)!
  return {
    region: { chrom: locus.chrom, start: locus.start, end: locus.end },
    title: example.label,
    genes: [],
    named: [],
    example,
    alleles: [],
    launches: [],
  }
}

function parseLaunch(url: string) {
  const { search, hash } = new URL(url)
  const params = new URLSearchParams(search || hash.slice(1))
  const session = params.get('session') ?? ''
  return JSON.parse(session.slice('spec-'.length)) as {
    views: {
      loc: string
      tracks: (string | { trackId: string; rows?: Record<string, unknown> })[]
    }[]
  }
}

test("AMY1's launch opens its own track over the wide window, with every row's order, span and label", () => {
  const url = lanesLaunch(HPRC_DATASET, answerFor(HPRC_DATASET, 'amy1'))
  assert.ok(url)
  const [view] = parseLaunch(url).views
  assert.equal(view?.loc, 'chr1:103550001-104000000')
  const lanes = view?.tracks.find(
    t => typeof t === 'object' && t.trackId === 'hprc_amy1_ribbons',
  )
  assert.ok(lanes && typeof lanes === 'object')
  assert.deepEqual(
    lanes.rows,
    locusLanesRows(own, HPRC_DATASET.reference.assembly),
  )
})

test("AMY1's frame sends the same rows, and a picked row does not reorder them", () => {
  const answer = answerFor(HPRC_DATASET, 'amy1')
  const src = lanesFrameUrl(HPRC_DATASET, answer, 'HG00329#1')
  assert.ok(src)
  const query = parseLanesQuery(src.slice(src.indexOf('?')))
  const rows = locusLanesRows(own, HPRC_DATASET.reference.assembly)
  assert.equal(query.trackId, 'hprc_amy1_ribbons')
  assert.equal(query.loc, 'chr1:103550001-104000000')
  assert.deepEqual(
    query.lanes.map(l => l.haplotype),
    rows.kept,
  )
  assert.deepEqual(
    query.lanes.map(l => l.label),
    rows.kept,
  )
  assert.deepEqual(query.sort, rows.sort)
  assert.deepEqual(query.spans, rows.spans)
  assert.equal(query.first, undefined)
})

test('the fold shows with withheld rows for AMY1 only, with its limits line and launch', () => {
  const fold = lanesFold(HPRC_DATASET, answerFor(HPRC_DATASET, 'amy1'), {
    unplaced: true,
  })
  assert.ok(fold?.withoutRows)
  assert.deepEqual(fold.about, own.about)
  assert.equal(fold.note, undefined)
  assert.ok(fold.launchUrl)
  for (const dataset of PANGENOME_DATASETS) {
    for (const locus of dataset.loci) {
      const other = lanesFold(dataset, answerFor(dataset, locus.id), {
        unplaced: true,
      })
      assert.equal(
        other?.withoutRows ?? false,
        dataset === HPRC_DATASET && locus.id === 'amy1',
        `${dataset.id} ${locus.id}`,
      )
      if (other && !other.withoutRows) {
        assert.equal(other.launchUrl, undefined, `${dataset.id} ${locus.id}`)
      }
    }
  }
})

// One read row, so a window without lanes of its own gets the walk lanes
const withOneRow = (answer: RegionAnswer): RegionAnswer => ({
  ...answer,
  reading: {
    panel: {
      rows: [{ haplotype: 'H#1', members: ['H#1'], label: 'a', marks: [] }],
      alleleNames: {},
    },
  } as unknown as RegionAnswer['reading'],
})

test('the synteny link says "The same rows in JBrowse" and the fold starts open only where a locus has its own lanes', () => {
  assert.equal(OWN_SYNTENY_TITLE, 'The same rows in JBrowse')
  assert.equal(
    ROWS_SYNTENY_TITLE,
    "One lane per row's haplotype against the reference, the picked row's on top",
  )
  let owned = 0
  let rows = 0
  for (const dataset of PANGENOME_DATASETS) {
    for (const locus of dataset.loci) {
      const answer = withOneRow(answerFor(dataset, locus.id))
      const fold = lanesFold(dataset, answer, {
        unplaced: false,
        picked: 'H#1',
      })
      const withoutRows = fold?.withoutRows ?? false
      const at = `${dataset.id} ${locus.id}`
      assert.equal(
        syntenyLinkTitle(dataset, answer),
        withoutRows ? OWN_SYNTENY_TITLE : ROWS_SYNTENY_TITLE,
        at,
      )
      if (fold) {
        assert.equal(fold.startsOpen, withoutRows, at)
        if (withoutRows) {
          owned++
        } else {
          rows++
        }
      }
    }
  }
  assert.ok(owned >= 1 && rows >= 1, `${owned} own, ${rows} with rows`)
  const typed = withOneRow({
    ...answerFor(HPRC_DATASET, 'amy1'),
    example: undefined,
  })
  assert.equal(syntenyLinkTitle(HPRC_DATASET, typed), ROWS_SYNTENY_TITLE)
  assert.equal(
    lanesFold(HPRC_DATASET, typed, { unplaced: false, picked: 'H#1' })
      ?.startsOpen,
    false,
  )
})

test('a window typed over AMY1 that is not its example gets the walk lanes, as before', () => {
  const answer = {
    ...answerFor(HPRC_DATASET, 'amy1'),
    example: undefined,
  }
  assert.ok(!lanesFold(HPRC_DATASET, answer, { unplaced: true })?.withoutRows)
  assert.equal(formatRegion(answer.region), formatRegion(amy1))
  assert.ok(!lanesLaunch(HPRC_DATASET, answer)?.includes('hprc_amy1_ribbons'))
})

test('AMY1 alone gets rows of 50 px: its frame query, its fold and its launch; no other locus sets a row height', () => {
  assert.equal(own.rowHeight, 50)
  const answer = answerFor(HPRC_DATASET, 'amy1')
  const fold = lanesFold(HPRC_DATASET, answer, { unplaced: true })
  assert.ok(fold)
  assert.equal(
    parseLanesQuery(fold.src.slice(fold.src.indexOf('?'))).rowHeight,
    50,
  )
  assert.equal(fold.expectedHeight, 50 * AMY1_ROWS.length)
  const launch = lanesLaunch(HPRC_DATASET, answer)
  assert.ok(launch)
  const lanes = parseLaunch(launch).views[0]?.tracks.find(
    t => typeof t === 'object' && t.trackId === 'hprc_amy1_ribbons',
  )
  assert.equal(
    lanes && typeof lanes === 'object' && 'height' in lanes
      ? lanes.height
      : undefined,
    50 * AMY1_ROWS.length + KEY_ROW,
  )
  // the walk lanes' page url (lanesPageUrl) writes no row height; only a
  // locus's own lanes carry one, and no other locus sets it
  let others = 0
  for (const dataset of PANGENOME_DATASETS) {
    for (const locus of dataset.loci) {
      if (dataset === HPRC_DATASET && locus.id === 'amy1') {
        continue
      }
      others += 1
      assert.equal(
        locus.lanes?.rowHeight,
        undefined,
        `${dataset.id} ${locus.id}`,
      )
    }
  }
  assert.ok(others > 0, 'no other locus')
})
