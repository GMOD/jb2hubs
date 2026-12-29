// Copies the graph moved. It can have a haplotype skip a stretch of the
// reference that its own contig has near by, turned round or a little further
// on, and give it the stretch there as sequence of its own. The haplotype lost
// nothing: at HBG1 and HBG2 342 of 462 read "skips 4.9 kb, adds 4.9 kb", and
// their contigs have both genes. The graph alone doesn't tell them from
// those that do lack the stretch, so a list made from the contigs names them. It
// is hosted beside the walk file, at the dataset's `movedCopiesUrl`.

import {
  MovedCopiesFile,
  panSNContig,
  withoutMovedCopies,
} from '@gmod/gfa-tabix'

import { walkReference } from './pangenomeBucket.ts'
import { MOVED_COPIES } from './pangenomeMovedCopies.generated.ts'
import { spansOf } from './pangenomeReferenceGaps.ts'
import { PageFile } from './pangenomeTabix.ts'
import { walkFile } from './pangenomeWalkCut.ts'

import type { Departure, HaplotypeDepartures, WalkFile } from '@gmod/gfa-tabix'

interface Span {
  start: number
  end: number
}

export type MovedCopies = Pick<MovedCopiesFile, 'getMovedCopies'>

const files = new Map<string, MovedCopiesFile>()

// A dataset's hosted list, which is read whole, once for the life of the page
export function movedCopiesFile({
  walksUrl,
  eventsUrl,
  movedCopiesUrl,
}: {
  walksUrl: string
  eventsUrl?: string
  movedCopiesUrl?: string
}) {
  if (movedCopiesUrl === undefined) {
    return undefined
  }
  const key = `${movedCopiesUrl} ${walksUrl}`
  const file =
    files.get(key) ??
    new MovedCopiesFile({
      file: new PageFile(movedCopiesUrl),
      walks: walkFile(walksUrl, eventsUrl),
    })
  files.set(key, file)
  return file
}

// The list is not there, is broken or is of another graph. Any loss may then be
// false, so the reading fails
export class MovedCopiesUnread extends Error {
  constructor(cause: unknown) {
    super(`the list of moved copies could not be read: ${String(cause)}`, {
      cause,
    })
    this.name = 'MovedCopiesUnread'
  }
}

interface ReadOptions {
  signal?: AbortSignal
  referenceGaps?: readonly (readonly [number, number])[]
}

// Gives the haplotypes read over a window no call, as at a gap, where the graph
// moved a copy of theirs: where they skip the stretch, and where they have it
export async function movedCopiesReader(
  walks: Pick<WalkFile, 'getHeader' | 'getFormsForRange'>,
  movedCopies: MovedCopies | undefined,
  chrom: string,
  opts: ReadOptions = {},
) {
  if (movedCopies === undefined) {
    return builtInReader(walks, chrom, opts)
  }
  return async (haplotypes: HaplotypeDepartures[]) => {
    // Nobody leaves the reference, as on a sequence that the walk file lacks,
    // which the list is not to be asked about
    if (haplotypes.every(h => h.departures.length === 0)) {
      return haplotypes
    }
    const listed = await movedCopies
      .getMovedCopies(chrom, { signal: opts.signal })
      .catch((e: unknown) => {
        throw opts.signal?.aborted ? e : new MovedCopiesUnread(e)
      })
    return withoutMovedCopies(haplotypes, listed)
  }
}

// The rest goes, with pangenomeMovedCopies.generated.ts, once every dataset with
// walks has a `movedCopiesUrl`. Until then a graph with no hosted list goes by
// the stretches built in here, and by the lengths of the skip and of what stands
// beside it.

// The size of a change the reader writes, which a copy's own pieces are over
const PIECE_BP = 50
// How much of a stretch the skip and the copy each make up, and how much of the
// skip lies on it
const COPY_SHARE = 0.8

const isListed = (name: string): name is keyof typeof MOVED_COPIES =>
  Object.hasOwn(MOVED_COPIES, name)

// Whether a dataset has a list, hosted or built in
export const listsMovedCopies = ({
  walksUrl = '',
  movedCopiesUrl,
}: {
  walksUrl?: string
  movedCopiesUrl?: string
}) => movedCopiesUrl !== undefined || isListed(walkReference(walksUrl))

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

// Whose copy moved is read at the stretch, since a window can end between the
// skip and the copy
async function builtInReader(
  walks: Pick<WalkFile, 'getHeader' | 'getFormsForRange'>,
  chrom: string,
  opts: ReadOptions,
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
