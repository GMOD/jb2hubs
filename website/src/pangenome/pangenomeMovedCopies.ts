// Copies the graph moved. Of two near-identical stretches side by side it has
// some haplotypes skip one and gives them it again right beside, as sequence of
// their own: 342 of 462 read "4.9 kb deletion, 4.9 kb insertion" at HBG1 and
// HBG2. Read in one go, each contig matches the stretch in line with the
// reference, so it lacks nothing. A stretch with another copy of its kind near
// by, as a transposon has, is not in line, and stays a loss and a gain.

import { panSNContig } from '@gmod/gfa-tabix'

import { MOVED_COPIES } from './pangenomeMovedCopies.generated.ts'
import { spansOf } from './pangenomeReferenceGaps.ts'

import type { Departure, HaplotypeDepartures, WalkFile } from '@gmod/gfa-tabix'

interface Span {
  start: number
  end: number
}

// The size of a change the reader writes, which a copy's own pieces are over
const PIECE_BP = 50
// How much of a stretch the skip and the copy each make up, and how much of the
// skip lies on it
const COPY_SHARE = 0.8

const isListed = (name: string): name is keyof typeof MOVED_COPIES =>
  Object.hasOwn(MOVED_COPIES, name)

export function movedCopiesOf(reference: string, chrom: string): Span[] {
  const copies: Readonly<Record<string, string>> = isListed(reference)
    ? MOVED_COPIES[reference]
    : {}
  return spansOf(copies[panSNContig(chrom)]).map(([start, end]) => ({
    start,
    end,
  }))
}

const gained = (d: Departure) => d.altLength - (d.refEnd - d.refStart)
const isPiece = (d: Departure) => !d.gap && Math.abs(gained(d)) >= PIECE_BP

// The stretch with its own length on either side, which holds the skip and the
// copy
const around = ({ start, end }: Span): Span => ({
  start: Math.max(0, start - (end - start)),
  end: end + (end - start),
})

const sum = (numbers: readonly number[]) => numbers.reduce((a, b) => a + b, 0)

// Of a haplotype's changes read over `around`, the skip of the stretch and the
// copy beside it, none where it has only one of them. The copy is the nearest
// gain that is enough of it, or else the nearest pieces that make it up: any
// other gain is the haplotype's own, as the 16 kb that 461 of 462 have 7 kb past
// the skip at chr19:39.9 Mb
export function movedPieces(departures: readonly Departure[], stretch: Span) {
  const enough = COPY_SHARE * (stretch.end - stretch.start)
  const on = (d: Departure) =>
    Math.min(d.refEnd, stretch.end) - Math.max(d.refStart, stretch.start)
  const near = around(stretch)
  const pieces = departures.filter(isPiece)
  const skip = pieces.filter(
    d => gained(d) < 0 && on(d) >= COPY_SHARE * (d.refEnd - d.refStart),
  )
  const gains = pieces
    .filter(
      d => gained(d) > 0 && d.refStart <= near.end && d.refEnd >= near.start,
    )
    .toSorted((a, b) => on(b) - on(a))
  const whole = gains.find(d => gained(d) >= enough)
  const copy = whole
    ? [whole]
    : gains.filter((_, i) => sum(gains.slice(0, i).map(gained)) < enough)
  return Math.min(sum(skip.map(on)), sum(copy.map(gained))) >= enough
    ? [...skip, ...copy]
    : []
}

// The same change read over another window, whose edges can cut it elsewhere
const isSame = (a: Departure, b: Departure) =>
  Math.sign(gained(a)) === Math.sign(gained(b)) &&
  a.refStart <= b.refEnd + PIECE_BP &&
  b.refStart <= a.refEnd + PIECE_BP

// Reads of a walk file's sequence with no call where the graph moved a copy of a
// haplotype, as at a gap. Whose it moved is read at the stretch, since a window
// can end between the skip and the copy
export async function movedCopiesReader(
  walks: Pick<WalkFile, 'getHeader' | 'getFormsForRange'>,
  chrom: string,
  opts: {
    signal?: AbortSignal
    referenceGaps?: readonly (readonly [number, number])[]
  } = {},
) {
  const { references } = await walks.getHeader({ signal: opts.signal })
  const copies = movedCopiesOf(references[0] ?? '', chrom)
  const reads = new Map<Span, Promise<Map<string, Departure[]>>>()
  const readAt = async (stretch: Span) => {
    const { start, end } = around(stretch)
    const read = await walks.getFormsForRange(chrom, start, end, opts)
    return new Map(
      read.map(h => [h.haplotype, movedPieces(h.departures, stretch)]),
    )
  }
  const movedAt = (stretch: Span) => {
    const read = reads.get(stretch) ?? readAt(stretch)
    reads.set(stretch, read)
    return read
  }
  return async (haplotypes: HaplotypeDepartures[], window: Span) => {
    const near = haplotypes.some(h => h.departures.some(isPiece))
      ? copies.filter(
          c => around(c).start < window.end && window.start < around(c).end,
        )
      : []
    const moved = await Promise.all(near.map(movedAt))
    return haplotypes.map(h => {
      const pieces = moved.flatMap(m => m.get(h.haplotype) ?? [])
      return pieces.length === 0
        ? h
        : {
            ...h,
            departures: h.departures.map(d =>
              isPiece(d) && pieces.some(p => isSame(d, p))
                ? { ...d, loaded: false as const, gap: true as const }
                : d,
            ),
          }
    })
  }
}
