#!/usr/bin/env node
/* global window, document -- page.evaluate() bodies run in the browser, not here */
//
// checkPangenomeLaunches.mjs
//
// Boots the /pangenomes launch URLs in a real hosted JBrowse build and
// reads back what the session ACTUALLY built — which display each track got,
// which views exist, whether the app error-paged.
//
// Why this is not covered by the unit tests: `pangenomeLinks.test.ts` asserts
// the spec we EMIT, and every one of those assertions passed while two launches
// were broken in the browser. A session spec is a request, and a host is free to
// ignore or reject parts of it:
//
//   - `latest` (v4.3.0) has no multi-sample variant display, so a callset's
//     genotype matrix opens only on `main` (website/src/config/jbrowse.ts),
//     which a URL-shape test cannot see.
//   - The graph plugin boots on `main` and error-pages on `latest`
//     (`TypeError: (0,N.createSvgIcon) is not a function`). Its `latest/`
//     bundle is published from another repo, so a launch can break with nothing
//     pushed here — the same reason check-plugin-urls and the config canary
//     exist.
//
// Not in lint.yml or run.sh's gate_configs: it needs a browser, and its
// subject is a plugin published elsewhere plus an unreleased host, so a
// failure here should not block an unrelated deploy. A staging deploy runs it
// for every dataset when the pangenome inputs change, and production
// waits on its pass (scripts/pangenomeGate.sh); a deploy that changes no
// pangenome input does not run it. Run it by hand when bumping the graph
// plugin, and with `--host latest` before pointing `JBROWSE_BASE`
// (config/jbrowse.ts) at a release, since every launch below targets `main`
// until then.
//
// Usage:
//   node scripts/checkPangenomeLaunches.mjs                 # main, what the site launches
//   node scripts/checkPangenomeLaunches.mjs --host latest   # the newest release
//   node scripts/checkPangenomeLaunches.mjs --dataset hprc --loci mhc-hla,lpa
//   node scripts/checkPangenomeLaunches.mjs --local   # working-tree configs
//   node scripts/checkPangenomeLaunches.mjs --site http://localhost:4321
//       # the lanes page (/pangenome-lanes/) of a dev server, not production's
//   node scripts/checkPangenomeLaunches.mjs --loci amy1 \
//       --site http://localhost:8701 --bucket http://localhost:8701/pangenome
//       # AMY1's own lanes against a local stand-in for the bucket (below)
//   node scripts/checkPangenomeLaunches.mjs --loci amy1-multiway
//       # only AMY1's "Open in JBrowse" link, as the config canary runs it
//
// Some genes that no example names are opened too, as a reader types them (GENES):
// one of 213 kb with rows and lanes, one of 493 kb, the widest that a page reads
// but for a few, and GSTM1, whose page has lanes and no launch.
//
// AMY1's page (`--site`'s /pangenomes/hprc/) opens its lanes fold on load,
// with no click, and draws the frame at the height of the lanes it holds.
// AMY1's own lanes (`--loci amy1`, and every run without --loci) are held to
// the committed data, read by `pangenomeAmy1Expected.ts`, not to anything
// served: the rows in rows.tsv's order, the reference's span and each row's,
// each row's gene track holding exactly its committed copies, the ribbons
// between each pair of adjacent rows exactly the snapshot's, no notice and no
// error on the track; and the served PAF and BEDs (with their .tbi) equal to
// what the committed build writes: each BED decompressed and compared with
// the committed copies, its .tbi queried with @gmod/tabix for every line, per
// contig and over each line's span (bgzip's bytes differ by htslib version, so
// they are not compared), and the PAF's lines, as
// the snapshot keeps them (its first nine fields and rk tag), equal to the
// snapshot's in order, and its sha256 equal to the one the ribbon build
// commits beside the snapshot (`pangenome-config/amy1/amy1-ribbons.paf.sha256`;
// the snapshot keeps no CIGAR, the hash every byte), on every run, hosted
// included. By default every url is the
// hosted one (production's lanes page, https://jbrowse.org/pangenome);
// `--bucket` reads the config and files from another root, rewriting the
// page's config url to it, as a local server standing in for the bucket
// needs.
//
// AMY1's "Open in JBrowse" link (`--loci amy1-multiway`, and every run without
// --loci), which opens its multiway plot, is read off AMY1's page on `--site`, as
// a reader would follow it, not rebuilt here, and opened as it is. Its rows carry
// `rows.spans`, so the reference lane's header reads the 250 kb the page frames
// (Kbp as the display prints it), every row is drawn at the reference's scale, its
// width in px its span over the reference's bp per px, and each row is labelled by
// its haplotype alone: no change label. A site whose AMY1 page has no lanes fold,
// or offers no link, fails.
//
import fs from 'node:fs'
import { parseArgs } from 'node:util'
import { gunzipSync } from 'node:zlib'

import { launch } from 'puppeteer-core'

import { watchDroppedSpellings } from './droppedSpellings.mjs'
import { findChrome } from './findChrome.mjs'

const { values } = parseArgs({
  options: {
    host: { type: 'string', default: 'main' },
    dataset: { type: 'string' },
    loci: { type: 'string' },
    timeout: { type: 'string', default: '120000' },
    local: { type: 'boolean', default: false },
    site: { type: 'string', default: 'https://genomes.jbrowse.org' },
    bucket: { type: 'string', default: 'https://jbrowse.org/pangenome' },
  },
})
const HOSTED_BUCKET = 'https://jbrowse.org/pangenome'

const HOST = `https://jbrowse.org/code/jb2/${values.host}`
const TIMEOUT = Number(values.timeout)

// The site's own builders, so this checks the real thing rather than a copy.
const { HPRC_DATASET, HPRC_GRAPH_BROWSER, PANGENOME_DATASETS } =
  await import('../website/src/pangenome/pangenomeDataset.ts')
const {
  lanesFold,
  lanesFrameUrl,
  lanesLaunch,
  locusLanesOf,
  regionAnswer,
  syntenyLanes,
} = await import('../website/src/pangenome/pangenomeAnswer.ts')
const { pangenomeExamples, unlistedExamples } =
  await import('../website/src/pangenome/pangenomeExamples.ts')
const { lanesAlone, locusLanesRows } =
  await import('../website/src/pangenome/pangenomeLocusLanes.ts')
const { drawsCallset, graphRegionUrl } =
  await import('../website/src/pangenome/pangenomeLinks.ts')
const { isWide } = await import('../website/src/pangenome/pangenomeWindow.ts')
const { annotatedHaplotypes } =
  await import('../website/src/pangenome/pangenomePanels.ts')

