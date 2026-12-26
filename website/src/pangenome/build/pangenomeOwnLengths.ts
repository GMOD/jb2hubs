// What an assembly's own sequence shows at each site of a sidecar, read off
// its base-level alignment to the graph (`minigraph -cxasm --vc`, a GAF with a
// `cg` CIGAR). A `minigraph --call` or a `vg deconstruct` allele is a route
// through the graph, and its length is the route's: tomato's habrochaites
// takes a route 117 kb short of Micro-Tom at chr1:12.24-12.36 Mb where its
// contig has 125 kb that the graph lacks, and C57BL_6NJ one 130 kb short at
// chr12:23.86-23.99 Mb, over 200 N. So each call is held to the contig between
// the two nearest places that match the graph base for base, and only where the
// contig runs on along the graph on both sides.

import { STRUCTURAL_BP } from '../pangenomeSvStates.ts'

// The bases in a row that place a contig on the graph
const SOLID_BP = 50

// The path either side of a site that the contig has to match, with no run of
// N in it, and the share of it. Beside a gap an aligner puts what is left of a
// contig where a repeat matches: BALB_cJ has 492 bp of 93% between 27,500 N and
// a jump of 10 kb at chr5:146.10 Mb, where its other flanks match at 99%
const FLANK_BP = 2000
const FLANK_MATCH = 0.8

export interface Segment {
  length: number
  // where it lies on the sequence it came from, and 0 for the reference's own
  start: number
  rank: number
}

export interface Step {
  id: string
  reversed: boolean
}

export const parseWalk = (walk: string): Step[] =>
  (walk.match(/[<>][^<>]+/g) ?? []).map(step => ({
    id: step.slice(1),
    reversed: step.startsWith('<'),
  }))

export interface Alignment {
  contig: string
  path: Step[]
  // the steps on a segment, in order
  stepsOf: (id: string) => readonly number[]
  // where each step starts on the path, and the path's end
  starts: Float64Array
  // each CIGAR op's start on the path and on the contig, how many bp lie before
  // it in insertions and deletions of STRUCTURAL_BP or more and how many match,
  // and whether it is a run of matches
  paths: Float64Array
  contigs: Float64Array
  indels: Float64Array
  matched: Float64Array
  matches: Uint8Array
}

export function parseAlignment(
  line: string,
  segments: ReadonlyMap<string, Segment>,
): Alignment {
  const f = line.split('\t')
  const cigar = f.find((tag, i) => i > 11 && tag.startsWith('cg:Z:'))
  if (f[4] !== '+' || cigar === undefined) {
    throw new Error(
      `${f[0]}: not a GAF line of minigraph -cxasm --vc, with a + strand and a cg tag`,
    )
  }
  const path = parseWalk(f[5]!)
  const starts = new Float64Array(path.length + 1)
  const steps = new Map<string, number[]>()
  path.forEach(({ id }, i) => {
    const segment = segments.get(id)
    if (!segment) {
      throw new Error(`${f[0]}: the graph has no segment ${id}`)
    }
    starts[i + 1] = starts[i]! + segment.length
    const held = steps.get(id)
    if (held) {
      held.push(i)
    } else {
      steps.set(id, [i])
    }
  })
  let ops = 0
  for (let i = 5; i < cigar.length; i++) {
    ops += cigar.charCodeAt(i) > 57 || cigar.charCodeAt(i) < 48 ? 1 : 0
  }
  const paths = new Float64Array(ops + 1)
  const contigs = new Float64Array(ops + 1)
  const indels = new Float64Array(ops + 1)
  const matched = new Float64Array(ops + 1)
  const matches = new Uint8Array(ops)
  let [op, n] = [0, 0]
  contigs[0] = Number(f[2])
  paths[0] = Number(f[7])
  for (let i = 5; i < cigar.length; i++) {
    const code = cigar.charCodeAt(i)
    if (code >= 48 && code <= 57) {
      n = n * 10 + code - 48
      continue
    }
    const kind = cigar[i]!
    const inserted = kind === 'I'
    const deleted = kind === 'D'
    if (!inserted && !deleted && kind !== '=' && kind !== 'X') {
      throw new Error(`${f[0]}: a CIGAR of =, X, I and D has ${kind}`)
    }
    matches[op] = kind === '=' ? 1 : 0
    paths[op + 1] = paths[op]! + (inserted ? 0 : n)
    contigs[op + 1] = contigs[op]! + (deleted ? 0 : n)
    indels[op + 1] =
      indels[op]! + ((inserted || deleted) && n >= STRUCTURAL_BP ? n : 0)
    matched[op + 1] = matched[op]! + (kind === '=' ? n : 0)
    op++
    n = 0
  }
  if (contigs[ops] !== Number(f[3]) || paths[ops] !== Number(f[8])) {
    throw new Error(`${f[0]}: its CIGAR does not span its alignment`)
  }
  return {
    contig: f[0]!,
    path,
    stepsOf: id => steps.get(id) ?? [],
    starts,
    paths,
    contigs,
    indels,
    matched,
    matches,
  }
}

