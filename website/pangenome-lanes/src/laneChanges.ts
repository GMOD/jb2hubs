// A row's changes, each one shape between the reference's line and the row, in
// the colour the map under the rows gives it. The bands leave white both where a
// haplotype skips some of the reference and where it adds to it, and the
// display opens a hole in a row as wide as what the row skips, so the white
// alone says neither which it is nor how much of it the haplotype has. What each
// change is comes from the page's own rows, never from the white.

// How a change draws, by the class the map marks it with. The colours are those
// of JBrowse's synteny views, as they look on white at its ribbons' opacity of
// 0.3: the yellow of what a haplotype adds, and for a stretch that is shorter
// there the purple of a deletion in an alignment coloured by strand
export const CHANGE_FILLS: Readonly<Record<string, string>> = {
  deletion: '#e3bcfb',
  insertion: '#ffffb2',
  duplication: '#ffbf80',
  'replacement loss': '#e3bcfb',
  'replacement gain': '#ffffb2',
}

// The display's own bands (`BANDS`), in JBrowse's colours for the two strands:
// its salmon where a lane runs as the reference does and its blue where it is
// turned round, both at that opacity. An inversion has no shape of its own but
// an edge, without which one of 2 kb was lost on the white it crosses in
export const ALIGNED_FILL = '#ffd0c8'
export const INVERSION_FILL = '#d0dffa'

export const INVERSION = 'inversion'

// The key's look for what the bands leave blank, as the display's own do: a
// stretch that nothing is aligned over and no change is drawn over
export const BLANK = 'blank'

// The reference bases a haplotype has something else over, none for one it adds
// to, and how many bases the haplotype has from one side of the change to the
// other; undefined where that is not known
export interface LaneChange {
  look: string
  start: number
  end: number
  own?: number
  // one that is unknown for a gap in the lane's assembly
  gap?: boolean
}

const sizeOf = ({ start, end, own = 0 }: LaneChange) =>
  Math.abs(own - (end - start))

// Whether a row is left bare: where the largest of its changes, the one that its
// name tells of, is not `drawn`. With its smaller ones alone a reader takes one
// of them for it, as at PSTOL1, where the row named for the 89 kb Pup1 had a
// 37 kb one
export function leftBare(
  changes: readonly LaneChange[],
  drawn: (change: LaneChange) => boolean,
) {
  const [largest] = changes.toSorted((a, b) => sizeOf(b) - sizeOf(a))
  return largest !== undefined && !drawn(largest)
}

// A stretch of a lane aligned to one of the reference. `ops` is what the
// alignment has inside it, in the reference's direction, each word a length and
// its SAM code (`length << 4 | code`)
export interface Piece {
  anchorStart: number
  anchorEnd: number
  laneStart: number
  laneEnd: number
  reversed: boolean
  ops: ArrayLike<number>
}

// SAM's codes for the bases one side has alone: I, and D and N
const LANE_ALONE = new Set([1])
const REFERENCE_ALONE = new Set([2, 3])

// How far along a piece the lane is where the reference reaches `at`: before
// what the lane adds there (`before`), or past it and past a skip that `at` is in
function laneAlong({ anchorStart, ops }: Piece, at: number, before: boolean) {
  let reference = anchorStart
  let lane = 0
  for (let i = 0; i < ops.length; i++) {
    const word = ops[i]!
    const length = word >>> 4
    const code = word & 15
    if (before && reference >= at) {
      return lane
    }
    if (LANE_ALONE.has(code)) {
      lane += length
    } else if (REFERENCE_ALONE.has(code)) {
      reference += length
    } else if (reference + length > at) {
      return lane + Math.max(0, at - reference)
    } else {
      reference += length
      lane += length
    }
  }
  return lane
}

interface Side {
  bp: number
  // the piece's other end, where the change is at its edge: beside a stretch
  // turned round, that is the end next to the change
  far?: number
  reversed: boolean
}