// The haplotypes the working-tree config gives gene models. Against the served
// config (no --local) a lane in this set that draws bare is a config that has
// not been published yet, which is worth failing on.
const hprcConfig = JSON.parse(
  fs.readFileSync(
    new URL('../website/pangenome-config/hprc-grch38.json', import.meta.url),
    'utf8',
  ),
)
const annotated = annotatedHaplotypes(
  hprcConfig,
  HPRC_GRAPH_BROWSER.haplotypeLanesTrackId,
)
// A row joined to the reference is named by its contig, `{HG01123#2}CM089095.1`
const hasGenes = lane => annotated.has(/^\{(.+?)\}/.exec(lane)?.[1] ?? lane)

// The other callsets under the matrix, as the display their track type opens.
const displayOf = trackId =>
  hprcConfig.tracks.find(t => t.trackId === trackId)?.type === 'VariantTrack'
    ? 'LinearVariantDisplay'
    : 'LinearBasicDisplay'

const retarget = url =>
  url.replace(/\/code\/jb2\/[^/]+/, `/code/jb2/${values.host}`)

// What each page answers when a reader clicks each example.
const wanted = values.loci?.split(',')
const datasets = PANGENOME_DATASETS.filter(
  d => !values.dataset || values.dataset.split(',').includes(d.id),
)
if (datasets.length === 0) {
  throw new Error(`--dataset ${values.dataset} names no dataset`)
}
// Each gene with what its page opens, said here so that a page which lost one is
// not passed on the rest
const GENES = {
  hprc: {
    EGFR: ['graph', 'lanes', 'lanes page'],
    ESR1: ['graph'],
    GSTM1: ['lanes page'],
  },
}
// A locus off the list whose own lanes stand for it (FCGR) is asked for by its
// name, since its window alone has no launch, and so is a gene of GENES
const namedLoci = dataset => [
  ...unlistedExamples(dataset).filter(e =>
    lanesAlone(dataset.loci.find(l => l.id === e.id)?.lanes),
  ),
  ...Object.entries(GENES[dataset.id] ?? {}).map(([gene, opens]) => ({
    id: gene,
    names: [gene],
    opens,
  })),
]
// a misspelt locus would otherwise drop out and pass on whatever is left
const lociIds = new Set(
  datasets.flatMap(d => [
    ...[...pangenomeExamples(d), ...namedLoci(d)].map(e => e.id),
    ...(d === HPRC_DATASET ? ['amy1', 'amy1-multiway'] : []),
  ]),
)
const unknownLoci = (wanted ?? []).filter(id => !lociIds.has(id))
if (unknownLoci.length > 0) {
  throw new Error(`--loci names no locus: ${unknownLoci.join(', ')}`)
}
const launches = []
for (const dataset of datasets) {
  const graph = dataset.graphBrowser
  const graphDisplay = {
    trackId: graph.segmentsTrackId,
    type: 'LinearGraphDisplay',
  }
  const examples = pangenomeExamples(dataset)
  const named = namedLoci(dataset)
  for (const example of [...examples, ...named].filter(
    e => !wanted || wanted.includes(e.id),
  )) {
    const answer = await regionAnswer(
      dataset,
      examples,
      named.includes(example)
        ? (example.names[0] ?? example.label)
        : example.region,
    )
    const wide = isWide(answer.region)
    const before = launches.length
    // A single-row display means the declaration was ignored, silently.
    const matrix = drawsCallset(dataset, answer.region)
      ? [
          {
            trackId: dataset.graphVcf.trackId,
            type: 'LinearVariantDisplay',
          },
        ]
      : []
    for (const { kind, url } of answer.launches) {
      const name = `${dataset.id}/${example.id}: ${kind}`
      if (kind === 'bubbles') {
        launches.push({
          name,
          url: retarget(url),
          expectDisplays: [
            {
              trackId: wide ? graph.tierTrackId : graph.segmentsTrackId,
              type: 'LinearBasicDisplay',
            },
          ],
        })
      } else {
        // The graph picks its tier by zoom, and only a curated window is known
        // to sit under every graph's handover.
        launches.push({
          name,
          url: retarget(url),
          expectDisplays: [
            graphDisplay,
            ...matrix,
            ...(wide ? [] : (dataset.svTrackIds ?? [])).map(trackId => ({
              trackId,
              type: displayOf(trackId),
            })),
          ],
          expectTier: wide || dataset !== HPRC_DATASET ? 'any' : 'fine',
        })
      }
    }
    // The header link and the fold's lanes page, which take the same lanes:
    // one haplotype per row, or the rows of the locus's own lanes.
    const own = locusLanesOf(dataset, answer)
    const expectLanes = own
      ? Object.keys(
          locusLanesRows(own, dataset.reference.assembly).spans,
        ).slice(1)
      : syntenyLanes(dataset, answer).map(l => l.haplotype)
    const lanesDisplays = [
      {
        trackId: own?.trackId ?? graph.haplotypeLanesTrackId,
        type: 'MultiWaySyntenyDisplay',
      },
    ]
    // a page whose rows are withheld links to none but a locus's own
    const headerLink =
      answer.reading?.tooManyUnplaced && !own
        ? undefined
        : lanesLaunch(dataset, answer)
    if (headerLink) {
      launches.push({
        name: `${dataset.id}/${example.id}: lanes`,
        url: retarget(headerLink),
        expectDisplays: lanesDisplays,
        expectLanes,
      })
    }
    const lanesPage = dataset.walksUrl && lanesFrameUrl(dataset, answer)
    if (lanesPage) {
      launches.push({
        name: `${dataset.id}/${example.id}: lanes page`,
        url: new URL(lanesPage, values.site).href,
        expectDisplays: lanesDisplays,
        expectLanes,
      })
    }
    const opens = launches.slice(before).map(l => l.name.split(': ')[1])
    if (example.opens && opens.join() !== example.opens.join()) {
      throw new Error(
        `${dataset.id}/${example.id} opens ${opens.join(', ') || 'nothing'}, where GENES says ${example.opens.join(', ')}`,
      )
    }
  }

  // One whole-chromosome launch, the shortest the page draws no map of, as the
  // cheapest proof that the graph track draws the haplotypes' paths at that
  // zoom, from the events file its config names. It reports those as its fine
  // tier, and the coarse one where it could not read them. --loci does not
  // apply.
  const shortest = graph.chromosomes
    .filter(c => isWide({ start: 0, end: c.length }))
    .toSorted((a, b) => a.length - b.length)[0]
  if (shortest && !wanted) {
    launches.push({
      name: `${dataset.id}/${shortest.name}: whole-chromosome graph`,
      url: retarget(
        graphRegionUrl(dataset, {
          chrom: shortest.name,
          start: 0,
          end: shortest.length,
        }),
      ),
      expectDisplays: [graphDisplay],
      expectTier: 'fine',
    })
  }
}

