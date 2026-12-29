import assert from 'node:assert'
import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { setTimeout } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

import { structuralForms } from '@gmod/gfa-tabix'

import { outgrewSmallChanges, regionAnswer } from './pangenomeAnswer.ts'
import { HPRC_DATASET, HPRC_GRAPH_BROWSER } from './pangenomeDataset.ts'
import { FOLD_BELOW_BP } from './pangenomeGraphLayout.ts'
import { readWalkForms } from './pangenomeWalkForms.ts'
import { WalkFormsTooSlow } from './pangenomeWalkFormsClient.ts'
import { SMALL_CHANGES_BELOW_BP } from './pangenomeWindow.ts'
import { replyError } from './pangenomeWorkerClient.ts'

import type { ReadHooks } from './pangenomeAnswer.ts'
import type { PangenomeDataset } from './pangenomeDataset.ts'
import type { PangenomeLocus } from './pangenomeLoci.ts'
import type { StructuralFormsResult } from './pangenomeSvStates.ts'
import type { WalkFormsProgress } from './pangenomeWalkForms.ts'
import type { WalkFormsRequest } from './pangenomeWalkFormsClient.ts'
import type { Posted, Reply } from './pangenomeWorkerClient.ts'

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
    // once the paths' read has begun, after the walk file's header
    const waits = setInterval(() => {
      if (requests.some(r => r.startsWith('stalls'))) {
        stop.abort()
      }
    }, 5)
    t.after(() => {
      clearInterval(waits)
      stop.abort()
    })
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

// Under 25 kb both: no change runs past SMALL, and GROWS is read on to 52 kb
const SMALL = 'c:56,601-57,900'
const GROWS = 'c:29,001-49,000'

test('rows of changes of 1 kb or more take one read of the paths, also where a small window grows', async () => {
  // a query names files that nothing has read yet
  const readOnce = async (query: string, window: string) => {
    requests.length = 0
    const eventsUrl = `${base}/${PATHS}?${query}`
    const page = await read(`${KINDS}?${query}`, window, { eventsUrl })
    const asked = [KINDS, PATHS].map(
      name => requests.filter(r => r === name).length,
    )
    assert.deepEqual(page, await read(KINDS, window, { eventsUrl: undefined }))
    const { floorBp, panel } = page.reading
    return { asked, floorBp, region: page.region, rows: panel?.rows.length }
  }
  // of the walk file the header and its size
  const wide = await readOnce('wide', 'c:10,001-46,000')
  assert.deepEqual(wide.asked, [2, 3])
  assert.ok(wide.rows! > 1)
  const grown = await readOnce('grown', GROWS)
  // the walk file's read tells that the window grows, and of a file this small it
  // may end before the paths'
  assert.ok(grown.asked[1]! > 0)
  assert.ok(grown.rows! > 1)
  assert.equal(grown.floorBp, 1000)
  assert.ok(grown.region.end - grown.region.start >= SMALL_CHANGES_BELOW_BP)
  // one that stays small shows small changes, which only the walk file has
  const small = await readOnce('small', SMALL)
  assert.ok(small.asked[0]! > 2)
  assert.equal(small.floorBp, 50)
})

test("the page's width for small changes is gfa-tabix's", () => {
  const floorOf = (end: number) =>
    structuralForms([], { window: { start: 0, end } }).floorBp
  assert.equal(floorOf(SMALL_CHANGES_BELOW_BP - 1), 50)
  assert.equal(floorOf(SMALL_CHANGES_BELOW_BP), FOLD_BELOW_BP)
})

test('a small window outgrows its small changes only where the walk file reads on to 25 kb', () => {
  const grownTo = (widenedBp?: number) =>
    outgrewSmallChanges({
      stage: 'reading',
      ...(widenedBp === undefined ? {} : { widenedBp }),
    })
  assert.equal(grownTo(), false)
  assert.equal(grownTo(SMALL_CHANGES_BELOW_BP - 1), false)
  assert.equal(grownTo(SMALL_CHANGES_BELOW_BP), true)
})

