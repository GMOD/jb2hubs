import assert from 'node:assert'
import { test } from 'node:test'

import {
  NoShape,
  bestView,
  displacements,
  parseTraces,
  shapeChange,
  shapeLine,
  traceOf,
} from './shapeChange.ts'

type Point = readonly [number, number, number]

// A helix of `n` residues, and the same one turned and shifted in space
const helix = (n: number): Point[] =>
  Array.from({ length: n }, (_, i) => [
    2.3 * Math.cos(i * 1.745),
    2.3 * Math.sin(i * 1.745),
    1.5 * i,
  ])
const elsewhere = ([x, y, z]: Point): Point => [40 - y, 7 + z, 3 - x]

const near = (a: number, b: number) => {
  assert.ok(Math.abs(a - b) < 0.05, `${a} is not ${b}`)
}

test('displacements: a turn and a shift of the whole chain moves nothing', () => {
  const a = helix(60)
  for (const d of displacements(a, a.map(elsewhere)).apart) {
    near(d, 0)
  }
})

test('displacements: the end that swings is the only part that moved, and by how far', () => {
  const a = helix(60)
  const b = a
    .map(([x, y, z], i): Point => (i >= 45 ? [x + 12, y, z + 5] : [x, y, z]))
    .map(elsewhere)
  displacements(a, b).apart.forEach((d, i) => {
    near(d, i >= 45 ? 13 : 0)
  })
})

const LETTERS = 'ACDEFGHIKLMNPQRSTVWY'
const sequence = Array.from(
  { length: 60 },
  (_, i) => LETTERS[(i * 7 + (i >> 3)) % 20]!,
).join('')

const entry = (
  pdbId: string,
  chain: string,
  points: readonly Point[],
  from = 1,
) => ({
  pdbId,
  chain,
  placed: new Map(
    points.map((at, i) => [
      i + from,
      { site: `${chain}:${i + from + 100}`, letter: 'A', at },
    ]),
  ),
})

test('shapeChange: the residues both entries resolve, by the site each has them at', () => {
  const a = helix(60)
  const b = a.map(([x, y, z], i): Point =>
    i >= 50 ? [x + 20, y, z] : [x, y, z],
  )
  const change = shapeChange(
    entry('1aaa', 'A', a),
    entry('1bbb', 'C', b.slice(4).map(elsewhere), 5),
  )
  assert.deepEqual(
    change.moved.map(r => [r.start, r.end]),
    [[51, 60]],
  )
  near(change.moved[0]!.by, 20)
  near(change.rest, 0)
  assert.equal(change.shapes[0].sites.get(5), 'A:105')
  assert.equal(change.shapes[1].sites.get(5), 'C:105')
  assert.equal(change.shapes[0].sites.has(4), false)
  assert.match(shapeLine(change), /^Residues 51–60 move, by up to 20 Å/)
})

test('shapeChange: the stretch that goes furthest leads, however short', () => {
  const a = helix(90)
  const b = a.map(([x, y, z], i): Point =>
    i < 15 ? [x + 6, y, z] : i >= 84 ? [x + 30, y, z] : [x, y, z],
  )
  const change = shapeChange(entry('1aaa', 'A', a), entry('1bbb', 'A', b))
  assert.match(
    shapeLine(change),
    /^Residues 85–90 move, by up to 30 Å, and 1 other stretch less\. /,
  )
})

test('shapeChange: two entries of one shape, and two that show different parts', () => {
  const a = helix(60)
  assert.match(
    shapeLine(shapeChange(entry('1aaa', 'A', a), entry('1bbb', 'A', a))),
    /^No part moves/,
  )
  assert.throws(
    () =>
      shapeChange(
        entry('1aaa', 'A', a.slice(0, 30)),
        entry('1bbb', 'A', a.slice(30), 31),
      ),
    NoShape,
  )
})

const ATOMS = `data_1ABC
loop_
_atom_site.group_PDB
_atom_site.label_comp_id
_atom_site.auth_asym_id
_atom_site.auth_seq_id
_atom_site.pdbx_PDB_ins_code
_atom_site.Cartn_x
_atom_site.Cartn_y
_atom_site.Cartn_z
_atom_site.pdbx_PDB_model_num
ATOM GLY A 5 ? 1 2 3 1
ATOM GLY A 5 ? 9 9 9 1
ATOM TRP A 5 A 4 5 6 1
HETATM MSE B 7 ? 7 8 9 1
HETATM CA A 300 ? 0 0 0 1
ATOM GLY A 5 ? 1 2 3 2
#
`

test('parseTraces: one place a residue, by author chain, without calcium or later models', () => {
  const chains = parseTraces(ATOMS)
  assert.deepEqual(chains.get('A'), [
    { site: 'A:5', letter: 'G', at: [1, 2, 3] },
    { site: 'A:5A', letter: 'W', at: [4, 5, 6] },
  ])
  assert.deepEqual(chains.get('B'), [
    { site: 'B:7', letter: 'M', at: [7, 8, 9] },
  ])
  assert.equal(parseTraces('data_EMPTY').size, 0)
})

test('traceOf: the first chain that is the protein, on the translation’s numbers', () => {
  const traced = (chain: string, letters: string) =>
    letters.split('').map((letter, i) => ({
      site: `${chain}:${i}`,
      letter,
      at: [i, 0, 0] as const,
    }))
  const trace = traceOf(
    new Map([
      ['P', traced('P', 'GSHMLVPR')],
      ['A', traced('A', sequence.slice(10, 50))],
      ['B', traced('B', sequence.slice(10, 50))],
    ]),
    sequence,
  )
  assert.equal(trace?.chain, 'A')
  assert.equal(trace?.placed.get(11)?.site, 'A:0')
  assert.equal(trace?.placed.size, 40)
  assert.equal(
    traceOf(new Map([['P', traced('P', 'GSHMLVPR')]]), sequence),
    undefined,
  )
})

test('bestView: looks from the side where the moving part is not behind the body', () => {
  // a wall of atoms in the plane z = 0, and a part that slides in front of it
  const wall = Array.from({ length: 400 }, (_, i): Point => [
    3 * (i % 20) - 30,
    3 * Math.floor(i / 20) - 30,
    0,
  ])
  const part = (x: number) =>
    Array.from({ length: 8 }, (_, i): Point => [x, 3 * i - 12, 12])
  const { position, target, up } = bestView(wall, part(-12), part(12))
  const toEye = position.map((v, k) => v - target[k]!)
  assert.ok(toEye[2]! > 0)
  near(
    up.reduce((total, v, k) => total + v * toEye[k]!, 0),
    0,
  )
})

test('shapeChange: a loop that settled a little differently is not what the picture is of', () => {
  const a = helix(90)
  const b = a.map(([x, y, z], i): Point =>
    i < 15 ? [x + 6, y, z] : i >= 75 ? [x + 30, y, z] : [x, y, z],
  )
  const change = shapeChange(entry('1aaa', 'A', a), entry('1bbb', 'A', b))
  assert.equal(change.moved.length, 2)
  assert.deepEqual(
    change.main.map(r => [r.start, r.end]),
    [[76, 90]],
  )
})
