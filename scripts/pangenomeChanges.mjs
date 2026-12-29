// Whether the page's graph draws every change of 1 kb or more, read apart
// from the fold: checkPangenomeChanges.mjs holds each window to it.
//
// The truth is each haplotype's departures as gfa-tabix's getFormsForRange
// decodes them from the walk file, and where it has a call, a stretch of the
// reference one of its walks reaches once. Beside them, read from the file's
// rows apart from the cut: each walk's departure records, which give the bp
// of a departure the graph lacks and name the walk that takes it, and the
// stretch of the reference each piece of a walk decodes to. Where a
// haplotype has no call, as where two of its contigs reach a stretch or one
// passes it twice, its departures are not all stated, and each of its walks
// is held to that walk's own records and to its runs off the reference as
// gfa-tabix's runs reader reads them, apart from the cut too. The subject is
// the drawing as the page's worker paints it: the graph it hands the figure
// and the geometry bandage-core builds from it, its node bodies, links and
// arrow tips, each by the node or link it draws.
//
// The drawing places the reference over the whole window, and is judged over
// all it places, the margin about the window included. A change is a
// departure of 1 kb or more of its own, of the reference's, or walked again,
// of a compared haplotype, with an end there. The drawing holds its
// haplotype, and one of the haplotype's threads leaves the reference where it
// leaves and:
// - where its far end lies in the drawing's span too, rejoins where it
//   rejoins, through off-reference nodes whose lengths hold its own bp (a
//   link, where it has under 1 kb of its own), turning strand where it is
//   inverted, each node and link painted
// - where its far end lies past the span, stops there or after nodes of its
//   own
// No thread of a walk runs along the reference over a departure of 1 kb or
// more the walk takes, one across the whole window included, unless the
// walk may pass that stretch again and a piece of it lies where the thread
// runs; the haplotypes with one across the whole window are counted. A
// departure over contig the read did not load states no change (gfa-tabix
// walkDepartures.d.ts): its haplotype is held all the same, a thread of it
// leaves the reference at each of its ends in the span, and a walk of it
// runs along the reference over 1 kb or more of it only where a piece of
// that walk lies.
//
// Nor does a departure across a gap in the haplotype's assembly, a run of N,
// state a change, nor one over contig the graph left out or over a run of N in
// the reference: what lies there is not known. Its haplotype is held where the
// page asks for it to be drawn, which it does not where it shows no rows and
// draws those read whole. Where a thread of its walk is drawn, one stops at
// each side of the gap in the span, with no arrow tip, and none goes from one
// side to the other.
//
// And the converse: every move off the reference of 1 kb or more a thread
// makes is a departure, of any size, of each haplotype on the thread, from
// and to the same places, of a length its nodes hold; every end of a thread
// inside the span is, for each walk on it, where it makes a change of 1 kb or
// more, leaves the drawing or the read, or where its contig ends, with an
// arrow tip where it goes on past the span, and nowhere else; each thread is
// drawn as many as the haplotypes on it; and no thread lit for the
// reference's row, where the row says its haplotypes make no change of 1 kb
// or more, moves off the reference by that much. Where the page draws the
// rows' haplotypes alone, as it says it does past its node limit, only
// theirs are held.

import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

const site = file =>
  import(new URL(`../website/src/pangenome/${file}`, import.meta.url).href)
const fromWebsite = createRequire(
  new URL('../website/package.json', import.meta.url),
)
const core = file =>
  import(fromWebsite.resolve(`@jbrowse/bandage-core/${file}`))

// The directory and version of the package `from` resolves `name` to, read
// from its package.json, which its exports do not offer
function installed(from, name) {
  let dir = path.dirname(from.resolve(name))
  for (; dir !== path.dirname(dir); dir = path.dirname(dir)) {
    const file = path.join(dir, 'package.json')
    const pkg = fs.existsSync(file)
      ? JSON.parse(fs.readFileSync(file, 'utf8'))
      : undefined
    if (pkg?.name === name) {
      return { dir, version: pkg.version }
    }
  }
  throw new Error(`found no package.json of ${name}`)
}
const bandage = installed(fromWebsite, '@jbrowse/bandage-core')

// The versions of the reader, the drawing and the fold the check runs with,
// the fold as bandage-core resolves it
export const VERSIONS = {
  '@gmod/gfa-tabix': installed(fromWebsite, '@gmod/gfa-tabix').version,
  '@jbrowse/bandage-core': bandage.version,
  '@jbrowse/graph-fold': installed(
    createRequire(path.join(bandage.dir, 'package.json')),
    '@jbrowse/graph-fold',
  ).version,
}
const { calledOver, panSNHaplotype } = await import(
  fromWebsite.resolve('@gmod/gfa-tabix')
)
const { figureFit, figureScene } = await core('figureScene')
const { axisScaleOf } = await core('viewport')
const { runsOfWindow, walkFile } = await site('pangenomeWalkCut.ts')
const { EXCLUDED_SAMPLES } = await site('pangenomeSvStates.ts')
const { regionAnswer } = await site('pangenomeAnswer.ts')
const { drawEveryOrPlaced, graphHaplotypes, readWhole } = await site(
  'pangenomeGraphLayout.ts',
)
const { graphRow } = await site('pangenomePanels.ts')
const { referenceRowLabel } = await site('pangenomeProse.ts')
const { refusedPicks } = await site('pangenomeComplex.ts')
const { referenceGapsIn } = await site('pangenomeReferenceGaps.ts')

// The worker module registers its handler on `self` as it loads; node has no
// `self`, and nothing posts to it here
const hadSelf = 'self' in globalThis
if (!hadSelf) {
  globalThis.self = { addEventListener: () => {}, postMessage: () => {} }
}
const { painted } = await site('pangenomeGraphLayout.worker.ts')
if (!hadSelf) {
  delete globalThis.self
}

// The size the graph's caption says it leaves changes out under
export const CHANGE_BP = 1000

export const haplotypeOf = name => panSNHaplotype(name) ?? name

const sum = xs => xs.reduce((a, b) => a + b, 0)
const comma = n => n.toLocaleString('en-US')
const some = (xs, n = 3) =>
  `${xs.slice(0, n).join(', ')}${xs.length > n ? ', …' : ''}`