// The last index whose value is at most `x`
function lastAtMost(values: Float64Array, x: number) {
  let [low, high] = [0, values.length - 1]
  while (low < high) {
    const mid = (low + high + 1) >> 1
    if (values[mid]! <= x) {
      low = mid
    } else {
      high = mid - 1
    }
  }
  return low
}

// The first index whose value is at least `x`
function firstAtLeast(values: Float64Array, x: number) {
  let [low, high] = [0, values.length - 1]
  while (low < high) {
    const mid = (low + high) >> 1
    if (values[mid]! >= x) {
      high = mid
    } else {
      low = mid + 1
    }
  }
  return low
}

// Where the contig is at a place on the path in the CIGAR op `op`: a deletion
// stays where it is, and the rest run along both
const contigIn = (a: Alignment, op: number, at: number) =>
  a.contigs[op + 1] === a.contigs[op]
    ? a.contigs[op]!
    : a.contigs[op]! + at - a.paths[op]!

// The same before what the contig has inserted there, and past it
function contigBefore(a: Alignment, at: number) {
  const next = firstAtLeast(a.paths, at)
  return contigIn(a, a.paths[next]! > at ? Math.max(next - 1, 0) : next, at)
}

const contigPast = (a: Alignment, at: number) =>
  contigIn(a, lastAtMost(a.paths, at), at)

// The bp of the path up to `at` that the contig matches
function matchedTo(a: Alignment, at: number) {
  const op = lastAtMost(a.paths, at)
  return a.matched[op]! + (a.matches[op] === 1 ? at - a.paths[op]! : 0)
}

// The share of FLANK_BP of path from `from` on, or back, that the contig
// matches, where the path or the alignment ends sooner with what lies past it
// unmatched
function flankMatched(a: Alignment, from: number, direction: 1 | -1) {
  const end = Math.min(
    Math.max(from + direction * FLANK_BP, a.paths[0]!),
    a.paths.at(-1)!,
  )
  return Math.abs(matchedTo(a, end) - matchedTo(a, from)) / FLANK_BP
}

interface Place {
  path: number
  contig: number
  ref: number
  op: number
}

// The nearest end of SOLID_BP matches in a row at or before `from` on the
// path, on a segment of the reference
function solidBefore(
  a: Alignment,
  from: number,
  segments: ReadonlyMap<string, Segment>,
): Place | undefined {
  let limit = from
  let op = Math.min(lastAtMost(a.paths, limit - 1), a.matches.length - 1)
  for (; op >= 0; op--) {
    const at = Math.min(limit, a.paths[op + 1]!)
    if (a.matches[op] === 1 && at - a.paths[op]! >= SOLID_BP) {
      const step = lastAtMost(a.starts, at - 1)
      const place = placeOf(a, step, at, op, segments)
      if (place) {
        return place
      }
      limit = a.starts[step]!
      op++
    }
  }
  return undefined
}

// The nearest start of such a run at or past `from`
function solidAfter(
  a: Alignment,
  from: number,
  segments: ReadonlyMap<string, Segment>,
): Place | undefined {
  let limit = from
  let op = lastAtMost(a.paths, limit)
  while (op > 0 && a.paths[op + 1] === undefined) {
    op--
  }
  for (; op < a.matches.length; op++) {
    const at = Math.max(limit, a.paths[op]!)
    if (a.matches[op] === 1 && a.paths[op + 1]! - at >= SOLID_BP) {
      const step = lastAtMost(a.starts, at)
      const place = placeOf(a, step, at, op, segments)
      if (place) {
        return place
      }
      limit = a.starts[step + 1]!
      op--
    }
  }
  return undefined
}

function placeOf(
  a: Alignment,
  step: number,
  at: number,
  op: number,
  segments: ReadonlyMap<string, Segment>,
): Place | undefined {
  const { id, reversed } = a.path[step]!
  const { length, start, rank } = segments.get(id)!
  const along = at - a.starts[step]!
  return rank === 0
    ? {
        path: at,
        contig: a.contigs[op]! + at - a.paths[op]!,
        ref: start + (reversed ? length - along : along),
        op,
      }
    : undefined
}

// The contig and the reference between the two places either side of a site
// that match base for base, the bp of insertion and deletion between them in
// pieces of STRUCTURAL_BP or more, how long the alignment's route is from the
// site's source to its sink and how much of the contig lies there, the share of
// its flanks that match, the worse one's, the contig out to their far ends, and
// where the site begins and ends on the path
export interface Stretch {
  contig: string
  start: number
  end: number
  refStart: number
  refEnd: number
  indelBp: number
  routeBp: number
  siteBp: number
  flankMatch: number
  flanks: readonly [number, number]
  leaves: number
  meets: number
}

