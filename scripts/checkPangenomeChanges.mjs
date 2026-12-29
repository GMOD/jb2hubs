#!/usr/bin/env node
//
// Fails where a dataset's pangenome graph (HPRC's unless --dataset names
// another) leaves out a change of 1 kb or more, or draws a branch no change
// is behind: each window's drawing, as the page's worker paints it, held to
// the walk file's departures read apart from the fold (pangenomeChanges.mjs
// gives the rules).
//
// The windows: every example, listed or not; on HPRC the fixed cases of
// CASES, each with the count of changes the walk file has in it, so a reader
// gone blind fails; and RANDOM seeded 40 kb windows. The problems found with
// the packages the lockfile installed on 2026-12-19 are a baseline, listed
// by window in pangenomeUndrawnChanges.json, and the check fails only where a
// window does worse than its listing: a problem the list does not hold. The
// list states as well, by window, what judges less than every change there:
// a window the page refuses to draw or draws with the rows' haplotypes
// alone (`drawn`), and how many haplotypes depart from the reference across
// the whole window (`spanned`); a state the list does not state fails too,
// so a window cannot drop its problems by being refused, and so does another
// count across, which is the walk file's and moves only with a reader that
// reads it otherwise. What does better is printed, not failed: a listed
// problem no longer found, a window drawn with every haplotype where the
// list states otherwise, and a listed window no longer read;
// --out writes the list as found, to take such a gain into the baseline.
//
// Then it plants each fault of FAULTS, a broken drawing or a broken reader,
// at the case it names, and fails on any the check above lets through.
//
// No browser and no site: it imports the page's modules and reads the walk
// file the dataset serves. A staging deploy runs it for every walk dataset
// whenever the pangenome inputs change (scripts/pangenomeGate.sh).
//
// Usage:
//   pnpm check-pangenome-changes
//   pnpm check-pangenome-changes --dataset fly
//   pnpm check-pangenome-changes --windows flna,chr7-13.5 --out <dir>
//
// With --windows, only the windows named are read, the faults whose cases
// are among them planted, and the list not checked for windows no longer
// read. With --out, results.json lands in <dir>: each window's problems as
// found, in the list's shape.

import fs from 'node:fs'
import path from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { parseArgs } from 'node:util'

import {
  CHANGE_BP,
  VERSIONS,
  drawnAs,
  hasCall,
  haplotypeOf,
  judge,
  readChanges,
  routesOf,
  seededWindows,
  truthFor,
} from './pangenomeChanges.mjs'

const { values } = parseArgs({
  options: {
    dataset: { type: 'string', default: 'hprc' },
    windows: { type: 'string' },
    out: { type: 'string' },
  },
})

const site = file =>
  import(new URL(`../website/src/pangenome/${file}`, import.meta.url).href)
const { PANGENOME_DATASETS } = await site('pangenomeDataset.ts')
const { pangenomeExamples, unlistedExamples } = await site(
  'pangenomeExamples.ts',
)
const { withWrongCopies } = await site('pangenomeLinks.ts')

const LIVE = PANGENOME_DATASETS.find(d => d.id === values.dataset)
if (!LIVE?.walksUrl) {
  throw new Error(`no dataset with a walk file is named ${values.dataset}`)
}
// The reader and the drawing are held to the walk file at a `wrongCopy` locus
// too, whose window the page shows nothing of
const DATASET = withWrongCopies(LIVE)
const examples = pangenomeExamples(DATASET)
console.log(
  `check-pangenome-changes, ${DATASET.id}, with ${Object.entries(VERSIONS)
    .map(([name, version]) => `${name} ${version}`)
    .join(', ')}`,
)