const sorted = xs => [...new Set(xs)].toSorted((a, b) => (a < b ? -1 : 1))

// The walk file's rows over `start`–`end`, read from its `departures` and
// `tile` units (columns as gfa-tabix parseDepartureRow and the walk format
// read them): each walk's departure records, from where it leaves the
// reference to where it rejoins, read on the reference forward, with its own
// bp and those of them the graph lacks, whether it turns strand, and whether
// it crosses a gap in the assembly, which its nBp tag counts the N of; and
// the stretch of the reference each of its pieces, one a tile, decodes to
async function fileRows(file, chrom, start, end) {
  const sequence = (await file.getReferenceSequences()).find(
    n => n === chrom || n.split('#').at(-1) === chrom,
  )
  const units = sequence
    ? (await file.getUnits(sequence)).filter(
        u =>
          (u.kind === 'departures' || u.kind === 'tile') &&
          u.start <= end &&
          u.end >= start,
      )
    : []
  // the reader's own unit read; WalkFile states no reader of a unit's rows
  const lines = new Set((await file.container.read(units)).flat())
  const records = []
  const pieces = []
  for (const line of lines) {
    const c = line.split('\t')
    if (c[3] === 'departure') {
      const leave = Number(c[8])
      const rejoin = Number(c[11])
      const refStart = Math.min(leave, rejoin)
      const refEnd = Math.max(leave, rejoin)
      if (refStart <= end && refEnd >= start) {
        records.push({
          walk: c[4],
          haplotype: haplotypeOf(c[4]),
          ownBp: Number(c[6]),
          missingBp: Number(c[7]),
          leave,
          rejoin,
          refStart,
          refEnd,
          switched: c[9] !== c[12],
          gap: c.slice(13).some(tag => /^nBp:i:[1-9]/.test(tag)),
        })
      }
    } else if (c[3] === 'walk' || c[3] === 'abridged') {
      pieces.push({ walk: c[4], start: Number(c[1]), end: Number(c[2]) })
    }
  }
  return { records, pieces }
}

const bigEnough = d =>
  Math.max(d.ownBp, d.refEnd - d.refStart, d.repeatedBp ?? 0) >= CHANGE_BP

// Every compared haplotype's departures over `start`–`end`, any size, each
// with the walks whose records state it, and where it has a call; and every
// compared walk's departure records there, and its pieces
export async function truthOf(walksUrl, { chrom, start, end }, compared) {
  const file = walkFile(walksUrl)
  const referenceGaps = await referenceGapsIn(file, chrom)
  const [haplotypes, { records, pieces }] = await Promise.all([
    file.getFormsForRange(chrom, start, end, { referenceGaps }),
    fileRows(file, chrom, start, end),
  ])
  const held = haplotypes.filter(h => compared(h.haplotype))
  const own = records.filter(r => compared(r.haplotype))
  const recordsOf = Map.groupBy(own, r => r.haplotype)
  return {
    calls: new Map(
      held.map(h => [
        h.haplotype,
        {
          covered: h.covered,
          passedTwice: h.passedTwice ?? [],
          departures: h.departures.filter(d => d.loaded === false),
          gaps: h.gaps,
        },
      ]),
    ),
    records: own,
    pieces: pieces.filter(p => compared(haplotypeOf(p.walk))),
    departures: held.flatMap(({ haplotype, departures }) =>
      departures
        .filter(d => d.refStart <= end && d.refEnd >= start)
        .map(d => {
          const of = (recordsOf.get(haplotype) ?? []).filter(
            r =>
              r.refStart === d.refStart &&
              r.refEnd === d.refEnd &&
              r.ownBp === d.altLength,
          )
          return {
            haplotype,
            refStart: d.refStart,
            refEnd: d.refEnd,
            ownBp: d.altLength,
            invertedBp: d.invertedBp,
            repeatedBp: d.repeatedBp,
            copied: d.copied,
            loaded: d.loaded !== false,
            gap: d.gap === true,
            missingBp: of[0]?.missingBp ?? 0,
            walks: of.map(r => r.walk),
          }
        }),
    ),
  }
}

// Each walk's moves off the reference, as gfa-tabix's runs reader reads the
// window's rows for `haplotypes`: between two stretches of a fragment, from
// where it leaves the reference to where it rejoins, read forward, the bp of
// its own between, and whether it turns strand
async function runsOf(walksUrl, region, haplotypes) {
  const { walks, stretches } = await runsOfWindow(
    walkFile(walksUrl),
    region,
    haplotypes,
  )
  const { starts, bp, against, offBefore } = stretches
  return walks.names.flatMap((walk, p) => {
    const moves = []
    for (let k = walks.offsets[p] + 1; k < walks.offsets[p + 1]; k++) {
      const leave = against[k - 1] ? starts[k - 1] : starts[k - 1] + bp[k - 1]
      const rejoin = against[k] ? starts[k] + bp[k] : starts[k]
      moves.push({
        walk,
        refStart: Math.min(leave, rejoin),
        refEnd: Math.max(leave, rejoin),
        ownBp: offBefore[k],
        missingBp: 0,
        switched: against[k - 1] !== against[k],
      })
    }
    return moves
  })
}

// Where a change leaves the reference and where it rejoins it: a walk back
// over a tandem copy rejoins at the copy's start
const leaveOf = c => c.refStart
const rejoinOf = c =>
  c.repeatedBp >= CHANGE_BP && c.copied ? c.copied[0] : c.refEnd

const kindOf = c => {
  const ref = c.refEnd - c.refStart
  return c.repeatedBp >= CHANGE_BP
    ? `${comma(c.repeatedBp)} bp walked again`
    : c.invertedBp > 0 && c.ownBp === ref
      ? `${comma(ref)} bp inversion`
      : c.ownBp === 0
        ? `${comma(ref)} bp deletion`
        : ref === 0
          ? `${comma(c.ownBp)} bp insertion`
          : `${comma(ref)} bp replaced by ${comma(c.ownBp)}${c.invertedBp > 0 ? `, ${comma(c.invertedBp)} of it inverted` : ''}`
}