// --local answers the graph config's own url with the working-tree file, the way
// `checkConfigCompat.mjs --local` does, so a config change is browser-tested
// before it is public. Without it these launches read the SERVED config and a
// changed trackId or data url in the tree is invisible to them -- which is the
// state the v2.0 -> v2.1 bump was in: every launch booted, against the old
// config. Only the config document is substituted; the data is the real data.
const localConfigs = new Map()
if (values.local) {
  const dir = new URL('../website/pangenome-config/', import.meta.url)
  // `<basename>.json` publishes to `/pangenome/<basename>/config.json` -- the
  // rule in upload.sh's own loop. The dotfiles beside them are the upload
  // stamps, which are byte-exact copies of what the bucket already serves and
  // therefore exactly what --local must not substitute.
  const configs = fs
    .readdirSync(dir)
    .filter(f => f.endsWith('.json') && !f.startsWith('.'))
  for (const name of configs) {
    const base = name.replace(/\.json$/, '')
    localConfigs.set(
      `https://jbrowse.org/pangenome/${base}/config.json`,
      fs.readFileSync(new URL(name, dir), 'utf8'),
    )
    // And the config's SIDECARS, from `<basename>/` beside it. Without these
    // --local is a trap rather than a gate: a config naming a chrom.sizes that
    // is not published yet builds its display perfectly and reads `ok`, while
    // every assembly it declares fails `loadPre()` on a 404 and its lanes draw
    // nothing.
    const sidecars = new URL(`${base}/`, dir)
    if (fs.existsSync(sidecars)) {
      for (const f of fs
        .readdirSync(sidecars)
        .filter(entry => !entry.startsWith('.'))) {
        localConfigs.set(
          `https://jbrowse.org/pangenome/${base}/${f}`,
          fs.readFileSync(new URL(f, sidecars), 'utf8'),
        )
      }
    }
  }
  if (localConfigs.size === 0) {
    throw new Error('--local found no configs in website/pangenome-config/')
  }
  console.log(
    `--local: serving ${localConfigs.size} working-tree file(s) to the app`,
  )
}

const browser = await launch({
  executablePath: findChrome(),
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
})

// Pauses only the urls --local substitutes, on the page's own CDP session.
// puppeteer's setRequestInterception, which this used to be, pauses every
// request the RPC worker makes too and never releases them, so under --local
// no track data loaded at all; a check that reads only display types could
// not tell.
async function serveLocalConfigs(page) {
  const cdp = await page.createCDPSession()
  cdp.on('Fetch.requestPaused', ({ requestId, request }) => {
    const body = localConfigs.get(request.url)
    void (
      body === undefined
        ? cdp.send('Fetch.continueRequest', { requestId })
        : cdp.send('Fetch.fulfillRequest', {
            requestId,
            responseCode: 200,
            responseHeaders: [
              { name: 'content-type', value: 'application/json' },
              { name: 'access-control-allow-origin', value: '*' },
            ],
            body: Buffer.from(body).toString('base64'),
          })
    ).catch(() => {})
  })
  await cdp.send('Fetch.enable', {
    patterns: [...localConfigs.keys()].map(urlPattern => ({ urlPattern })),
  })
}

// The lanes are read from a remote database after the view builds, which takes
// longer than the fixed settle below, so this polls until they land or fail --
// and, for a lane whose haplotype has a gene track, until its genes are fetched
// too, since a lane that aligns and reads "no annotation" is the silent half.
// A lane the graph places nowhere in the window has no genes to fetch either,
// and is reported as the data it is rather than as an unfetched gene track.
async function readLanes(page, expected, mayDrawEmpty) {
  const deadline = Date.now() + TIMEOUT
  const withGenes = expected.filter(hasGenes)
  let lanes
  while (Date.now() < deadline) {
    lanes = await page.evaluate(
      (want, wantGenes) => {
        const display = window.JBrowseRootModel?.session?.views
          ?.flatMap(v => v.tracks ?? [])
          .map(t => t.displays?.[0])
          .find(d => d?.type === 'MultiWaySyntenyDisplay')
        if (!display) {
          return undefined
        }
        const rows = new Map(
          display.rowAssemblies.map(r => [display.laneKey(r), r]),
        )
        const rowOf = h => rows.get(display.laneKey(h))
        const records = new Set(
          (display.features ?? []).map(f =>
            display.laneKey(f.get('mate')?.assemblyName ?? ''),
          ),
        )
        const placed = h => display.rowFrames.get(rowOf(h)) !== undefined
        const drawn = wantGenes.filter(h => rowOf(h) && placed(h))
        return {
          error: display.error ? `${display.error}` : undefined,
          missing: want.filter(h => !rowOf(h)),
          noWalk: want.filter(
            h => !rowOf(h) && !records.has(display.laneKey(h)),
          ),
          offWindow: want.filter(h => rowOf(h) && !placed(h)),
          bare: drawn.filter(h => !display.laneGeneAdapters.has(rowOf(h))),
          genes: Object.fromEntries(
            drawn.flatMap(h => {
              const held = display.laneGenes?.held?.get(rowOf(h))
              return held ? [[h, held.genes.length]] : []
            }),
          ),
        }
      },
      expected,
      withGenes,
    )
    const settled =
      lanes?.missing.every(h => mayDrawEmpty.includes(h)) &&
      withGenes.every(
        h => lanes.genes[h] !== undefined || lanes.bare.includes(h),
      )
    if (lanes?.error || settled) {
      return lanes
    }
    await new Promise(r => setTimeout(r, 2000))
  }
  return lanes
}

// A graph display that built is not a graph that drew, so this polls the pane
// until its cut lands or fails.
async function readGraph(page, trackId) {
  const deadline = Date.now() + TIMEOUT
  let graph
  while (Date.now() < deadline) {
    graph = await page.evaluate(id => {
      const display = window.JBrowseRootModel?.session?.views
        ?.flatMap(v => v.tracks ?? [])
        .find(t => t.configuration?.trackId === id)?.displays?.[0]
      const pane = display?.type === 'LinearGraphDisplay' ? display : undefined
      return (
        pane && {
          error: pane.error ? `${pane.error}` : undefined,
          nodes: pane.hasGraph ? pane.nodeCount : undefined,
          tier: pane.cutTier,
          layout: pane.chosenLayoutMode,
          tooLarge: pane.regionTooLarge ? pane.regionTooLargeReason : undefined,
        }
      )
    }, trackId)
    if (graph?.error || graph?.nodes !== undefined) {
      return graph
    }
    await new Promise(r => setTimeout(r, 2000))
  }
  return graph
}

