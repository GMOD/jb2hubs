import assert from 'node:assert'
import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'

import { WalkFile } from '@gmod/gfa-tabix'
import { figureSvg } from '@jbrowse/bandage-core/figure'
import { APART_BP } from '@jbrowse/graph-fold'

import { regionAnswer } from './pangenomeAnswer.ts'
import { HPRC_DATASET, HPRC_GRAPH_BROWSER } from './pangenomeDataset.ts'
import { PATHS_REQUEST_MS } from './pangenomeDeadlines.ts'
import { FOLD_BELOW_BP } from './pangenomeGraphLayout.ts'
import {
  movedCopiesOf,
  movedCopiesReader,
  movedPieces,
} from './pangenomeMovedCopies.ts'
import { formsErrorNote } from './pangenomeProse.ts'
import { pathsOfWindow } from './pangenomeWalkCut.ts'
import { walkFileForms } from './pangenomeWalkForms.ts'

import type { Departure } from '@gmod/gfa-tabix'

const fixture = (name: string) =>
  fileURLToPath(new URL(`fixtures/${name}`, import.meta.url))

// A graph of 12 kb. GONE lacks 2,000-5,000. FAR skips it and has it at 10,000,
// and TURN has it in its own place, turned round. The list names FAR and TURN
const WALKS = 'moved.R.walks.gz'
const LIST = 'moved.R.moved-copies.v1.bed.gz'
const list = readFileSync(fixture(LIST))
// its lines on a sequence that the walk file lacks, zipped as bgzip does, with an
// empty block at the end
const onOther = gunzipSync(list).toString().replace('\nc\t', '\nchr\t')
const made: Record<string, Buffer> = {
  'other-name.bed.gz': Buffer.concat([gzipSync(onOther), gzipSync('')]),
  'cut.bed.gz': list.subarray(0, 100),
  'broken.bed.gz': Buffer.from('<html>Not found</html>'),
}

const change = (
  refStart: number,
  refEnd: number,
  altLength: number,
): Departure => ({
  refStart,
  refEnd,
  altLength,
  invertedBp: 0,
  repeatedBp: 0,
})

// Serves the fixtures and `made` by range, as the bucket does its files
const server = createServer((req, res) => {
  const name = new URL(req.url!, 'http://localhost').pathname.slice(1)
  const file = fixture(name)
  const bytes =
    made[name] ?? (existsSync(file) ? readFileSync(file) : undefined)
  const [, from, to] = /bytes=(\d+)-(\d+)/.exec(req.headers.range ?? '') ?? []
  if (name.startsWith('stalls')) {
    // an answer that never comes
  } else if (!bytes) {
    res.writeHead(404).end()
  } else if (from) {
    res.writeHead(206).end(bytes.subarray(Number(from), Number(to) + 1))
  } else {
    res.end(bytes)
  }
})
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
server.unref()
const address = server.address()
const base = `http://127.0.0.1:${typeof address === 'object' ? address?.port : ''}`

// What the page answers over a window of `walks`, with the list `listed`
const answerOf = (window: string, listed: string | undefined, walks = WALKS) =>
  regionAnswer(
    {
      ...HPRC_DATASET,
      walksUrl: `${base}/${walks}`,
      eventsUrl: `${base}/${walks}.paths.events.gz`,
      movedCopiesUrl: listed && `${base}/${listed}`,
      svStatesUrl: undefined,
      svStatesCalls: undefined,
      loci: [],
      knownAlleles: [],
      reference: { ...HPRC_DATASET.reference, geneGffUrl: `${base}/no.gff.gz` },
      graphBrowser: {
        ...HPRC_GRAPH_BROWSER,
        chromosomes: [
          { name: 'c', length: 12_000 },
          { name: 'd', length: 12_000 },
        ],
      },
    },
    [],
    window,
  )

// The changes its rows state, each with its haplotypes
async function changesOf(window: string, listed?: string) {
  const { reading, formsError } = await answerOf(window, listed)
  assert.equal(formsError, undefined)
  const rows = reading?.panel?.rows ?? []
  return rows.flatMap(r =>
    r.label ? [`${r.members.join(' ')}: ${r.label}`] : [],
  )
}

