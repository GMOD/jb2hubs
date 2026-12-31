import assert from 'node:assert'
import { createServer } from 'node:http'
import { test } from 'node:test'

import {
  exampleFor,
  featuredExample,
  laneChanges,
  lanesFold,
  regionAnswer,
  syntenyLanes,
} from './pangenomeAnswer.ts'
import {
  ARABIDOPSIS_DATASET,
  BOVINE_DATASET,
  DOG_DATASET,
  HPRC_DATASET,
  MOUSE_DATASET,
  PANGENOME_DATASETS,
} from './pangenomeDataset.ts'
import { pangenomeExamples, unlistedExamples } from './pangenomeExamples.ts'
import {
  misreadIn,
  onWrongCopy,
  onWrongGraph,
  withWrongCopies,
} from './pangenomeLinks.ts'
import { formsErrorNote } from './pangenomeProse.ts'

import type { RegionAnswer } from './pangenomeAnswer.ts'
import type { PangenomeDataset } from './pangenomeDataset.ts'

test('the box deadline reaches the answer, not a fallback', async () => {
  const deadline = AbortSignal.abort(
    new DOMException('the box gave up', 'TimeoutError'),
  )
  await assert.rejects(
    regionAnswer(HPRC_DATASET, [], 'chr1:196,740,001-196,850,000', deadline),
    { name: 'TimeoutError' },
  )
})