// Every display the launch opened, not only the ones it is about: a side
// track that error-pages (Arabidopsis's SyRI rows reading a stale index) is a
// broken launch too. Waits for the displays to paint, up to a bound, and
// reports each one showing an error with the message on screen.
const TRACK_SETTLE_MS = 30_000
async function readTrackErrors(page) {
  const deadline = Date.now() + Math.min(TIMEOUT, TRACK_SETTLE_MS)
  const read = () =>
    page.evaluate(() => {
      const failed = [
        ...document.querySelectorAll(
          '[data-display-phase="error"], [data-display-phase="renderError"]',
        ),
      ].map(el => {
        const id = el.dataset.displayId
        const display = window.JBrowseRootModel?.session?.views
          ?.flatMap(v => v.tracks ?? [])
          .flatMap(t => t.displays ?? [])
          .find(d => d.configuration?.displayId === id)
        const message = display?.error ?? el.innerText
        return `${id ?? 'a display'}: ${`${message}`.trim().slice(0, 200)}`
      })
      const loose = [
        ...document.querySelectorAll('[data-testid="error-message-box"]'),
      ]
        .filter(
          box =>
            !box.closest(
              '[data-display-phase="error"], [data-display-phase="renderError"]',
            ),
        )
        .map(box => box.textContent.trim().slice(0, 200))
      return {
        errors: [...failed, ...loose],
        painting:
          document.querySelector('[data-display-drawn="false"]') !== null,
      }
    })
  let state = await read()
  while (state.painting && Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 2000))
    state = await read()
  }
  return state.errors
}

// ---------------------------------------------------------------- AMY1

const {
  AMY1_PAF_SHA256_FILE,
  amy1Expected,
  copiesBedText,
  pafRibbonFields,
  pafSha256,
  sha256Of,
} = await import('../website/src/pangenome/build/pangenomeAmy1Expected.ts')
const { AMY1_RIBBONS_FILE, assemblyOfRow, copiesFile } =
  await import('../website/src/pangenome/build/pangenomeAmy1Page.ts')
const { tabixFile } = await import('../website/src/pangenome/pangenomeTabix.ts')

const runAmy1 =
  datasets.includes(HPRC_DATASET) && (!wanted || wanted.includes('amy1'))
const runAmy1Multiway =
  datasets.includes(HPRC_DATASET) &&
  (!wanted || wanted.includes('amy1-multiway'))
const committed = f =>
  fs.readFileSync(
    new URL(`../website/pangenome-config/amy1/${f}`, import.meta.url),
    'utf8',
  )
const fetchDeadline = () => AbortSignal.timeout(Math.min(TIMEOUT, 60_000))
const rebased = url =>
  url.startsWith(HOSTED_BUCKET)
    ? `${values.bucket}${url.slice(HOSTED_BUCKET.length)}`
    : url

// Where the served .tbi does not find the served BED's lines: each contig's
// whole query must return every line of it, in order, and a query over each
// line's own span must return that line
async function indexProblems(name, configUrl, text) {
  const url = new URL(name, configUrl).href
  const file = tabixFile(url, 'tbi')
  const query = async (ref, start, end) => {
    const lines = []
    await file.getLines(ref, start, end, line => {
      lines.push(line)
    })
    return lines
  }
  const problems = []
  const byContig = Map.groupBy(
    text.trimEnd().split('\n'),
    line => line.split('\t')[0],
  )
  try {
    for (const [contig, lines] of byContig) {
      const whole = await query(contig, undefined, undefined)
      if (whole.join('\n') !== lines.join('\n')) {
        problems.push(
          `${name}.tbi served finds ${whole.length} lines on ${contig}, the BED holds ${lines.length}`,
        )
      }
      for (const line of lines) {
        const [, start, end] = line.split('\t')
        if (!(await query(contig, +start, +end)).includes(line)) {
          problems.push(
            `${name}.tbi served does not find ${contig}:${start}-${end} over its own span`,
          )
        }
      }
    }
  } catch (e) {
    problems.push(
      `${name}.tbi served cannot be read: ${e instanceof Error ? e.message : String(e)}`,
    )
  }
  return problems
}

// The served files against the committed build's: each BED's text against
// the committed copies, its index by querying the served pair with
// @gmod/tabix (bgzip's and tabix's bytes differ by htslib version, so the
// pair is held to what it serves, not to a local rebuild's bytes), the PAF's
// lines against the snapshot's, and its bytes against the committed sha256
async function checkAmy1Files(expected, configUrl) {
  const problems = []
  const notes = []
  const anchor = hprcConfig.assemblies[0].name
  const read = async name => {
    const url = new URL(name, configUrl).href
    const res = await fetch(url, { signal: fetchDeadline() })
    if (!res.ok) {
      problems.push(`${url} answered ${res.status}`)
      return undefined
    }
    return Buffer.from(await res.arrayBuffer())
  }
  for (const row of expected.rows) {
    const name = copiesFile(assemblyOfRow(row, anchor))
    const want = copiesBedText(row)
    const got = await read(name)
    if (!got) {
      continue
    }
    const text = gunzipSync(got).toString('utf8')
    if (text !== want) {
      problems.push(
        `${name} served decompresses to ${text.split('\n').length - 1} lines that are not the committed copies' ${want.split('\n').length - 1}`,
      )
      continue
    }
    problems.push(...(await indexProblems(name, configUrl, want)))
  }
  const paf = await read(AMY1_RIBBONS_FILE)
  if (paf) {
    const got = paf.toString('utf8').trimEnd().split('\n').map(pafRibbonFields)
    const want = expected.ribbons.map(r => r.fields)
    const missing = want.filter(l => !got.includes(l))
    const extra = got.filter(l => !want.includes(l))
    if (missing.length || extra.length || got.join('\n') !== want.join('\n')) {
      problems.push(
        `${AMY1_RIBBONS_FILE} served holds ${got.length} ribbons, the snapshot ${want.length}: ${missing.length} missing, ${extra.length} not in the snapshot${missing.length || extra.length ? '' : ', in another order'}; first missing: ${missing[0] ?? 'none'}`,
      )
    }
    const want256 = pafSha256(committed(AMY1_PAF_SHA256_FILE))
    const got256 = sha256Of(paf)
    if (got256 !== want256) {
      problems.push(
        `${AMY1_RIBBONS_FILE} served has sha256 ${got256}, the committed ${AMY1_PAF_SHA256_FILE} ${want256}`,
      )
    }
  }
  return { problems, notes }
}

