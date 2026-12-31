// A row's changes, each one shape between GRCh38's line and the row, in the
// colour the map under the rows gives it. The bands leave white both where a
// haplotype skips some of the reference and where it adds to it, and the
// display opens a hole in a row as wide as what the row skips, so the white
// alone says neither which it is nor how much of it the haplotype has. What each
// change is comes from the page's own rows, never from the white: a stretch
// that is unknown is white too.

// How a change draws, by the class the map marks it with. An inversion has none:
// the display's own band crosses there, in the same orange (`BANDS`)
export const CHANGE_FILLS: Readonly<Record<string, string>> = {
  deletion: '#e41a1c',
  insertion: '#800080',
  duplication: '#377eb8',
  'replacement loss': 'rgb(228 26 28 / 30%)',
  'replacement gain': 'rgb(128 0 128 / 30%)',
}

// The reference bases a haplotype has something else over, none for one it adds
// to, and how many bases the haplotype has from one side of the change to the
// other
export interface LaneChange {
  look: string
  start: number
  end: number
  own: number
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

// The lane's base across from the reference's at `at`, on the piece that holds
// the base before it (`before`) or the one after; at the end of a piece where
// the reference runs on without the lane
function across(pieces: readonly Piece[], at: number, before: boolean) {
  const [piece] = pieces
    .filter(p => (before ? p.anchorStart < at : p.anchorEnd > at))
    .toSorted((a, b) =>
      before ? b.anchorEnd - a.anchorEnd : a.anchorStart - b.anchorStart,
    )
  if (piece === undefined) {
    return undefined
  }
  const along = laneAlong(piece, at, before)
  return piece.reversed ? piece.laneEnd - along : piece.laneStart + along
}

// The lane's bases from one side of a change to the other, in the reference's
// direction. Undefined where they are not as many as the haplotype's own path
// has there: the alignment then says something else, and nothing is drawn
export function laneSides(
  pieces: readonly Piece[],
  { start, end, own }: LaneChange,
) {
  const from = across(pieces, start, true)
  const to = across(pieces, end, false)
  return from !== undefined && to !== undefined && Math.abs(to - from) === own
    ? { from, to }
    : undefined
}