test('the paths answer no window that stays small, whose rows show changes they lack', async () => {
  const answer = (start: number, end: number) =>
    readWalkForms({
      walksUrl: `${base}/${KINDS}`,
      eventsUrl: `${base}/${PATHS}`,
      readsPaths: true,
      movedCopiesUrl: undefined,
      region: { chrom: 'c', start, end },
    })
  assert.equal(await answer(56_600, 57_900), undefined)
  assert.ok(await answer(10_000, 46_000))
})

// Workers as a browser has them, but in this process, each noting which file it
// was asked for and whether the page dropped it
class PageWorker extends EventTarget {
  static all: PageWorker[] = []
  // the file whose read never ends or fails, or whose worker crashes
  static hangs?: string
  static fails?: string
  static crashes?: string
  // the file whose read ends after the other's
  static last?: string
  // the files whose reads have ended, whatever the page was told of it
  static ended: string[] = []
  readonly asked: string[] = []
  dropped = false
  constructor() {
    super()
    PageWorker.all.push(this)
  }
  postMessage({ id, ...request }: Posted<WalkFormsRequest>) {
    const file = request.readsPaths ? 'paths' : 'walks'
    this.asked.push(file)
    if (file === PageWorker.crashes) {
      setImmediate(() => {
        this.dispatchEvent(new Event('error'))
      })
    } else {
      void readWalkForms(request, undefined, progress => {
        this.reply({ id, progress })
      }).then(async result => {
        while (
          file === PageWorker.last &&
          !PageWorker.ended.some(f => f !== file)
        ) {
          await setTimeout(5)
        }
        PageWorker.ended.push(file)
        if (file === PageWorker.fails) {
          this.reply({ id, error: replyError(new WalkFormsTooSlow(120_000)) })
        } else if (file !== PageWorker.hangs) {
          this.reply({ id, result })
        }
      })
    }
  }
  reply(data: Reply<StructuralFormsResult | undefined, WalkFormsProgress>) {
    if (!this.dropped) {
      this.dispatchEvent(new MessageEvent('message', { data }))
    }
  }
  terminate() {
    this.dropped = true
  }
}

// What a browser's page of a window is, the files it asked for and which of the
// reads it dropped
async function inBrowser(
  window: string,
  {
    hangs,
    fails,
    crashes,
    last,
    loci = [],
    hooks,
    signal,
  }: {
    hangs?: string
    fails?: string
    crashes?: string
    last?: string
    loci?: PangenomeLocus[]
    hooks?: ReadHooks
    signal?: AbortSignal
  } = {},
) {
  PageWorker.hangs = hangs
  PageWorker.fails = fails
  PageWorker.ended = []
  PageWorker.crashes = crashes
  PageWorker.last = last
  PageWorker.all = PageWorker.all.filter(w => !w.dropped)
  for (const w of PageWorker.all) {
    w.asked.length = 0
  }
  Reflect.set(globalThis, 'Worker', PageWorker)
  try {
    const page = await read(KINDS, window, { loci }, hooks, signal)
    return { page, ...workersAsked() }
  } finally {
    Reflect.deleteProperty(globalThis, 'Worker')
  }
}

const workersAsked = () => {
  const of = (workers: PageWorker[]) =>
    workers.flatMap(w => w.asked).toSorted((a, b) => a.localeCompare(b))
  return {
    asked: of(PageWorker.all),
    dropped: of(PageWorker.all.filter(w => w.dropped)),
  }
}

const [anyLocus] = HPRC_DATASET.loci
const HELD = { chrom: 'c', start: 0, end: 60_000 }
// withholds its rows, so the page has the walk file's strip
const WITHHELD = {
  window: 'c:1-60,000',
  loci: [{ ...anyLocus!, ...HELD, misread: [], pathsChecked: HELD }],
}

test('a browser with rows of the paths reads no walk in a wide window, and drops that read in a small one that grows', async () => {
  const wide = await inBrowser(WINDOW)
  assert.deepEqual(wide.page, await read(KINDS, WINDOW))
  assert.deepEqual(wide.asked, ['paths'])
  const grown = await inBrowser(GROWS, { hangs: 'walks' })
  assert.deepEqual(grown.page, await read(KINDS, GROWS))
  assert.deepEqual(grown.asked, ['paths', 'walks'])
  assert.deepEqual(grown.dropped, ['walks'])
})

