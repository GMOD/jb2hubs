// Whether the page's graph draws every change of 1 kb or more, read apart
// from the fold: checkPangenomeChanges.mjs holds each window to it.
//
// The truth is each haplotype's departures as gfa-tabix's getFormsForRange
// decodes them from the walk file, with the bp of each the graph lacks from
// the file's departure records. The subject is the drawing as the page's
// worker paints it: the graph it hands the figure and the geometry
// bandage-core builds from it, its node bodies, links and arrow tips, each by
// the node or link it draws.
//
// A change is a departure of 1 kb or more of its own, of the reference's, or
// walked again, of a compared haplotype, with an end in the window. The
// drawing holds its haplotype, and one of the haplotype's threads leaves the
// reference where it leaves and:
// - where its far end lies in the drawing's span too, rejoins where it
//   rejoins, through off-reference nodes whose lengths hold its own bp (a
//   link, where it has under 1 kb of its own), turning strand where it is
//   inverted, each node and link painted
// - where its far end lies past the span, stops there or after nodes of its
//   own, with an arrow tip at its end
// And the converse: every move off the reference of 1 kb or more a thread
// makes is a departure, of any size, of each haplotype on the thread, from
// and to the same places, of a length its nodes hold.
//
// A departure over contig the read did not load states no change (gfa-tabix
// walkDepartures.d.ts), so it is not held to a branch; it still answers for a
// move. Where the page draws the rows' haplotypes alone, as it says it does
// past its node limit, only theirs are held.

import { createRequire } from 'node:module'

const site = file =>
  import(new URL(`../website/src/pangenome/${file}`, import.meta.url).href)
const fromWebsite = createRequire(
  new URL('../website/package.json', import.meta.url),
)
const core = file =>
  import(fromWebsite.resolve(`@jbrowse/bandage-core/${file}`))
const { panSNHaplotype } = await import(fromWebsite.resolve('@gmod/gfa-tabix'))
const { figureFit, figureScene } = await core('figureScene')
const { axisScaleOf } = await core('viewport')
const { walkFile } = await site('pangenomeWalkCut.ts')
const { EXCLUDED_SAMPLES } = await site('pangenomeSvStates.ts')
const { regionAnswer } = await site('pangenomeAnswer.ts')
const { drawEveryOrPlaced, graphHaplotypes, readWhole } = await site(
  'pangenomeGraphLayout.ts',
)
const { graphRow } = await site('pangenomePanels.ts')
const { refusedPicks } = await site('pangenomeComplex.ts')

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

// The walk file's departure records with an end in `start`–`end`, read from
// its `departures` units (columns as gfa-tabix parseDepartureRow reads them):
// the bp of each the graph lacks
async function departureRecords(file, chrom, start, end) {
  const sequence = (await file.getReferenceSequences()).find(
    n => n === chrom || n.split('#').at(-1) === chrom,
  )
  const units = sequence
    ? (await file.getUnits(sequence)).filter(
        u => u.kind === 'departures' && u.start <= end && u.end >= start,
      )
    : []
  // the reader's own unit read; WalkFile states no reader of a unit's rows
  const lines = new Set((await file.container.read(units)).flat())
  return [...lines].flatMap(line => {
    const c = line.split('\t')
    const leave = Number(c[8])
    const rejoin = Number(c[11])
    return c[3] === 'departure'
      ? [
          {
            haplotype: haplotypeOf(c[4]),
            ownBp: Number(c[6]),
            missingBp: Number(c[7]),
            refStart: Math.min(leave, rejoin),
            refEnd: Math.max(leave, rejoin),
          },
        ]
      : []
  })
}

const bigEnough = d =>
  Math.max(d.ownBp, d.refEnd - d.refStart, d.repeatedBp) >= CHANGE_BP

