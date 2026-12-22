// Whether the page's graph draws a branch for every change of FOLD_BELOW_BP
// (1 kb) or more of the haplotypes it holds, read apart from the page's own
// test (changeWithoutBranch) and from the fold. The changes are read off the
// walk file twice over: its departure records over the window, read raw from
// its `departures` units, and every haplotype's departures as gfa-tabix's
// getFormsForRange decodes them, which adds those inside one tile that no
// record states (HG00099#2's 12 kb deletion at chr10:46.83 Mb). Each is
// matched against the graph the page's worker paints, as its drawing gets it
// (the worker's `painted`). checkPangenomeGraphs holds each window to it: the
// graph is absent with the note of its case, or every such change has a
// branch at its place.
//
// A change is one of a haplotype the drawing holds, with 1 kb or more of its
// own or of the reference's, or walked again, and an end in the window. Its
// branch is a link of one of the haplotype's threads that the reference's
// thread does not take, either way round and strand included, a node off the
// reference's thread, or an arrow at either end of one of its threads where
// the figure draws arrows, lying within 1 kb of the change's span on the
// reference.

import { createRequire } from 'node:module'

const site = file =>
  import(new URL(`../website/src/pangenome/${file}`, import.meta.url).href)
const fromWebsite = createRequire(
  new URL('../website/package.json', import.meta.url),
)
const { panSNHaplotype } = await import(fromWebsite.resolve('@gmod/gfa-tabix'))
const { FOLD_BELOW_BP, drawEveryOrPlaced } = await site(
  'pangenomeGraphLayout.ts',
)
const { walkFile } = await site('pangenomeWalkCut.ts')
const { errorOf, replyError } = await site('pangenomeWorkerClient.ts')

// The worker module registers its handler on `self` as it loads; node has no
// `self`, and nothing posts to it here
const hadSelf = 'self' in globalThis
if (!hadSelf) {
  globalThis.self = { addEventListener: () => {}, postMessage: () => {} }
}
const worker = await site('pangenomeGraphLayout.worker.ts')
if (!hadSelf) {
  delete globalThis.self
}

const haplotypeOf = name => panSNHaplotype(name) ?? name

// What the page's worker answers `request`, and the graph it paints for it:
// the drawing's own input, read after the same fallback to the rows'
// haplotypes. A refusal comes back as the page's client rebuilds it
export async function pageDrawing(request) {
  try {
    const drawn = await worker.draw(request)
    const painted = await drawEveryOrPlaced(
      haplotypes => worker.painted(request, haplotypes),
      request,
    )
    return { drawn, painted }
  } catch (e) {
    return { error: errorOf(replyError(e)) }
  }
}

const inWindow = ({ start, end }) => pos => pos >= start && pos <= end
const big = bp => bp >= FOLD_BELOW_BP

// The walk file's departure records with an end in `region`, read from the
// `departures` units over it, a record filed in two bins read once
async function departureRecords(walksUrl, region) {
  const file = walkFile(walksUrl)
  const sequence = (await file.getReferenceSequences()).find(
    n => n === region.chrom || n.split('#').at(-1) === region.chrom,
  )
  const units = sequence
    ? (await file.getUnits(sequence)).filter(
        u =>
          u.kind === 'departures' &&
          u.start <= region.end &&
          u.end >= region.start,
      )
    : []
  // the reader's own unit read; WalkFile states no reader of a unit's rows
  const lines = new Set((await file.container.read(units)).flat())
  const inside = inWindow(region)
  return [...lines].flatMap(line => {
    const [, , , kind, path, , own, missing, leave, ls, , rejoin, rs] =
      line.split('\t')
    const [ownBp, leavePos, rejoinPos] = [own, leave, rejoin].map(Number)
    const start = Math.min(leavePos, rejoinPos)
    const end = Math.max(leavePos, rejoinPos)
    return kind === 'departure' &&
      (inside(leavePos) || inside(rejoinPos)) &&
      (big(ownBp) || big(end - start))
      ? [
          {
            haplotype: haplotypeOf(path),
            start,
            end,
            text: `${path}: record of ${ownBp} bp of its own${missing === '0' ? '' : ` (${missing} missing from the graph)`}, leaving at ${leavePos}${ls} and rejoining at ${rejoinPos}${rs}`,
          },
        ]
      : []
  })
}