// The windows read beside the examples, each with the count of changes of
// 1 kb or more of compared haplotypes the walk file has there: where the
// drawing was found to leave such a change out (agent-docs todo
// jb2hubs-graph-drops-clipped-and-edge-changes and handoff
// graph-draws-every-change, 2026-12-18), and drawings that keep the rules
// the faults are planted in. An example's id gives its own window a count
const CASES = {
  hprc: [
    // a gap in the assembly of HG03017#2, in place of the 62.8 kb insertion a
    // walk file without its gaps marked gives, so no change here
    { id: 'chr7-13.5', region: 'chr7:13,504,664-13,544,663', changes: 0 },
    // a gap in HG03139#2's, in place of 116 kb replaced, and the others' changes
    {
      id: 'chr10-133.41',
      region: 'chr10:133,411,278-133,451,278',
      changes: 20,
    },
    // a gap in HG03209#1's, in place of a 16.4 kb replacement
    { id: 'chr2-205.04', region: 'chr2:205,042,278-205,082,277', changes: 0 },
    // insertions of 30-39 kb, part of each missing from the graph
    { id: 'chr16-32.28', region: 'chr16:32,265,313-32,305,313', changes: 359 },
    // a 12 kb deletion ending after the window
    { id: 'chr10-46.80', region: 'chr10:46,799,218-46,839,218', changes: 94 },
    // 30-54 kb replacements running past the window, partly missing. The
    // changes are read over what the drawing spans: read 90 bp further, to
    // 20,331,522, the walk file has no call for the 4.4 kb insertions of
    // HG02280#1 and NA19700#1 at 20,293,242, and 173 changes
    { id: 'chr15-20.29', region: 'chr15:20,290,432-20,330,432', changes: 175 },
    // changes of 210 and 297 kb past the window's end, refused as a graph since
    // the gaps in the assemblies leave the haplotypes in too many pieces
    { id: 'chr1-2.63', region: 'chr1:2,632,022-2,672,022' },
    // deletions of 10.6 and 34 kb ending past the window
    { id: 'chr7-62.78', region: 'chr7:62,782,097-62,822,096', changes: 4 },
    // the 17q21.31 inversion's start, 45,578,419
    { id: '17q21.31', region: 'chr17:45,560,001-45,600,000', changes: 9 },
    // a 66 kb insertion, all of it in the graph
    { id: 'chr10-12.10', region: 'chr10:12,104,165-12,144,165', changes: 7 },
    // HG02071#1's 21.9 kb replacement starting before the window, drawn
    // leaving it with an arrow tip
    { id: 'chr13-57.24', region: 'chr13:57,245,408-57,285,407', changes: 13 },
    { id: 'cfhr', changes: 148 },
    { id: 'c4', changes: 552 },
    { id: 'flna', changes: 191 },
  ],
}
const RANDOM = { hprc: 300 }
const RANDOM_BP = 40_000

const wanted = values.windows?.split(',')
const cases = CASES[DATASET.id] ?? []
const windows = [
  ...[...examples, ...unlistedExamples(DATASET)].map(e => ({
    id: e.id,
    region: e.region,
    changes: cases.find(c => c.id === e.id)?.changes,
  })),
  ...cases.filter(c => c.region),
  ...seededWindows(
    DATASET.graphBrowser.chromosomes,
    1,
    RANDOM[DATASET.id] ?? 0,
    RANDOM_BP,
  ).map(region => ({ id: region, region })),
].filter(w => !wanted || wanted.includes(w.id))
if (windows.length === 0) {
  throw new Error(`no window is named ${values.windows}`)
}

// The problems found today, by dataset and window id, and what judges less
// than every change there: each fix removes its own
const LIST = 'pangenomeUndrawnChanges.json'
const listed =
  JSON.parse(fs.readFileSync(new URL(LIST, import.meta.url), 'utf8'))[
    DATASET.id
  ] ?? {}

// A read window against the list and its stated count: as problems, how it
// is drawn where the list states another state, another count of
// haplotypes departing across it than the list states, a problem the list
// does not hold, and another count of changes; as gains, a window drawn with
// every haplotype where the list states a state, and listed problems gone
function verdict(window, read) {
  const judged = read.drawing ? judge(read) : undefined
  const found = {
    drawn: drawnAs(read),
    spanned: judged && judged.spanned > 0 ? judged.spanned : undefined,
    problems: judged
      ? [...(judged.caption ? [judged.caption] : []), ...judged.problems]
      : [],
  }
  const known = listed[window.id] ?? {}
  const knownProblems = known.problems ?? []
  const drawnText = `drawn ${found.drawn ?? 'with every haplotype of the read'}, where ${LIST} lists ${known.drawn ?? 'it drawn with every haplotype of the read'}`
  const spannedText = `${found.spanned ?? 0} haplotypes depart from the reference across the whole window, where ${LIST} lists ${known.spanned ?? 0}`
  return {
    changes: judged?.changes,
    judged: judged?.judged,
    found,
    problems: [
      ...(found.drawn === known.drawn || found.drawn === undefined
        ? []
        : [drawnText]),
      ...((found.spanned ?? 0) === (known.spanned ?? 0) ? [] : [spannedText]),
      ...found.problems.filter(p => !knownProblems.includes(p)),
      ...(window.changes === undefined || window.changes === judged?.changes
        ? []
        : [
            `the walk file has ${judged?.changes ?? 'no read'} changes of 1 kb or more here, where ${window.changes} are stated`,
          ]),
    ],
    gains: [
      ...(found.drawn === undefined && known.drawn !== undefined
        ? [drawnText]
        : []),
      ...knownProblems
        .filter(p => !found.problems.includes(p))
        .map(p => `no longer found: ${p}`),
    ],
  }
}

// A window's entry in the list, as found: what it states and its problems
const entryOf = ({ drawn, spanned, problems }) => ({
  ...(drawn ? { drawn } : {}),
  ...(spanned ? { spanned } : {}),
  ...(problems.length > 0 ? { problems } : {}),
})

