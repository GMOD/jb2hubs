import assert from 'node:assert'
import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { regionAnswer } from './pangenomeAnswer.ts'
import { HPRC_DATASET, HPRC_GRAPH_BROWSER } from './pangenomeDataset.ts'
import { readWalkForms } from './pangenomeWalkForms.ts'

import type { ReadHooks } from './pangenomeAnswer.ts'
import type { PangenomeDataset } from './pangenomeDataset.ts'
import type { PangenomeLocus } from './pangenomeLoci.ts'
import type { WalkFormsRequest } from './pangenomeWalkFormsClient.ts'
import type { Posted } from './pangenomeWorkerClient.ts'

// Whole answers off small walk files, served by range as the bucket serves its
const requests: string[] = []
const server = createServer((req, res) => {
  const { pathname } = new URL(req.url!, 'http://localhost')
  requests.push(pathname.slice(1))
  const file = fileURLToPath(new URL(`fixtures${pathname}`, import.meta.url))
  if (pathname.startsWith('/stalls')) {
    return
  }
  const bytes = existsSync(file) ? readFileSync(file) : undefined
  const [, from, to] = /bytes=(\d+)-(\d+)/.exec(req.headers.range ?? '') ?? []
  if (!bytes) {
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

const read = async (
  walks: string,
  window: string,
  more: Partial<
    Pick<
      PangenomeDataset,
      'loci' | 'knownAlleles' | 'cutInCells' | 'eventsUrl' | 'movedCopiesUrl'
    >
  > = {},
  hooks: ReadHooks = {},
  signal?: AbortSignal,
) => {
  const chrom = window.split(':')[0]!
  const { reading, launches, region, formsError } = await regionAnswer(
    {
      ...HPRC_DATASET,
      walksUrl: `${base}/${walks}`,
      eventsUrl: `${base}/${walks}.paths.events.gz`,
      movedCopiesUrl: undefined,
      svStatesUrl: undefined,
      svStatesCalls: undefined,
      loci: [],
      knownAlleles: [],
      reference: { ...HPRC_DATASET.reference, geneGffUrl: `${base}/no.gz` },
      graphBrowser: {
        ...HPRC_GRAPH_BROWSER,
        chromosomes: [{ name: chrom, length: 250_000_000 }],
      },
      ...more,
    },
    [],
    window,
    signal,
    hooks,
  )
  return { reading: reading!, launches, region, formsError }
}

test('a page has a strip where it has no rows, and none beside them', async () => {
  const rows = await read('moved.R.walks.gz', 'c:1,001-11,500')
  assert.equal(rows.reading.panel?.rows.length, 4)
  assert.equal(rows.reading.strip, undefined)
  const none = await read('moved.R.walks.gz', 'c:6,001-8,000')
  assert.equal(none.reading.panel, undefined)
  assert.equal(none.reading.strip?.haplotypes, 5)
  assert.equal(none.reading.branches, false)
})

// Nothing is known of a window that was not read, so nothing is drawn of it
test('a page whose read was stopped, or failed, has no strip', async () => {
  const stopped = await read(
    'moved.R.walks.gz',
    'c:6,001-8,000',
    {},
    { stopped: true },
  )
  assert.equal(stopped.formsError?.name, 'WalkFormsStopped')
  assert.equal(stopped.reading, undefined)
  const failed = await read('none.R.walks.gz', 'c:6,001-8,000')
  assert.ok(failed.formsError)
  assert.equal(failed.reading, undefined)
})

test('a page has no strip where no haplotype is aligned, and says that it lists no changes', async () => {
  const { reading } = await read('moved.R.walks.gz', 'c:50,001-60,000')
  assert.deepEqual(reading.aligned, [])
  assert.equal(reading.strip, undefined)
  assert.equal(reading.tooManyUnplaced, true)
})

// B cells cut the immunoglobulin loci, and rows are of what several share
test('a page over DNA that the sequenced cells had cut has rows but no strip, and says so', async () => {
  const cutInCells = [{ chrom: 'c', start: 7999, end: 9000 }]
  const at = (window: string) =>
    read('moved.R.walks.gz', window, { cutInCells })
  const none = await at('c:6,001-8,000')
  assert.equal(none.reading.strip, undefined)
  assert.equal(none.reading.tooManyUnplaced, true)
  assert.equal((await at('c:6,001-7,999')).reading.strip?.haplotypes, 5)
  const elsewhere = [{ ...cutInCells[0]!, chrom: 'd' }]
  const other = await read('moved.R.walks.gz', 'c:6,001-8,000', {
    cutInCells: elsewhere,
  })
  assert.equal(other.reading.strip?.haplotypes, 5)
  const rows = await at('c:1,001-11,500')
  assert.equal(rows.reading.panel?.rows.length, 4)
  assert.equal(rows.reading.tooManyUnplaced, false)
})

// One of three skips 11 kb there and one is unknown, so its rows are withheld. A
// strip would say that the one lacks it, as NTAN1's did of 110 that have the gene
test('a page whose rows are withheld has a strip only where the paths were held to the assemblies', async () => {
  const at = async (more: Partial<PangenomeLocus>) => {
    const [locus] = HPRC_DATASET.loci
    const { reading } = await read(
      'unknown.GRCh38.walks.gz',
      'chr2:88,795,001-88,830,000',
      {
        loci: [
          {
            ...locus!,
            chrom: 'chr2',
            start: 88_800_000,
            end: 88_820_000,
            misread: [],
            ...more,
          },
        ],
      },
    )
    assert.equal(reading.tooManyUnplaced, true)
    return reading.strip?.at
  }
  const [start, end] = [88_795_000, 88_830_000]
  const strip = [
    {
      start: 88_807_032,
      end: 88_817_606,
      counts: { skips: 1, unknown: 1 },
    },
  ]
  assert.equal(await at({}), undefined)
  assert.deepEqual(await at({ pathsChecked: { start, end } }), strip)
  assert.deepEqual(await at({ wrongGraph: true }), strip)
  // the window reaches past what was checked, on either side or on another
  // chromosome
  for (const less of [
    { pathsChecked: { start: start + 1, end } },
    { pathsChecked: { start, end: end - 1 } },
    { pathsChecked: { start, end }, chrom: 'chr3' },
  ]) {
    assert.equal(await at(less), undefined)
  }
})

// A stretch of E. coli K12 that four strains have. Two of them, IAI39 and Sakai,
// differ at 1,004,857
const ECOLI = ['ecoli_pggb.K12.walks.gz', 'chr:1,004,671-1,004,961'] as const

test("a page's strip names its dataset's alleles and leaves out whom the graph misreads there", async () => {
  const at = { chrom: 'chr', start: 1_004_856, end: 1_004_857 }
  const allele = {
    ...at,
    id: 'a',
    name: 'A (rs1)',
    about: '',
    inPanel: '',
    drawn: [],
    small: { label: 'A', dbSnp: 'rs1', ref: 'C', alt: 'T' },
    citations: [],
  }
  const knownAlleles = [allele, { ...allele, id: 'other', chrom: 'plasmid' }]
  const plain = (await read(...ECOLI, { knownAlleles })).reading.strip!
  assert.equal(plain.haplotypes, 4)
  assert.deepEqual(plain.named, [
    { id: 'a', start: at.start, end: at.end, haplotypes: 2 },
  ])
  const [locus] = HPRC_DATASET.loci
  const loci = [
    {
      ...locus!,
      chrom: 'chr',
      start: 1_004_000,
      end: 1_005_000,
      misread: ['IAI39#1'],
    },
  ]
  const without = (await read(...ECOLI, { knownAlleles, loci })).reading.strip!
  assert.equal(without.haplotypes, 3)
  assert.equal(without.named[0]?.haplotypes, 1)
})

// GSTM1's is the only one: its rows are withheld, and it opens no JBrowse
test('a locus where only the graph is wrong is read, and has no launch', async () => {
  const [locus] = HPRC_DATASET.loci
  const at = (wrongGraph: boolean) =>
    read('moved.R.walks.gz', 'c:1,001-11,500', {
      loci: [
        {
          ...locus!,
          chrom: 'c',
          start: 0,
          end: 12_000,
          misread: [],
          wrongGraph,
        },
      ],
    })
  const wrong = await at(true)
  assert.ok(wrong.reading)
  assert.deepEqual(wrong.launches, [])
  assert.ok((await at(false)).launches.length > 0)
})

test('the page reads a window over 150 kb, and none over 500', async () => {
  // and on past its edge where a change crosses that, 3 kb from 2,001
  const wide = await read('moved.R.walks.gz', 'c:3,001-200,000')
  assert.ok(wide.reading)
  assert.ok(wide.region.start <= 2000, `${wide.region.start}`)
  assert.equal(
    (await read('moved.R.walks.gz', 'c:1-500,001')).reading,
    undefined,
  )
})

// kinds.R.gfa: 60 kb with a haplotype for each kind of change
const KINDS = 'kinds.R.walks.gz'
const PATHS = `${KINDS}.paths.events.gz`

const WINDOW = 'c:10,001-36,000'

test("the haplotypes' paths give the rows that the walk file gives, and so does the walk file where they can't be read", async t => {
  const walks = await read(KINDS, WINDOW, { eventsUrl: undefined })
  assert.equal(walks.reading.panel?.rows.length, 10)
  assert.equal(walks.reading.tooManyUnplaced, false)
  assert.deepEqual(await read(KINDS, WINDOW), walks)
  const warned = t.mock.method(console, 'warn', () => {})
  const timeout = AbortSignal.timeout.bind(AbortSignal)
  t.mock.method(AbortSignal, 'timeout', () => timeout(50))
  // one that is not there, one that never answers and another walk file's
  for (const paths of [
    'none.events.gz',
    'stalls.events.gz',
    'moved.R.walks.gz.paths.events.gz',
  ]) {
    const without = await read(KINDS, WINDOW, {
      eventsUrl: `${base}/${paths}`,
    })
    assert.deepEqual(without, walks, paths)
  }
  assert.equal(warned.mock.callCount(), 3)
})

test('a page whose rows are withheld has the strip of the walk file, small changes too', async () => {
  const [locus] = HPRC_DATASET.loci
  const span = { chrom: 'c', start: 0, end: 60_000 }
  const loci = [{ ...locus!, ...span, misread: [], pathsChecked: span }]
  const from = (more: Partial<PangenomeDataset>) =>
    read(KINDS, 'c:1-60,000', { loci, ...more })
  const page = await from({})
  assert.equal(page.reading.tooManyUnplaced, true)
  assert.ok(page.reading.strip?.at.some(s => s.counts.small))
  assert.deepEqual(page, await from({ eventsUrl: undefined }))
})

test('a read of the paths that the reader stops, or that has no list of moved copies, is not begun again on the walk file', async t => {
  const warned = t.mock.method(console, 'warn', () => {})
  const walksRead = async (reading: () => Promise<unknown>) => {
    requests.length = 0
    await reading()
    return requests.filter(r => r === KINDS).length
  }
  const stop = new AbortController()
  const stopped = await walksRead(async () => {
    const reading = read(
      `${KINDS}?stop`,
      WINDOW,
      { eventsUrl: `${base}/stalls.events.gz?stop` },
      {},
      stop.signal,
    )
    setTimeout(() => {
      stop.abort()
    }, 50)
    await assert.rejects(reading, { name: 'AbortError' })
  })
  const unlisted = await walksRead(async () => {
    const { formsError } = await read(`${KINDS}?unlisted`, WINDOW, {
      eventsUrl: `${base}/${PATHS}?unlisted`,
      movedCopiesUrl: `${base}/none.bed.gz`,
    })
    assert.equal(formsError?.name, 'MovedCopiesUnread')
  })
  // the header, and the size of the file
  assert.ok(stopped <= 2, `${stopped}`)
  assert.ok(unlisted <= 2, `${unlisted}`)
  assert.equal(warned.mock.callCount(), 0)
})

test('rows of changes of 1 kb or more take one read of the paths and no walk, and rows of smaller ones no paths', async () => {
  // a query names files that nothing has read yet
  const readOnce = async (query: string, window: string) => {
    requests.length = 0
    const eventsUrl = `${base}/${PATHS}?${query}`
    const { reading } = await read(`${KINDS}?${query}`, window, { eventsUrl })
    assert.ok(reading.panel!.rows.length > 1)
    return [KINDS, PATHS].map(name => requests.filter(r => r === name).length)
  }
  const [header, paths] = await readOnce('wide', 'c:10,001-46,000')
  // the header, and the size of the file
  assert.deepEqual([header, paths], [2, 3])
  const [tiles, none] = await readOnce('narrow', 'c:28,001-34,000')
  assert.ok(tiles! > 2)
  assert.equal(none, 0)
})

// Workers as a browser has them, but in this process, each noting which file it
// was asked for and whether the page dropped it
class PageWorker extends EventTarget {
  static all: PageWorker[] = []
  // a read held here is one that is still going on
  static holdWalks = false
  readonly asked: string[] = []
  dropped = false
  constructor() {
    super()
    PageWorker.all.push(this)
  }
  postMessage({ id, ...request }: Posted<WalkFormsRequest>) {
    this.asked.push(request.readsPaths ? 'paths' : 'walks')
    if (request.readsPaths || !PageWorker.holdWalks) {
      void readWalkForms(request).then(result => {
        if (!this.dropped) {
          this.dispatchEvent(
            new MessageEvent('message', { data: { id, result } }),
          )
        }
      })
    }
  }
  terminate() {
    this.dropped = true
  }
}

test('a browser reads the paths and the walk file at once, and drops the walk file where the paths have rows', async t => {
  const [locus] = HPRC_DATASET.loci
  const span = { chrom: 'c', start: 0, end: 60_000 }
  const loci = [{ ...locus!, ...span, misread: [], pathsChecked: span }]
  const windows = ['c:1-60,000', 'c:28,001-34,000', WINDOW]
  const inNode = await Promise.all(windows.map(w => read(KINDS, w, { loci })))
  Reflect.set(globalThis, 'Worker', PageWorker)
  t.after(() => Reflect.deleteProperty(globalThis, 'Worker'))
  // no rows, and rows of changes too small for the paths: the walk file is read
  // once for each, and its worker is kept
  assert.deepEqual(await read(KINDS, windows[0]!, { loci }), inNode[0])
  assert.deepEqual(await read(KINDS, windows[1]!, { loci }), inNode[1])
  const [walks, paths] = PageWorker.all
  assert.equal(PageWorker.all.length, 2)
  assert.deepEqual(walks!.asked, ['walks', 'walks'])
  assert.deepEqual(paths!.asked, ['paths', 'paths'])
  assert.equal(walks!.dropped, false)
  // rows: the page doesn't wait for the walk file
  PageWorker.holdWalks = true
  assert.deepEqual(await read(KINDS, windows[2]!, { loci }), inNode[2])
  assert.equal(walks!.dropped, true)
  assert.equal(paths!.dropped, false)
})