export interface Site {
  chrom: string
  start: number
  end: number
  source: Step
  sink: Step
}

// The stretch of one alignment over a site, where the alignment goes on from
// the site's source to its sink, either way round. `at` is the source's step
// in its path. Its route between the two may be another than the call's: of
// two of 9 bp minigraph takes either
export function stretchOver(
  a: Alignment,
  at: number,
  { source, sink }: Pick<Site, 'source' | 'sink'>,
  segments: ReadonlyMap<string, Segment>,
): Stretch | undefined {
  const along = a.path[at]!.reversed === source.reversed
  const ends = a.stepsOf(sink.id).filter(k => (along ? k > at : k < at))
  const far = along ? ends[0] : ends.at(-1)
  if (
    far === undefined ||
    (a.path[far]!.reversed === sink.reversed) !== along
  ) {
    return undefined
  }
  const [low, high] = [Math.min(at, far), Math.max(at, far)]
  const [leaves, meets] = [a.starts[low + 1]!, a.starts[high]!]
  const before = solidBefore(a, leaves, segments)
  const after = solidAfter(a, meets, segments)
  return before && after
    ? {
        contig: a.contig,
        start: before.contig,
        end: after.contig,
        refStart: Math.min(before.ref, after.ref),
        refEnd: Math.max(before.ref, after.ref),
        indelBp: a.indels[after.op]! - a.indels[before.op]!,
        routeBp: meets - leaves,
        siteBp: contigPast(a, meets) - contigBefore(a, leaves),
        flankMatch: Math.min(
          flankMatched(a, leaves, -1),
          flankMatched(a, meets, 1),
        ),
        flanks: [
          Math.min(before.contig, contigBefore(a, leaves - FLANK_BP)),
          Math.max(after.contig, contigPast(a, meets + FLANK_BP)),
        ],
        leaves,
        meets,
      }
    : undefined
}

// What the assembly shows of a call: `=` the route's own length, a number the
// size change to state in its place, `.` nothing
export type Shown = '=' | '.' | number

// Whether `bp` is little beside a size change
const isLittle = (bp: number, size: number) =>
  bp < STRUCTURAL_BP || 10 * bp <= Math.abs(size)

const bearsOut = (own: number, stated: number) =>
  Math.abs(stated) < STRUCTURAL_BP ||
  (Math.sign(own) === Math.sign(stated) &&
    2 * Math.abs(own) >= Math.abs(stated))

// `delta` is the size change the call states, its route's. A site alone in its
// stretch has the contig's own size change, the contig's bases there less the
// reference's, where that is not the call's to within STRUCTURAL_BP. What the
// contig gains or loses beside the site, under STRUCTURAL_BP or a tenth of that
// size, may be the aligner's choice of place; more is a change of its own, and
// the site's own size is then not told apart from it. Where other sites lie in
// the stretch, what the contig has beyond the routes in one piece of
// STRUCTURAL_BP or more could lie at any of them, so a call stands only where
// that is under STRUCTURAL_BP or a tenth of its size, where the contig has its
// route's length at the site to within as much, and where the contig over the
// whole stretch gains or loses at least half of it. A stretch with a gap in the
// assembly or in the reference, or whose flanks are not the graph's, shows
// nothing
export function shownBy(
  stretch: Stretch | undefined,
  {
    delta,
    routeBp,
    alone,
    gap,
  }: { delta: number; routeBp: number; alone: boolean; gap: boolean },
): Shown {
  if (!stretch || gap || stretch.flankMatch < FLANK_MATCH) {
    return '.'
  }
  const own = stretch.end - stretch.start - (stretch.refEnd - stretch.refStart)
  if (!alone) {
    const beyond = stretch.indelBp + Math.abs(stretch.routeBp - routeBp)
    return isLittle(beyond, delta) &&
      isLittle(Math.abs(stretch.siteBp - routeBp), delta) &&
      bearsOut(own, delta)
      ? '='
      : '.'
  }
  const stands = Math.abs(own - delta) < STRUCTURAL_BP && bearsOut(own, delta)
  const atSite = stretch.siteBp - (routeBp - delta)
  if (!isLittle(Math.abs(own - atSite), stands ? delta : own)) {
    return '.'
  }
  return stands ? '=' : own
}

export type Gaps = ReadonlyMap<string, readonly (readonly [number, number])[]>

export const holdsGap = (
  gaps: Gaps,
  sequence: string,
  start: number,
  end: number,
) => (gaps.get(sequence) ?? []).some(([a, b]) => a < end && b > start)