// A drawing's graph with some of it replaced, and its routes read again
const redrawn = (read, graph, placed = read.drawing.placed) => {
  const drawing = { ...read.drawing, graph, placed }
  return { ...read, drawing, routes: routesOf(drawing) }
}
const pathNamed = (graph, name) => graph.paths.find(p => p.name === name)
const withPath = (graph, name, change) => ({
  ...graph,
  paths: graph.paths.map(p => (p.name === name ? change(p) : p)),
})
// a thread's move off the reference with both ends on it, of CHANGE_BP or
// more of its own nodes (`own`) or none (a link)
const branch = (read, own) => {
  for (const t of read.routes.threads) {
    const m = t.moves.find(
      x =>
        x.leave !== undefined &&
        x.rejoin !== undefined &&
        x.turnedBp === 0 &&
        (own ? x.own.least >= CHANGE_BP : x.own.count === 0),
    )
    if (m) {
      return { thread: t, move: m }
    }
  }
  throw new Error('no branch to plant the fault in')
}
const turning = read => {
  const t = read.routes.threads.find(x => x.moves.some(m => m.turnedBp > 0))
  if (!t) {
    throw new Error('no inverted thread to plant the fault in')
  }
  return t
}
// a thread on the reference throughout
const straight = read => {
  const t = read.routes.threads.find(x => x.moves.length === 0)
  if (!t) {
    throw new Error('no thread on the reference to plant the fault in')
  }
  return t
}
// a gap in an assembly, with the threads of its walk that stop at its sides
const gapBetween = read => {
  const { threads } = read.routes
  for (const r of read.truth.records.filter(x => x.gap)) {
    const own = threads.filter(t => t.walks.includes(r.walk))
    const before = own.find(t => t.last === r.leave)
    const after = own.find(t => t.first === r.rejoin)
    if (before && after && before !== after) {
      return { before, after }
    }
  }
  throw new Error('no gap in an assembly to plant the fault at')
}
const asChange = c => (c.gap ? { ...c, gap: false, loaded: true } : c)
// a thread with its walks, drawn as as many as their haplotypes
const withMembers = (p, members) => ({
  ...p,
  members,
  count: new Set(members.map(haplotypeOf)).size,
})
const dropMembers = (p, gone) =>
  withMembers(
    p,
    (p.members ?? [p.name]).filter(w => !gone(w)),
  )
// a walk put on a thread beside its own
const addMember = (p, walk) =>
  withMembers(p, [...(p.members ?? [p.name]), walk])
// the thread with the most haplotypes
const widest = read =>
  read.routes.threads.reduce((a, b) =>
    b.haplotypes.length > a.haplotypes.length ? b : a,
  )
// a drawing's graph with only what it holds of the reference before a place
const cutBefore = (graph, pos) => {
  const nodes = new Map(graph.nodes.map(n => [n.id, n]))
  const paths = graph.paths
    .map(p => {
      const cut = p.nodeIds.findIndex(id => nodes.get(id)?.stable?.start >= pos)
      return cut < 0 ? p : { ...p, nodeIds: p.nodeIds.slice(0, cut) }
    })
    .filter(p => p.nodeIds.length > 0)
  const kept = new Set(paths.flatMap(p => p.nodeIds))
  return {
    ...graph,
    paths,
    nodes: graph.nodes.filter(n => kept.has(n.id)),
    edges: graph.edges.filter(e => kept.has(e.from) && kept.has(e.to)),
  }
}
// a drawing's graph without some nodes
const withoutNodes = (graph, gone) => ({
  ...graph,
  nodes: graph.nodes.filter(n => !gone.has(n.id)),
  edges: graph.edges.filter(e => !gone.has(e.from) && !gone.has(e.to)),
  paths: graph.paths.map(p => ({
    ...p,
    nodeIds: p.nodeIds.filter(id => !gone.has(id)),
  })),
})