export const changeText = c =>
  `${c.haplotype}'s ${kindOf(c)} at ${comma(c.refStart)}${c.refEnd === c.refStart ? '' : `-${comma(c.refEnd)}`}${c.missingBp > 0 ? `, ${comma(c.missingBp)} bp of it not in the graph` : ''}`

const flip = strand => (strand === '-' ? '+' : '-')

// The geometry bandage-core builds for the figure, as figureSvg builds it
function paint({ graph, placed, figure }) {
  const scene = figureScene(graph, placed, figure, {
    widthPx: figure.spec.width,
  })
  const fit = figureFit(
    scene.bounds,
    figure.spec.width,
    figure.spec.height,
    false,
  )
  return scene.geometry(scene.lift, axisScaleOf(fit.scale, false))
}

const placedOn = n =>
  n?.stable ? [n.stable.start, n.stable.start + n.length] : undefined

// The drawing as the threads walk it: the span it places on the reference,
// and per thread its walks and haplotypes, the count it is drawn as, its
// stretches along the reference read forward, its hops, and its moves off
// the reference read forward, each from where it leaves (undefined where the
// thread starts off it) to where it rejoins (undefined where it ends off it),
// the lengths of its own nodes between, the bp of the reference it reads
// backwards there, its hops, the nodes and links it is drawn with, and
// whether every one of them is painted; where it is first and last on the
// reference, and the arrow tips at its ends
export function routesOf(drawing) {
  const { graph, placed } = drawing
  const batch = paint(drawing)
  const nodes = new Map(graph.nodes.map(n => [n.id, n]))
  const onReference = graph.nodes.flatMap(n => placedOn(n) ?? [])
  const span = {
    start: onReference.reduce((a, b) => Math.min(a, b), Infinity),
    end: onReference.reduce((a, b) => Math.max(a, b), -Infinity),
  }
  // an arrow tip by the end of the node it is drawn at, the nearer end of the
  // node's placed points
  const tips = new Set(
    (batch.looseEnds ?? []).map(({ node, tip }) => {
      const at = placed.nodePositions[node] ?? []
      const away = p => (p ? Math.hypot(p.x - tip.x, p.y - tip.y) : Infinity)
      return `${node} ${away(at[0]) <= away(at.at(-1)) ? 'start' : 'end'}`
    }),
  )
  const reference = (graph.paths ?? []).find(
    p =>
      p.name === graph.referencePath ||
      (p.members ?? []).includes(graph.referencePath),
  )
  const threads = (graph.paths ?? [])
    .filter(p => p.count !== undefined && p !== reference)
    .map(p => {
      const ids = p.nodeIds
      // the link each pair of steps takes, and the strand each step is read on
      const links = ids.slice(1).map((y, k) => {
        const x = ids[k]
        const i = graph.edges.findIndex(
          e =>
            e.pathIds?.includes(p.name) &&
            ((e.from === x && e.to === y) || (e.from === y && e.to === x)),
        )
        const e = graph.edges[i]
        return !e
          ? { index: -1, out: '+', in: '+' }
          : e.from === x && e.to === y
            ? { index: i, out: e.fromStrand ?? '+', in: e.toStrand ?? '+' }
            : {
                index: i,
                out: flip(e.toStrand ?? '+'),
                in: flip(e.fromStrand ?? '+'),
              }
      })
      const strand = k => links[k - 1]?.in ?? links[k]?.out ?? '+'
      const at = k => placedOn(nodes.get(ids[k]))
      const exit = k => (strand(k) === '+' ? at(k)[1] : at(k)[0])
      const entry = k => (strand(k) === '+' ? at(k)[0] : at(k)[1])
      // the nodes of its own between two steps, by their lengths
      const ownOf = (from, to) => {
        const own = ids
          .slice(from, to)
          .map(id => nodes.get(id))
          .filter(n => !placedOn(n))
        return {
          least: sum(own.map(n => n?.lengthSpan?.least ?? n?.length ?? 0)),
          most: sum(own.map(n => n?.lengthSpan?.most ?? n?.length ?? 0)),
          count: own.length,
        }
      }
      // its steps on the reference either way round, and between two of
      // them, or before the first or after the last, each hop: where the
      // thread goes other than on along the reference, from where it leaves
      // it to where it lands, the bp of its own between, and whether it
      // turns strand
      const onIt = ids.map((_, k) => k).filter(k => at(k))
      const hops = []
      for (let i = 0; i <= onIt.length; i++) {
        const a = onIt[i - 1]
        const b = onIt[i]
        const own = ownOf(a === undefined ? 0 : a + 1, b)
        const both = a !== undefined && b !== undefined
        const switched = both && strand(a) !== strand(b)
        if (own.count > 0 || switched || (both && exit(a) !== entry(b))) {
          hops.push({
            after: a ?? -1,
            from: a === undefined ? undefined : exit(a),
            to: b === undefined ? undefined : entry(b),
            own,
            switched,
          })
        }
      }
      // the steps read forward on the reference, between which a thread
      // leaves it: over nodes of its own, nodes of the reference read
      // backwards, or straight to another place
      const steps = onIt.filter(k => strand(k) === '+')
      const move = (from, to) => {
        const between = ids
          .slice(from === undefined ? 0 : from + 1, to)
          .map(id => nodes.get(id))
        const linksOf = links.slice(from ?? 0, to ?? ids.length - 1)
        return {
          leave: from === undefined ? undefined : exit(from),
          rejoin: to === undefined ? undefined : entry(to),
          own: ownOf(from === undefined ? 0 : from + 1, to),
          turnedBp: sum(between.filter(placedOn).map(n => n.length)),
          hops: hops.filter(
            h => h.after >= (from ?? -1) && h.after < (to ?? ids.length),
          ),
          // what it is drawn with, the nodes between and the links
          nodeIds: ids.slice(from === undefined ? 0 : from + 1, to),
          linkIndexes: linksOf.map(l => l.index),
          painted:
            ids
              .slice(from ?? 0, (to ?? ids.length - 1) + 1)
              .every(id => batch.nodeStrokeRuns.has(id)) &&
            linksOf.every(
              l => l.index >= 0 && batch.edgeCurveRuns.has(l.index),
            ),
        }
      }
      const moves = (
        steps.length === 0
          ? [move(undefined, undefined)]
          : [
              ...(steps[0] > 0 ? [move(undefined, steps[0])] : []),
              ...steps.slice(1).map((to, k) => move(steps[k], to)),
              ...(steps.at(-1) < ids.length - 1
                ? [move(steps.at(-1), undefined)]
                : []),
            ]
      ).filter(
        m =>
          m.own.count > 0 ||
          m.turnedBp > 0 ||
          m.leave === undefined ||
          m.rejoin === undefined ||
          m.leave !== m.rejoin,
      )
      // its forward steps, those that follow on along the reference as one
      const along = []
      steps.forEach((k, i) => {
        const [s, e] = at(k)
        const last = along.at(-1)
        if (last && steps[i - 1] === k - 1 && last[1] === s) {
          last[1] = e
        } else {
          along.push([s, e])
        }
      })
      const walks = [...new Set(p.members ?? [p.name])]
      return {
        name: p.name,
        walks,
        haplotypes: sorted(walks.map(haplotypeOf)),
        count: p.count,
        along,
        hops,
        moves,
        // where the thread is first and last on the reference, either way
        // round, and whether an arrow tip is drawn at its ends
        first: onIt.length > 0 ? entry(onIt[0]) : undefined,
        last: onIt.length > 0 ? exit(onIt.at(-1)) : undefined,
        tipAtStart: tips.has(
          `${ids[0]} ${strand(0) === '+' ? 'start' : 'end'}`,
        ),
        tipAtEnd: tips.has(
          `${ids.at(-1)} ${strand(ids.length - 1) === '+' ? 'end' : 'start'}`,
        ),
      }
    })
  return { span, threads }
}

