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
// gone blind fails; and RANDOM seeded 40 kb windows. A window whose drawing
// breaks a rule today with the packages the lockfile installs is listed with
// its problems in pangenomeUndrawnChanges.json; the check fails on a problem
// the list does not hold, and on one it holds that is no longer found, so
// each fix empties the list as it lands and the list cannot go stale.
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
import { parseArgs } from 'node:util'

import {
  CHANGE_BP,
  haplotypeOf,
  judge,
  readChanges,
  routesOf,
  seededWindows,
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

const DATASET = PANGENOME_DATASETS.find(d => d.id === values.dataset)
if (!DATASET?.walksUrl) {
  throw new Error(`no dataset with a walk file is named ${values.dataset}`)
}
const examples = pangenomeExamples(DATASET)

// The windows read beside the examples, each with the count of changes of
// 1 kb or more of compared haplotypes the walk file has there: where the
// drawing was found to leave such a change out (agent-docs todo
// jb2hubs-graph-drops-clipped-and-edge-changes and handoff
// graph-draws-every-change, 2026-12-18), and drawings that keep the rules
// the faults are planted in. An example's id gives its own window a count
const CASES = {
  hprc: [
    // HG03017#2's 62.8 kb insertion, all of it missing from the graph
    { id: 'chr7-13.5', region: 'chr7:13,504,664-13,544,663', changes: 1 },
    // HG03139#2's 115,754 bp missing between two lines of its contig
    {
      id: 'chr10-133.41',
      region: 'chr10:133,411,278-133,451,278',
      changes: 170,
    },
    // HG03209#1's 16.4 kb, most of it missing from the graph
    { id: 'chr2-205.04', region: 'chr2:205,042,278-205,082,277', changes: 1 },
    // insertions of 30-39 kb, part of each missing from the graph
    { id: 'chr16-32.28', region: 'chr16:32,265,313-32,305,313', changes: 443 },
    // a 12 kb deletion ending after the window
    { id: 'chr10-46.80', region: 'chr10:46,799,218-46,839,218', changes: 88 },
    // 30-54 kb replacements running past the window, partly missing
    { id: 'chr15-20.29', region: 'chr15:20,290,432-20,330,432', changes: 191 },
    // changes of 210 and 297 kb past the window's end
    { id: 'chr1-2.63', region: 'chr1:2,632,022-2,672,022', changes: 533 },
    // deletions of 10.6 and 34 kb ending past the window
    { id: 'chr7-62.78', region: 'chr7:62,782,097-62,822,096', changes: 4 },
    // the 17q21.31 inversion's start, 45,578,419
    { id: '17q21.31', region: 'chr17:45,560,001-45,600,000', changes: 15 },
    // a 66 kb insertion, all of it in the graph
    { id: 'chr10-12.10', region: 'chr10:12,104,165-12,144,165', changes: 7 },
    // HG02071#1's 21.9 kb replacement starting before the window, drawn
    // leaving it with an arrow tip
    { id: 'chr13-57.24', region: 'chr13:57,245,408-57,285,407', changes: 5 },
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

// The problems found today, by dataset and window id: each fix removes its
// own
const LIST = 'pangenomeUndrawnChanges.json'
const listed =
  JSON.parse(fs.readFileSync(new URL(LIST, import.meta.url), 'utf8'))[
    DATASET.id
  ] ?? {}

// A read window against the list and its stated count: a problem the list
// does not hold, one it holds that is gone, and another count of changes
function verdict(window, read) {
  if (!read.drawing) {
    return { found: [], problems: [], refused: read.refused }
  }
  const judged = judge(read)
  const found = [
    ...(judged.caption ? [judged.caption] : []),
    ...judged.problems,
  ]
  const known = listed[window.id] ?? []
  return {
    changes: judged.changes,
    judged: judged.judged,
    found,
    problems: [
      ...found.filter(p => !known.includes(p)),
      ...known
        .filter(p => !found.includes(p))
        .map(p => `no longer found, so to come off ${LIST}: ${p}`),
      ...(window.changes === undefined || window.changes === judged.changes
        ? []
        : [
            `the walk file has ${judged.changes} changes of 1 kb or more here, where ${window.changes} are stated`,
          ]),
    ],
  }
}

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
const dropMembers = (p, gone) => {
  const members = (p.members ?? [p.name]).filter(w => !gone(w))
  return { ...p, members, count: members.length }
}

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
        withPath(graph, thread.name, p => {
          const members = [...(p.members ?? [p.name]), walk]
          return { ...p, members, count: members.length }
        }),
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
    at: 'chr13-57.24',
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
].filter(f => windows.some(w => w.id === f.at))

// The reads the faults are planted in, kept
const kept = new Map()

// a few windows at once, as each waits on the walk file
const results = []
let next = 0
await Promise.all(
  Array.from({ length: 4 }, async () => {
    while (next < windows.length) {
      const window = windows[next++]
      const read = await readChanges(DATASET, examples, window.region)
      if (FAULTS.some(f => f.at === window.id)) {
        kept.set(window.id, read)
      }
      const result = { window, ...verdict(window, read) }
      results.push(result)
      const known = result.found.filter(p =>
        (listed[window.id] ?? []).includes(p),
      ).length
      console.log(
        `${result.problems.length ? 'FAIL' : 'ok  '} ${window.id}: ${result.refused ? `not drawn, ${result.refused}` : `${result.judged} of ${result.changes} changes held${known > 0 ? `, ${known} listed problems` : ''}`}`,
      )
      for (const line of result.problems) {
        console.log(`       ${line}`)
      }
    }
  }),
)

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

// Each fault planted at its case, judged as the window was: caught where the
// check then finds a problem, the case having passed
const planted = FAULTS.map(({ fault, at, plant }) => {
  const read = kept.get(at)
  const window = windows.find(w => w.id === at)
  if (!read?.drawing || verdict(window, read).problems.length > 0) {
    return { fault, at, caught: false, why: `${at} does not pass unplanted` }
  }
  try {
    const { problems } = verdict(window, plant(read))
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

for (const line of [...stale, ...blind]) {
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
            .filter(r => r.found.length > 0)
            .map(r => [r.window.id, r.found])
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
console.log(
  [
    failed
      ? `${failed} of ${results.length} windows draw their changes otherwise than ${LIST} lists`
      : `all ${results.length} windows draw their ${judgedAll} changes held as ${LIST} lists, ${results.reduce((n, r) => n + r.found.length, 0)} listed problems among them`,
    planted.length === 0
      ? 'no fault planted, none having its case here'
      : missed
        ? `${missed} of ${planted.length} planted faults not caught`
        : `all ${planted.length} planted faults caught`,
  ].join('\n'),
)
process.exit(failed || missed || stale.length > 0 || blind.length > 0 ? 1 : 0)