// Faults a broken writer or reader makes, each at a case: a drawing that
// leaves a change out or draws a branch none is behind, and a reader that
// reads departures wrong. Each must fail the check
const FAULTS = [
  {
    fault: 'the branch of an insertion dropped',
    at: 'c4',
    plant: read => {
      const { move } = branch(read, true)
      const gone = new Set(move.nodeIds)
      const { graph } = read.drawing
      return redrawn(read, {
        ...graph,
        nodes: graph.nodes.filter(n => !gone.has(n.id)),
        edges: graph.edges.filter(e => !gone.has(e.from) && !gone.has(e.to)),
        paths: graph.paths.map(p => ({
          ...p,
          nodeIds: p.nodeIds.filter(id => !gone.has(id)),
        })),
      })
    },
  },
  {
    fault: 'a carrier dropped from a branch',
    at: 'cfhr',
    plant: read => {
      const { thread } = branch(read, false)
      const first = thread.haplotypes[0]
      return redrawn(
        read,
        withPath(read.drawing.graph, thread.name, p =>
          dropMembers(p, w => haplotypeOf(w) === first),
        ),
      )
    },
  },
  {
    fault: 'a thread moved off its branch onto the reference',
    at: 'cfhr',
    plant: read => {
      const { thread } = branch(read, false)
      const { graph } = read.drawing
      const reference = graph.paths.find(
        p =>
          p.name === graph.referencePath ||
          (p.members ?? []).includes(graph.referencePath),
      )
      return redrawn(
        read,
        withPath(graph, thread.name, p => ({
          ...p,
          nodeIds: reference.nodeIds,
        })),
      )
    },
  },
  {
    fault: 'a branch node shortened below 1 kb',
    at: 'c4',
    plant: read => {
      const { move } = branch(read, true)
      const shorten = new Set(move.nodeIds)
      const { graph } = read.drawing
      return redrawn(read, {
        ...graph,
        nodes: graph.nodes.map(n =>
          shorten.has(n.id)
            ? {
                ...n,
                length: Math.floor((CHANGE_BP - 1) / shorten.size),
                lengthSpan: undefined,
              }
            : n,
        ),
      })
    },
  },
  {
    fault: 'a spurious 5 kb branch on a thread on the reference',
    at: 'c4',
    plant: read => {
      const t = straight(read)
      const { graph, placed } = read.drawing
      const p = pathNamed(graph, t.name)
      const k = Math.floor(p.nodeIds.length / 2)
      const [x, y] = [p.nodeIds[k - 1], p.nodeIds[k]]
      const like = graph.nodes.find(n => !n.stable) ?? graph.nodes[0]
      const id = 'planted'
      return redrawn(
        read,
        {
          ...graph,
          nodes: [
            ...graph.nodes,
            {
              ...like,
              id,
              name: id,
              length: 5000,
              lengthSpan: undefined,
              stable: undefined,
            },
          ],
          edges: [
            ...graph.edges,
            { from: x, to: id, pathIds: [t.name] },
            { from: id, to: y, pathIds: [t.name] },
          ],
          paths: graph.paths.map(q =>
            q.name === t.name
              ? {
                  ...q,
                  nodeIds: [
                    ...q.nodeIds.slice(0, k),
                    id,
                    ...q.nodeIds.slice(k),
                  ],
                }
              : q,
          ),
        },
        {
          ...placed,
          nodePositions: {
            ...placed.nodePositions,
            [id]: placed.nodePositions[x].map(pt => ({
              x: pt.x,
              y: pt.y + 50,
            })),
          },
        },
      )
    },
  },
  {
    fault: 'a haplotype without the change put on a branch',
    at: 'cfhr',
    plant: read => {
      const { thread } = branch(read, false)
      const other = straight(read)
      const { graph } = read.drawing
      const walk = (pathNamed(graph, other.name).members ?? [other.name])[0]
      return redrawn(
        read,
        withPath(graph, thread.name, p => addMember(p, walk)),
      )
    },
  },
  {
    fault: 'a branch node laid out nowhere, so not painted',
    at: 'c4',
    plant: read => {
      const { move } = branch(read, true)
      const { graph, placed } = read.drawing
      const nodePositions = { ...placed.nodePositions }
      delete nodePositions[move.nodeIds[0]]
      return redrawn(read, graph, { ...placed, nodePositions })
    },
  },
  {
    fault: "a deletion's link dropped",
    at: 'cfhr',
    plant: read => {
      const { move } = branch(read, false)
      const gone = new Set(move.linkIndexes)
      const { graph } = read.drawing
      return redrawn(read, {
        ...graph,
        edges: graph.edges.filter((_, i) => !gone.has(i)),
      })
    },
  },
  {
    fault: 'an inversion read forward',
    at: 'flna',
    plant: read => {
      const t = turning(read)
      const { graph } = read.drawing
      return redrawn(read, {
        ...graph,
        edges: graph.edges.map(e =>
          e.pathIds?.includes(t.name)
            ? { ...e, fromStrand: '+', toStrand: '+' }
            : e,
        ),
      })
    },
  },
  {
    fault: 'the reference node a branch leaves from placed 2 kb on',
    at: 'c4',
    plant: read => {
      const { thread, move } = branch(read, true)
      const { graph } = read.drawing
      const ids = pathNamed(graph, thread.name).nodeIds
      const from = ids[ids.indexOf(move.nodeIds[0]) - 1]
      return redrawn(read, {
        ...graph,
        nodes: graph.nodes.map(n =>
          n.id === from
            ? { ...n, stable: { ...n.stable, start: n.stable.start + 2000 } }
            : n,
        ),
      })
    },
  },
  {
    fault: 'no arrow tip where a thread leaves the drawing',
    at: 'mhc-hla',
    plant: read => {
      const { graph } = read.drawing
      return redrawn(read, {
        ...graph,
        departures: undefined,
        nodes: graph.nodes.map(({ continuesPastRead: _, ...n }) => n),
      })
    },
  },
  {
    fault: 'a thread drawn on across a gap in the assembly',
    at: 'gstt1',
    plant: read => {
      const { before, after } = gapBetween(read)
      const { graph } = read.drawing
      const [x, y] = [before, after].map(t => pathNamed(graph, t.name).nodeIds)
      return redrawn(read, {
        ...graph,
        edges: [
          ...graph.edges.map(e =>
            e.pathIds?.includes(after.name)
              ? { ...e, pathIds: [...e.pathIds, before.name] }
              : e,
          ),
          { from: x.at(-1), to: y[0], pathIds: [before.name] },
        ],
        paths: graph.paths
          .filter(p => p.name !== after.name)
          .map(p =>
            p.name === before.name ? { ...p, nodeIds: [...x, ...y] } : p,
          ),
      })
    },
  },
  {
    fault: 'a haplotype with a gap in its assembly left out of the drawing',
    at: 'gstt1',
    plant: read => {
      const gone = haplotypeOf(gapBetween(read).after.walks[0])
      const { graph } = read.drawing
      return redrawn(read, {
        ...graph,
        paths: graph.paths
          .map(p =>
            p.count === undefined
              ? p
              : dropMembers(p, w => haplotypeOf(w) === gone),
          )
          .filter(p => p.count !== 0),
      })
    },
  },
  {
    fault: 'an arrow tip where a thread stops at a gap in the assembly',
    at: 'gstt1',
    plant: read => {
      const { before } = gapBetween(read)
      return {
        ...read,
        routes: {
          ...read.routes,
          threads: read.routes.threads.map(t =>
            t === before ? { ...t, tipAtEnd: true } : t,
          ),
        },
      }
    },
  },
  {
    fault: 'a reader that reads a gap in an assembly as a change',
    at: 'gstt1',
    plant: read => ({
      ...read,
      truth: {
        ...read.truth,
        departures: read.truth.departures.map(asChange),
        records: read.truth.records.map(asChange),
      },
    }),
  },
  {
    fault: 'a reader that reads no departures',
    at: 'cfhr',
    plant: read => ({ ...read, truth: { ...read.truth, departures: [] } }),
  },
  {
    fault: 'a reader that reads every departure 1 kb on',
    at: 'cfhr',
    plant: read => ({
      ...read,
      truth: {
        ...read.truth,
        departures: read.truth.departures.map(c => ({
          ...c,
          refStart: c.refStart + 1000,
          refEnd: c.refEnd + 1000,
        })),
      },
    }),
  },
  {
    fault: 'the widest thread cut to stop mid-window, with no arrow tip',
    at: 'chr4:19731198-19771197',
    plant: read => {
      const t = widest(read)
      return redrawn(
        read,
        withPath(read.drawing.graph, t.name, p => ({
          ...p,
          nodeIds: p.nodeIds.slice(0, Math.max(1, p.nodeIds.length >> 1)),
        })),
      )
    },
  },
  {
    fault: 'every thread drawn as one haplotype, every node at depth 0',
    at: 'chr4:19731198-19771197',
    plant: read => {
      const { graph } = read.drawing
      return redrawn(read, {
        ...graph,
        nodes: graph.nodes.map(n => ({ ...n, depth: 0 })),
        paths: graph.paths.map(p =>
          p.count === undefined ? p : { ...p, count: 1 },
        ),
      })
    },
  },
  {
    fault: 'a carrier of a change put on the widest thread beside its own',
    at: 'chr4:19731198-19771197',
    plant: read => {
      const t = widest(read)
      const carrier = read.routes.threads.find(
        x =>
          x !== t &&
          x.moves.some(
            m =>
              m.leave !== undefined &&
              m.rejoin !== undefined &&
              (m.own.most >= CHANGE_BP ||
                Math.abs(m.rejoin - m.leave) >= CHANGE_BP),
          ),
      )
      if (!carrier) {
        throw new Error('no carrier to plant the fault with')
      }
      return redrawn(
        read,
        withPath(read.drawing.graph, t.name, p =>
          addMember(p, carrier.walks[0]),
        ),
      )
    },
  },
  {
    fault: 'a walk that departs across the window put on the widest thread',
    at: 'chr4:177170012-177210011',
    plant: read => {
      const { start, end } = read.region
      const c = read.truth.departures.find(
        x => x.walks.length > 0 && x.refStart < start && x.refEnd > end,
      )
      if (!c) {
        throw new Error('no departure across the window to plant')
      }
      return redrawn(
        read,
        withPath(read.drawing.graph, widest(read).name, p =>
          addMember(p, c.walks[0]),
        ),
      )
    },
  },
  {
    fault: 'a reader that reads no departure across the window',
    at: 'chr4:177170012-177210011',
    plant: read => ({
      ...read,
      truth: {
        ...read.truth,
        departures: read.truth.departures.filter(
          c => c.refStart >= read.region.start || c.refEnd <= read.region.end,
        ),
      },
    }),
  },
  {
    fault:
      'a haplotype leaving over contig the graph left out put on the widest thread',
    at: 'gstt1',
    plant: read => {
      const { start, end } = read.region
      const drawn = new Set(read.routes.threads.flatMap(t => t.haplotypes))
      const c = read.truth.departures.find(
        x =>
          x.gap &&
          drawn.has(x.haplotype) &&
          ((x.refStart >= start && x.refStart <= end) ||
            (x.refEnd >= start && x.refEnd <= end)),
      )
      if (!c) {
        throw new Error('no departure over contig left out to plant')
      }
      return redrawn(
        read,
        withPath(read.drawing.graph, widest(read).name, p =>
          addMember(p, `${c.haplotype}#planted`),
        ),
      )
    },
  },
  {
    fault: 'a turned thread none of whose haplotypes has a call read forward',
    at: 'chr5:70639461-70679460',
    plant: read => {
      const { span, threads } = read.routes
      const t = threads.find(x =>
        x.moves.some(
          m =>
            m.turnedBp >= CHANGE_BP &&
            x.haplotypes.every(h => !hasCall(read.truth, span, h, m)),
        ),
      )
      if (!t) {
        throw new Error('no turned thread with no call to plant the fault in')
      }
      const { graph } = read.drawing
      return redrawn(read, {
        ...graph,
        edges: graph.edges.map(e =>
          e.pathIds?.includes(t.name)
            ? { ...e, fromStrand: '+', toStrand: '+' }
            : e,
        ),
      })
    },
  },
  {
    fault:
      'a walk that passes its departure twice, with no piece on the window, put on a thread along the reference',
    at: 'chr2:88845316-88885315',
    plant: read => {
      const { start, end } = read.region
      const passes = Map.groupBy(read.truth.pieces, p => p.walk)
      // a piece of the walk touches its departure, none lies on the window
      const c = read.truth.departures.find(
        x =>
          x.loaded &&
          x.walks.length > 0 &&
          x.refStart < start &&
          x.refEnd > end &&
          (read.truth.calls.get(x.haplotype)?.passedTwice ?? []).some(
            ([a, b]) => a <= x.refEnd && b >= x.refStart,
          ) &&
          (passes.get(x.walks[0]) ?? []).some(
            p => p.start <= x.refEnd && p.end >= x.refStart,
          ) &&
          !(passes.get(x.walks[0]) ?? []).some(
            p => p.start < end && p.end > start,
          ),
      )
      if (!c) {
        throw new Error('no walk passing its departure twice to plant')
      }
      return redrawn(
        read,
        withPath(read.drawing.graph, straight(read).name, p =>
          addMember(p, c.walks[0]),
        ),
      )
    },
  },
  {
    fault:
      'a haplotype leaving across the window over contig not loaded put on a thread along the reference',
    at: 'smn',
    plant: read => {
      const { start, end } = read.region
      const { span, threads } = read.routes
      const inSpan = pos => pos >= span.start && pos <= span.end
      const drawn = new Set(threads.flatMap(t => t.haplotypes))
      // a haplotype not drawn, with no other departure ending in the drawing
      const c = read.truth.departures.find(
        x =>
          !x.loaded &&
          !x.gap &&
          x.refStart < start &&
          x.refEnd > end &&
          !drawn.has(x.haplotype) &&
          !read.truth.departures.some(
            y =>
              y.haplotype === x.haplotype &&
              (inSpan(y.refStart) || inSpan(y.refEnd)),
          ),
      )
      if (!c) {
        throw new Error('no haplotype across the window over contig to plant')
      }
      return redrawn(
        read,
        withPath(read.drawing.graph, straight(read).name, p =>
          addMember(p, `${c.haplotype}#planted`),
        ),
      )
    },
  },
  {
    fault:
      'a thread cut short where each of its haplotypes makes a change under 1 kb',
    at: 'c4',
    plant: read => {
      const { span, threads } = read.routes
      const { graph } = read.drawing
      const nodes = new Map(graph.nodes.map(n => [n.id, n]))
      const small = c =>
        c.loaded &&
        Math.max(c.ownBp, c.refEnd - c.refStart, c.repeatedBp) < CHANGE_BP &&
        c.refStart > span.start &&
        c.refEnd < span.end
      for (const t of threads.toSorted(
        (a, b) => b.haplotypes.length - a.haplotypes.length,
      )) {
        const ids = pathNamed(graph, t.name).nodeIds
        // from its end back, the first reference node after which it makes
        // no move and each of its haplotypes a change under 1 kb
        for (let k = ids.length - 2; k >= 1; k--) {
          const n = nodes.get(ids[k])
          const pos = n?.stable ? n.stable.start + n.length : undefined
          if (
            pos !== undefined &&
            pos > span.start &&
            pos < span.end &&
            t.moves.every(
              m =>
                m.leave !== undefined &&
                m.rejoin !== undefined &&
                Math.max(m.leave, m.rejoin) <= pos,
            ) &&
            t.haplotypes.every(h =>
              read.truth.departures.some(
                c =>
                  c.haplotype === h &&
                  small(c) &&
                  (c.refStart === pos || c.refEnd === pos),
              ),
            )
          ) {
            return redrawn(
              read,
              withPath(graph, t.name, p => ({
                ...p,
                nodeIds: p.nodeIds.slice(0, k + 1),
              })),
            )
          }
        }
      }
      throw new Error('no thread to cut where it makes a change under 1 kb')
    },
  },
  {
    fault:
      "the drawing's right half gone, the truth read as the check reads a drawing",
    at: 'mns',
    plant: async read => {
      const { region } = read
      const half = redrawn(
        read,
        cutBefore(
          read.drawing.graph,
          Math.floor((region.start + region.end) / 2),
        ),
      )
      return { ...half, truth: await truthFor(DATASET, region, half.routes) }
    },
  },
  {
    fault: "an insertion's branch in the drawing's margin dropped",
    at: 'kir',
    plant: read => {
      const { start, end } = read.region
      const outside = pos => pos < start || pos > end
      const m = read.routes.threads
        .flatMap(t => t.moves)
        .find(
          x =>
            x.leave !== undefined &&
            x.leave === x.rejoin &&
            outside(x.leave) &&
            x.own.least >= CHANGE_BP &&
            x.turnedBp === 0,
        )
      if (!m) {
        throw new Error("no insertion in the drawing's margin to drop")
      }
      return redrawn(read, withoutNodes(read.drawing.graph, new Set(m.nodeIds)))
    },
  },
  {
    fault:
      "a haplotype whose thread takes 1 kb or more of its own put in the reference's row",
    at: 'cfhr',
    plant: read => {
      if (!read.row) {
        throw new Error("the page lights no reference's row here")
      }
      const inRow = new Set(read.row.members)
      const h = read.routes.threads
        .filter(t => t.moves.some(m => m.own.most >= CHANGE_BP))
        .flatMap(t => t.haplotypes)
        .find(x => !inRow.has(x))
      if (!h) {
        throw new Error('no haplotype with a branch outside the row to plant')
      }
      return {
        ...read,
        row: { ...read.row, members: [...read.row.members, h] },
      }
    },
  },
  {
    // where the list excuses problems, one more still fails
    fault:
      'a thread drawn as one haplotype fewer, at a window with listed problems',
    at: '17q21.31',
    plant: read => {
      const t = widest(read)
      return redrawn(
        read,
        withPath(read.drawing.graph, t.name, p => ({
          ...p,
          count: p.count - 1,
        })),
      )
    },
  },
  {
    fault: 'the window refused',
    at: 'cfhr',
    plant: read => ({ region: read.region, refused: 'planted' }),
  },
  {
    fault: "the window drawn with the rows' haplotypes alone",
    at: 'cfhr',
    plant: read => {
      const placed = read.routes.threads[0].haplotypes
      return {
        ...read,
        placed,
        drawing: {
          ...read.drawing,
          rowsOnly: { drawn: placed.length, others: 1 },
        },
      }
    },
  },
].filter(f => windows.some(w => w.id === f.at))