test('a haplotype that the list names has no call at the skip and at the copy, and one that it does not name keeps its loss', async () => {
  const gone = ['GONE#1: skips 3 kb']
  assert.deepEqual(await changesOf('c:1,001-11,500', LIST), gone)
  // a window with the skip or the copy alone
  assert.deepEqual(await changesOf('c:3,001-4,000', LIST), gone)
  assert.deepEqual(await changesOf('c:9,501-10,500', LIST), [
    'FAR#1: unknown at 0.010 Mb',
  ])
  assert.deepEqual(await changesOf('c:1,001-11,500'), [
    'FAR#1: skips 3 kb, adds 3 kb',
    ...gone,
    'TURN#1: 3 kb replaced by 2.9 kb',
  ])
})

test('where the list is not there, is broken or is of another graph, the page says that it could not read the window and states no loss', async () => {
  for (const [listed, walks] of [
    ['no-list.bed.gz'],
    ['cut.bed.gz'],
    ['broken.bed.gz'],
    ['other-name.bed.gz'],
    [LIST, 'reach.R.walks.gz'],
  ] as const) {
    const answer = await answerOf('c:1,001-11,500', listed, walks)
    assert.equal(answer.formsError?.name, 'MovedCopiesUnread', listed)
    assert.equal(
      formsErrorNote(answer.formsError!),
      'This window could not be read here. Open it in JBrowse.',
    )
    assert.equal(answer.reading, undefined)
    assert.ok(answer.launches.length > 0)
  }
})

// The graph the worker folds over a window, from the paths in `eventsUrl` where
// it can
async function foldedFrom(
  eventsUrl: string,
  walks = WALKS,
  haplotypes = ['REF#1', 'GONE#1', 'FAR#1', 'TURN#1'],
  region = { chrom: 'c', start: 1000, end: 11_500 },
) {
  Object.assign(globalThis, {
    self: { addEventListener: () => {}, postMessage: () => {} },
  })
  const { painted } = await import('./pangenomeGraphLayout.worker.ts')
  // the worker keeps what it read of a window by its walk file's url
  const walksUrl = `${base}/${walks}?${encodeURIComponent(eventsUrl)}`
  const { folded, fromPaths, abridged } = await painted(
    {
      walksUrl,
      eventsUrl,
      region,
      layout: 'stress',
      genes: [],
      haplotypes,
      placed: haplotypes,
      lit: [],
      expand: [],
    },
    haplotypes,
  )
  // which way each thread reads each node it is on, by its first walk
  const { pathVisits: visits } = folded
  const strands = (visits?.paths ?? []).map((name, i) =>
    [
      name,
      ...Array.from(visits!.path).flatMap((path, j) =>
        path === i ? [visits!.reversed[j]] : [],
      ),
    ].join(' '),
  )
  return {
    fromPaths,
    strands: strands.toSorted(),
    abridged,
    nodes: folded.nodes
      .map(({ length, stable, carriers }) => ({
        length,
        at: stable?.start,
        carriers: carriers?.map(c => [c.path, c.start, c.bp]),
      }))
      .toSorted((a, b) => (a.at ?? -a.length) - (b.at ?? -b.length)),
    threads: (folded.paths ?? [])
      .map(
        p =>
          `${(p.members ?? [p.name]).toSorted().join(' ')} ${p.nodeIds.length}`,
      )
      .toSorted(),
  }
}

test("the graph folded from the haplotypes' paths is the one folded from the walk file", async () => {
  const paths = await foldedFrom(`${base}/${WALKS}.paths.events.gz`)
  const walks = await foldedFrom(`${base}/none.events.gz`)
  assert.equal(paths.fromPaths, true)
  assert.equal(walks.fromPaths, false)
  assert.deepEqual(paths.nodes, walks.nodes)
  assert.deepEqual(paths.threads, walks.threads)
  // the loop of FAR's copy says where it lies on FAR's contig
  assert.ok(paths.nodes.some(n => n.length === 3000 && n.carriers?.length))
})

test("the graph is folded from the walk file where the paths are another walk file's", async () => {
  const other = await foldedFrom(
    `${base}/${WALKS}.paths.events.gz`,
    'copies.R.walks.gz',
  )
  assert.equal(other.fromPaths, false)
  assert.ok(other.threads.length > 1)
})

// COPY reads 100 kb of the window, goes on past it, and comes back the other way
test('a haplotype that comes back over the window turned round is two threads from the paths too', async () => {
  const walks = 'copies.R.walks.gz'
  const from = (eventsUrl: string) =>
    foldedFrom(eventsUrl, walks, ['REF#1', 'DEL#1', 'COPY#1'], {
      chrom: 'c',
      start: 110_000,
      end: 190_000,
    })
  const paths = await from(`${base}/${walks}.paths.events.gz`)
  const cut = await from(`${base}/none.events.gz`)
  assert.equal(paths.fromPaths, true)
  assert.equal(cut.fromPaths, false)
  assert.deepEqual(paths.threads, cut.threads)
  assert.deepEqual(paths.strands, cut.strands)
  assert.ok(paths.strands.some(s => /^COPY\S* .* ?1$/.test(s)))
})