// A change's own sequence that is not the reference's read backwards or
// again: what its off-reference nodes are to hold
const offBp = c => Math.max(0, c.ownBp - c.invertedBp - c.repeatedBp)
const holds = (c, m) => m.own.least <= offBp(c) && offBp(c) <= m.own.most
// as a branch draws it: in nodes whose lengths hold it, or, under CHANGE_BP
// of it, as a link or nodes under that
const sized = (c, m) =>
  offBp(c) >= CHANGE_BP ? holds(c, m) : m.own.most < CHANGE_BP

// What a thread draws of a change whose both ends lie in the span, or why not
function within(c, moves) {
  const there = moves.filter(
    m => m.leave === leaveOf(c) && m.rejoin === rejoinOf(c),
  )
  const turned = m =>
    c.invertedBp >= CHANGE_BP
      ? m.turnedBp > 0
      : c.invertedBp === 0
        ? m.turnedBp === 0
        : true
  const tests = [
    {
      why: 'no thread of it leaves the reference there and rejoins it there',
      test: () => true,
    },
    {
      why: 'its thread there holds no node of its own size',
      test: m => sized(c, m),
    },
    {
      why:
        c.invertedBp > 0
          ? 'its thread there turns no strand'
          : 'its thread there turns strand',
      test: turned,
    },
    {
      why: 'a node or link of its branch is not painted',
      test: m => m.painted,
    },
  ]
  let left = there
  for (const { why, test } of tests) {
    left = left.filter(test)
    if (left.length === 0) {
      return why
    }
  }
  return undefined
}

// Whether a thread stops at a place, on the reference or after nodes of its
// own or of the reference read backwards, at either end
const stopsAt = (t, pos) =>
  t.first === pos ||
  t.last === pos ||
  t.moves.some(
    m =>
      (m.leave === undefined && m.rejoin === pos) ||
      (m.rejoin === undefined && m.leave === pos),
  )

// What a thread draws of a change whose far end lies past the span: it
// leaves the reference at the near end and stops. The arrow tip where it
// stops is held with the thread's ends
const nearOf = (c, inSpan) => (inSpan(leaveOf(c)) ? leaveOf(c) : rejoinOf(c))
const pastSpan = (c, threads, inSpan) =>
  threads.some(t => stopsAt(t, nearOf(c, inSpan)))
    ? undefined
    : `no thread of it stops at ${comma(nearOf(c, inSpan))}, where it leaves the drawing`

// How many of a thread's two ends are at a place on the reference
const stopsOn = (t, pos) => (t.first === pos ? 1 : 0) + (t.last === pos ? 1 : 0)

// Whether a thread leaves or rejoins the reference at a place, or starts or
// stops on it there
const leavesAt = (t, pos) =>
  t.first === pos ||
  t.last === pos ||
  t.moves.some(m => m.leave === pos || m.rejoin === pos)

// Whether a stretch of the reference, s–e, lies over another, or straight
// past a point
const lies = (s, e, from, to) => (from === to ? s < from : s < to) && e > from

// The stretches a thread runs along the reference over another, or straight
// past a point, each cut to it
const alongOver = (t, from, to) =>
  t.along
    .filter(([s, e]) => lies(s, e, from, to))
    .map(([s, e]) => [Math.max(s, from), Math.min(e, to)])

// The stretch a drawing is judged over: its window and all it places on the
// reference about it, the margin the worker draws included. The truth is
// read over it
export const judgedOf = (window, span) => ({
  start: Math.min(window.start, span.start),
  end: Math.max(window.end, span.end),
})

