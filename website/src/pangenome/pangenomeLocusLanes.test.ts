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
  regionAnswer,
  syntenyLinkTitle,
} from './pangenomeAnswer.ts'
import {
  DOG_DATASET,
  FLY_DATASET,
  HPRC_DATASET,
  ARABIDOPSIS_DATASET,
  RICE_DATASET,
  PANGENOME_DATASETS,
} from './pangenomeDataset.ts'
import { pangenomeExamples, unlistedExamples } from './pangenomeExamples.ts'
import { WALK_LANE_PITCH } from './pangenomeLinks.ts'
import {
  locusLanesRows,
  locusLanesWindow,
  referenceStretch,
  rowSpan,
} from './pangenomeLocusLanes.ts'
import { sizedChange } from './pangenomeMarks.ts'
import { changeKey } from './pangenomePanels.ts'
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
    codes: false,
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

const OWN_LANES = [
  'hprc amy1',
  'hprc c4',
  'hprc fcgr',
  'hprc pga',
  'hprc smn',
  'arabidopsis rpm1',
  'arabidopsis hpa1',
  'rice gl7',
  'rice pstol1',
  'rice sub1a',
  'dog amy2b',
]

test('the fold shows with withheld rows for the loci with lanes of their own only, with its limits line and launch', () => {
  const fold = lanesFold(HPRC_DATASET, answerFor(HPRC_DATASET, 'amy1'), {
    unplaced: true,
  })
  assert.ok(fold?.withoutRows)
  assert.deepEqual(fold.about, own.about)
  assert.ok(fold.launchUrl)
  for (const dataset of PANGENOME_DATASETS) {
    for (const locus of dataset.loci) {
      const other = lanesFold(dataset, answerFor(dataset, locus.id), {
        unplaced: true,
      })
      assert.equal(
        other?.withoutRows ?? false,
        OWN_LANES.includes(`${dataset.id} ${locus.id}`),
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

test('the synteny link says "The same rows in JBrowse" only where a locus has its own lanes, and their fold starts open', () => {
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
        // human's wait for a coding gene, which this answer has none of
        assert.equal(fold.startsOpen, withoutRows || dataset.id !== 'hprc', at)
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
    ...answerFor(HPRC_DATASET, 'pga'),
    example: undefined,
  })
  assert.equal(syntenyLinkTitle(HPRC_DATASET, typed), ROWS_SYNTENY_TITLE)
})

// Colin, 2027-01-01: first and open on fly and dog too, where only the
// reference's lane has genes
test('the fold of the walk lanes starts open, on human only in a window with a coding gene', () => {
  const opens = (dataset: PangenomeDataset, id: string, codes = true) =>
    lanesFold(
      dataset,
      withOneRow({
        ...answerFor(dataset, id),
        example: undefined,
        genes: [{ symbol: 'G', start: 0, end: 9 }],
        codes,
      }),
      { unplaced: false },
    )?.startsOpen
  assert.equal(opens(HPRC_DATASET, 'rhd'), true)
  // HLA-H, typed: a gene, and none that its lanes would draw
  assert.equal(opens(HPRC_DATASET, 'rhd', false), false)
  assert.equal(opens(FLY_DATASET, 'cyp28d1'), true)
  assert.equal(opens(ARABIDOPSIS_DATASET, 'rps5'), true)
  assert.equal(opens(RICE_DATASET, 'qsw5'), true)
  // SMAD2's deletion has no gene in its window
  assert.equal(opens(DOG_DATASET, 'smad2', false), true)
})

test('a dataset names a folder of genes exactly where its config gives each haplotype a gene file from it', () => {
  for (const { id, graphBrowser } of PANGENOME_DATASETS) {
    if (graphBrowser.haplotypeLanesTrackId) {
      const { assemblies, tracks } = JSON.parse(
        readFileSync(
          new URL(
            `../../pangenome-config/${graphBrowser.bucketDir}.json`,
            import.meta.url,
          ),
          'utf8',
        ),
      ) as {
        assemblies: { name: string }[]
        tracks: { assemblyNames: string[]; adapter: { uri?: unknown } }[]
      }
      const withGenes = new Set(
        tracks
          .filter(t => String(t.adapter.uri).startsWith('genes/'))
          .flatMap(t => t.assemblyNames),
      )
      const haplotypes = assemblies.slice(1).map(a => a.name)
      assert.ok(haplotypes.length > 0, id)
      assert.equal(
        haplotypes.filter(h => withGenes.has(h)).length,
        graphBrowser.haplotypeGenesUrl ? haplotypes.length : 0,
        id,
      )
    }
  }
})

test("a window typed over AMY1 opens that locus's own lanes, since its walks pair the wrong copies, and one beside it opens the walk lanes", () => {
  const over = withOneRow({
    ...answerFor(HPRC_DATASET, 'amy1'),
    example: undefined,
  })
  assert.equal(formatRegion(over.region), formatRegion(amy1))
  const { chrom, end } = over.region
  const inside = { ...over, region: { chrom, start: end - 1, end: end + 9000 } }
  const ownLaunch = lanesLaunch(HPRC_DATASET, answerFor(HPRC_DATASET, 'amy1'))
  for (const answer of [over, inside]) {
    const fold = lanesFold(HPRC_DATASET, answer, { unplaced: false })
    assert.ok(fold)
    assert.equal(fold.title, own.title)
    assert.equal(fold.launchUrl, ownLaunch)
    // beside the window's own rows, not in their place
    assert.equal(fold.alone, false)
    assert.ok(fold.startsOpen)
    assert.equal(lanesLaunch(HPRC_DATASET, answer), ownLaunch)
    assert.equal(syntenyLinkTitle(HPRC_DATASET, answer), OWN_SYNTENY_TITLE)
  }
  // a chromosome that holds AMY1 is too wide for its rows, and for these
  const unread = { ...over, reading: undefined }
  assert.equal(lanesFold(HPRC_DATASET, unread, { unplaced: false }), undefined)
  assert.equal(lanesLaunch(HPRC_DATASET, unread), undefined)
  const beside = { ...over, region: { chrom, start: end, end: end + 9000 } }
  assert.ok(lanesFold(HPRC_DATASET, beside, { unplaced: false })?.launchUrl)
  assert.ok(lanesLaunch(HPRC_DATASET, beside))
})

// NPHP1's lane of HG00097#1 ended after 15 of 130 kb, and at DEFB the lane of
// HG00097#2 was its other copy, 4 Mb away
test('a row that is unknown up to an edge of the window has no lane, in the fold or in JBrowse', () => {
  const region = { chrom: 'chr2', start: 1000, end: 9000 }
  const row = (haplotype: string, ...unknown: [number, number][]) => ({
    haplotype,
    members: [haplotype],
    label: unknown.length > 0 ? 'unknown' : '',
    marks: unknown.map(([start, end], site) => ({
      kind: 'uncalled' as const,
      site,
      start,
      end,
    })),
  })
  const within = row('WITHIN#1', [1001, 8999])
  const middle = row('MIDDLE#1', [2000, 3000], [4000, 5000])
  const toStart = row('START#1', [1000, 1200])
  const toEnd = row('END#1', [3000, 4000], [8000, 9000])
  const shown = (
    rows: ReturnType<typeof row>[],
    picked?: string,
    alleleNames: Record<string, string> = {},
  ) => {
    const answer = {
      region,
      genes: [],
      named: [],
      alleles: [],
      launches: [],
      reading: { panel: { rows, alleleNames, floorBp: 1000 } },
    } as unknown as RegionAnswer
    const fold = lanesFold(HPRC_DATASET, answer, { unplaced: false, picked })
    const launch = lanesLaunch(HPRC_DATASET, answer, picked)
    const frame = fold && parseLanesQuery(fold.src.slice(fold.src.indexOf('?')))
    const track = parseLaunch(
      launch ?? 'https://x/?session=spec-{"views":[]}',
    ).views[0]?.tracks.at(-1)
    assert.equal(fold?.launchUrl, launch)
    assert.equal(
      fold?.expectedHeight,
      frame && WALK_LANE_PITCH * (frame.lanes.length + 1),
    )
    return {
      fold: frame?.lanes.map(l => l.haplotype),
      foldTop: frame?.first,
      jbrowse: typeof track === 'object' ? track.rows?.kept : undefined,
      jbrowseOrder: typeof track === 'object' ? track.rows?.sort : undefined,
    }
  }
  // The link orders every lane, not the top one alone: named the top alone,
  // the display ordered the rest itself. The fold reads as the map under it
  // does, the panel's own order, which the claims gate holds the map to
  // (`first-row`); only the JBrowse launch puts the picked lane on top, since
  // one view is asked for there and not two to read down the page
  const both = (lanes: string[], top?: string, launch = lanes) => ({
    fold: lanes,
    foldTop: top,
    jbrowse: lanes,
    jbrowseOrder: launch,
  })
  const rows = [row('REF#1'), toEnd, middle, toStart, within]
  const lanes = ['REF#1', 'MIDDLE#1', 'WITHIN#1']
  assert.deepEqual(shown(rows), both(lanes))
  assert.deepEqual(
    shown(rows, 'MIDDLE#1'),
    both(lanes, 'MIDDLE#1', ['MIDDLE#1', 'REF#1', 'WITHIN#1']),
  )
  // a pick of a row without a lane leaves the others as they are
  assert.deepEqual(shown(rows, 'START#1'), both(lanes))
  const cited = Object.fromEntries(
    within.marks.map(m => [changeKey(m), 'an allele']),
  )
  assert.deepEqual(shown(rows, 'START#1', cited), shown(rows, undefined, cited))
  // what the row's own haplotypes have no call over decides, not where it is drawn
  const drawnToEdge = (haplotype: string, start: number, end: number) => {
    const r = row(haplotype, [1000, 1900])
    return {
      ...r,
      marks: r.marks.map(m => ({ ...m, own: { start, end } })),
    }
  }
  assert.deepEqual(
    shown([
      row('REF#1'),
      drawnToEdge('NEAR#1', 1417, 1900),
      drawnToEdge('EDGE#1', 1000, 1900),
    ]),
    both(['REF#1', 'NEAR#1']),
  )
  // where no row is left there is no fold and no link
  assert.deepEqual(shown([toEnd, toStart]), {
    fold: undefined,
    foldTop: undefined,
    jbrowse: undefined,
    jbrowseOrder: undefined,
  })
})

// The display draws two stretches of a haplotype a window apart one at a time, and
// leaves out an end of a lane that holds under a twentieth of its match
test('the lanes open a tenth of the window wider on each side, or as wide as the most that a row adds at one place, in the fold and in JBrowse', () => {
  const locOf = (added: number, start = 72_040_000, end = start + 50_000) => {
    const answer = {
      region: { chrom: 'chr16', start, end },
      genes: [],
      named: [],
      alleles: [],
      launches: [],
      reading: {
        panel: {
          rows: [
            {
              haplotype: 'H#1',
              members: ['H#1'],
              label: 'a',
              marks: [
                sizedChange(
                  'insertion',
                  { site: 0, start: 72_060_000, end: 72_060_000 },
                  added,
                ),
              ],
            },
          ],
          alleleNames: {},
        },
      },
    } as unknown as RegionAnswer
    const src = lanesFrameUrl(HPRC_DATASET, answer)!
    const launch = lanesLaunch(HPRC_DATASET, answer)!
    const { loc } = parseLanesQuery(src.slice(src.indexOf('?')))
    assert.equal(parseLaunch(launch).views[0]?.loc, loc)
    return loc
  }
  assert.equal(locOf(20_000), 'chr16:72035001-72095000')
  // 65 kb and a twentieth more
  assert.equal(locOf(65_000), 'chr16:72030876-72099125')
  // no further than the chromosome's ends
  assert.equal(locOf(20_000, 1_000), 'chr16:1-56000')
  assert.equal(locOf(20_000, 90_286_345, 90_336_345), 'chr16:90281346-90338345')
})

test('the heading of a locus with lanes of its own names the stretch they draw, or most of it', () => {
  for (const { id, start, end, lanes } of PANGENOME_DATASETS.flatMap(
    d => d.loci,
  )) {
    if (lanes && !lanes.headed) {
      const drawn = referenceStretch(lanes)
      assert.ok(end - start > 0.4 * (drawn.end - drawn.start), id)
    }
  }
})

test('AMY1 gets rows of 50 px: its frame query, its fold and its launch; no locus without its own lanes sets a row height', () => {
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
  // the walk lanes' page url (lanesPageUrl) writes its own row height; only a
  // locus's own lanes carry one, and no other locus sets it
  let others = 0
  for (const dataset of PANGENOME_DATASETS) {
    for (const locus of dataset.loci) {
      if (OWN_LANES.includes(`${dataset.id} ${locus.id}`)) {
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

// The loci whose page counts copies: a loop over lanes, both read from the
// assemblies' own sequence
const COPY_LOCI = [
  { dataset: DOG_DATASET, id: 'amy2b', dir: 'dog-canfam4', copies: 17 },
  { dataset: HPRC_DATASET, id: 'c4', dir: 'hprc-grch38', copies: 11 },
  { dataset: HPRC_DATASET, id: 'pga', dir: 'hprc-grch38', copies: 16 },
  { dataset: RICE_DATASET, id: 'gl7', dir: 'rice-agis1', copies: 10 },
].map(l => ({
  ...l,
  lanes: l.dataset.loci.find(d => d.id === l.id)!.lanes!,
  hosted: (name: string) =>
    readFileSync(
      new URL(`../../pangenome-config/${l.dir}/${name}`, import.meta.url),
      'utf8',
    ),
}))

test('each row of a copy locus is labelled with the copies its files draw: as many genes, as many repeats, one gene in each, all inside the row', () => {
  for (const { id, lanes, copies, hosted } of COPY_LOCI) {
    let total = 0
    for (const row of lanes.rows) {
      const file =
        { GRCh38: 'hg38', Nipponbare: 'GCF_034140825.1' }[row.name] ??
        row.name.replace('#', '.')
      const bed = (kind: string) =>
        hosted(`${file}.${id}-${kind}.bed`)
          .trim()
          .split('\n')
          .map(l => l.split('\t'))
      const genes = bed('genes')
      // C4's insertion splits the bar of the copy that has it
      const bars = bed('units')
      const units = bars.reduce<[number, number][]>((read, b) => {
        const last = read.at(-1)
        if (last?.[1] === Number(b[1])) {
          last[1] = Number(b[2])
        } else {
          read.push([Number(b[1]), Number(b[2])])
        }
        return read
      }, [])
      const n = Number(/: (\d+) cop(?:y|ies)$/.exec(row.label ?? '')?.[1])
      for (const [seq, start, end] of [...genes, ...bars]) {
        assert.equal(seq, row.contig, row.name)
        assert.ok(Number(start) >= row.start && Number(end) <= row.end)
      }
      assert.equal(units.length, n, row.name)
      assert.equal(genes.length, n, row.name)
      assert.equal(genes.map(g => g[3]).join(' '), row.genes, row.name)
      for (const [start, end] of units) {
        assert.equal(
          genes.filter(g => Number(g[1]) >= start && Number(g[2]) <= end)
            .length,
          1,
          `${row.name} ${start}`,
        )
      }
      total += n
    }
    assert.equal(total, copies, id)
  }
})

test("a loop's key gives each line the copies its row has, in a color the drawing uses", () => {
  const trips = {
    once: 1,
    twice: 2,
    'three times': 3,
    'four times': 4,
    'six times': 6,
  }
  for (const { id, lanes, hosted } of COPY_LOCI) {
    const svg = hosted(`${id}-loop.svg`)
    const { key } = lanes.figure!
    assert.equal(key.length, 3)
    for (const { color, name, text } of key) {
      const [, times, copies] =
        /^(?:(?:goes round|passes the gene) (.+): )?(\d+ cop(?:y|ies))$/.exec(
          text,
        )!
      assert.ok(
        lanes.rows.some(r => r.label === `${name}: ${copies}`),
        name,
      )
      if (times) {
        assert.equal(
          trips[times as keyof typeof trips],
          Number.parseInt(copies!, 10),
          name,
        )
      }
      const rgb = [1, 3, 5].map(i => Number.parseInt(color.slice(i, i + 2), 16))
      assert.ok(
        svg.includes(`stroke="rgb(${rgb.join(',')})"`),
        `${name} ${color}`,
      )
      // The rows under the loop draw every copy in orange
      const [r, g, b] = rgb as [number, number, number]
      assert.ok(!(r > g && g > b), `${name} is drawn in the rows' orange`)
    }
  }
})

test('a figure and its key name the same genes, in the same colors', () => {
  const inks = { '#1f5fa8': '31,95,168', '#888888': '136,136,136' }
  const named: string[] = []
  for (const { id, loci } of PANGENOME_DATASETS) {
    for (const { id: locus, lanes } of loci) {
      if (lanes?.figure) {
        const { src, genes = [] } = lanes.figure
        const svg = readFileSync(
          new URL(
            src.replace(
              'https://jbrowse.org/pangenome/',
              '../../pangenome-config/',
            ),
            import.meta.url,
          ),
          'utf8',
        )
        for (const [hex, rgb] of Object.entries(inks)) {
          assert.equal(
            genes.some(g => g.color === hex),
            svg.includes(hex) || svg.includes(rgb),
            `${id} ${locus}: ${hex}`,
          )
        }
        if (genes.length > 0) {
          named.push(locus)
        }
      }
    }
  }
  assert.deepEqual(named, ['pga', 'rpm1', 'hpa1', 'pstol1', 'sub1a'])
})

test("a copy locus's page opens its lanes and never the walks' graph, which draws genes lost that are there", async t => {
  // the genes over the window are read from a server; the answer stands without
  t.mock.method(globalThis, 'fetch', () =>
    Promise.reject(new TypeError('no network')),
  )
  for (const { dataset, id, lanes } of COPY_LOCI) {
    const answer = answerFor(dataset, id)
    const fold = lanesFold(dataset, answer, { unplaced: true })
    assert.ok(fold?.withoutRows && fold.startsOpen && fold.figure)
    assert.equal(fold.title, lanes.title)
    const query = parseLanesQuery(fold.src.slice(fold.src.indexOf('?')))
    assert.equal(query.trackId, lanes.trackId)
    assert.deepEqual(
      query.lanes.map(l => l.label),
      lanes.rows.slice(1).map(r => r.label),
    )
    const examples = pangenomeExamples(dataset)
    const { label } = examples.find(e => e.id === id)!
    const read = await regionAnswer(dataset, examples, label)
    assert.deepEqual(read.launches, [])
    assert.equal(read.reading, undefined)
    assert.ok(!read.wrongCopy)
    assert.ok(read.alleles.some(a => a.id === `${id}-copies`))
  }
})

test("SMN's rows have the genes their labels say, on assemblies that reads support", async t => {
  t.mock.method(globalThis, 'fetch', () =>
    Promise.reject(new TypeError('no network')),
  )
  const { rows, about } = HPRC_DATASET.loci.find(l => l.id === 'smn')!.lanes!
  const bed = (row: string, kind: string) =>
    readFileSync(
      new URL(
        `../../pangenome-config/hprc-grch38/${row === 'GRCh38' ? 'hg38' : row.replace('#', '.')}.smn-${kind}.bed`,
        import.meta.url,
      ),
      'utf8',
    )
      .trim()
      .split('\n')
      .map(l => l.split('\t'))
  const counted: number[] = []
  for (const { name, label, contig, start, end, genes } of rows) {
    const drawn = bed(name, 'genes')
    for (const [seq, from, to] of drawn) {
      assert.equal(seq, contig, name)
      assert.ok(Number(from) >= start && Number(to) <= end, name)
    }
    const smn = drawn.map(g => g[3]!).filter(g => g.startsWith('SMN'))
    assert.equal(smn.join(', '), genes)
    if (name === 'GRCh38') {
      assert.equal(label, 'Reference genome')
    } else {
      const [, says, n, of] = /^(.+): (\d+) of (\d+) chromosomes$/.exec(label!)!
      assert.deepEqual(
        smn.toSorted(),
        {
          'SMN1 alone': ['SMN1'],
          'SMN2 and SMN1': ['SMN1', 'SMN2'],
          'SMN1 twice': ['SMN1', 'SMN1'],
          'SMN1 and an SMN gene without exon 7': ['SMN, no exon 7', 'SMN1'],
        }[says!],
        name,
      )
      assert.equal(of, '411')
      counted.push(Number(n))
      // the check covers the row end to end, and the page says it has no error
      const strip = bed(name, 'check')
      assert.equal(Number(strip[0]![1]), start)
      assert.equal(Number(strip.at(-1)![2]), end)
      assert.ok(strip.every((s, i) => i === 0 || s[1] === strip[i - 1]![2]))
      const bp = (kind: string) =>
        strip
          .filter(s => s[3] === kind)
          .reduce((sum, s) => sum + Number(s[2]) - Number(s[1]), 0)
      assert.equal(
        bp('reads agree') + bp('reads cannot be placed'),
        end - start,
      )
      assert.ok(bp('reads agree') > 0.97 * (end - start), name)
    }
  }
  assert.deepEqual(counted, [65, 275, 54, 7])
  assert.equal(411 - counted.reduce((a, b) => a + b), 10)
  assert.match(about.join(' '), /Ten of the 411 /)

  const examples = pangenomeExamples(HPRC_DATASET)
  for (const typed of ['SMN', 'smn1', 'SMN2']) {
    const read = await regionAnswer(HPRC_DATASET, examples, typed)
    assert.equal(read.example?.id, 'smn', typed)
    assert.deepEqual(read.launches, [])
    assert.equal(read.reading, undefined)
    assert.ok(read.alleles.some(a => a.id === 'smn-copies'))
    const fold = lanesFold(HPRC_DATASET, read, { unplaced: true })
    assert.ok(fold?.alone && fold.startsOpen && !fold.figure)
  }
})

// The counts once came from genes an annotation named, which left out whole genes:
// the table lists every exon 7 found in the sequence apart from the genes, and
// each has to be one gene's
test("SMN's counts are the table's rows with no gap, each gene holding one exon 7 of its own kind", () => {
  const [head, ...lines] = readFileSync(
    new URL('../../pangenome-config/smn/haplotypes.tsv', import.meta.url),
    'utf8',
  )
    .trim()
    .split('\n')
    .map(l => l.split('\t'))
  const table = lines.map(l => new Map(head!.map((k, i) => [k, l[i]!])))
  assert.equal(table.length, 438)
  const sets = new Map<string, number>()
  for (const row of table) {
    const who = row.get('haplotype')!
    const genes = row.get('genes')!.split(' ')
    const sevens = row
      .get('exon7')!
      .split(' ')
      .filter(e => e !== '.')
    assert.deepEqual(
      genes.filter(g => !g.startsWith('SMNx')),
      sevens.map(e => e.split('@')[0]),
      who,
    )
    for (const e of sevens) {
      const at = Number(e.split('@')[1])
      assert.ok(
        at >= Number(row.get('start')) && at < Number(row.get('end')),
        who,
      )
    }
    if (row.get('gap_bp') === '0') {
      const set = genes
        .map(g => g.slice(0, -1))
        .toSorted()
        .join(' ')
      sets.set(set, (sets.get(set) ?? 0) + 1)
    }
  }
  // the one exon 7 that is no gene's: 11 kb of an SMN2 beside a whole one
  assert.deepEqual(
    table
      .filter(r => r.get('exon7_in_piece') !== '.')
      .map(r => r.get('haplotype')),
    ['NA18959#1'],
  )
  const { rows } = HPRC_DATASET.loci.find(l => l.id === 'smn')!.lanes!
  for (const row of rows.slice(1)) {
    const genes = row.genes.replace('SMN, no exon 7', 'SMNx').split(', ')
    const drawn = table.find(r => r.get('haplotype') === row.name)!
    assert.equal(drawn.get('gap_bp'), '0', row.name)
    assert.deepEqual(
      drawn
        .get('genes')!
        .split(' ')
        .map(g => g.slice(0, -1)),
      genes,
      row.name,
    )
    assert.ok(
      row.label!.endsWith(
        `: ${sets.get(genes.toSorted().join(' '))} of ${[...sets.values()].reduce((a, b) => a + b)} chromosomes`,
      ),
      row.label,
    )
  }
})

// The genes each FCGR row draws and the bands under them, held to the count's
// table, which read every haplotype's genes from its own bases
const fcgr = () => {
  const text = (file: string) =>
    readFileSync(
      new URL(`../../pangenome-config/${file}`, import.meta.url),
      'utf8',
    )
  const lines = (file: string) =>
    text(file)
      .trim()
      .split('\n')
      .filter(l => !l.startsWith('#'))
      .map(l => l.split('\t'))
  const genesOf = (file: string) =>
    lines(file)
      .filter(l => l[2] === 'gene')
      .map(l => ({
        name: /Name=([^;]+)/.exec(l[8]!)![1]!,
        contig: l[0]!,
        start: Number(l[3]) - 1,
        end: Number(l[4]),
        strand: l[6]!,
      }))
  const [head, ...table] = lines('fcgr/haplotypes.tsv')
  const { lanes } = HPRC_DATASET.loci.find(l => l.id === 'fcgr')!
  return {
    rows: lanes!.rows,
    counted: new Map(
      table.map(l => [l[0]!, new Map(head!.map((k, i) => [k, l[i]!]))]),
    ),
    drawn: new Map(
      lanes!.rows.map(({ name }) => [
        name,
        genesOf(
          `hprc-grch38/${name === 'GRCh38' ? 'hg38' : name.replace('#', '.')}.fcgr-genes.gff3`,
        ),
      ]),
    ),
    bands: lines('hprc-grch38/fcgr.paf').map(l => ({
      row: l[5]!.split('#').slice(0, 2).join('#'),
      identity: Number(l[9]) / Number(l[10]),
      reference: [Number(l[2]), Number(l[3])] as const,
      own: [Number(l[7]), Number(l[8])] as const,
    })),
  }
}

type Fcgr = ReturnType<typeof fcgr>

const NUMBERS = new Map([
  [2, 'two'],
  [3, 'three'],
])

const inWords = (names: string[], last: string) =>
  names.length > 1
    ? `${names.slice(0, -1).join(', ')} ${last} ${names.at(-1)}`
    : names[0]!

// What a row's label has to say, from the genes the table gives it and how many
// of the haplotypes counted have just those
function fcgrLabel(
  genes: string[],
  reference: string[],
  counted: Fcgr['counted'],
) {
  const sets = [...counted.values()]
    .filter(r => r.get('state') === 'counted')
    .map(r => r.get('genes'))
  const same = sets.filter(s => s === genes.join('; ')).length
  const fused = genes.filter(g => g.includes('/'))
  const halves = new Set(fused.flatMap(g => g.split('/')))
  const times = (g: string) => genes.filter(x => x === g).length
  const gone = reference.filter(g => times(g) === 0 && !halves.has(g))
  const says = [
    ...(gone.length > 0 ? [`no ${inWords(gone, 'or')}`] : []),
    ...[...NUMBERS].flatMap(([n, word]) => {
      const more = reference.filter(g => times(g) === n)
      return more.length > 0 ? [`${word} each of ${inWords(more, 'and')}`] : []
    }),
    ...fused.map(g => g.split('/').join(' fused to ')),
  ].join(', and ')
  return `${says[0]!.toUpperCase()}${says.slice(1)}: ${same} of ${sets.length} chromosomes`
}

function fcgrFaults({ rows, counted, drawn, bands }: Fcgr) {
  const reference = drawn.get('GRCh38')!
  const names = reference.map(g => g.name)
  return rows.flatMap(({ name: who, contig, start, end, genes, label }) => {
    const genesDrawn = drawn.get(who)!
    const wrong = genesDrawn.flatMap(g => [
      ...(g.contig === contig && g.start >= start && g.end <= end
        ? []
        : [`${who}: ${g.name} is off the row`]),
      ...((g.strand === '-') === g.name.startsWith('FCGR3')
        ? []
        : [`${who}: ${g.name} points the wrong way`]),
    ])
    if (genes !== genesDrawn.map(g => g.name).join(', ')) {
      wrong.push(`${who}: the page lists ${genes}`)
    }
    if (who === 'GRCh38') {
      return wrong
    }
    const row = counted.get(who)!
    const table = row.get('genes')!.split('; ')
    if (
      row.get('state') !== 'counted' ||
      row.get('sequence') !== contig ||
      row.get('strand') !== '+'
    ) {
      wrong.push(`${who}: not a row of the table`)
    }
    if (genesDrawn.map(g => g.name).join('; ') !== table.join('; ')) {
      wrong.push(`${who}: the genes drawn are not the table's`)
    }
    if (
      genesDrawn.map(g => `${g.start}-${g.end}`).join('; ') !== row.get('at')
    ) {
      wrong.push(`${who}: the genes are not where the table has them`)
    }
    if (label !== fcgrLabel(table, names, counted)) {
      wrong.push(`${who}: the label says ${label}`)
    }
    // each gene is joined to the reference's of its name, a fused one's start
    // to the one and its end, less the 1.7 kb FCGR2A runs on, to the other
    for (const g of genesDrawn) {
      const ends = [
        [g.start + 100, g.name.split('/')[0]],
        [Math.max(g.start + 100, g.end - 2000), g.name.split('/').at(-1)],
      ] as const
      for (const [at, want] of ends) {
        const to = bands
          .filter(b => b.row === who && b.own[0] <= at && at < b.own[1])
          .map(b => b.reference[0] + at - b.own[0])
          .map(x => reference.find(r => r.start <= x && x < r.end)?.name)
        if (to.join() !== want) {
          wrong.push(`${who}: ${g.name} is joined to ${to.join() || 'nothing'}`)
        }
      }
    }
    return wrong
  })
}

test("FCGR's rows draw the genes the count's table has, named, placed, labelled and joined as it says", () => {
  const right = fcgr()
  assert.deepEqual(
    right.rows.map(r => r.name),
    ['GRCh38', 'HG01123#2', 'HG03540#2', 'HG03834#1'],
  )
  assert.deepEqual(
    right.drawn.get('GRCh38')!.map(g => g.name),
    ['FCGR2A', 'HSPA6', 'FCGR3A', 'FCGR2C', 'HSPA7', 'FCGR3B', 'FCGR2B'],
  )
  assert.deepEqual(fcgrFaults(right), [])
  assert.ok(right.bands.every(b => b.identity > 0.99))
})

test('a wrong gene, a gene left out, FCGR3A and FCGR3B swapped, a gene moved, a false label and a band to the wrong copy each fail', () => {
  const planted = (change: (f: Fcgr) => void, says: RegExp) => {
    const f = structuredClone(fcgr())
    change(f)
    assert.match(fcgrFaults(f).join('\n'), says)
  }
  const swap: Record<string, string> = { FCGR3A: 'FCGR3B', FCGR3B: 'FCGR3A' }
  for (const who of ['HG01123#2', 'HG03540#2', 'HG03834#1']) {
    const genesOf = (f: Fcgr) => f.drawn.get(who)!
    const wrongGenes = new RegExp(`${who}: the genes drawn are not the table's`)
    planted(f => {
      genesOf(f)[1]!.name = 'FCGR2C'
    }, wrongGenes)
    planted(f => {
      genesOf(f).splice(1, 1)
    }, wrongGenes)
    planted(f => {
      for (const g of genesOf(f)) {
        g.name = swap[g.name] ?? g.name
      }
    }, wrongGenes)
    planted(f => {
      genesOf(f)[2]!.start += 1
    }, /not where the table has them/)
    planted(f => {
      f.rows.find(r => r.name === who)!.label = 'No FCGR3B'
    }, /the label says/)
    planted(f => {
      const row = f.rows.find(r => r.name === who)!
      row.label = row.label!.replace(/: \d+/, ': 9')
    }, /the label says/)
    planted(f => {
      const band = f.bands.findLast(b => b.row === who)!
      Object.assign(band, { reference: [161_495_456, 161_588_887] })
    }, /is joined to/)
  }
})

test('FCGR opens its rows by name or from the menu, the reference second and every row joined to it, and a window over part of it still shows nothing', async t => {
  t.mock.method(globalThis, 'fetch', () =>
    Promise.reject(new TypeError('no network')),
  )
  const examples = pangenomeExamples(HPRC_DATASET)
  assert.ok(examples.some(e => e.id === 'fcgr'))
  for (const typed of ['FCGR', 'fcgr', 'chr1:161,495,001-161,640,000']) {
    const read = await regionAnswer(HPRC_DATASET, examples, typed)
    assert.equal(read.example?.id, 'fcgr', typed)
    assert.ok(!read.wrongCopy)
    assert.deepEqual(read.launches, [])
    assert.equal(read.reading, undefined)
    const fold = lanesFold(HPRC_DATASET, read, { unplaced: true })
    assert.ok(fold?.alone && fold.startsOpen && !fold.figure)
    const query = parseLanesQuery(fold.src.slice(fold.src.indexOf('?')))
    assert.deepEqual(query.sort, [
      'HG01123#2',
      'hg38',
      'HG03540#2',
      'HG03834#1',
    ])
    assert.deepEqual(Object.keys(query.spans!), [
      'hg38',
      '{HG01123#2}CM089095.1',
      '{HG03540#2}JAGYVX020000002.1',
      '{HG03834#1}CM085793.1',
    ])
  }
  // the page's heading, which names all that is drawn
  const lanes = HPRC_DATASET.loci.find(l => l.id === 'fcgr')!.lanes!
  assert.ok(lanes.headed)
  assert.equal(
    formatRegion(referenceStretch(lanes)),
    'chr1:161,495,457-161,688,654',
  )
  const { region, wrongCopy } = await regionAnswer(
    HPRC_DATASET,
    examples,
    'chr1:161,495,001-161,639,000',
  )
  assert.ok(wrongCopy)
  assert.equal(formatRegion(region), 'chr1:161,495,001-161,639,000')
})

test('a row says a gene is there, broken or missing as its own files draw it', () => {
  for (const { dataset, id, dir, gene } of [
    {
      dataset: ARABIDOPSIS_DATASET,
      id: 'rpm1',
      dir: 'arabidopsis-tair10',
      gene: 'RPM1',
    },
    {
      dataset: ARABIDOPSIS_DATASET,
      id: 'hpa1',
      dir: 'arabidopsis-tair10',
      gene: 'HPA1',
    },
    { dataset: RICE_DATASET, id: 'pstol1', dir: 'rice-agis1', gene: 'PSTOL1' },
    { dataset: RICE_DATASET, id: 'sub1a', dir: 'rice-agis1', gene: 'SUB1A' },
  ]) {
    const { rows } = dataset.loci.find(l => l.id === id)!.lanes!
    const said = new Set<string>()
    for (const row of rows) {
      const file =
        { TAIR10: 'GCF_000001735.4', Nipponbare: 'GCF_034140825.1' }[
          row.name
        ] ?? row.name.replace('#', '.')
      const bed = (kind: string) =>
        readFileSync(
          new URL(
            `../../pangenome-config/${dir}/${file}.${id}-${kind}.bed`,
            import.meta.url,
          ),
          'utf8',
        )
          .split('\n')
          .filter(Boolean)
          .map(l => l.split('\t'))
      const [, state] = /: (has|no|broken) \S+$/.exec(row.label ?? '')!
      const drawn = bed('genes').filter(g => g[3]?.startsWith(gene))
      assert.deepEqual(
        drawn.map(g => g[3]),
        { has: [gene], broken: [`${gene} (broken)`], no: [] }[state!],
        row.name,
      )
      const stretches = bed('units')
      assert.equal(stretches.length, drawn.length, row.name)
      for (const [i, g] of drawn.entries()) {
        const [, start, end] = stretches[i]!
        assert.ok(Number(g[1]) >= Number(start) && Number(g[2]) <= Number(end))
      }
      for (const [seq, start, end] of [...bed('genes'), ...stretches]) {
        assert.equal(seq, row.contig, row.name)
        assert.ok(Number(start) >= row.start && Number(end) <= row.end)
      }
      said.add(state!)
    }
    assert.ok(said.has('has') && said.has('no'), id)
  }
})