test('the graph is folded from the walk file over a hole in the reference, which a fold of the paths refuses', async t => {
  const warned = t.mock.method(console, 'warn', () => {})
  const walks = 'hole.R.walks.gz'
  const holed = await foldedFrom(`${base}/${walks}.paths.events.gz`, walks, [
    'REF#1',
    'REF#2',
    'GONE#1',
  ])
  assert.equal(holed.fromPaths, false)
  assert.ok(holed.threads.length > 1)
  assert.ok(
    warned.mock.calls.some(c =>
      /paths\.events\.gz: \S/.test(String(c.arguments[0])),
    ),
  )
})

test('paths that join changes by another distance than the fold, or lack those it draws, are not read', async () => {
  const region = { chrom: 'c', start: 1000, end: 11_500 }
  const read = (header: { apart: number; floor: number } | undefined) => {
    const walks = new WalkFile({
      walksPath: fixture(WALKS),
      eventsPath: fixture(`${WALKS}.paths.events.gz`),
    })
    walks.getLinesHeader = () =>
      Promise.resolve(header && { ...header, nRuns: undefined })
    return pathsOfWindow(walks, region, FOLD_BELOW_BP)
  }
  assert.ok(await read({ apart: APART_BP, floor: FOLD_BELOW_BP }))
  assert.equal(await read({ apart: APART_BP + 1, floor: 1000 }), undefined)
  assert.equal(
    await read({ apart: APART_BP, floor: FOLD_BELOW_BP + 1 }),
    undefined,
  )
  assert.equal(await read(undefined), undefined)
})

test("the graph is folded from the walk file where the paths' server stalls", async t => {
  const waits: number[] = []
  const timeout = AbortSignal.timeout.bind(AbortSignal)
  t.mock.method(AbortSignal, 'timeout', (ms: number) => {
    waits.push(ms)
    return timeout(50)
  })
  const stalled = await foldedFrom(`${base}/stalls.events.gz`)
  assert.equal(stalled.fromPaths, false)
  assert.ok(stalled.threads.length > 1)
  assert.ok(waits.includes(PATHS_REQUEST_MS))
})

// The worker draws the graph without the list
test('the graph says that haplotypes skip a stretch, and not that they lost or gained it', async () => {
  Object.assign(globalThis, {
    self: { addEventListener: () => {}, postMessage: () => {} },
  })
  const { painted } = await import('./pangenomeGraphLayout.worker.ts')
  const reference = { haplotype: 'REF#1', members: ['REF#1'], inverted: false }
  const gone = { haplotype: 'GONE#1', members: ['GONE#1'], inverted: false }
  const haplotypes = ['REF#1', 'GONE#1', 'FAR#1', 'TURN#1']
  const { graph, placed, figure } = await painted(
    {
      walksUrl: `${base}/${WALKS}`,
      eventsUrl: `${base}/${WALKS}.paths.events.gz`,
      region: { chrom: 'c', start: 1000, end: 11_500 },
      layout: 'stress',
      genes: [],
      haplotypes,
      placed: haplotypes,
      lit: [reference, gone],
      expand: [],
    },
    haplotypes,
  )
  const svg = figureSvg(graph, placed, figure)
  const words = [...svg.matchAll(/<text[^>]*>([^<]*)/g)].map(m => m[1])
  assert.ok(words.includes('skips part of R c'), words.join(', '))
  assert.doesNotMatch(words.join(', '), /delet|insert|in place of|lost|gain/i)
})

test("a read given up during the list's read stays given up", async () => {
  const gaveUp = new DOMException('gave up', 'AbortError')
  const read = await movedCopiesReader(
    new WalkFile({ walksPath: fixture(WALKS) }),
    { getMovedCopies: () => Promise.reject(gaveUp) },
    'c',
    { signal: AbortSignal.abort(gaveUp) },
  )
  const h = { haplotype: 'A#1', covered: [], departures: [change(1, 2, 0)] }
  await assert.rejects(read([h], { start: 0, end: 9 }), { name: 'AbortError' })
})

test('a sequence that the walk file lacks has no list, and its window is read as empty', async () => {
  const { reading, formsError } = await answerOf('d:1,001-2,000', LIST)
  assert.equal(formsError, undefined)
  assert.deepEqual(reading?.aligned, [])
})