// A window read, and read again after each of these waits while the read of the
// walk file fails, as it does on a dropped request or past gfa-tabix's deadline
// on a busy machine. A failed read has failed two bandage-core releases on
// windows that read whole alone. A window with no walk, one too large to read,
// and a refusal in the worker's own words stand on the first read
const RETRY_WAITS_MS = [2_000, 10_000, 30_000, 60_000]
async function readWindow(region) {
  let read = await readChanges(DATASET, examples, region)
  for (const wait of RETRY_WAITS_MS) {
    if (!read.readError || read.readError === 'WalkFormsTooLarge') {
      break
    }
    console.log(
      `       ${region}: ${read.readError}, read again in ${wait / 1000} s`,
    )
    await setTimeout(wait)
    read = await readChanges(DATASET, examples, region)
  }
  return read
}

// The reads the faults are planted in, kept
const kept = new Map()

// a few windows at once, as each waits on the walk file
const results = []
let next = 0
await Promise.all(
  Array.from({ length: 4 }, async () => {
    while (next < windows.length) {
      const window = windows[next++]
      const read = await readWindow(window.region)
      if (FAULTS.some(f => f.at === window.id)) {
        kept.set(window.id, read)
      }
      const result = {
        window,
        ...verdict(window, read),
        fromPaths: read.drawing?.fromPaths,
      }
      results.push(result)
      const { drawn, spanned, problems } = result.found
      const known = problems.filter(p =>
        (listed[window.id]?.problems ?? []).includes(p),
      ).length
      console.log(
        `${result.problems.length ? 'FAIL' : 'ok  '} ${window.id}: ${read.drawing ? `${result.judged} of ${result.changes} changes held${drawn ? `, drawn ${drawn}` : ''}${spanned ? `, ${spanned} haplotypes across the window` : ''}${known > 0 ? `, ${known} listed problems` : ''}${result.fromPaths ? '' : ', drawn from the walk file'}` : drawn}`,
      )
      for (const line of result.problems) {
        console.log(`       ${line}`)
      }
      for (const line of result.gains) {
        console.log(`       better: ${line}`)
      }
    }
  }),
)