// Whether a site other than the `n`th lies in the stretch, a point on either
// end of it included
export function sharesStretch(
  sites: readonly Pick<Site, 'chrom' | 'start' | 'end'>[],
  n: number,
  { refStart, refEnd }: Pick<Stretch, 'refStart' | 'refEnd'>,
) {
  const { chrom } = sites[n]!
  const within = (site?: Pick<Site, 'chrom' | 'start' | 'end'>) =>
    site?.chrom === chrom &&
    (site.start === site.end
      ? site.start >= refStart && site.start <= refEnd
      : site.end > refStart && site.start < refEnd)
  return within(sites[n - 1]) || within(sites[n + 1])
}

// A loss of this or more is held to what the contig has beside it, where that
// is this share of the loss
const BESIDE_LOSS_BP = 1000
const BESIDE_SHARE = 0.8

// What a contig has of its own beside a loss, and the outer ends of the two
export interface Beside {
  ownBp: number
  contig: readonly [number, number]
  ref: readonly [number, number]
}

// How much sequence of its own a contig has in the reference's next stretch as
// long as the loss on either side of a site, for losses that may be no more
// than the choice of which of two like copies is missing: its bases on segments
// the reference lacks, and its insertions of STRUCTURAL_BP or more. 129S1_SvImJ
// and 15 more strains skip 5.3 kb at chr13:97.98 Mb and have it right beside.
// Undefined where it has less than BESIDE_SHARE of the loss
export function besideLoss(
  a: Alignment,
  segments: ReadonlyMap<string, Segment>,
) {
  const isRef = (step: number) => segments.get(a.path[step]!.id)!.rank === 0
  // the reference the path runs along before each step
  const along = new Float64Array(a.path.length + 1)
  a.path.forEach(({ id }, i) => {
    along[i + 1] = along[i]! + (isRef(i) ? segments.get(id)!.length : 0)
  })
  const stepAt = (at: number) =>
    Math.min(lastAtMost(a.starts, at), a.path.length - 1)
  const refTo = (at: number) => {
    const step = stepAt(at)
    return along[step]! + (isRef(step) ? at - a.starts[step]! : 0)
  }
  // the contig's own bases before each op
  const own = new Float64Array(a.matches.length + 1)
  const ownIn = (op: number, to: number) =>
    a.paths[op + 1] === a.paths[op] || a.contigs[op + 1] === a.contigs[op]
      ? 0
      : to - a.paths[op]! - (refTo(to) - refTo(a.paths[op]!))
  for (let op = 0; op < a.matches.length; op++) {
    const inserted =
      a.paths[op + 1] === a.paths[op] ? a.contigs[op + 1]! - a.contigs[op]! : 0
    own[op + 1] =
      own[op]! +
      (inserted >= STRUCTURAL_BP ? inserted : ownIn(op, a.paths[op + 1]!))
  }
  // those up to a place, what is inserted there included or left out
  const ownPast = (at: number) => {
    const op = lastAtMost(a.paths, at)
    return own[op]! + (op < a.matches.length ? ownIn(op, at) : 0)
  }
  const ownBefore = (at: number) => {
    const op = firstAtLeast(a.paths, at)
    return a.paths[op] === at ? own[op]! : ownPast(at)
  }
  const [first, last] = [a.paths[0]!, a.paths.at(-1)!]
  // the place `bp` of reference on from `at`, or back: on the path, which ends
  // sooner where the alignment does, and on the reference
  const refOn = (at: number, bp: number) => {
    const step = Math.min(
      Math.max(firstAtLeast(along, refTo(at) + bp) - 1, 0),
      a.path.length - 1,
    )
    const path = Math.min(
      Math.max(a.starts[step]! + refTo(at) + bp - along[step]!, first),
      last,
    )
    const { id, reversed } = a.path[step]!
    const { start, length } = segments.get(id)!
    const into = path - a.starts[step]!
    return {
      path,
      ref: isRef(step) ? start + (reversed ? length - into : into) : undefined,
    }
  }
  return (
    { leaves, meets }: Pick<Stretch, 'leaves' | 'meets'>,
    lossBp: number,
  ): Beside | undefined => {
    if (lossBp < BESIDE_LOSS_BP) {
      return undefined
    }
    const [from, to] = [refOn(leaves, -lossBp), refOn(meets, lossBp)]
    const ownBp =
      ownBefore(leaves) -
      ownPast(from.path) +
      ownBefore(to.path) -
      ownPast(meets)
    return ownBp >= BESIDE_SHARE * lossBp &&
      from.ref !== undefined &&
      to.ref !== undefined
      ? {
          ownBp,
          contig: [contigPast(a, from.path), contigBefore(a, to.path)],
          ref: [Math.min(from.ref, to.ref), Math.max(from.ref, to.ref)],
        }
      : undefined
  }
}
