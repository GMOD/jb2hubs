// The stretches of a row that nothing is drawn over, which the key under the rows
// says have no alignment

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

// A zoomed-out display holds a run with its small changes folded in as two words
// of this code, its length on the reference and then on the lane
const FOLDED = 9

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
  for (let i = 0; i < ops.length; i++) {
    const length = ops[i]! >>> 4
    const code = ops[i]! & 15
    const onReference = LANE_ALONE.has(code) ? 0 : length
    const onLane = REFERENCE_ALONE.has(code)
      ? 0
      : code === FOLDED
        ? ops[++i]! >>> 4
        : length
    if (onReference > 0 && onLane > 0) {
      runs.push({
        reference: { start: reference, end: reference + length },
        lane: reversed
          ? { start: laneEnd - along - onLane, end: laneEnd - along }
          : { start: laneStart + along, end: laneStart + along + onLane },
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

// The most bases that a row leaves blank in one place, of the reference and of
// the lane: `reference` and `lane` are what it shows of each, and `drawn` the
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
  return {
    reference: longestLeft(
      reference,
      over.map(o => o.reference),
    ),
    lane: longestLeft(
      lane,
      over.map(o => o.lane),
    ),
  }
}
