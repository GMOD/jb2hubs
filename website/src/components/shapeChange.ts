// Two structures of one protein, and which part of it sits elsewhere in the
// second: a receptor with a hormone in it and with a drug, a kinase switched on
// and held off. The two are laid on the part that keeps its shape, and a residue
// has moved where its Cα ends up more than MOVED Å from itself. Species do not
// show this (p53's core is 0.4 Å apart in human and mouse): a protein changes
// shape when something binds it, not when a few of its residues mutate.

import { alignmentTooLarge, needlemanWunsch } from 'p2s_mapper'

import { fetchText, isGone } from '../lib/fetchJson.ts'
import { THREE_LETTER, residueRuns } from './focus.ts'

import type { ResidueRange } from './proteinSession.ts'

type Point = readonly [number, number, number]

// A residue with coordinates, at the site (`A:536`) the plugin names it by
interface Traced {
  site: string
  letter: string
  at: Point
}

// One of the two structures: its entry, the copy of the protein drawn from it,
// and where each residue of the launched translation (1-based) is in it.
export interface Shape {
  pdbId: string
  chain: string
  sites: ReadonlyMap<number, string>
}

export interface ShapeChange {
  shapes: readonly [Shape, Shape]
  // residues of the launched translation, 1-based, and how many Å the one that
  // moves most in each stretch goes; the stretch that goes furthest leads
  moved: (ResidueRange & { by: number })[]
  // those of them that go at least half as far as the first: what the picture is
  // of, where the others are loops that settled differently
  main: ResidueRange[]
  // the median of all the others, Å
  rest: number
  // where the first structure is seen from, in its own coordinates
  camera: Camera
}

export interface Camera {
  position: number[]
  target: number[]
  up: number[]
}

// Two crystals of one state differ by under 1 Å over most residues and by 2 Å
// in a loose loop.
const MOVED = 3

// Shorter than this is a loose end rather than a part that moves
const MIN_RUN = 3

// The same protein, allowing for a crystal's mutations and tags
const MIN_IDENTITY = 0.8

// The Cα atoms of an entry's chains, in file order. RCSB's ModelServer sends
// them alone, 60 KB where the whole entry is a megabyte.
export function parseTraces(cif: string) {
  const lines = cif.split('\n')
  const first = lines.findIndex(l => l.startsWith('_atom_site.'))
  const columns = lines
    .slice(first)
    .filter(l => l.startsWith('_atom_site.'))
    .map(l => l.trim().slice('_atom_site.'.length))
  const chains = new Map<string, Traced[]>()
  const seen = new Set<string>()
  for (const line of first === -1 ? [] : lines.slice(first + columns.length)) {
    if (line.startsWith('#')) {
      break
    }
    const cells = line.trim().split(/\s+/)
    const cell = (name: string) => cells[columns.indexOf(name)] ?? ''
    const insertion = cell('pdbx_PDB_ins_code')
    const site = `${cell('auth_asym_id')}:${cell('auth_seq_id')}${/^\w$/.test(insertion) ? insertion : ''}`
    const component = cell('label_comp_id')
    // the first model of an ensemble, and the first place of a residue in two;
    // a calcium ion is an atom named CA as well
    if (
      component !== 'CA' &&
      !seen.has(site) &&
      ['', '1'].includes(cell('pdbx_PDB_model_num'))
    ) {
      seen.add(site)
      const chain = chains.get(cell('auth_asym_id')) ?? []
      chain.push({
        site,
        letter: component === 'MSE' ? 'M' : (THREE_LETTER[component] ?? 'X'),
        at: [
          Number(cell('Cartn_x')),
          Number(cell('Cartn_y')),
          Number(cell('Cartn_z')),
        ],
      })
      chains.set(cell('auth_asym_id'), chain)
    }
  }
  return chains
}

// The first chain of an entry that is this protein, by residue of the
// translation. The plugin draws and maps the first copy too.
export function traceOf(
  chains: ReadonlyMap<string, Traced[]>,
  translation: string,
) {
  for (const [chain, residues] of chains) {
    if (alignmentTooLarge(translation.length, residues.length)) {
      continue
    }
    const { alignedSeq1, alignedSeq2 } = needlemanWunsch(
      translation,
      residues.map(r => r.letter).join(''),
    )
    const placed = new Map<number, Traced>()
    let position = 0
    let index = 0
    let same = 0
    for (let i = 0; i < alignedSeq1.length; i++) {
      const inTranslation = alignedSeq1[i] !== '-'
      const residue = alignedSeq2[i] === '-' ? undefined : residues[index++]
      position += inTranslation ? 1 : 0
      if (inTranslation && residue) {
        placed.set(position, residue)
        same += alignedSeq1[i] === alignedSeq2[i] ? 1 : 0
      }
    }
    if (same >= 30 && same >= MIN_IDENTITY * residues.length) {
      return { chain, placed }
    }
  }
  return undefined
}

const minus = (p: readonly number[], q: readonly number[]) =>
  p.map((v, k) => v - q[k]!)