// The drawn view, read off the display once every row's genes and every
// adjacent pair's ribbons have landed or failed
async function readAmy1View(page, lanes) {
  const deadline = Date.now() + TIMEOUT
  let view
  while (Date.now() < deadline) {
    view = await page.evaluate(want => {
      const d = window.JBrowseRootModel?.session?.views
        ?.flatMap(v => v.tracks ?? [])
        .map(t => t.displays?.[0])
        .find(x => x?.type === 'MultiWaySyntenyDisplay')
      if (!d) {
        return {
          errorText:
            document.querySelector('.lanes-error')?.textContent ?? undefined,
        }
      }
      const key = a => d.laneKey(a)
      const genes = {}
      const geneErrors = {}
      for (const a of want) {
        const held = d.laneGenes.held.get(key(a))
        if (held?.error !== undefined) {
          geneErrors[a] = `${held.error}`.split('\n')[0]
        } else if (held) {
          genes[a] = held.genes.map(({ feature: f }) => [
            f.get('start'),
            f.get('end'),
            f.get('strand') === -1 ? '-' : '+',
            f.get('name'),
            f.get('copy'),
          ])
        }
      }
      const links = {}
      const linkErrors = {}
      for (const [i, a] of want.entries()) {
        const b = want[i + 1]
        if (b === undefined) {
          continue
        }
        if (i === 0) {
          if (d.anchorRecordsLoaded) {
            links[`${a}|${b}`] = d.features
              .filter(f => key(f.get('mate')?.assemblyName ?? '') === key(b))
              .map(f => [
                f.get('start'),
                f.get('end'),
                f.get('strand') === -1 ? '-' : '+',
                f.get('mate').start,
                f.get('mate').end,
              ])
          }
          continue
        }
        const held = d.laneLinks.held.get(`${key(a)}|${key(b)}`)
        if (held?.error !== undefined) {
          linkErrors[`${a}|${b}`] = `${held.error}`.split('\n')[0]
        } else if (held) {
          links[`${a}|${b}`] = held.links.map(f => [
            f.get('start'),
            f.get('end'),
            f.get('strand') === -1 ? '-' : '+',
            f.get('mate').start,
            f.get('mate').end,
          ])
        }
      }
      return {
        error: d.error ? `${d.error}`.split('\n')[0] : undefined,
        notices: [...(d.notices ?? [])],
        rows: [d.anchorAssemblyName, ...d.rowAssemblies],
        spans: Object.fromEntries(
          want.map(a => {
            const s = d.rowSpans.get(key(a))
            const frame = d.rowFrames.get(key(a))?.span
            return [
              a,
              s && {
                refName: s.refName,
                start: s.start,
                end: s.end,
                reversed: s.reversed,
                frame: a === d.anchorAssemblyName ? undefined : frame,
              },
            ]
          }),
        ),
        genes,
        geneErrors,
        links,
        linkErrors,
      }
    }, lanes)
    const landed = v =>
      lanes.every(
        a => v.genes[a] !== undefined || v.geneErrors[a] !== undefined,
      ) &&
      lanes
        .slice(1)
        .every(
          (b, i) =>
            v.links[`${lanes[i]}|${b}`] !== undefined ||
            v.linkErrors[`${lanes[i]}|${b}`] !== undefined,
        )
    const settled =
      view !== undefined &&
      (view.error !== undefined ||
        view.errorText !== undefined ||
        (view.rows !== undefined && landed(view)))
    if (settled) {
      return view
    }
    await new Promise(r => setTimeout(r, 2000))
  }
  return view
}

// the first item one list holds and the other does not, either way
function firstOff(got, want) {
  const g = new Set(got.map(String))
  const w = new Set(want.map(String))
  const missing = want.find(x => !g.has(String(x)))
  const extra = got.find(x => !w.has(String(x)))
  return missing
    ? `committed ${missing} not drawn`
    : extra
      ? `drawn ${extra} not committed`
      : 'the same items, counted differently'
}

const sameRows = (a, b) =>
  JSON.stringify(a.map(String).toSorted()) ===
  JSON.stringify(b.map(String).toSorted())

const amy1Example = () => {
  const example = pangenomeExamples(HPRC_DATASET).find(e => e.id === 'amy1')
  if (!example) {
    throw new Error("AMY1 is not on the human page's example list")
  }
  return example
}