test('what is read again past an edge goes by the list too', async () => {
  // A lacks 3,900-4,500, and 20 bp on it skips 2 kb that the list names it for.
  // The window stops at 4,000, so A's loss is read again
  const loss = change(3900, 4500, 0)
  const named = {
    start: 4500,
    end: 6540,
    copies: [{ start: 9000, end: 9000 }],
    haplotypes: ['A#1'],
  }
  const read = (start: number, end: number, ...departures: Departure[]) =>
    [departures, []].map((own, i) => ({
      haplotype: `${'AB'[i]}#1`,
      covered: [[start, end]],
      departures: own,
    }))
  const walks = {
    getHeader: () => Promise.resolve({ references: ['R'] }),
    getWholeFormsForRange: (_: string, start: number, end: number) =>
      Promise.resolve({ start, end, haplotypes: read(start, end, loss) }),
    getFormsForRange: (_: string, start: number, end: number) =>
      Promise.resolve(read(start, end, loss, change(4520, 6520, 0))),
  } as unknown as WalkFile
  const { forms } = await walkFileForms(
    walks,
    { getMovedCopies: () => Promise.resolve([named]) },
    { chrom: 'c', start: 2000, end: 4000 },
  )
  assert.deepEqual(
    forms.flatMap(f => f.marks.map(m => [f.members, 'state' in m && m.state])),
    [[['A#1'], 'skips ~600 bp, ending after this window']],
  )
})

test('a window that only no calls run past is read on, and is not said to have changes that do', async () => {
  // A and B skip 2,000-5,000, and the list names A for it
  const skipped = change(2000, 5000, 0)
  const named = {
    start: 2000,
    end: 5000,
    copies: [{ start: 9000, end: 9000 }],
    haplotypes: ['A#1'],
  }
  const readWith = (
    haplotypes: string[],
    ofC: ReturnType<typeof change>[] = [],
  ) =>
    walkFileForms(
      {
        getHeader: () => Promise.resolve({ references: ['R'] }),
        getWholeFormsForRange: () =>
          Promise.resolve({
            start: 2000,
            end: 5000,
            haplotypes: ['A#1', 'B#1', 'C#1'].map(haplotype => ({
              haplotype,
              covered: [[2000, 5000]],
              departures: haplotypes.includes(haplotype)
                ? [skipped]
                : haplotype === 'C#1'
                  ? ofC
                  : [],
            })),
          }),
        getFormsForRange: () => Promise.resolve([]),
      } as unknown as WalkFile,
      { getMovedCopies: () => Promise.resolve([named]) },
      { chrom: 'c', start: 3000, end: 4000 },
    )
  const byNoCall = await readWith(['A#1'])
  assert.deepEqual(byNoCall.widened, { start: 2000, end: 5000 })
  assert.equal(byNoCall.changesRunPast, false)
  // B's skip is a change, whatever A's is
  assert.equal((await readWith(['A#1', 'B#1'])).changesRunPast, true)
  // C lacks the last base before the window, or the first in it
  assert.equal(
    (await readWith(['A#1'], [change(2999, 3000, 0)])).changesRunPast,
    false,
  )
  assert.equal(
    (await readWith(['A#1'], [change(2999, 3001, 0)])).changesRunPast,
    true,
  )
  // small changes under 50 bp apart are one, which crosses its edge
  assert.equal(
    (await readWith([], [change(2980, 2990, 0), change(3010, 3020, 0)]))
      .changesRunPast,
    true,
  )
  // a tandem copy in the window of a stretch that crosses its edge
  assert.equal(
    (
      await readWith(
        [],
        [
          {
            ...change(3500, 3500, 1000),
            repeatedBp: 1000,
            copied: [2500, 3500],
          },
        ],
      )
    ).changesRunPast,
    true,
  )
})

test('the page says that changes run past a window only where one does', async () => {
  // GONE's loss runs past it with the list and without
  assert.deepEqual((await answerOf('c:3,001-4,000', LIST)).widenedFrom, {
    chrom: 'c',
    start: 3000,
    end: 4000,
  })
})

// The tests of the list built into the site, which go with it

// HBG1 and HBG2: 4,920 bp skipped at chr11:5,249,062, and 4,933 of its own 27 bp
// past them
const HBG = movedCopiesOf('GRCh38', 'chr11').filter(c => c.start === 5_249_027)
const stretch = { start: 5_249_027, end: 5_253_948 }
const skip = change(5_249_062, 5_253_982, 0)
const own = change(5_254_009, 5_254_009, 4933)
const pieces = (...departures: Departure[]) => movedPieces(departures, stretch)