const dot = (p: readonly number[], q: readonly number[]) =>
  p.reduce((total, v, k) => total + v * q[k]!, 0)
const distance = (p: readonly number[], q: readonly number[]) =>
  Math.hypot(...minus(p, q))

const centre = (points: readonly Point[]) =>
  [0, 1, 2].map(
    k => points.reduce((sum, p) => sum + (p[k] ?? 0), 0) / points.length,
  )

// The rotation and shift that lay `b` on `a`, pair by pair, with the least
// squared distance left: Horn's quaternion, by power iteration.
function fit(a: readonly Point[], b: readonly Point[]) {
  const ca = centre(a)
  const cb = centre(b)
  const spread = (i: number, j: number) =>
    b.reduce(
      (total, p, n) => total + (p[i]! - cb[i]!) * (a[n]![j]! - ca[j]!),
      0,
    )
  const [xx, xy, xz] = [spread(0, 0), spread(0, 1), spread(0, 2)]
  const [yx, yy, yz] = [spread(1, 0), spread(1, 1), spread(1, 2)]
  const [zx, zy, zz] = [spread(2, 0), spread(2, 1), spread(2, 2)]
  const m = [
    [xx + yy + zz, yz - zy, zx - xz, xy - yx],
    [yz - zy, xx - yy - zz, xy + yx, zx + xz],
    [zx - xz, xy + yx, yy - xx - zz, yz + zy],
    [xy - yx, zx + xz, yz + zy, zz - xx - yy],
  ]
  // shifted so that the largest eigenvalue is also the largest in size
  const shift = Math.max(
    ...m.map(row => row.reduce((sum, v) => sum + Math.abs(v), 0)),
  )
  let q = [1, 0.3, 0.2, 0.1]
  for (let i = 0; i < 300; i++) {
    const next = m.map(
      (row, r) =>
        row.reduce((sum, v, c) => sum + v * (q[c] ?? 0), 0) +
        shift * (q[r] ?? 0),
    )
    const length = Math.hypot(...next)
    q = next.map(v => v / length)
  }
  const [w = 1, x = 0, y = 0, z = 0] = q
  const turn = [
    [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
    [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
    [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)],
  ]
  return (p: Point): Point => {
    const at = turn.map(
      (row, i) =>
        ca[i]! + row.reduce((total, v, j) => total + v * (p[j]! - cb[j]!), 0),
    )
    return [at[0]!, at[1]!, at[2]!]
  }
}

// Where `b` is once laid on `a`, and how far each pair is then apart. It lies on
// the largest part of `a` that kept its shape. A fit on every pair would split
// the difference between the part that moved and the rest, so stretches of several
// lengths each seed a fit that then drops the pairs it leaves apart, and the one
// laying most pairs close wins.
export function displacements(a: readonly Point[], b: readonly Point[]) {
  const n = a.length
  let best = { close: -1, apart: [] as number[], laid: [] as Point[] }
  for (const length of [n, n >> 1, n >> 2, 20]) {
    const step = Math.max(1, length >> 2, Math.ceil(n / 60))
    for (let start = 0; start + length <= n; start += step) {
      let pairs = Array.from({ length }, (_, i) => start + i)
      for (let round = 0; round < 8 && pairs.length >= 4; round++) {
        const place = fit(
          pairs.map(i => a[i]!),
          pairs.map(i => b[i]!),
        )
        const laid = b.map(place)
        const apart = laid.map((p, i) => distance(p, a[i]!))
        const close = apart.reduce(
          (sum, d) => sum + 1 / (1 + (d / MOVED) ** 2),
          0,
        )
        if (close > best.close) {
          best = { close, apart, laid }
        }
        pairs = apart.flatMap((d, i) => (d < MOVED ? [i] : []))
      }
    }
  }
  return best
}

// How near two Cα atoms are on screen for one to cover the other, Å
const COVERS = 4

// The direction that shows both places of the moving part: each at its full
// length, the two apart, and as little of either as can be behind the body or
// behind the other. Tried from points spread evenly over a sphere, with the
// moving part turned to the top.
export function bestView(
  body: readonly Point[],
  from: readonly Point[],
  to: readonly Point[],
): Camera {
  const all = [...body, ...from, ...to]
  const target = centre(all)
  const TRIED = 500
  let best = { score: -Infinity, toEye: [0, 0, 1] }
  for (let i = 0; i < TRIED; i++) {
    const z = 1 - (2 * (i + 0.5)) / TRIED
    const turn = i * Math.PI * (3 - Math.sqrt(5))
    const flat = Math.sqrt(1 - z * z)
    const toEye = [flat * Math.cos(turn), flat * Math.sin(turn), z]
    const onScreen = (points: readonly Point[]) =>
      points.map(p => {
        const depth = dot(p, toEye)
        return { depth, at: p.map((v, k) => v - depth * toEye[k]!) }
      })
    const [b, f, t] = [onScreen(body), onScreen(from), onScreen(to)]
    const covered = (part: typeof b, over: typeof b) =>
      part.filter(p =>
        over.some(o => o.depth > p.depth + 2 && distance(o.at, p.at) < COVERS),
      ).length / part.length
    const score =
      (distance(centreOf(f), centreOf(t)) + 2 * extent(f) + 2 * extent(t)) /
        20 -
      4 * (covered(f, [...b, ...t]) + covered(t, [...b, ...f]))
    if (score > best.score) {
      best = { score, toEye }
    }
  }
  const { toEye } = best
  const out = minus(centre([...from, ...to]), centre(body))
  const along = dot(out, toEye)
  const radius = Math.max(...all.map(p => distance(p, target)))
  return {
    position: target.map((v, k) => v + 2.7 * radius * toEye[k]!),
    target,
    up: out.map((v, k) => v - along * toEye[k]!),
  }
}

// How far a part reaches on screen: a loop seen end on is a dot
const extent = (points: readonly { at: number[] }[]) => {
  const middle = centreOf(points)
  return Math.sqrt(
    points.reduce((total, p) => total + distance(p.at, middle) ** 2, 0) /
      points.length,
  )
}

const centreOf = (points: readonly { at: number[] }[]) =>
  [0, 1, 2].map(
    k => points.reduce((total, p) => total + p.at[k]!, 0) / points.length,
  )

const median = (values: readonly number[]) =>
  values.toSorted((x, y) => x - y)[values.length >> 1] ?? 0

interface TracedEntry {
  pdbId: string
  chain: string
  placed: ReadonlyMap<number, Traced>
}

// Two structures the page cannot compare, in words for the reader.
export class NoShape extends Error {}

async function tracedEntry(
  pdbId: string,
  translation: string,
): Promise<TracedEntry> {
  const id = pdbId.toUpperCase()
  const cif = await fetchText(
    `https://models.rcsb.org/v1/${pdbId}/atoms?label_atom_id=CA&encoding=cif`,
  ).catch((e: unknown) => {
    throw isGone(e) ? new NoShape(`The PDB has no entry ${id}.`) : e
  })
  const trace = traceOf(parseTraces(cif), translation)
  if (!trace) {
    throw new NoShape(`PDB ${id} does not show this protein.`)
  }
  return { pdbId, ...trace }
}

export async function fetchShapeChange(
  translation: string,
  pdbIds: readonly [string, string],
) {
  const [a, b] = await Promise.all([
    tracedEntry(pdbIds[0], translation),
    tracedEntry(pdbIds[1], translation),
  ])
  return shapeChange(a, b)
}

// `Residues 528–549 move, by up to 32 Å, and one other stretch less. The rest
// lines up, 0.3 Å apart.`
export function shapeLine({ moved, rest }: ShapeChange) {
  const [main, ...others] = moved
  return main
    ? `Residues ${main.start}–${main.end} move, by up to ${Math.round(main.by)} Å${others.length ? `, and ${others.length} other ${others.length === 1 ? 'stretch' : 'stretches'} less` : ''}. The rest lines up, ${rest.toFixed(1)} Å apart.`
    : `No part moves more than ${MOVED} Å between these two.`
}

const within = (ranges: readonly ResidueRange[]) => (p: number) =>
  ranges.some(r => r.start <= p && p <= r.end)

// What changed between two entries of the protein. Residues only one of them
// resolves are left out: nobody saw where they went.
export function shapeChange(a: TracedEntry, b: TracedEntry): ShapeChange {
  const shared = [...a.placed.keys()].filter(p => b.placed.has(p))
  if (shared.length < 30) {
    throw new NoShape('The two entries show different parts of the protein.')
  }
  const { apart, laid } = displacements(
    shared.map(p => a.placed.get(p)!.at),
    shared.map(p => b.placed.get(p)!.at),
  )
  const moved = residueRuns(shared.filter((_, i) => (apart[i] ?? 0) > MOVED))
    .filter(r => r.end - r.start + 1 >= MIN_RUN)
    .map(r => ({
      ...r,
      by: Math.max(
        ...apart.filter((_, i) => r.start <= shared[i]! && shared[i]! <= r.end),
      ),
    }))
    .toSorted((x, y) => y.by - x.by)
  const main = moved.filter(r => r.by >= moved[0]!.by / 2)
  const inMain = within(main)
  const inMoved = within(moved)
  const body = [...a.placed].flatMap(([p, r]) => (inMain(p) ? [] : [r.at]))
  const moving = shared.filter(inMain)
  const shape = (from: typeof a): Shape => ({
    pdbId: from.pdbId,
    chain: from.chain,
    sites: new Map(shared.map(p => [p, from.placed.get(p)!.site])),
  })
  return {
    shapes: [shape(a), shape(b)],
    moved,
    main,
    rest: median(apart.filter((_, i) => !inMoved(shared[i]!))),
    camera: bestView(
      body,
      moving.length ? moving.map(p => a.placed.get(p)!.at) : body,
      moving.length ? laid.filter((_, i) => inMain(shared[i]!)) : body,
    ),
  }
}