async function checkAmy1() {
  const expected = amy1Expected(
    committed('ribbons-snapshot.tsv'),
    committed('snapshot.tsv'),
  )
  const anchor = hprcConfig.assemblies[0].name
  const lanes = expected.rows.map(r => assemblyOfRow(r, anchor))
  const example = amy1Example()
  const answer = await regionAnswer(
    HPRC_DATASET,
    pangenomeExamples(HPRC_DATASET),
    example.region,
  )
  // the fold the page frames, as PangenomeRegionBox asks for it
  const fold = lanesFold(HPRC_DATASET, answer, { unplaced: true })
  const problems = []
  const notes = []
  if (!fold?.withoutRows) {
    return { problems: ["AMY1's example opens no lanes of its own"], notes }
  }
  const frame = fold.src
  const pageUrl = new URL(frame, values.site)
  const configUrl = rebased(pageUrl.searchParams.get('config') ?? '')
  pageUrl.searchParams.set('config', configUrl)
  // a file that cannot be read at all fails the case, as a launch's does
  let files
  try {
    files = await checkAmy1Files(expected, configUrl)
  } catch (e) {
    files = {
      problems: [`reading the served files: ${String(e).split('\n')[0]}`],
      notes: [],
    }
  }
  problems.push(...files.problems)
  notes.push(...files.notes)

  const page = await browser.newPage()
  await page.setViewport({ width: 1400, height: 1400 })
  try {
    await page.goto(pageUrl.href, {
      waitUntil: 'domcontentloaded',
      timeout: TIMEOUT,
    })
    const view = await readAmy1View(page, lanes)
    if (!view) {
      problems.push('no lanes display came up')
    } else if (view.errorText || !view.rows) {
      problems.push(`lanes page: ${view.errorText ?? 'no display'}`)
    } else {
      if (view.error) {
        problems.push(`track error: ${view.error}`)
      }
      if (view.notices.length) {
        problems.push(`notices on the track: ${view.notices.join(' | ')}`)
      }
      if (view.rows.join(',') !== lanes.join(',')) {
        problems.push(
          `rows drawn ${view.rows.join(', ')}; rows.tsv's order is ${lanes.join(', ')}`,
        )
      }
      for (const [i, row] of expected.rows.entries()) {
        const a = lanes[i]
        const s = view.spans[a]
        const want = {
          refName: row.contig,
          start: row.start,
          end: row.end,
          reversed: row.direction === '-',
        }
        if (
          !s ||
          s.refName !== want.refName ||
          s.start !== want.start ||
          s.end !== want.end ||
          s.reversed !== want.reversed ||
          (i > 0 && (s.frame?.start !== row.start || s.frame?.end !== row.end))
        ) {
          problems.push(
            `${row.name}: spanned ${s ? `${s.refName}:${s.start}-${s.end}${s.reversed ? ' reversed' : ''}, drawn ${s.frame ? `${s.frame.start}-${s.frame.end}` : 'nowhere'}` : 'nowhere'}; committed ${want.refName}:${want.start}-${want.end}${want.reversed ? ' reversed' : ''}`,
          )
        }
        const wantGenes = row.copies.map(c => [
          c.start,
          c.end,
          c.strand,
          c.family,
          c.flag,
        ])
        if (view.geneErrors[a]) {
          problems.push(`${row.name}: gene track failed: ${view.geneErrors[a]}`)
        } else if (!view.genes[a]) {
          problems.push(`${row.name}: gene track never loaded`)
        } else if (!sameRows(view.genes[a], wantGenes)) {
          problems.push(
            `${row.name}: gene track holds ${view.genes[a].length} copies, committed ${wantGenes.length}; first off: ${firstOff(view.genes[a], wantGenes)}`,
          )
        }
      }
      for (const [i, pair] of expected.adjacent.entries()) {
        const k = `${lanes[i]}|${lanes[i + 1]}`
        const name = `${pair.upper.name} -> ${pair.lower.name}`
        const want = pair.ribbons.map(r => [r.qs, r.qe, r.strand, r.ts, r.te])
        if (view.linkErrors[k]) {
          problems.push(`${name}: ribbons failed: ${view.linkErrors[k]}`)
        } else if (!view.links[k]) {
          problems.push(`${name}: ribbons never loaded`)
        } else if (!sameRows(view.links[k], want)) {
          problems.push(
            `${name}: ${view.links[k].length} ribbons drawn, the snapshot holds ${want.length}; first off: ${firstOff(view.links[k], want)}`,
          )
        }
      }
      notes.push(
        `${lanes.length} rows, ${expected.adjacent.reduce((n, p) => n + p.ribbons.length, 0)} ribbons on ${expected.adjacent.length} adjacent pairs, ${expected.rows.reduce((n, r) => n + r.copies.length, 0)} copies, all from the committed snapshot`,
      )
    }
  } catch (e) {
    problems.push(String(e).split('\n')[0])
  }
  await page.close()
  // by its name, as the menu opens it
  const opened = await checkAmy1Fold(example.label, fold.expectedHeight)
  problems.push(...opened.problems)
  notes.push(...opened.notes)
  return { problems, notes }
}

// AMY1's page shows nothing but its lanes, so their fold is open on load,
// with no click, and its frame drawn at the height of what it holds
async function checkAmy1Fold(region, expectedHeight) {
  const problems = []
  const notes = []
  const url = new URL(
    `/pangenomes/${HPRC_DATASET.id}/?region=${encodeURIComponent(region)}`,
    values.site,
  )
  const page = await browser.newPage()
  await page.setViewport({ width: 1400, height: 1400 })
  try {
    await page.goto(url.href, {
      waitUntil: 'domcontentloaded',
      timeout: TIMEOUT,
    })
    const fold = await page.waitForSelector('details.ui-lanes-fold', {
      timeout: TIMEOUT,
    })
    if (!(await fold.evaluate(d => d.open))) {
      problems.push(`page ${url.href}: the lanes fold is closed on load`)
    } else {
      await page.waitForFunction(
        () =>
          ['ready', 'failed'].includes(
            document.querySelector('iframe.ui-lanes-frame')?.dataset.phase,
          ) || document.querySelector('.ui-lanes-fold .ui-note'),
        { timeout: TIMEOUT },
      )
      const got = await page.evaluate(() => {
        const frame = document.querySelector('iframe.ui-lanes-frame')
        return {
          phase: frame?.dataset.phase,
          note: document.querySelector('.ui-lanes-fold .ui-note')?.textContent,
          height: Math.round(frame?.getBoundingClientRect().height ?? 0),
          // as the lanes page measures itself (LanesPage.tsx)
          holds: Math.ceil(
            frame?.contentDocument?.documentElement.getBoundingClientRect()
              .height ?? 0,
          ),
        }
      })
      if (got.phase !== 'ready') {
        problems.push(`page: the open fold's lanes ${got.note ?? 'never drew'}`)
      } else if (!got.holds || Math.abs(got.height - got.holds) > 1) {
        problems.push(
          `page: the open fold's frame is ${got.height} px for ${got.holds} px of lanes`,
        )
      } else {
        notes.push(
          `page: the fold is open on load, its frame ${got.height} px for ${got.holds} px of lanes (${expectedHeight} px before they drew)`,
        )
      }
    }
  } catch (e) {
    problems.push(`page ${url.href}: ${String(e).split('\n')[0]}`)
  }
  await page.close()
  return { problems, notes }
}

// ------------------------------------------------- AMY1's JBrowse link

// What the page calls the link to lanes that stand for their locus
const OPEN_LINK = 'Open in JBrowse'
const AMY1_REFERENCE_HEADER = '250Kbp'
// the words a change label is made of ("skips 6.4 kb · 217 haplotypes ·
// HG00126#2", "No change of 1 kb"); a row labelled by its haplotype holds none
const CHANGE_LABEL =
  /\b(change|skips|adds|replaced|inversion|shorter|longer|kb|haplotypes)\b|·/i
// a row may be off the reference's scale by this share before it fails:
// the widths are px of a ~1600 px view, so 1% is well under a pixel a kb
const SCALE_SLACK = 0.01