test('the skip of a listed stretch and the copy beside it are one that moved', () => {
  assert.deepEqual(HBG, [stretch])
  assert.deepEqual(pieces(skip, own), [skip, own])
  const [head, snp, tail] = [
    change(5_249_062, 5_251_000, 0),
    change(5_251_000, 5_251_001, 1),
    change(5_251_001, 5_253_982, 0),
  ]
  assert.deepEqual(pieces(head, snp, tail, own), [head, tail, own])
  // a copy in pieces, the nearest that make it up
  const [near, next, far] = [3000, 1900, 900].map((bp, i) =>
    change(5_254_009 + 500 * i, 5_254_009 + 500 * i, bp),
  )
  assert.deepEqual(pieces(far!, skip, next!, near!), [skip, near, next])
})

test('one that only skips the stretch has lost it, and one with a copy more has gained it', () => {
  assert.deepEqual(pieces(skip), [])
  assert.deepEqual(pieces(own), [])
  assert.deepEqual(pieces(skip, change(5_254_009, 5_254_009, 3000)), [])
  assert.deepEqual(pieces({ ...skip, loaded: false, gap: true }, own), [])
})

test('nothing else near the stretch is part of the copy that moved', () => {
  const others = [
    // a loss beside the stretch, and one of 30 kb that holds it
    change(5_246_000, 5_247_500, 0),
    change(5_255_000, 5_255_400, 0),
    // a short gain nearer than the copy, and a second copy further on
    change(5_253_990, 5_253_990, 300),
    change(5_257_000, 5_257_000, 4933),
  ]
  assert.deepEqual(pieces(skip, own, ...others), [skip, own])
  assert.deepEqual(pieces(change(5_230_000, 5_260_000, 0), own), [])
  // the copy may be in a longer gain
  const longer = change(5_253_990, 5_253_990, 20_000)
  assert.deepEqual(pieces(skip, own, longer), [skip, longer])
})

const moved = [skip, own]
const reads: string[] = []
const walks: Pick<WalkFile, 'getHeader' | 'getFormsForRange'> = {
  getHeader: () =>
    Promise.resolve({ references: ['GRCh38'] } as Awaited<
      ReturnType<WalkFile['getHeader']>
    >),
  getFormsForRange: (chrom, start, end) => {
    reads.push(`${chrom}:${start}-${end}`)
    return Promise.resolve([
      { haplotype: 'A#1', covered: [], departures: moved },
      { haplotype: 'B#1', covered: [], departures: [skip] },
    ])
  },
}
const unknownIn = async (
  window: { start: number; end: number },
  haplotype: string,
  ...departures: Departure[]
) => {
  const read = await movedCopiesReader(walks, undefined, 'chr11')
  const [h] = await read([{ haplotype, covered: [], departures }], window)
  return h!.departures.map(d => d.gap ?? false)
}

test('a window that ends between the skip and the copy has no call at either', async () => {
  const before = { start: 5_240_000, end: 5_254_000 }
  const after = { start: 5_254_000, end: 5_260_000 }
  assert.deepEqual(await unknownIn(before, 'A#1', skip), [true])
  assert.deepEqual(await unknownIn(after, 'A#1', own), [true])
  // B lacks it, whatever a window shows of B, and A keeps its other changes
  assert.deepEqual(await unknownIn(before, 'B#1', skip), [false])
  const other = change(5_255_000, 5_255_400, 0)
  assert.deepEqual(await unknownIn(after, 'A#1', own, other), [true, false])
})

test('a stretch is read once, with its length on either side, and only where a window is near it', async () => {
  reads.length = 0
  const read = await movedCopiesReader(walks, undefined, 'chr11')
  const haplotypes = [{ haplotype: 'A#1', covered: [], departures: moved }]
  await read(haplotypes, { start: 5_240_000, end: 5_260_000 })
  await read(haplotypes, { start: 5_250_000, end: 5_251_000 })
  assert.deepEqual(reads, ['chr11:5244106-5258869'])
  await read(haplotypes, { start: 5_300_000, end: 5_310_000 })
  await read([{ ...haplotypes[0]!, departures: [] }], stretch)
  assert.equal(reads.length, 1)
})

test('a reference with no list has none', () => {
  assert.deepEqual(movedCopiesOf('Nipponbare', 'chr1'), [])
  assert.deepEqual(movedCopiesOf('toString', 'chr1'), [])
})