// Every compared haplotype's departures with an end in `start`–`end`, any
// size, and the stretches each passes twice, where it states none
export async function truthOf(walksUrl, { chrom, start, end }, compared) {
  const file = walkFile(walksUrl)
  const [haplotypes, records] = await Promise.all([
    file.getFormsForRange(chrom, start, end),
    departureRecords(file, chrom, start, end),
  ])
  const inside = pos => pos >= start && pos <= end
  const held = haplotypes.filter(h => compared(h.haplotype))
  return {
    passedTwice: new Map(held.map(h => [h.haplotype, h.passedTwice ?? []])),
    departures: held.flatMap(({ haplotype, departures }) =>
      departures
        .filter(d => inside(d.refStart) || inside(d.refEnd))
        .map(d => ({
          haplotype,
          refStart: d.refStart,
          refEnd: d.refEnd,
          ownBp: d.altLength,
          invertedBp: d.invertedBp,
          repeatedBp: d.repeatedBp,
          copied: d.copied,
          loaded: d.loaded !== false,
          missingBp:
            records.find(
              r =>
                r.haplotype === haplotype &&
                r.refStart === d.refStart &&
                r.refEnd === d.refEnd &&
                r.ownBp === d.altLength,
            )?.missingBp ?? 0,
        })),
    ),
  }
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
// and per thread its haplotypes and its moves off the reference read
// forward, each from where it leaves (undefined where the thread starts off
// it) to where it rejoins (undefined where it ends off it), the lengths of
// its own nodes between, the bp of the reference it reads backwards there,
// the nodes and links it is drawn with, and whether every one of them is
// painted; and the arrow tips at the thread's ends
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
      // the steps read forward on the reference, between which a thread
      // leaves it: over nodes of its own, nodes of the reference read
      // backwards, or straight to another place
      const steps = ids.map((_, k) => k).filter(k => at(k) && strand(k) === '+')
      const move = (from, to) => {
        const between = ids
          .slice(from === undefined ? 0 : from + 1, to)
          .map(id => nodes.get(id))
        const own = between.filter(n => !placedOn(n))
        const linksOf = links.slice(from ?? 0, to ?? ids.length - 1)
        return {
          leave: from === undefined ? undefined : exit(from),
          rejoin: to === undefined ? undefined : entry(to),
          own: {
            least: sum(own.map(n => n?.lengthSpan?.least ?? n?.length ?? 0)),
            most: sum(own.map(n => n?.lengthSpan?.most ?? n?.length ?? 0)),
            count: own.length,
          },
          turnedBp: sum(between.filter(placedOn).map(n => n.length)),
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
      const last = ids.length - 1
      return {
        name: p.name,
        haplotypes: [...new Set((p.members ?? [p.name]).map(haplotypeOf))],
        moves,
        // where the thread stops, on the reference or not, and whether an
        // arrow tip is drawn there
        starts: steps[0] === 0 ? entry(0) : undefined,
        ends: steps.at(-1) === last ? exit(last) : undefined,
        tipAtStart: tips.has(
          `${ids[0]} ${strand(0) === '+' ? 'start' : 'end'}`,
        ),
        tipAtEnd: tips.has(
          `${ids[last]} ${strand(last) === '+' ? 'end' : 'start'}`,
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

// What a thread draws of a change whose far end lies past the span: it
// leaves the reference at the near end and stops, there or after nodes of
// its own, with an arrow tip where it stops
function pastSpan(c, threads, span) {
  const inSpan = pos => pos >= span.start && pos <= span.end
  const leaves = inSpan(leaveOf(c))
  const near = leaves ? leaveOf(c) : rejoinOf(c)
  const stops = threads.filter(
    t =>
      (leaves ? t.ends === near : t.starts === near) ||
      t.moves.some(m =>
        leaves
          ? m.leave === near && m.rejoin === undefined
          : m.rejoin === near && m.leave === undefined,
      ),
  )
  return stops.length === 0
    ? `no thread of it stops at ${comma(near)}, where it leaves the drawing`
    : stops.some(t => (leaves ? t.tipAtEnd : t.tipAtStart))
      ? undefined
      : `its thread stops at ${comma(near)} with no arrow tip`
}

// Each change with an end in the window, drawn as it is; its haplotype
// held; and every move off the reference of CHANGE_BP or more on a thread a
// departure of each of its haplotypes. `placed`, where the page draws the
// rows' haplotypes alone, are the only ones held
export function changeProblems(
  { departures, passedTwice },
  { span, threads },
  window,
  placed,
) {
  const inSpan = pos => pos >= span.start && pos <= span.end
  const inWindow = pos => pos >= window.start && pos <= window.end
  const here = departures.filter(
    c =>
      c.loaded &&
      bigEnough(c) &&
      (inWindow(leaveOf(c)) || inWindow(rejoinOf(c))) &&
      (!placed || placed.includes(c.haplotype)),
  )
  const byHaplotype = new Map()
  for (const t of threads) {
    for (const h of t.haplotypes) {
      byHaplotype.set(h, [...(byHaplotype.get(h) ?? []), t])
    }
  }
  const unheld = [
    ...new Set(
      here.filter(c => !byHaplotype.has(c.haplotype)).map(c => c.haplotype),
    ),
  ].toSorted((a, b) => (a < b ? -1 : 1))
  const drawn = here.flatMap(c => {
    const own = byHaplotype.get(c.haplotype)
    const why = !own
      ? undefined
      : inSpan(leaveOf(c)) && inSpan(rejoinOf(c))
        ? within(
            c,
            own.flatMap(t => t.moves),
          )
        : pastSpan(c, own, span)
    return why ? [`${changeText(c)}: ${why}`] : []
  })
  // a move is a departure of a haplotype on its thread where both lie
  // between the same places and the move's nodes hold its own bp, or draw a
  // link for one under CHANGE_BP of its own, or where a
  // thread starting or stopping off the reference is one whose far end lies
  // past the span. The walk file states no departure where a haplotype
  // passes the reference twice, as in a collapsed duplication, so a move
  // there of a haplotype that does is not judged
  const explains = (m, c) =>
    m.leave !== undefined && m.rejoin !== undefined
      ? m.leave === leaveOf(c) &&
        m.rejoin === rejoinOf(c) &&
        (sized(c, m) || holds(c, m))
      : m.rejoin !== undefined
        ? m.rejoin === rejoinOf(c) && !inSpan(leaveOf(c))
        : m.leave !== undefined
          ? m.leave === leaveOf(c) && !inSpan(rejoinOf(c))
          : !inSpan(leaveOf(c)) || !inSpan(rejoinOf(c))
  const passesTwice = (h, m) =>
    (passedTwice.get(h) ?? []).some(
      ([a, b]) =>
        a <= Math.max(m.leave ?? span.end, m.rejoin ?? span.end) &&
        b >= Math.min(m.leave ?? span.start, m.rejoin ?? span.start),
    )
  const ofHaplotype = Map.groupBy(departures, c => c.haplotype)
  const converse = threads.flatMap(t =>
    t.moves.flatMap(m => {
      const big =
        m.own.most >= CHANGE_BP ||
        m.turnedBp >= CHANGE_BP ||
        (m.leave !== undefined &&
          m.rejoin !== undefined &&
          Math.abs(m.rejoin - m.leave) >= CHANGE_BP)
      const without = big
        ? t.haplotypes.filter(
            h =>
              !passesTwice(h, m) &&
              !(ofHaplotype.get(h) ?? []).some(c => explains(m, c)),
          )
        : []
      const what = [
        m.own.count > 0
          ? `takes ${comma(m.own.least)}${m.own.most === m.own.least ? '' : `-${comma(m.own.most)}`} bp of its own`
          : undefined,
        m.turnedBp > 0 ? `reads ${comma(m.turnedBp)} bp backwards` : undefined,
        m.own.count === 0 && m.turnedBp === 0
          ? 'skips the reference'
          : undefined,
      ]
        .filter(Boolean)
        .join(' and ')
      return without.length > 0
        ? [
            `a thread ${what}${m.leave === undefined ? '' : ` from ${comma(m.leave)}`}${m.rejoin === undefined ? '' : ` to ${comma(m.rejoin)}`}, a departure of none of ${without.length === t.haplotypes.length ? `its ${t.haplotypes.length}` : `${without.length} of its ${t.haplotypes.length}`} haplotypes: ${without.slice(0, 3).join(', ')}${without.length > 3 ? ', …' : ''}`,
          ]
        : []
    }),
  )
  return {
    changes: here.length,
    judged:
      here.length - here.filter(c => !byHaplotype.has(c.haplotype)).length,
    problems: [
      ...(unheld.length > 0
        ? [
            `${unheld.length} haplotypes, each with a change of 1 kb or more here, are not in the drawing: ${unheld.join(', ')}`,
          ]
        : []),
      ...drawn,
      ...converse,
    ],
  }
}

// The drawing the page's worker paints for a typed window, asked as the page
// asks it: with rows, for every haplotype of the read; without, for those
// read whole, opening on the first. A window the page draws nothing at today
// is asked as one without rows, which is what it is to draw. Each lit row
// only renames threads, so none is lit. Where the worker falls back to the
// rows' haplotypes, `placed` names them
export async function pageDrawing(dataset, examples, text) {
  const { region, reading } = await regionAnswer(dataset, examples, text)
  if (!reading) {
    return { region }
  }
  const panel = reading.tooManyUnplaced ? undefined : reading.panel
  const requested = panel
    ? graphHaplotypes(reading.matrixRows)
    : readWhole(reading.matrixRows, reading.notReadWhole)
  const request = {
    walksUrl: dataset.walksUrl,
    region,
    layout: 'stress',
    genes: [],
    haplotype: panel
      ? graphRow(panel, region.chrom)?.haplotype
      : refusedPicks(reading, dataset.reference.label)[0],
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

// A typed window read: the page's drawing and the walk file's departures
// over the span it places on the reference. A window the worker refuses, or
// with no walk read, has no drawing and says why
export async function readChanges(dataset, examples, text) {
  const { region, drawing, placed, refused } = await pageDrawing(
    dataset,
    examples,
    text,
  )
  if (!drawing) {
    return { region, refused: refused ?? 'no walk read' }
  }
  const routes = routesOf(drawing)
  const truth = await truthOf(
    dataset.walksUrl,
    { chrom: region.chrom, ...routes.span },
    comparedIn(dataset),
  )
  return { region, drawing, placed, routes, truth }
}

// A read held to the rules above: the changes of 1 kb or more with an end
// in the window, how many of them the drawing holds, and what it draws
// wrong, the caption's threshold among it
export function judge({ region, drawing, placed, routes, truth }) {
  return {
    ...changeProblems(truth, routes, region, placed),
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