// Every haplotype's departures with an end in `region`, as the reader decodes
// them from the tiles and the records both, or none where it refuses the
// window
async function decodedDepartures(walksUrl, region) {
  const inside = inWindow(region)
  const haplotypes = await walkFile(walksUrl)
    .getFormsForRange(region.chrom, region.start, region.end)
    .catch(e => {
      if (e instanceof Error && 'regionTooLarge' in e) {
        return []
      }
      throw e
    })
  return haplotypes.flatMap(({ haplotype, departures }) =>
    departures
      .filter(
        d =>
          (inside(d.refStart) || inside(d.refEnd)) &&
          (big(d.altLength) || big(d.refEnd - d.refStart) || big(d.repeatedBp)),
      )
      .map(d => ({
        haplotype,
        start: d.refStart,
        end: d.refEnd,
        text: `${haplotype}: ${d.refEnd - d.refStart} bp at ${d.refStart} replaced by ${d.altLength}${d.invertedBp > 0 ? `, ${d.invertedBp} inverted` : ''}${d.repeatedBp > 0 ? `, ${d.repeatedBp} walked again` : ''}`,
      })),
  )
}

// The changes of 1 kb or more with an end in `region`, by haplotype
export async function windowChanges(walksUrl, region) {
  const [records, decoded] = await Promise.all([
    departureRecords(walksUrl, region),
    decodedDepartures(walksUrl, region),
  ])
  return records.concat(decoded)
}

const flip = strand => (strand === '-' ? '+' : '-')
const linkKey = (from, fromStrand, to, toStrand) =>
  `${from}${fromStrand ?? '+'}>${to}${toStrand ?? '+'}`

// Where on the reference each held haplotype's threads mark a change: the
// spans of their links off the reference thread's route, of their nodes off
// it, and of the arrows at their ends
function marksOf({ graph, arrows, spec }) {
  const paths = graph.paths ?? []
  const threads = paths.filter(p => p.count !== undefined)
  const reference = paths.find(
    p =>
      p.name === graph.referencePath ||
      (p.members ?? []).includes(graph.referencePath),
  )
  const placed = new Map()
  for (const n of graph.nodes) {
    if (n.stable) {
      placed.set(n.id, [n.stable.start, n.stable.start + n.length])
    }
  }
  const linksOf = name => graph.edges.filter(e => e.pathIds?.includes(name))
  const referenceLinks = new Set(
    (reference ? linksOf(reference.name) : []).flatMap(e => [
      linkKey(e.from, e.fromStrand, e.to, e.toStrand),
      linkKey(e.to, flip(e.toStrand ?? '+'), e.from, flip(e.fromStrand ?? '+')),
    ]),
  )
  const referenceNodes = new Set(reference?.nodeIds ?? [])
  // a node's end on the reference: its start or its end
  const endOf = (id, atStart) => {
    const at = placed.get(id)
    return at === undefined ? [] : [atStart ? at[0] : at[1]]
  }
  const shown = spec?.ends?.show !== false
  const marks = new Map()
  for (const t of threads) {
    const spans = []
    for (const e of linksOf(t.name)) {
      if (!referenceLinks.has(linkKey(e.from, e.fromStrand, e.to, e.toStrand))) {
        spans.push([
          ...endOf(e.from, e.fromStrand === '-'),
          ...endOf(e.to, e.toStrand !== '-'),
        ])
      }
    }
    // threads are turned to read the reference's way (turnedContigs), so a
    // node off the reference lies after the end of the placed node before it
    // and before the start of the one after
    t.nodeIds.forEach((id, i) => {
      if (!referenceNodes.has(id)) {
        const before = t.nodeIds.slice(0, i).findLast(n => placed.has(n))
        const after = t.nodeIds.slice(i + 1).find(n => placed.has(n))
        spans.push([
          ...(before ? endOf(before, false) : []),
          ...(after ? endOf(after, true) : []),
        ])
      }
    })
    for (const { node, side } of shown ? arrows : []) {
      const first = t.nodeIds[0] === node
      if (first || t.nodeIds.at(-1) === node) {
        const near = first
          ? t.nodeIds.find(n => placed.has(n))
          : t.nodeIds.findLast(n => placed.has(n))
        spans.push(
          placed.has(node)
            ? endOf(node, side === 'start')
            : near
              ? endOf(near, first)
              : [],
        )
      }
    }
    const located = spans
      .filter(s => s.length > 0)
      .map(s => [
        s.reduce((a, b) => Math.min(a, b)),
        s.reduce((a, b) => Math.max(a, b)),
      ])
    for (const w of t.members ?? [t.name]) {
      const h = haplotypeOf(w)
      marks.set(h, (marks.get(h) ?? []).concat(located))
    }
  }
  return marks
}