async function checkAmy1Multiway() {
  const problems = []
  const notes = []
  const example = amy1Example()
  const pageUrl = new URL(
    `/pangenomes/${HPRC_DATASET.id}/?region=${encodeURIComponent(example.label)}`,
    values.site,
  )
  const page = await browser.newPage()
  await page.setViewport({ width: 1400, height: 1400 })
  let href
  try {
    await page.goto(pageUrl.href, {
      waitUntil: 'networkidle2',
      timeout: TIMEOUT,
    })
    await page.waitForSelector('.ui-answer', { timeout: TIMEOUT })
    const read = await page.evaluate(
      label => ({
        fold: document.querySelector('details.ui-lanes-fold') !== null,
        href: [...document.querySelectorAll('.ui-answer a')].find(a =>
          a.textContent.trim().startsWith(label),
        )?.href,
      }),
      OPEN_LINK,
    )
    if (!read.fold) {
      await page.close()
      return {
        problems: [
          `${pageUrl.href} has no lanes fold: AMY1's page answers without its own lanes`,
        ],
        notes,
      }
    }
    href = read.href
    if (!href) {
      problems.push(`${pageUrl.href}: no "${OPEN_LINK}" link`)
    }
  } catch (e) {
    problems.push(`page ${pageUrl.href}: ${String(e).split('\n')[0]}`)
  }
  await page.close()
  if (!href) {
    return { problems, notes }
  }

  const tab = await browser.newPage()
  await tab.setViewport({ width: 1600, height: 1400 })
  try {
    await tab.goto(href, { waitUntil: 'domcontentloaded', timeout: TIMEOUT })
    const deadline = Date.now() + TIMEOUT
    let got
    while (Date.now() < deadline) {
      got = await tab.evaluate(() => {
        const views = window.JBrowseRootModel?.session?.views ?? []
        const view = views.find(v =>
          v.tracks?.some(
            t => t.displays?.[0]?.type === 'MultiWaySyntenyDisplay',
          ),
        )
        const d = view?.tracks
          .map(t => t.displays[0])
          .find(x => x.type === 'MultiWaySyntenyDisplay')
        if (!d) {
          return {
            errorPage: /JBrowse Error|No matching type/.test(
              document.body.innerText,
            )
              ? document.body.innerText.slice(0, 300)
              : undefined,
          }
        }
        if (d.error) {
          return { error: `${d.error}`.split('\n')[0] }
        }
        const pairs = d.lanePairs ?? []
        const landed =
          d.displayPhase === 'ready' &&
          pairs.every(p => d.laneLinks.held.get(p.key) !== undefined)
        const el = document.querySelector(
          '[data-testid="multiway-synteny-display"]',
        )
        // the lane headers' lengths, top to bottom: the first is the reference's
        const headers = [...(el?.querySelectorAll('*') ?? [])]
          .filter(
            x =>
              x.children.length === 0 &&
              /^\s*[\d.,]+\s*[KMG]?bp\s*$/.test(x.textContent),
          )
          .map(x => ({
            text: x.textContent.trim(),
            top: x.getBoundingClientRect().top,
          }))
          .toSorted((a, b) => a.top - b.top)
        const rows = [...d.rowAssemblies]
        return {
          landed,
          notices: [...(d.notices ?? [])],
          width: view.width,
          bpPerPx: view.bpPerPx,
          referenceHeader: headers[0]?.text,
          rows: rows.map(a => {
            const frame = d.rowFrames.get(d.laneKey(a))
            const span = frame?.span
            return {
              assembly: a,
              bp: span ? span.end - span.start : undefined,
              // the row's own scale: its frame's bp across the view's px
              px:
                span && frame.max > frame.min
                  ? ((span.end - span.start) * view.width) /
                    (frame.max - frame.min)
                  : undefined,
              label: d.laneLabel(a),
              // what shows: the label, then the row's locus
              shown: document
                .querySelector(
                  `[data-testid="multiway-lane-label-${CSS.escape(a)}"]`,
                )
                ?.textContent.trim(),
            }
          }),
        }
      })
      if (got.errorPage || got.error || got.landed) {
        break
      }
      await new Promise(r => setTimeout(r, 2000))
    }
    if (!got) {
      problems.push('no lanes display came up')
    } else if (got.errorPage) {
      problems.push(`error page: ${got.errorPage}`)
    } else if (got.error) {
      problems.push(`track error: ${got.error}`)
    } else if (!got.rows) {
      problems.push('no lanes display came up')
    } else {
      if (!got.landed) {
        problems.push('the lanes never finished drawing')
      }
      if (got.notices.length) {
        problems.push(`notices on the track: ${got.notices.join(' | ')}`)
      }
      if (got.referenceHeader !== AMY1_REFERENCE_HEADER) {
        problems.push(
          `the reference header reads ${got.referenceHeader ?? 'nothing'}, wanted ${AMY1_REFERENCE_HEADER}`,
        )
      }
      // the reference's px per bp; a row drawn at its span is at the same
      const scale = 1 / got.bpPerPx
      for (const r of got.rows) {
        if (r.bp === undefined || r.px === undefined) {
          problems.push(`${r.assembly}: drawn at no span`)
        } else if (Math.abs(r.px / r.bp / scale - 1) > SCALE_SLACK) {
          problems.push(
            `${r.assembly}: ${r.bp} bp drawn ${Math.round(r.px)} px wide, ${Math.round(r.bp * scale)} px at the reference's scale`,
          )
        }
        if (
          r.label !== r.assembly.replace('.', '#') ||
          CHANGE_LABEL.test(r.shown ?? '')
        ) {
          problems.push(
            `${r.assembly}: labelled "${r.label}", showing "${r.shown ?? 'nothing'}"`,
          )
        }
      }
      const widths = got.rows
        .filter(r => r.px !== undefined)
        .map(r => `${Math.round(r.bp / 1000)} kb ${Math.round(r.px)} px`)
      notes.push(
        `reference ${got.referenceHeader}; ${got.rows.length} rows at ${Math.round(got.bpPerPx)} bp/px: ${widths.join(', ')}`,
      )
    }
  } catch (e) {
    problems.push(String(e).split('\n')[0])
  }
  await tab.close()
  return { problems, notes }
}

