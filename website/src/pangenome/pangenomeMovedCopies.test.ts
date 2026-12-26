import assert from 'node:assert'
import { test } from 'node:test'

import {
  movedCopiesOf,
  movedCopiesReader,
  movedPieces,
} from './pangenomeMovedCopies.ts'

import type { Departure, WalkFile } from '@gmod/gfa-tabix'

const change = (
  refStart: number,
  refEnd: number,
  altLength: number,
): Departure => ({
  refStart,
  refEnd,
  altLength,
  invertedBp: 0,
  repeatedBp: 0,
})

// HBG1 and HBG2: 4,920 bp skipped at chr11:5,249,062, and 4,933 of its own 27 bp
// past them
const HBG = movedCopiesOf('GRCh38', 'chr11').filter(c => c.start === 5_249_027)
const stretch = { start: 5_249_027, end: 5_253_948 }
const skip = change(5_249_062, 5_253_982, 0)
const own = change(5_254_009, 5_254_009, 4933)
const pieces = (...departures: Departure[]) => movedPieces(departures, stretch)

test('the skip of a listed stretch and the copy beside it are one that moved', () => {
  assert.deepEqual(HBG, [stretch])
  assert.deepEqual(pieces(skip, own), [skip, own])
  const [head, snp, tail] = [
    change(5_249_062, 5_251_000, 0),
    change(5_251_000, 5_251_001, 1),
    change(5_251_001, 5_253_982, 0),
  ]
  assert.deepEqual(pieces(head, snp, tail, own), [head, tail, own])
  // a copy in pieces, the nearest that make it up
  const [near, next, far] = [3000, 1900, 900].map((bp, i) =>
    change(5_254_009 + 500 * i, 5_254_009 + 500 * i, bp),
  )
  assert.deepEqual(pieces(far!, skip, next!, near!), [skip, near, next])
})

test('one that only skips the stretch has lost it, and one with a copy more has gained it', () => {
  assert.deepEqual(pieces(skip), [])
  assert.deepEqual(pieces(own), [])
  assert.deepEqual(pieces(skip, change(5_254_009, 5_254_009, 3000)), [])
  assert.deepEqual(pieces({ ...skip, loaded: false, gap: true }, own), [])
})

test('nothing else near the stretch is part of the copy that moved', () => {
  const others = [
    // a loss beside the stretch, and one of 30 kb that holds it
    change(5_246_000, 5_247_500, 0),
    change(5_255_000, 5_255_400, 0),
    // a short gain nearer than the copy, and a second copy further on
    change(5_253_990, 5_253_990, 300),
    change(5_257_000, 5_257_000, 4933),
  ]
  assert.deepEqual(pieces(skip, own, ...others), [skip, own])
  assert.deepEqual(pieces(change(5_230_000, 5_260_000, 0), own), [])
  // the copy may be in a longer gain
  const longer = change(5_253_990, 5_253_990, 20_000)
  assert.deepEqual(pieces(skip, own, longer), [skip, longer])
})

const moved = [skip, own]
const reads: string[] = []
const walks: Pick<WalkFile, 'getHeader' | 'getFormsForRange'> = {
  getHeader: () =>
    Promise.resolve({ references: ['GRCh38'] } as Awaited<
      ReturnType<WalkFile['getHeader']>
    >),
  getFormsForRange: (chrom, start, end) => {
    reads.push(`${chrom}:${start}-${end}`)
    return Promise.resolve([
      { haplotype: 'A#1', covered: [], departures: moved },
      { haplotype: 'B#1', covered: [], departures: [skip] },
    ])
  },
}
const unknownIn = async (
  window: { start: number; end: number },
  haplotype: string,
  ...departures: Departure[]
) => {
  const read = await movedCopiesReader(walks, 'chr11')
  const [h] = await read([{ haplotype, covered: [], departures }], window)
  return h!.departures.map(d => d.gap ?? false)
}

test('a window that ends between the skip and the copy has no call at either', async () => {
  const before = { start: 5_240_000, end: 5_254_000 }
  const after = { start: 5_254_000, end: 5_260_000 }
  assert.deepEqual(await unknownIn(before, 'A#1', skip), [true])
  assert.deepEqual(await unknownIn(after, 'A#1', own), [true])
  // B lacks it, whatever a window shows of B, and A keeps its other changes
  assert.deepEqual(await unknownIn(before, 'B#1', skip), [false])
  const other = change(5_255_000, 5_255_400, 0)
  assert.deepEqual(await unknownIn(after, 'A#1', own, other), [true, false])
})

test('a stretch is read once, with its length on either side, and only where a window is near it', async () => {
  reads.length = 0
  const read = await movedCopiesReader(walks, 'chr11')
  const haplotypes = [{ haplotype: 'A#1', covered: [], departures: moved }]
  await read(haplotypes, { start: 5_240_000, end: 5_260_000 })
  await read(haplotypes, { start: 5_250_000, end: 5_251_000 })
  assert.deepEqual(reads, ['chr11:5244106-5258869'])
  await read(haplotypes, { start: 5_300_000, end: 5_310_000 })
  await read([{ ...haplotypes[0]!, departures: [] }], stretch)
  assert.equal(reads.length, 1)
})

test('a reference with no list has none', () => {
  assert.deepEqual(movedCopiesOf('Nipponbare', 'chr1'), [])
  assert.deepEqual(movedCopiesOf('toString', 'chr1'), [])
})