// The changes of the haplotypes a painted graph holds that it draws no
// branch for
export function unbranchedChanges(changes, painted) {
  const marks = marksOf(painted)
  return changes.filter(
    c =>
      marks.has(c.haplotype) &&
      !marks
        .get(c.haplotype)
        .some(
          ([a, b]) =>
            a <= c.end + FOLD_BELOW_BP && b >= c.start - FOLD_BELOW_BP,
        ),
  )
}

const { answerParts, graphLeavesOutMany, refusedPicks } = await site(
  'pangenomeComplex.ts',
)
const { graphHaplotypes, readWhole } = await site('pangenomeGraphLayout.ts')
const { graphRow } = await site('pangenomePanels.ts')
const { locusLanesOf, regionAnswer } = await site('pangenomeAnswer.ts')

// What the page answers a typed window, as PangenomeRegionBox asks its worker
// before any click, read in node: the request, the worker's drawing and the
// graph it paints, and the parts the answer shows. `lit` is left empty, which
// renames threads by row and changes no node, link or arrow
export async function pageAnswer(dataset, examples, text) {
  const answer = await regionAnswer(dataset, examples, text)
  const { region, reading } = answer
  const unplaced = reading
    ? reading.tooManyUnplaced
    : locusLanesOf(dataset, answer) !== undefined
  const panel = unplaced ? undefined : reading?.panel
  const opening = panel
    ? graphRow(panel, region.chrom)?.haplotype
    : unplaced && reading
      ? refusedPicks(reading, dataset.reference.label)[0]
      : undefined
  const requested = reading
    ? panel
      ? graphHaplotypes(reading.matrixRows)
      : readWhole(reading.matrixRows, reading.notReadWhole)
    : undefined
  const asksTooFew =
    unplaced &&
    reading !== undefined &&
    graphLeavesOutMany(reading.aligned, requested.haplotypes)
  const request =
    requested && opening && dataset.walksUrl && !asksTooFew
      ? {
          walksUrl: dataset.walksUrl,
          region,
          layout: 'stress',
          genes: [],
          haplotype: opening,
          ...requested,
          lit: [],
          expand: [],
        }
      : undefined
  const drawing = request ? await pageDrawing(request) : undefined
  const parts = unbranched =>
    answerParts({
      unplaced,
      nodes: drawing?.drawn?.nodes,
      branches: drawing?.drawn?.branches,
      unbranched,
      leavesOutMany:
        asksTooFew ||
        (unplaced &&
          drawing?.drawn !== undefined &&
          graphLeavesOutMany(reading.aligned, drawing.drawn.held)),
      error: drawing?.error,
      pending: false,
    })
  return {
    answer,
    region,
    unplaced,
    request,
    drawing,
    shows: parts(drawing?.drawn?.unbranched),
    // what it would show were no change left unbranched
    showsAnyway: parts(false),
  }
}

// `count` windows of `width` bp, seeded, each at a place drawn uniformly over
// the dataset's sequences, typed as the page takes a region
export function seededWindows(dataset, seed, count, width) {
  const sequences = dataset.graphBrowser.chromosomes.filter(
    s => s.length > 2 * width,
  )
  const total = sequences.reduce((n, s) => n + s.length - width, 0)
  let state = seed
  const next = () => {
    state = (state * 1103515245 + 12345) % 2147483648
    return state / 2147483648
  }
  return Array.from({ length: count }, () => {
    let at = Math.floor(next() * total)
    const sequence = sequences.find(s => {
      if (at < s.length - width) {
        return true
      }
      at -= s.length - width
      return false
    })
    return `${sequence.name}:${at + 1}-${at + width}`
  })
}