// The drawing placing the reference over the whole window; each change with
// an end in the window or the drawing's margin, drawn as it is, and so each
// walk's own record where its haplotype has no call; its haplotype held; no
// walk drawn along the reference over its own departure; every move off the
// reference of CHANGE_BP or more on a thread a departure of each of its
// haplotypes; every end of a thread inside the span where each of its walks
// makes a change, leaves the drawing or ends; each thread drawn as many as
// it holds; and no thread lit for the reference's row making a change the
// row says its haplotypes do not. `placed`, where the page draws the rows'
// haplotypes alone, are the only ones held, and `asked` are those it asks for
// at all. `runs`, where read, are the runs
// of the haplotypes with no call over a move of a thread they are on. `row`,
// where the page lights the reference's row, is its label, its haplotypes
// and the size it says they make no change of
export function changeProblems(
  truth,
  { span, threads },
  window,
  placed,
  row,
  asked,
) {
  const { departures, calls, records, pieces, runs = [] } = truth
  const extent = judgedOf(window, span)
  const inSpan = pos => pos >= span.start && pos <= span.end
  const inWindow = pos => pos >= window.start && pos <= window.end
  const inJudged = pos => pos >= extent.start && pos <= extent.end
  // a change or record with no end in the window, only in the margin
  const marginal = c => !inWindow(leaveOf(c)) && !inWindow(rejoinOf(c))
  const inMargin = c => (marginal(c) ? ", in the drawing's margin" : '')
  const shown = h => !placed || placed.includes(h)
  const short =
    span.start <= window.start && span.end >= window.end
      ? []
      : [
          `the drawing places the reference ${span.start <= span.end ? `over ${comma(span.start)}-${comma(span.end)}` : 'nowhere'}, short of the window, ${comma(window.start)}-${comma(window.end)}`,
        ]
  const called = (h, { from, to }) =>
    calledOver(calls.get(h) ?? NO_CALL, from, to, span)
  // a hop a walk's own record or run states: between the same places,
  // either way round, turning strand as it does, of the bp its nodes hold,
  // or, where the thread starts or stops off the reference, at one end of
  // one whose other lies past the span or across a gap in the assembly, which
  // no hop crosses
  const states = (h, r) =>
    h.from !== undefined && h.to !== undefined
      ? !r.gap &&
        Math.min(h.from, h.to) === r.refStart &&
        Math.max(h.from, h.to) === r.refEnd &&
        h.switched === r.switched &&
        (r.ownBp >= CHANGE_BP
          ? h.own.least <= r.ownBp && r.ownBp - r.missingBp <= h.own.most
          : h.own.most < CHANGE_BP)
      : [h.from, h.to].some(
          p =>
            (p === r.refStart && (r.gap === true || !inSpan(r.refEnd))) ||
            (p === r.refEnd && (r.gap === true || !inSpan(r.refStart))),
        )
  // a walk's departure record of CHANGE_BP or more where its haplotype has
  // no call and no departure of the haplotype is the record's: a change of
  // that walk alone, held to its threads read either way round
  const stated = new Set(
    departures.flatMap(c => c.walks.map(w => `${w} ${c.refStart} ${c.refEnd}`)),
  )
  const ofWalks = records.filter(
    r =>
      !r.gap &&
      bigEnough(r) &&
      (inJudged(r.refStart) || inJudged(r.refEnd)) &&
      shown(r.haplotype) &&
      !stated.has(`${r.walk} ${r.refStart} ${r.refEnd}`) &&
      !called(r.haplotype, { from: r.refStart, to: r.refEnd }),
  )
  const ended = departures.filter(
    c =>
      !c.gap &&
      bigEnough(c) &&
      (inJudged(leaveOf(c)) || inJudged(rejoinOf(c))) &&
      shown(c.haplotype),
  )
  const here = ended.filter(c => c.loaded)
  const unread = ended.filter(c => !c.loaded)
  const byHaplotype = Map.groupBy(
    threads.flatMap(t => t.haplotypes.map(h => [h, t])),
    ([h]) => h,
  )
  const threadsOf = h => (byHaplotype.get(h) ?? []).map(([, t]) => t)
  const unheld = cs =>
    sorted(cs.filter(c => !byHaplotype.has(c.haplotype)).map(c => c.haplotype))
  const drawn = here.flatMap(c => {
    const own = threadsOf(c.haplotype)
    const why =
      own.length === 0
        ? undefined
        : inSpan(leaveOf(c)) && inSpan(rejoinOf(c))
          ? within(
              c,
              own.flatMap(t => t.moves),
            )
          : pastSpan(c, own, inSpan)
    return why ? [`${changeText(c)}${inMargin(c)}: ${why}`] : []
  })
  const drawnOfWalks = ofWalks.flatMap(r => {
    const own = threads.filter(t => t.walks.includes(r.walk))
    const near = inSpan(r.refStart) ? r.refStart : r.refEnd
    const why = !byHaplotype.has(r.haplotype)
      ? undefined
      : own.length === 0
        ? 'no thread of the walk is drawn'
        : inSpan(r.refStart) && inSpan(r.refEnd)
          ? own.some(t => t.hops.some(h => states(h, r)))
            ? undefined
            : 'no thread of the walk leaves the reference at one and rejoins it at the other'
          : own.some(t => stopsAt(t, near))
            ? undefined
            : `no thread of the walk stops at ${comma(near)}, where it leaves the drawing`
    return why
      ? [
          `${r.walk} leaves the reference at ${comma(r.leave)} and rejoins it at ${comma(r.rejoin)}, ${comma(r.ownBp)} bp of its own between${r.missingBp > 0 ? `, ${comma(r.missingBp)} of them not in the graph` : ''}${inMargin(r)}: ${why}`,
        ]
      : []
  })
  // a departure over contig the read did not load: a thread of its
  // haplotype leaves the reference at each of its ends in the span
  const leftAt = unread.flatMap(c => {
    const own = threadsOf(c.haplotype)
    const gone = [c.refStart, c.refEnd].filter(
      pos => inSpan(pos) && !own.some(t => leavesAt(t, pos)),
    )
    return own.length > 0 && gone.length > 0
      ? [
          `${c.haplotype} leaves the reference at ${comma(c.refStart)} and rejoins it at ${comma(c.refEnd)} over contig the read did not load${inMargin(c)}: no thread of it leaves the reference at ${gone.map(comma).join(' or ')}`,
        ]
      : []
  })
  // a haplotype with a gap here and a piece of its walk in the span, asked for
  // and not drawn
  const notHeldGap = sorted(
    records
      .filter(
        r =>
          r.gap &&
          asked.includes(r.haplotype) &&
          !byHaplotype.has(r.haplotype) &&
          pieces.some(
            p => p.walk === r.walk && p.start < span.end && p.end > span.start,
          ),
      )
      .map(r => r.haplotype),
  )
  // a gap in the assembly: a thread of its walk stops at each side of it in
  // the span, two where both sides are one place
  const pastGap = records.flatMap(r => {
    const own = threads.filter(t => t.walks.includes(r.walk))
    const sides = r.gap && own.length > 0 ? [r.refStart, r.refEnd] : []
    const gone = sides.filter(
      pos =>
        pos > span.start &&
        pos < span.end &&
        sum(own.map(t => stopsOn(t, pos))) <
          sides.filter(side => side === pos).length,
    )
    return gone.length > 0
      ? [
          `${r.walk} has a gap in its assembly from ${comma(r.leave)} to ${comma(r.rejoin)}: no thread of it stops at ${sorted(gone).map(comma).join(' or ')}`,
        ]
      : []
  })
  // no walk is drawn along the part judged of a departure of CHANGE_BP or
  // more it takes: the walks its records name, or, where they name none,
  // every walk of its haplotype where it has a call there. A named walk that
  // may pass the stretch again, its haplotype passing it twice, is drawn
  // along it only where a piece of the walk lies. Over contig the read did
  // not load, where the reference may be walked in contig the read lacks,
  // every walk of its haplotype is drawn along CHANGE_BP or more of it only
  // where a piece of the walk lies. Past a point, as an insertion's, a piece
  // that reaches it lies there: pieces may break at it, as a tile does
  const passes = Map.groupBy(pieces, p => p.walk)
  const pieceOn = (w, [s, e]) =>
    (passes.get(w) ?? []).some(p =>
      s === e ? p.start <= s && p.end >= s : lies(p.start, p.end, s, e),
    )
  const over = departures.flatMap(c => {
    if (
      !shown(c.haplotype) ||
      (c.loaded
        ? !bigEnough(c) || c.repeatedBp >= CHANGE_BP
        : c.refEnd - c.refStart < CHANGE_BP)
    ) {
      return []
    }
    const from = Math.max(c.refStart, extent.start)
    const to = Math.min(c.refEnd, extent.end)
    if (from > to) {
      return []
    }
    const again =
      !c.loaded ||
      (c.walks.length > 0 &&
        (calls.get(c.haplotype)?.passedTwice ?? []).some(
          ([a, b]) => a <= c.refEnd && b >= c.refStart,
        ))
    const takes = !c.loaded
      ? w => haplotypeOf(w) === c.haplotype
      : c.walks.length > 0
        ? w => c.walks.includes(w)
        : called(c.haplotype, { from: c.refStart, to: c.refEnd })
          ? () => true
          : () => false
    const along = threadsOf(c.haplotype).some(t =>
      t.walks.some(
        w =>
          takes(w) &&
          alongOver(t, from, to).some(
            stretch => !again || !pieceOn(w, stretch),
          ),
      ),
    )
    const where =
      from > window.end || to < window.start ? ", in the drawing's margin" : ''
    return !along
      ? []
      : c.loaded
        ? [
            `${changeText(c)}${where}: a thread of it runs along the reference over it`,
          ]
        : [
            `${c.haplotype} leaves the reference at ${comma(c.refStart)} and rejoins it at ${comma(c.refEnd)} ${c.gap ? 'across a gap or contig the graph left out' : 'over contig the read did not load'}${where}: a thread of it runs along the reference over it where no piece of its walk lies`,
          ]
  })
  // a move is a departure of a haplotype on its thread where both lie
  // between the same places and the move's nodes hold its own bp, or draw a
  // link for one under CHANGE_BP of its own, or where a thread starting or
  // stopping off the reference is one whose far end lies past the span.
  // Where the haplotype has no call over the move, one of its walks on the
  // thread has a record or a run that states each hop of the move
  const explains = (m, c) =>
    m.leave !== undefined && m.rejoin !== undefined
      ? !c.gap &&
        m.leave === leaveOf(c) &&
        m.rejoin === rejoinOf(c) &&
        (sized(c, m) || holds(c, m))
      : m.rejoin !== undefined
        ? m.rejoin === rejoinOf(c) && (!c.loaded || !inSpan(leaveOf(c)))
        : m.leave !== undefined
          ? m.leave === leaveOf(c) && (!c.loaded || !inSpan(rejoinOf(c)))
          : !c.loaded || !inSpan(leaveOf(c)) || !inSpan(rejoinOf(c))
  const ofHaplotype = Map.groupBy(departures, c => c.haplotype)
  const ofWalk = Map.groupBy([...records, ...runs], r => r.walk)
  const converse = threads.flatMap(t =>
    t.moves.flatMap(m => {
      const without = bigMove(m)
        ? t.haplotypes.filter(
            h =>
              !(ofHaplotype.get(h) ?? []).some(c => explains(m, c)) &&
              (hasCall(truth, span, h, m) ||
                !t.walks.some(
                  w =>
                    haplotypeOf(w) === h &&
                    m.hops.every(hop =>
                      (ofWalk.get(w) ?? []).some(r => states(hop, r)),
                    ),
                )),
          )
        : []
      return without.length > 0
        ? [
            `a thread ${moveText(m)}, a departure of none of ${without.length === t.haplotypes.length ? `its ${t.haplotypes.length}` : `${without.length} of its ${t.haplotypes.length}`} haplotypes: ${some(without)}`,
          ]
        : []
    }),
  )
  // every end of a thread inside the span: each walk on it makes a change of
  // CHANGE_BP or more there, by a departure of its haplotype or a record or
  // run of its own, or leaves the drawing or the read there, by one whose
  // far end lies past the span or over contig not loaded, or its contig ends
  // there, where its haplotype's call starts or stops, or has a gap there; and
  // an arrow tip where one goes on past the span
  const edgeAt = (h, pos) =>
    [
      ...(calls.get(h)?.covered ?? []),
      ...(calls.get(h)?.passedTwice ?? []),
    ].some(([a, b]) => a === pos || b === pos)
  const ends = threads.flatMap(t =>
    [
      [t.first, t.tipAtStart],
      [t.last, t.tipAtEnd],
    ].flatMap(([pos, tip]) => {
      if (pos === undefined || pos <= span.start || pos >= span.end) {
        return []
      }
      const reasons = t.walks.map(w => {
        const h = haplotypeOf(w)
        const ds = (ofHaplotype.get(h) ?? []).filter(
          c => leaveOf(c) === pos || rejoinOf(c) === pos,
        )
        const rs = (ofWalk.get(w) ?? []).filter(
          r => r.refStart === pos || r.refEnd === pos,
        )
        const leaving = [
          ...ds.filter(
            c =>
              !c.gap &&
              (!c.loaded || !inSpan(leaveOf(c)) || !inSpan(rejoinOf(c))),
          ),
          // nor does one go on over contig the graph left out, which is no
          // change either, though its record is not one across a gap
          ...rs.filter(
            r =>
              !r.gap &&
              r.missingBp === 0 &&
              (!inSpan(r.refStart) || !inSpan(r.refEnd)),
          ),
        ]
        return {
          h,
          goesOn: leaving.length > 0,
          // the core may draw it with an arrow tip or with none
          leftOut: rs.some(
            r => r.missingBp > 0 && (!inSpan(r.refStart) || !inSpan(r.refEnd)),
          ),
          why:
            leaving.length > 0 ||
            [...ds, ...rs].some(c => bigEnough(c) || c.gap) ||
            edgeAt(h, pos),
        }
      })
      const none = sorted(reasons.filter(r => !r.why).map(r => r.h))
      const goOn = sorted(reasons.filter(r => r.goesOn).map(r => r.h))
      const n = t.haplotypes.length
      return [
        ...(none.length > 0
          ? [
              `a thread of ${n} haplotypes stops at ${comma(pos)}, where ${none.length === n ? 'none of them has a' : `${none.length} of them have no`} change of 1 kb or more, departure out of the drawing, gap in its assembly or contig end there: ${some(none)}`,
            ]
          : []),
        ...(goOn.length > 0 && !tip
          ? [
              `a thread of ${n} haplotypes stops at ${comma(pos)} with no arrow tip, where ${goOn.length === n ? 'each of them goes' : `${goOn.length} of them go`} on past the drawing: ${some(goOn)}`,
            ]
          : []),
        ...(goOn.length === 0 && tip && !reasons.every(r => r.leftOut)
          ? [
              `a thread of ${n} haplotypes stops at ${comma(pos)} with an arrow tip, where none of them goes on past the drawing`,
            ]
          : []),
      ]
    }),
  )
  const counts = threads.flatMap(t =>
    t.count === t.haplotypes.length
      ? []
      : [
          `a thread of ${t.haplotypes.length} haplotypes is drawn as ${t.count}: ${some(t.haplotypes)}`,
        ],
  )
  // no thread lit for the reference's row moves off the reference by as much
  // as the row says its haplotypes do not
  const inRow = new Set(row?.members ?? [])
  const unchanged = threads.flatMap(t => {
    const lit = t.haplotypes.filter(h => inRow.has(h))
    return lit.length === 0
      ? []
      : t.moves
          .filter(m => bigMove(m, row.floorBp))
          .map(
            m =>
              `a thread lit for "${row.label}" ${moveText(m)}, ${lit.length === t.haplotypes.length ? `each of its ${lit.length}` : `${lit.length} of its ${t.haplotypes.length}`} haplotypes in that row: ${some(lit)}`,
          )
  })
  // each haplotype once: those leaving over contig not loaded apart, and
  // those with a change in the window apart from those with one only in the
  // drawing's margin
  const notHeldUnread = unheld(unread)
  const notHeldHere = unheld(
    [...here, ...ofWalks].filter(c => !marginal(c)),
  ).filter(h => !notHeldUnread.includes(h))
  const notHeldMargin = unheld([...here, ...ofWalks]).filter(
    h => !notHeldUnread.includes(h) && !notHeldHere.includes(h),
  )
  const ofWindow = here.filter(c => !marginal(c))
  return {
    // the window's own, as the cases state them
    changes: ofWindow.length,
    judged: ofWindow.filter(c => byHaplotype.has(c.haplotype)).length,
    // the haplotypes with a departure of CHANGE_BP or more across the whole
    // window
    spanned: new Set(
      departures
        .filter(
          c =>
            !c.gap &&
            bigEnough(c) &&
            c.refStart < window.start &&
            c.refEnd > window.end &&
            shown(c.haplotype),
        )
        .map(c => c.haplotype),
    ).size,
    problems: [
      ...short,
      ...(notHeldHere.length > 0
        ? [
            `${notHeldHere.length} haplotypes, each with a change of 1 kb or more here, are not in the drawing: ${notHeldHere.join(', ')}`,
          ]
        : []),
      ...(notHeldMargin.length > 0
        ? [
            `${notHeldMargin.length} haplotypes, each with a change of 1 kb or more in the drawing's margin alone, are not in the drawing: ${notHeldMargin.join(', ')}`,
          ]
        : []),
      ...(notHeldUnread.length > 0
        ? [
            `${notHeldUnread.length} haplotypes, each leaving the reference here over contig the read did not load, are not in the drawing: ${notHeldUnread.join(', ')}`,
          ]
        : []),
      ...(notHeldGap.length > 0
        ? [
            `${notHeldGap.length} haplotypes, each with a gap in its assembly here, are asked for and not in the drawing: ${notHeldGap.join(', ')}`,
          ]
        : []),
      ...drawn,
      ...drawnOfWalks,
      ...leftAt,
      ...pastGap,
      ...over,
      ...converse,
      ...ends,
      ...counts,
      ...unchanged,
    ],
  }
}