test('a browser without rows of the paths has the walk file read once', async () => {
  const { window, loci } = WITHHELD
  const strip = await inBrowser(window, { loci })
  assert.deepEqual(strip.page, await read(KINDS, window, { loci }))
  assert.deepEqual(strip.asked, ['paths', 'walks'])
  assert.deepEqual(strip.dropped, [])
  const small = await inBrowser(SMALL)
  assert.deepEqual(small.page, await read(KINDS, SMALL))
  assert.deepEqual(small.asked, ['walks'])
})

test('a browser has the page of the walk file where the worker of the paths crashes', async () => {
  for (const window of [WINDOW, GROWS]) {
    const { page } = await inBrowser(window, { crashes: 'paths' })
    assert.deepEqual(page, await read(KINDS, window, { eventsUrl: undefined }))
  }
})

test('a browser has the page of the walk file where the read of the paths fails beside it, and begins no second read after a wide one', async () => {
  const grown = await inBrowser(GROWS, { fails: 'paths' })
  assert.deepEqual(
    grown.page,
    await read(KINDS, GROWS, { eventsUrl: undefined }),
  )
  const wide = await inBrowser(WINDOW, { fails: 'paths' })
  assert.deepEqual(wide.asked, ['paths'])
  assert.equal(wide.page.formsError?.name, 'WalkFormsTooSlow')
})

// well under the two minutes that a read may take
const AT_ONCE = { timeout: 30_000 }

test(
  'a browser has the page of the walk file where the paths have not answered by the time it has one',
  AT_ONCE,
  async () => {
    const { page, dropped } = await inBrowser(GROWS, { hangs: 'paths' })
    assert.deepEqual(page, await read(KINDS, GROWS, { eventsUrl: undefined }))
    assert.deepEqual(dropped, ['paths'])
  },
)

test('a small window that grows to where no rows are listed has the strip of the one read of the walk file', async () => {
  const { loci } = WITHHELD
  const window = 'c:37,501-57,501'
  const { page, asked } = await inBrowser(window, { loci, last: 'walks' })
  assert.ok(page.region.end - page.region.start >= SMALL_CHANGES_BELOW_BP)
  assert.ok(page.reading.strip?.at.some(s => s.counts.small))
  assert.deepEqual(
    page,
    await read(KINDS, window, { loci, eventsUrl: undefined }),
  )
  assert.deepEqual(asked, ['paths', 'walks'])
})

test('a question that is dropped ends the read that it waits for, and one read at a time tells its progress', async t => {
  const { window, loci } = WITHHELD
  // how many reads tell it: a wide window's, one after the other, and of two
  // beside each other the walk file's alone
  for (const [reads, asked] of [
    [2, { window, loci, hangs: 'walks' }],
    [1, { window: SMALL, hangs: 'walks' }],
    [1, { window: GROWS, hangs: 'paths', fails: 'walks' }],
    [1, { window: WINDOW, hangs: 'paths' }],
  ] as const) {
    const stop = new AbortController()
    const stages: string[] = []
    const told = () => stages.filter(stage => stage === 'placing').length
    const { window: at, ...more } = { loci: [], ...asked }
    const ended = 'fails' in asked ? [asked.hangs, asked.fails] : [asked.hangs]
    const begun = performance.now()
    let ticks = 0
    const waits = setInterval(() => {
      if (ended.every(f => PageWorker.ended.includes(f)) && told() >= reads) {
        ticks++
      }
      // the page's genes, which it reads beside these, have come by then: one
      // still on its way ends a dropped question by itself
      if (ticks > 15 || performance.now() - begun > 10_000) {
        stop.abort()
      }
    }, 20)
    t.after(() => {
      clearInterval(waits)
    })
    await assert.rejects(
      inBrowser(at, {
        ...more,
        signal: stop.signal,
        hooks: {
          onProgress: ({ stage }) => {
            stages.push(stage)
          },
        },
      }),
      { name: 'AbortError' },
    )
    assert.equal(told(), reads, at)
    assert.ok(workersAsked().dropped.includes(asked.hangs), at)
  }
})