// listed windows no longer read, a gain like the others
const stale = wanted
  ? []
  : Object.keys(listed)
      .filter(id => !windows.some(w => w.id === id))
      .map(id => `${LIST} lists ${id}, which no window is`)
const judgedAll = results.reduce((n, r) => n + (r.judged ?? 0), 0)
const blind =
  judgedAll === 0 && results.some(r => r.window.changes > 0)
    ? ['no window holds a change of 1 kb or more to judge']
    : []

// The page draws a window from the walk file where the haplotypes' paths can't be
// read, and says nothing, so a paths file that no window can be drawn from fails
// here
const drawnWindows = results.filter(r => r.fromPaths !== undefined)
const pathsUnread =
  !wanted && drawnWindows.length > 0 && !drawnWindows.some(r => r.fromPaths)
    ? [`no window is drawn from the haplotypes' paths, ${DATASET.eventsUrl}`]
    : []

// One at a time, in order
const mapInTurn = async (xs, f) => {
  const done = []
  for (const x of xs) {
    done.push(await f(x))
  }
  return done
}

// Each fault planted at its case, judged as the window was: caught where the
// check then finds a problem, the case having passed
const planted = await mapInTurn(FAULTS, async ({ fault, at, plant }) => {
  const read = kept.get(at)
  const window = windows.find(w => w.id === at)
  if (!read?.drawing || verdict(window, read).problems.length > 0) {
    return { fault, at, caught: false, why: `${at} does not pass unplanted` }
  }
  try {
    const { problems } = verdict(window, await plant(read))
    return { fault, at, caught: problems.length > 0, first: problems[0] }
  } catch (e) {
    return { fault, at, caught: false, why: `not planted: ${e.message}` }
  }
})
for (const p of planted) {
  console.log(
    `${p.caught ? 'ok  ' : 'FAIL'} planted at ${p.at}, ${p.fault}: ${p.caught ? `caught, ${p.first.slice(0, 160)}` : (p.why ?? 'not caught')}`,
  )
}