let failures = 0
for (const {
  name,
  url,
  expectDisplays,
  expectTier,
  expectLanes,
  mayDrawEmpty = [],
} of launches) {
  const page = await browser.newPage()
  const problems = []
  const notes = []
  const dropped =
    values.host === 'main' ? watchDroppedSpellings(page) : new Set()
  try {
    if (localConfigs.size > 0) {
      await serveLocalConfigs(page)
    }
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: TIMEOUT })
    // Wait for EITHER a session or the error page. Waiting on the session alone
    // means an app that error-paged — the exact failure this script exists to
    // catch — is reported as a timeout at the full TIMEOUT, with the real cause
    // (which is on screen the whole time) never read.
    await page.waitForFunction(
      () =>
        window.JBrowseRootModel?.session !== undefined ||
        document.querySelector('.lanes-error') !== null ||
        /JBrowse Error|No matching type for union/.test(
          document.body.innerText,
        ),
      { timeout: TIMEOUT },
    )
    // The spec session expands after the model exists; give the views time to
    // build before reading them back.
    await new Promise(r => setTimeout(r, 12_000))

    const state = await page.evaluate(() => ({
      errorText:
        document.querySelector('.lanes-error')?.textContent ??
        (/JBrowse Error|No matching type for union/.test(
          document.body.innerText,
        )
          ? document.body.innerText.slice(0, 300)
          : undefined),
      views: (window.JBrowseRootModel?.session?.views ?? []).map(v => ({
        type: v.type,
        tracks: (v.tracks ?? []).map(t => ({
          trackId: t.configuration?.trackId,
          display: t.displays?.[0]?.type,
        })),
      })),
    }))

    if (state.errorText) {
      problems.push(`app error page: ${state.errorText.replace(/\s+/g, ' ')}`)
    }
    if (state.views.length === 0) {
      problems.push('the spec session built no views')
    }
    if (expectTier) {
      const { trackId } = expectDisplays[0]
      const graph = await readGraph(page, trackId)
      if (!graph) {
        problems.push(`no LinearGraphDisplay on ${trackId}`)
      } else if (graph.error) {
        problems.push(`graph: ${graph.error.split('\n')[0]}`)
      } else if (!graph.nodes) {
        problems.push(
          `the graph never drew${graph.tooLarge ? `: ${graph.tooLarge}` : ''}`,
        )
      } else {
        if (expectTier !== 'any' && graph.tier !== expectTier) {
          problems.push(
            `the graph cut its ${graph.tier} tier, wanted ${expectTier}`,
          )
        }
        notes.push(
          `graph: ${graph.nodes} nodes, ${graph.tier} tier, ${graph.layout} layout`,
        )
      }
    }
    if (expectLanes) {
      const lanes = await readLanes(page, expectLanes, mayDrawEmpty)
      if (!lanes) {
        problems.push('no MultiWaySyntenyDisplay in the session')
      } else if (lanes.error) {
        problems.push(`lanes: ${lanes.error.split('\n')[0]}`)
      } else {
        const neverDrew = lanes.missing.filter(h => !lanes.noWalk.includes(h))
        if (neverDrew.length) {
          problems.push(
            `${neverDrew.length} of ${expectLanes.length} lanes never drew: ${neverDrew.join(', ')}`,
          )
        }
        const drawn = h => !mayDrawEmpty.includes(h)
        const noWalk = lanes.noWalk.filter(drawn)
        if (noWalk.length) {
          problems.push(
            `the graph returned no walk near the window for ${noWalk.join(', ')}`,
          )
        }
        const offWindow = lanes.offWindow.filter(drawn)
        if (offWindow.length) {
          problems.push(
            `the graph places ${offWindow.join(', ')} only outside the window, so the lane is empty`,
          )
        }
        const deleted = [...lanes.noWalk, ...lanes.offWindow].filter(
          h => !drawn(h),
        )
        if (deleted.length) {
          notes.push(`deleted across the window: ${deleted.join(', ')}`)
        }
      }
      if (lanes?.bare.length) {
        problems.push(
          `${lanes.bare.length} lanes with a gene track read "no annotation": ${lanes.bare.join(', ')}`,
        )
      }
      const unfetched = expectLanes.filter(
        h =>
          hasGenes(h) &&
          !lanes?.missing.includes(h) &&
          !lanes?.offWindow.includes(h) &&
          !lanes?.bare.includes(h) &&
          lanes?.genes[h] === undefined,
      )
      if (unfetched.length) {
        problems.push(`genes never fetched on ${unfetched.join(', ')}`)
      }
      if (lanes) {
        notes.push(
          `genes on ${Object.keys(lanes.genes).length} of ${expectLanes.length} lanes: ${Object.entries(
            lanes.genes,
          )
            .map(([h, n]) => `${h} ${n}`)
            .join(', ')}`,
        )
      }
    }
    for (const error of await readTrackErrors(page)) {
      problems.push(`track error: ${error.replace(/\s+/g, ' ')}`)
    }
    for (const expected of expectDisplays) {
      const track = state.views
        .flatMap(v => v.tracks)
        .find(t => t.trackId === expected.trackId)
      if (!track) {
        problems.push(`track ${expected.trackId} never opened`)
      } else if (track.display !== expected.type) {
        problems.push(
          `${expected.trackId} opened as ${track.display}, wanted ${expected.type}`,
        )
      }
    }
  } catch (e) {
    problems.push(String(e).split('\n')[0])
  }
  problems.push(...[...dropped].map(s => `main dropped a setting: ${s}`))
  await page.close()

  if (problems.length) {
    failures++
    console.log(`FAIL ${name}`)
    for (const p of problems) {
      console.log(`       ${p}`)
    }
  } else {
    console.log(`ok   ${name}`)
  }
  for (const n of notes) {
    console.log(`       ${n}`)
  }
}

let checked = launches.length
if (runAmy1) {
  checked += 1
  const { problems, notes } = await checkAmy1()
  console.log(`${problems.length ? 'FAIL' : 'ok  '} hprc/amy1: its own lanes`)
  for (const p of problems) {
    console.log(`       ${p}`)
  }
  for (const n of notes) {
    console.log(`       ${n}`)
  }
  failures += problems.length ? 1 : 0
}
if (runAmy1Multiway) {
  const { problems, notes } = await checkAmy1Multiway()
  const name = `hprc/amy1: the "${OPEN_LINK}" link`
  checked += 1
  console.log(`${problems.length ? 'FAIL' : 'ok  '} ${name}`)
  for (const p of problems) {
    console.log(`       ${p}`)
  }
  for (const n of notes) {
    console.log(`       ${n}`)
  }
  failures += problems.length ? 1 : 0
}

await browser.close()
console.log(
  failures
    ? `\n${failures}/${checked} launches failed on ${HOST}`
    : checked
      ? `\nall ${checked} launches boot on ${HOST}`
      : '\nnothing to check',
)
process.exit(failures || !checked ? 1 : 0)