async function refusingServer() {
  const asked: string[] = []
  const server = createServer((req, res) => {
    asked.push(req.url ?? '')
    res.writeHead(500).end()
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const base =
    typeof address === 'object' && address
      ? `http://127.0.0.1:${address.port}`
      : ''
  return { base, asked, close: () => server.close() }
}

const servedFrom = (base: string) => ({
  ...HPRC_DATASET,
  walksUrl: `${base}/walks.gz`,
  eventsUrl: `${base}/walks.gz.paths.events.gz`,
  svStatesUrl: undefined,
  svStatesCalls: undefined,
  reference: {
    ...HPRC_DATASET.reference,
    geneGffUrl: `${base}/genes.gff3.gz`,
  },
})

test('a walk file the server refuses keeps the launches', async t => {
  const server = await refusingServer()
  t.after(server.close)
  const dataset = servedFrom(server.base)
  const answer = await regionAnswer(dataset, [], 'chr16:170,001-180,000')
  assert.deepEqual(answer.formsError, { name: 'HttpError', zoomHelps: true })
  assert.equal(answer.reading, undefined)
  assert.ok(answer.launches.length > 0)
  assert.ok(server.asked.some(url => url.startsWith('/walks')))
})

test('a window whose read the reader stopped asks for no walks and keeps the launches', async t => {
  const server = await refusingServer()
  t.after(server.close)
  const answer = await regionAnswer(
    servedFrom(server.base),
    [],
    'chr16:170,001-180,000',
    undefined,
    { stopped: true },
  )
  assert.deepEqual(answer.formsError, {
    name: 'WalkFormsStopped',
    zoomHelps: true,
  })
  assert.equal(answer.reading, undefined)
  assert.ok(answer.launches.length > 0)
  assert.ok(!server.asked.some(url => url.startsWith('/walks')))
})

// ACTB in a trix index as `jbrowse text-index` writes one, served by range; any
// other file is refused, so the walks and the gene GFF go unread
async function actbIndexServer() {
  const files: Record<string, string> = {
    '/genes.ix': 'actb ["chr7:5527148..5563902"|"genes"|"ACTB"],1\n',
    '/genes.ixx': 'actb 0000000000\n',
  }
  const server = createServer((req, res) => {
    const body = files[req.url ?? '']
    if (body === undefined) {
      res.writeHead(500).end()
      return
    }
    const bytes = Buffer.from(body)
    const [, from, to] = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '') ?? []
    if (from === undefined) {
      res.writeHead(200).end(bytes)
      return
    }
    const start = Number(from)
    const end = Math.min(to ? Number(to) : bytes.length - 1, bytes.length - 1)
    res
      .writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${bytes.length}`,
      })
      .end(bytes.subarray(start, end + 1))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const base =
    typeof address === 'object' && address
      ? `http://127.0.0.1:${address.port}`
      : ''
  return { base, close: () => server.close() }
}

// The graph launch's own display entry and its linear view
function graphLaunch(answer: { launches: { kind: string; url: string }[] }) {
  const graph = answer.launches.find(l => l.kind === 'graph')
  assert.ok(graph)
  const { search, hash } = new URL(graph.url)
  const session = new URLSearchParams(search || hash.slice(1)).get('session')
  const [lgv] = (
    JSON.parse(session!.slice('spec-'.length)) as {
      views: Record<string, unknown>[]
    }
  ).views
  const display = (lgv!.tracks as (string | Record<string, unknown>)[]).find(
    t => typeof t === 'object' && t.type === 'LinearGraphDisplay',
  ) as Record<string, unknown>
  return { lgv: lgv!, display }
}

test('a gene typed by name opens the graph keeping its name, and a typed window keeps none', async t => {
  const server = await actbIndexServer()
  t.after(server.close)
  const dataset = {
    ...HPRC_DATASET,
    walksUrl: `${server.base}/walks.gz`,
    eventsUrl: `${server.base}/walks.gz.paths.events.gz`,
    svStatesUrl: undefined,
    svStatesCalls: undefined,
    reference: {
      ...HPRC_DATASET.reference,
      geneGffUrl: `${server.base}/genes.gff3.gz`,
      geneIndexUrl: `${server.base}/genes`,
    },
  }
  const typed = await regionAnswer(dataset, [], 'ACTB')
  assert.deepEqual(typed.named, ['ACTB'])
  // a gene that only its name places is drawn, and may code for nothing, as
  // HLA-H does, whose lanes were bare lines
  assert.deepEqual(
    typed.genes.map(g => g.symbol),
    ['ACTB'],
  )
  assert.equal(typed.codes, false)
  const gene = graphLaunch(typed)
  assert.deepEqual(gene.display.keptGeneNames, ['ACTB'])
  assert.ok(!('highlight' in gene.lgv))
  const window = graphLaunch(
    await regionAnswer(dataset, [], 'chr7:5,517,148-5,573,902'),
  )
  assert.ok(!('keptGeneNames' in window.display))
  assert.ok(!('highlight' in window.lgv))
})

test('a walk read past a budget says how far to narrow, or that narrowing does not help', () => {
  assert.equal(
    formsErrorNote({
      name: 'WalkFormsTooLarge',
      fitsBp: 41_000,
      zoomHelps: true,
    }),
    'This window holds more of the graph than the page can read at once. A window of about 41 kb or less maps here.',
  )
  assert.equal(
    formsErrorNote({ name: 'WalkFormsTooLarge', zoomHelps: true }),
    'This window holds more of the graph than the page can read at once. Narrow it to map it here.',
  )
  assert.match(
    formsErrorNote({ name: 'WalkFormsTooLarge', zoomHelps: false }),
    /Narrowing it will not help\.$/,
  )
})

test('a walk read that never ended, one the reader stopped and one that failed each say so', () => {
  assert.equal(
    formsErrorNote({ name: 'WalkFormsTooSlow', zoomHelps: true }),
    'Reading this window had not finished after 2 min. Narrow it to map it here, or open it in JBrowse.',
  )
  assert.equal(
    formsErrorNote({ name: 'WalkFormsStopped', zoomHelps: true }),
    'You stopped this window before it was read.',
  )
  assert.equal(
    formsErrorNote({ name: 'WorkerFailed', zoomHelps: true }),
    'This window could not be read here. Open it in JBrowse.',
  )
})

test('a featured gene typed by name opens its example', () => {
  const examples = pangenomeExamples(HPRC_DATASET)
  const label = (text: string) => exampleFor(examples, text)?.label
  assert.equal(label('GSTT1'), 'GSTT1')
  assert.equal(label('pga'), 'PGA3/4/5')
  assert.equal(label('CFHR'), 'CFH / CFHR')
  assert.equal(label('HLA'), undefined)
  assert.equal(label('ERBB2'), undefined)
})

test('a name off the example list opens its window once no gene has it', () => {
  const opened = exampleFor(unlistedExamples(HPRC_DATASET), 'hla')
  assert.equal(opened?.region, 'chr6:32,655,001-32,670,000')
  assert.equal(exampleFor(unlistedExamples(HPRC_DATASET), 'ERBB2'), undefined)
})

// C4 by part of its example's window and by C4A's, a window beside FCGR whose edge is on
// it, all of FCGR's, and one too wide to map, which JBrowse would draw in full:
// none is read, so none needs the network but the genes
test('a window on a locus the graph lines up with the wrong copy shows nothing of it', async () => {
  for (const text of [
    'chr6:31,980,001-32,040,000',
    'chr6:31,972,058-32,012,681',
    'chr1:161,400,001-161,495,010',
    'chr1:161,495,001-161,640,000',
    'chr6:31,500,001-32,500,000',
  ]) {
    const answer = await regionAnswer(
      HPRC_DATASET,
      pangenomeExamples(HPRC_DATASET),
      text,
    )
    assert.ok(answer.wrongCopy, text)
    assert.equal(answer.reading, undefined)
    assert.deepEqual(answer.launches, [])
    assert.deepEqual(answer.alleles, [])
    assert.equal(
      lanesFold(HPRC_DATASET, answer, { unplaced: false }),
      undefined,
    )
  }
})

// GSTM1's own window by name, one beside it whose edge is on it, and one that
// JBrowse would draw in full
test('a window where only the graph is wrong opens no graph and no JBrowse, and its lanes are headed as every other page is', () => {
  const at = (start: number, end: number) =>
    onWrongGraph(HPRC_DATASET, { chrom: 'chr1', start, end })
  assert.ok(at(109_677_816, 109_703_745))
  assert.ok(at(109_600_000, 109_680_010))
  assert.ok(!at(109_600_000, 109_680_000))
  assert.ok(at(109_000_000, 111_000_000))
  assert.ok(!at(109_000_000, 111_000_001))
  assert.ok(!withWrongCopies(HPRC_DATASET).loci.some(l => l.wrongGraph))
  const row = (haplotype: string, label: string) => ({
    haplotype,
    members: [haplotype],
    shares: 1,
    structure: label,
    label,
    marks: [],
    titles: [],
  })
  const answer = {
    region: { chrom: 'chr1', start: 109_677_816, end: 109_703_745 },
    genes: [{ symbol: 'GSTM1', start: 109_687_816, end: 109_693_745 }],
    codes: true,
    named: ['GSTM1'],
    alleles: [],
    launches: [],
    reading: {
      panel: { rows: [row('HG00128#1', ''), row('HG00097#1', 'skips 18 kb')] },
    },
  } as unknown as RegionAnswer
  const fold = (wrongGraph: boolean, unplaced = true) =>
    lanesFold(HPRC_DATASET, { ...answer, wrongGraph }, { unplaced })
  // one heading on every page: "Genes on 2 haplotypes" counted the rows drawn,
  // and stood over two rows of 70 and 305 haplotypes
  assert.equal(fold(true)?.title, 'One haplotype of each group')
  assert.equal(fold(true)?.withoutRows, true)
  assert.equal(fold(true)?.startsOpen, true)
  assert.equal(fold(true)?.launchUrl, undefined)
  // beside rows, as GSTM2's page has them, the lanes are one of each
  assert.equal(fold(true, false)?.title, 'One haplotype of each group')
  assert.equal(fold(false)?.title, 'One haplotype of each group')
  assert.equal(fold(false)?.withoutRows, false)
})

// The map draws the row with no change first and the rest as the panel built
// them, and the claims gate holds it to that (`first-row`). The gene rows above
// it read the same way, so a row is in the same place in both: at CYP2D6 the
// CYP2D6*5 row was second above and third below, a glance apart on one screen
test('the gene rows list a page\u2019s rows as the map under them does', () => {
  const row = (haplotype: string, label: string, marks: unknown[] = []) => ({
    haplotype,
    members: [haplotype],
    shares: 1,
    structure: label,
    label,
    marks,
    titles: [],
  })
  const answer = {
    region: { chrom: 'chr22', start: 42_116_823, end: 42_140_000 },
    genes: [],
    named: [],
    alleles: [],
    launches: [],
    reading: {
      panel: {
        floorBp: 50,
        alleleNames: { 'deletion 42123230 42123230': 'CYP2D6*5' },
        rows: [
          row('HG00097#1', ''),
          row('HG00408#2', 'adds 14 kb'),
          row('HG00099#1', 'CYP2D6*5', [
            { kind: 'change', look: 'deletion', start: 42_123_230 },
          ]),
          row('HG00320#2', 'adds 12 kb'),
        ],
      },
    },
  } as unknown as RegionAnswer
  // the panel's own order, with the row that cites an allele left where it is
  assert.deepEqual(
    syntenyLanes(answer, 'GRCh38').map(l => l.name),
    ['No change of 50 bp or more', 'adds 14 kb', 'CYP2D6*5', 'adds 12 kb'],
  )
  assert.deepEqual(
    syntenyLanes(answer, 'GRCh38').map(l => l.group),
    ['Group 1', 'Group 2', 'Group 3', 'Group 4'],
  )
})

// chr6:32,440,001-32,590,000 has 11 rows, and its page draws ten lanes
const manyRows = () => {
  const row = (haplotype: string, members: number, delta = 0) => ({
    haplotype,
    members: Array.from({ length: members }, (_, i) => `${haplotype} ${i}`),
    label: haplotype,
    marks: delta
      ? [{ kind: 'deletion', site: 0, start: 10, end: 20, delta }]
      : [],
  })
  return {
    region: { chrom: 'chr6', start: 32_440_000, end: 32_590_000 },
    reading: {
      panel: {
        alleleNames: {},
        rows: [
          row('none', 5),
          ...Array.from({ length: 9 }, (_, i) =>
            row(`skips${i}`, 30 + i, -90 + i),
          ),
          row('rare', 7, 1),
          row('most', 20, 90),
        ],
      },
    },
  } as unknown as RegionAnswer
}

test('past the most lanes a page draws, the rarest row has none, and the rest keep their order', () => {
  const lanes = (picked?: string) =>
    syntenyLanes(manyRows(), 'GRCh38', picked).map(l => l.haplotype)
  const skips = Array.from({ length: 9 }, (_, i) => `skips${i}`)
  // the row with no change is kept, however few have it
  assert.deepEqual(lanes(), ['none', ...skips])
  // and the picked one, for which the rarest of the others makes room
  assert.deepEqual(lanes('rare'), ['none', ...skips.slice(1), 'rare'])
})

test('a lane is sent the changes its own haplotype makes, and what is unknown on it', () => {
  const answer = {
    region: { chrom: 'chr22', start: 0, end: 10_000 },
    reading: {
      panel: {
        alleleNames: {},
        rows: [
          {
            haplotype: 'B#1',
            members: ['A#1', 'B#1'],
            label: 'adds 14 kb',
            cited: [],
            marks: [
              {
                kind: 'insertion',
                site: 0,
                start: 500,
                end: 500,
                delta: 14_000,
                refLength: 0,
                altLength: 14_000,
                owners: [
                  {
                    haplotype: 'A#1',
                    start: 500,
                    end: 500,
                    refLength: 0,
                    altLength: 14_000,
                  },
                  // two pieces of its own with a base of the reference between
                  {
                    haplotype: 'B#1',
                    start: 502,
                    end: 503,
                    refLength: 0,
                    altLength: 13_720,
                  },
                ],
              },
              {
                kind: 'uncalled',
                site: 1,
                start: 4000,
                end: 6000,
                own: { start: 4500, end: 5000 },
              },
              // a gap in the assembly of the haplotype drawn, and in another's
              {
                kind: 'uncalled',
                site: 1,
                start: 5500,
                end: 5600,
                gapped: ['B#1'],
              },
              {
                kind: 'uncalled',
                site: 1,
                start: 5700,
                end: 5800,
                gapped: ['A#1'],
              },
              {
                kind: 'inversion',
                site: 2,
                start: 7000,
                end: 8000,
                delta: 0,
                refLength: 1000,
                altLength: 1000,
              },
            ],
          },
        ],
      },
    },
  } as unknown as RegionAnswer
  assert.deepEqual(laneChanges(HPRC_DATASET, answer), {
    'B#1': [
      { look: 'insertion', start: 502, end: 503, own: 13_721 },
      { look: 'uncalled', start: 4500, end: 5000 },
      { look: 'uncalled', start: 5500, end: 5600, gap: true },
      { look: 'uncalled', start: 5700, end: 5800 },
      { look: 'inversion', start: 7000, end: 8000, own: 1000 },
    ],
  })
})

test('a gene whose own window is withheld opens the lanes that draw it', () => {
  const examples = pangenomeExamples(HPRC_DATASET)
  for (const gene of ['FCGR', 'FCGR3B', 'fcgr3a', 'FCGR2A', 'HSPA6']) {
    assert.equal(featuredExample(HPRC_DATASET, examples, gene)?.id, 'fcgr')
  }
  const drawn = HPRC_DATASET.loci
    .find(l => l.id === 'fcgr')!
    .lanes!.rows.flatMap(r => r.genes.split(/, |\//))
  for (const name of HPRC_DATASET.loci
    .find(l => l.id === 'fcgr')!
    .names!.filter(n => n !== 'FCGR')) {
    assert.ok(drawn.includes(name), name)
  }
})

test('only the windows on a wrong copy are withheld', () => {
  const at = (chrom: string, start: number, end: number) =>
    onWrongCopy(HPRC_DATASET, { chrom, start, end })
  assert.ok(at('chr6', 32_049_999, 32_060_000))
  assert.ok(!at('chr6', 32_050_000, 32_060_000))
  assert.ok(!at('chr1', 196_740_000, 196_850_000))
  assert.ok(at('chr6', 31_000_000, 33_000_000))
  // past that JBrowse draws the coarse tier
  assert.ok(!at('chr6', 31_000_000, 33_000_001))
  const { loci } = withWrongCopies(HPRC_DATASET)
  assert.ok(!loci.some(l => l.wrongCopy))
  assert.ok(HPRC_DATASET.loci.some(l => l.wrongCopy))
  // offered as an example only where a figure stands in for the walks (C4)
  assert.ok(
    HPRC_DATASET.loci.every(
      l => !l.wrongCopy || !!(l.unlisted ?? l.lanes?.figure),
    ),
  )
})

test('the change check reads the walks at a locus whose own lanes stand for it', () => {
  const lanes = (loci: PangenomeDataset['loci']) =>
    loci.find(l => l.id === 'amy2b')!.lanes
  assert.ok(lanes(DOG_DATASET.loci)?.figure)
  assert.equal(lanes(withWrongCopies(DOG_DATASET).loci), undefined)
  // AMY1's lanes do not stand for it, so it keeps them, and SMN's do
  const { loci } = withWrongCopies(HPRC_DATASET)
  assert.ok(HPRC_DATASET.loci.find(l => l.id === 'smn')!.lanes)
  assert.deepEqual(
    loci.filter(l => l.lanes).map(l => l.id),
    ['amy1'],
  )
})

test('the haplotypes misread at a locus are those of the windows touching it', () => {
  const cfhr = { chrom: 'chr1', start: 196_849_999, end: 196_900_000 }
  assert.equal(misreadIn(HPRC_DATASET, cfhr).size, 13)
  assert.ok(misreadIn(HPRC_DATASET, cfhr).has('HG00280#2'))
  // two assemblies joined over CFHR3 and CFHR1
  assert.ok(misreadIn(HPRC_DATASET, cfhr).has('HG02273#2'))
  assert.ok(misreadIn(HPRC_DATASET, cfhr).has('HG04204#1'))
  assert.equal(misreadIn(HPRC_DATASET, { ...cfhr, start: 196_850_000 }).size, 0)
  assert.equal(misreadIn(withWrongCopies(HPRC_DATASET), cfhr).size, 0)
})

// The graph takes GYPE of twelve that lack GYPB for GYPB, and draws GYPE skipped
test('the haplotypes with no GYPB are left out over GYPE too, where the graph draws the loss', () => {
  const at = (start: number, end: number) =>
    misreadIn(HPRC_DATASET, { chrom: 'chr4', start, end })
  assert.equal(at(143_996_103, 144_019_380).size, 12)
  assert.equal(at(143_870_863, 143_905_559).size, 12)
  assert.ok(at(143_870_863, 143_905_559).has('HG01243#2'))
  assert.equal(at(143_700_000, 143_856_871).size, 0)
})

test('a haplotype whose assembly is misjoined at a locus is among those left out there', () => {
  const misjoined = PANGENOME_DATASETS.flatMap(d => d.loci).filter(
    l => l.misjoined,
  )
  assert.ok(misjoined.length > 0)
  for (const l of misjoined) {
    assert.deepEqual(
      l.misjoined?.filter(h => !l.misread?.includes(h)),
      [],
      l.id,
    )
  }
})

test('a word of a label that is not one of its names opens no example', () => {
  const label = (dataset: PangenomeDataset, text: string) =>
    exampleFor(pangenomeExamples(dataset), text)?.label
  assert.equal(label(MOUSE_DATASET, 'a'), undefined)
  assert.equal(label(MOUSE_DATASET, 'agouti'), 'Agouti (a)')
  assert.equal(label(BOVINE_DATASET, 'I'), undefined)
  assert.equal(label(BOVINE_DATASET, 'class'), undefined)
  // off the example list, and a typed name still opens it
  assert.equal(label(BOVINE_DATASET, 'bola class i'), undefined)
  assert.equal(
    exampleFor(unlistedExamples(BOVINE_DATASET), 'bola class i')?.label,
    'BoLA class I',
  )
  assert.equal(label(HPRC_DATASET, '1q23.3'), undefined)
})

test('a name of one or two letters opens its example only in its own case', () => {
  const examples = [
    {
      id: 'white',
      label: 'white (w)',
      names: ['w', 'white'],
      description: '',
      region: 'chrX:1-10',
    },
  ]
  assert.equal(exampleFor(examples, 'w')?.id, 'white')
  assert.equal(exampleFor(examples, 'W'), undefined)
  assert.equal(exampleFor(examples, 'WHITE')?.id, 'white')
})

test('a gene its example window only clips is left to the gene lookup', () => {
  const examples = pangenomeExamples(HPRC_DATASET)
  assert.equal(exampleFor(examples, 'CFH'), undefined)
  assert.equal(exampleFor(examples, 'RHCE'), undefined)
})

test('a sequence name opens the sequence, not an example', async () => {
  for (const [dataset, text, chrom] of [
    [HPRC_DATASET, '4', 'chr4'],
    [ARABIDOPSIS_DATASET, 'chr4', 'Chr4'],
  ] as const) {
    const answer = await regionAnswer(dataset, pangenomeExamples(dataset), text)
    assert.equal(answer.example, undefined)
    assert.equal(answer.region.chrom, chrom)
    assert.equal(answer.region.start, 0)
  }
})

test('AMY1, a locus off the list with lanes of its own, answers to its name before the gene lookup; AMY1A and HLA do not', () => {
  const examples = pangenomeExamples(HPRC_DATASET)
  assert.equal(exampleFor(examples, 'AMY1'), undefined)
  assert.equal(featuredExample(HPRC_DATASET, examples, 'AMY1')?.id, 'amy1')
  assert.equal(featuredExample(HPRC_DATASET, examples, 'amy1')?.id, 'amy1')
  for (const text of [
    'AMY1A',
    'AMY1C',
    'HLA',
    'chr1:103,610,001-103,760,000',
  ]) {
    assert.equal(featuredExample(HPRC_DATASET, examples, text), undefined, text)
  }
  assert.equal(featuredExample(HPRC_DATASET, examples, 'CFHR')?.id, 'cfhr')
})