// What a thread does off the reference in a move, and from and to where
const moveText = m =>
  `${[
    m.own.count > 0
      ? `takes ${comma(m.own.least)}${m.own.most === m.own.least ? '' : `-${comma(m.own.most)}`} bp of its own`
      : undefined,
    m.turnedBp > 0 ? `reads ${comma(m.turnedBp)} bp backwards` : undefined,
    m.own.count === 0 && m.turnedBp === 0 ? 'skips the reference' : undefined,
  ]
    .filter(Boolean)
    .join(
      ' and ',
    )}${m.leave === undefined ? '' : ` from ${comma(m.leave)}`}${m.rejoin === undefined ? '' : ` to ${comma(m.rejoin)}`}`

// A move of CHANGE_BP or more: of its own nodes, of the reference read
// backwards, or between places that far apart
const bigMove = (m, bp = CHANGE_BP) =>
  m.own.most >= bp ||
  m.turnedBp >= bp ||
  (m.leave !== undefined &&
    m.rejoin !== undefined &&
    Math.abs(m.rejoin - m.leave) >= bp)

// The reference a move lies over, to the span's edge where it starts or
// stops off the reference
const stretchOf = (m, span) => ({
  from: Math.min(m.leave ?? span.start, m.rejoin ?? span.start),
  to: Math.max(m.leave ?? span.end, m.rejoin ?? span.end),
})