// The lane's base across from the reference's at `at`, on the piece that holds
// the base before it (`before`) or the one after; at the end of a piece where
// the reference runs on without the lane
function across(
  pieces: readonly Piece[],
  at: number,
  before: boolean,
): Side | undefined {
  const [piece] = pieces
    .filter(p => (before ? p.anchorStart < at : p.anchorEnd > at))
    .toSorted((a, b) =>
      before ? b.anchorEnd - a.anchorEnd : a.anchorStart - b.anchorStart,
    )
  if (piece === undefined) {
    return undefined
  }
  const { laneStart, laneEnd, reversed } = piece
  const along = laneAlong(piece, at, before)
  const bp = reversed ? laneEnd - along : laneStart + along
  const atEdge = before ? at >= piece.anchorEnd : at <= piece.anchorStart
  return atEdge
    ? { bp, far: bp === laneStart ? laneEnd : laneStart, reversed }
    : { bp, reversed }
}

// The lane's bases from one side of a change to the other, in the reference's
// direction. Undefined where they are not as many as the haplotype's own path
// has there: the alignment then says something else. A change that runs past
// the window read has one side, and its own bases give the other
export function laneSides(
  pieces: readonly Piece[],
  { start, end, own }: LaneChange,
  window: { start: number; end: number },
) {
  if (own === undefined) {
    return undefined
  }
  const before = across(pieces, start, true)
  const after = across(pieces, end, false)
  if (before && after) {
    const turned = before.reversed !== after.reversed
    const froms = turned && before.far !== undefined ? [before.far] : []
    const tos = turned && after.far !== undefined ? [after.far] : []
    return [before.bp, ...froms]
      .flatMap(from => [after.bp, ...tos].map(to => ({ from, to })))
      .find(({ from, to }) => Math.abs(to - from) === own)
  }
  if (after && start < window.start) {
    return { from: after.bp + (after.reversed ? own : -own), to: after.bp }
  }
  if (before && end > window.end) {
    return { from: before.bp, to: before.bp + (before.reversed ? -own : own) }
  }
  return undefined
}

interface Stretch {
  start: number
  end: number
}

// The stretches of a piece that hold no insertion and no deletion, on the
// reference and on the lane
function runsOf({ anchorStart, laneStart, laneEnd, reversed, ops }: Piece) {
  const runs: { reference: Stretch; lane: Stretch }[] = []
  let reference = anchorStart
  let along = 0
  for (const word of Array.from(ops)) {
    const length = word >>> 4
    const code = word & 15
    const onReference = LANE_ALONE.has(code) ? 0 : length
    const onLane = REFERENCE_ALONE.has(code) ? 0 : length
    if (onReference > 0 && onLane > 0) {
      runs.push({
        reference: { start: reference, end: reference + length },
        lane: reversed
          ? { start: laneEnd - along - length, end: laneEnd - along }
          : { start: laneStart + along, end: laneStart + along + length },
      })
    }
    reference += onReference
    along += onLane
  }
  return runs
}

// The longest stretch of `within` that none of `stretches` is over
function longestLeft(within: Stretch, stretches: readonly Stretch[]) {
  let longest = 0
  let reached = within.start
  for (const { start, end } of stretches.toSorted(
    (a, b) => a.start - b.start,
  )) {
    longest = Math.max(longest, Math.min(start, within.end) - reached)
    reached = Math.max(reached, end)
  }
  return Math.max(longest, within.end - reached)
}

// The most bases, of the reference or of the lane, that a row leaves blank in
// one place: `reference` and `lane` are what it shows of each, and `drawn` the
// changes that have a shape there
export function longestBlank(
  pieces: readonly Piece[],
  drawn: readonly { reference: Stretch; lane: Stretch }[],
  { reference, lane }: { reference: Stretch; lane: Stretch },
) {
  const over = [
    ...pieces.flatMap(p =>
      p.ops.length > 0
        ? runsOf(p)
        : [
            {
              reference: { start: p.anchorStart, end: p.anchorEnd },
              lane: { start: p.laneStart, end: p.laneEnd },
            },
          ],
    ),
    ...drawn,
  ]
  return Math.max(
    longestLeft(
      reference,
      over.map(o => o.reference),
    ),
    longestLeft(
      lane,
      over.map(o => o.lane),
    ),
  )
}