for (const line of stale) {
  console.log(`better: ${line}`)
}
for (const line of [...blind, ...pathsUnread]) {
  console.log(`FAIL ${line}`)
}

if (values.out) {
  fs.mkdirSync(values.out, { recursive: true })
  fs.writeFileSync(
    path.join(values.out, 'results.json'),
    `${JSON.stringify(
      {
        [DATASET.id]: Object.fromEntries(
          results
            .map(r => [r.window.id, entryOf(r.found)])
            .filter(([, entry]) => Object.keys(entry).length > 0)
            .toSorted(([a], [b]) => (a < b ? -1 : 1)),
        ),
      },
      null,
      1,
    )}\n`,
  )
}

const failed = results.filter(r => r.problems.length > 0).length
const missed = planted.filter(p => !p.caught).length
const gained = results.filter(r => r.gains.length > 0).length + stale.length
console.log(
  [
    failed
      ? `${failed} of ${results.length} windows draw their changes worse than ${LIST} lists`
      : `all ${results.length} windows draw their ${judgedAll} changes held as well as ${LIST} lists: ${results.reduce((n, r) => n + r.found.problems.length, 0)} problems found, ${results.filter(r => r.found.drawn).length} windows not drawn with every haplotype, ${results.reduce((n, r) => n + (r.found.spanned ?? 0), 0)} haplotypes across a whole window`,
    `${drawnWindows.filter(r => r.fromPaths).length} of ${drawnWindows.length} drawn windows are drawn from the haplotypes' paths`,
    ...(gained
      ? [
          `${gained} windows do better than ${LIST} lists; --out writes the list as found`,
        ]
      : []),
    planted.length === 0
      ? 'no fault planted, none having its case here'
      : missed
        ? `${missed} of ${planted.length} planted faults not caught`
        : `all ${planted.length} planted faults caught`,
  ].join('\n'),
)
process.exit(
  failed || missed || blind.length > 0 || pathsUnread.length > 0 ? 1 : 0,
)