// What a haplotype the forms read has no walk of has a call over: nothing
const NO_CALL = { covered: [], passedTwice: [] }

// Whether a haplotype has a call over the reference a move lies over
export const hasCall = ({ calls }, span, h, m) => {
  const { from, to } = stretchOf(m, span)
  return Boolean(calledOver(calls.get(h) ?? NO_CALL, from, to, span))
}

// The haplotypes with no call over a move of CHANGE_BP or more of a thread
// they are on, whose runs the check reads
export const offCall = (truth, { span, threads }) =>
  sorted(
    threads.flatMap(t =>
      t.moves
        .filter(m => bigMove(m))
        .flatMap(m => t.haplotypes.filter(h => !hasCall(truth, span, h, m))),
    ),
  )

// The drawing the page's worker paints for a typed window, asked as the page
// asks it: with rows, for every haplotype of the read; without, as where no
// haplotype's changes differ from the reference's, for those read whole;
// opening on the row it lights, else on the first by name. Each lit row
// only renames threads, so none is lit; `row` is the reference's row where
// the page lights it, beside the row it opens on, and says its haplotypes
// make no change of some size, with its label, its haplotypes and that size.
// Where the worker falls back to the rows' haplotypes, `placed` names them
export async function pageDrawing(dataset, examples, text) {
  const { region, reading, formsError } = await regionAnswer(
    dataset,
    examples,
    text,
  )
  if (!reading) {
    return { region, readError: formsError?.name }
  }
  const panel = reading.tooManyUnplaced ? undefined : reading.panel
  const requested = panel
    ? graphHaplotypes(reading.matrixRows)
    : readWhole(reading.matrixRows, reading.notReadWhole)
  const opening = panel ? graphRow(panel, region.chrom) : undefined
  const reference = panel?.rows.find(r => r.marks.length === 0)
  const row =
    opening && reference && panel.floorBp !== undefined
      ? {
          label: referenceRowLabel(panel, dataset.reference.label),
          members: reference.members,
          floorBp: panel.floorBp,
        }
      : undefined
  const request = {
    walksUrl: dataset.walksUrl,
    eventsUrl: dataset.eventsUrl,
    region,
    layout: 'stress',
    genes: [],
    haplotype:
      opening?.haplotype ?? refusedPicks(reading, dataset.reference.label)[0],
    ...requested,
    lit: [],
    expand: [],
  }
  try {
    const drawing = await drawEveryOrPlaced(
      (haplotypes, rowsOnly) =>
        painted(request, haplotypes).then(p => ({ ...p, rowsOnly })),
      request,
    )
    return {
      region,
      drawing,
      placed: drawing.rowsOnly ? requested.placed : undefined,
      asked: drawing.rowsOnly ? requested.placed : requested.haplotypes,
      row,
    }
  } catch (e) {
    if (e instanceof Error && 'regionTooLarge' in e) {
      return { region, refused: e.message }
    }
    throw e
  }
}

export const comparedIn = dataset => {
  const notCompared = new Set([dataset.reference.label, ...EXCLUDED_SAMPLES])
  return h => !notCompared.has(haplotypeOf(h).split('#')[0])
}

// The walk file's departures over the window and the span a drawing places
// on the reference, with the runs of the haplotypes that have no call over a
// move of theirs
export async function truthFor(dataset, region, routes) {
  const truth = await truthOf(
    dataset.walksUrl,
    { chrom: region.chrom, ...judgedOf(region, routes.span) },
    comparedIn(dataset),
  )
  const off = offCall(truth, routes)
  const runs = off.length > 0 ? await runsOf(dataset.walksUrl, region, off) : []
  return { ...truth, runs }
}

// What a read says where no walk came back, apart from a refusal's own words
const NO_WALK_READ = 'no walk read'

// A typed window read: the page's drawing and its truth. A window the worker
// refuses, or with no walk read, has no drawing and says why, with the name of
// the error (`readError`) where the read of the walk file failed
export async function readChanges(dataset, examples, text) {
  const { region, drawing, placed, asked, row, refused, readError } =
    await pageDrawing(dataset, examples, text)
  if (!drawing) {
    return { region, refused: refused ?? NO_WALK_READ, readError }
  }
  const routes = routesOf(drawing)
  const truth = await truthFor(dataset, region, routes)
  return { region, drawing, placed, asked, row, routes, truth }
}

// How the page draws a window, where it does not draw it with every
// haplotype of the read: refused, or the rows' haplotypes alone
export const drawnAs = ({ refused, drawing }) =>
  refused
    ? `refused: ${refused}`
    : drawing.rowsOnly
      ? `the rows' ${drawing.rowsOnly.drawn} haplotypes alone, ${drawing.rowsOnly.others} of the read's left out`
      : undefined

// A read held to the rules above: the changes of 1 kb or more with an end
// in the window, how many of them the drawing holds, the haplotypes that
// depart across the whole window, and what it draws wrong, the caption's
// threshold among it
export function judge({ region, drawing, placed, asked, row, routes, truth }) {
  return {
    ...changeProblems(truth, routes, region, placed, row, asked),
    ...(drawing.foldedBelowBp === CHANGE_BP
      ? {}
      : {
          caption: `the caption says changes under ${comma(drawing.foldedBelowBp)} bp are left out, where the check holds ${comma(CHANGE_BP)} bp`,
        }),
  }
}

// `count` windows of `width` bp, seeded, each at a place drawn uniformly over
// the dataset's sequences, typed as the page takes a region
export function seededWindows(sequences, seed, count, width) {
  const long = sequences.filter(s => s.length > 2 * width)
  const total = sum(long.map(s => s.length - width))
  let state = seed
  const next = () => {
    state = (state * 1103515245 + 12345) % 2147483648
    return state / 2147483648
  }
  return Array.from({ length: count }, () => {
    let at = Math.floor(next() * total)
    const sequence = long.find(s => {
      if (at < s.length - width) {
        return true
      }
      at -= s.length - width
      return false
    })
    return `${sequence.name}:${at + 1}-${at + width}`
  })
}
