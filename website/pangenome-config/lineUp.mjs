// Whether a haplotype's contig bears out a change of the reference, by lining the two up end to
// end. lineUp.py asks it.
//
// A line on stdin has, by tabs: the reference and the contig between the same two places, the
// start and end on that reference of the stretch the change replaces, what the change puts there,
// which ends are free (`<`, `>`, both or none), where the contig stops and the reference goes on,
// and how far the contig may be ahead of the reference, as `from:to,from:to`. The answer is a line of
// three numbers.
//
// 1. How much better the contig lines up with the reference as it is than with the change made to
//    it. The better of two ways to line up leaves fewer bases of the two without a partner. A change
//    the contig has brings the two closer by all the bases it touches, which is 0 here. One it does
//    not have takes them as far apart, which is 1. In a repeat it does not matter which of its units
//    a loss names: a contig one unit short bears out the loss of any, and a contig with a unit less
//    here and one more there bears out none.
// 2. How much of the stretch has a partner when the two are lined up, the least where several ways
//    are as good.
// 3. How much better the contig lines up with the stretch turned round in its place than with the
//    change made, on the same scale: 1 where it is an inversion.
//
// Bases have a partner in a segment: a row of bases on both with no gap in it, that starts from WORD
// bases that are the same and goes on both ways as long as three in four are. Two bases in it that
// differ count as two without one.
import { readSync, writeSync } from 'node:fs'

const WORD = 11
const LONG_WORD = 15
const LONG = 100_000
// two bases that are the same gain a segment 2 and two that differ cost it UNLIKE. It ends where it
// has lost DROP, and counts from WORTH on, or from a fiftieth of the change up to WORTH_AT_MOST
const UNLIKE = 6
const DROP = 50
const WORTH = 30
const WORTH_AT_MOST = 300
// In a repeat of short units there is a segment at every unit's shift. The ones that matter go on into
// what lies beside the repeat, so where a question has over MANY segments, only the best ABREAST over
// each PLACE are kept. A word that is there over OFTEN times is looked up at every eighth place, and over
// a long reach, where only long segments count, one that is there over LONG_OFTEN times at every 16th
const PLACE = 64
const MANY = 10_000
const ABREAST = 150
const OFTEN = 2000
const LONG_OFTEN = 100
const ENOUGH = 0.4

const code = new Int8Array(256).fill(-1)
for (const [i, base] of [...'ACGT'].entries()) {
  code[base.charCodeAt(0)] = i
}
const partner = new Uint8Array(256).fill('N'.charCodeAt(0))
for (const [a, b] of ['AT', 'CG', 'GC', 'TA']) {
  partner[a.charCodeAt(0)] = b.charCodeAt(0)
}

// calls each(place, word) for every `size` bases in a row
function words(bases, size, each) {
  const mask = 4 ** size - 1
  let word = 0
  let known = 0
  for (let i = 0; i < bases.length; i++) {
    const c = code[bases[i]]
    word = ((word << 2) | (c & 3)) & mask
    known = c < 0 ? 0 : known + 1
    if (known >= size) {
      each(i - size + 1, word)
    }
  }
}

// the first of the sorted places that does not lie before this one
function firstFrom(places, at, low = 0, high = places.length) {
  while (low < high) {
    const middle = (low + high) >> 1
    if (places[middle] < at) {
      low = middle + 1
    } else {
      high = middle
    }
  }
  return low
}

const placeOf = at => Math.floor(at / PLACE)

// what a segment has cost, less how far it has come on the two
const leftFrom = one => one.cost - one.i - one.j - 2 * one.n

// segments by where they end on the contig, to find the one that leaves the least from there on
class Ended {
  constructor(ends) {
    this.ends = [...new Set(ends)].toSorted((a, b) => a - b)
    this.tree = Array.from({ length: this.ends.length + 1 })
  }

  static better(a, b) {
    return (
      !b ||
      leftFrom(a) < leftFrom(b) ||
      (leftFrom(a) === leftFrom(b) && a.has < b.has)
    )
  }

  add(one) {
    for (
      let k = firstFrom(this.ends, one.j + one.n) + 1;
      k < this.tree.length;
      k += k & -k
    ) {
      if (Ended.better(one, this.tree[k])) {
        this.tree[k] = one
      }
    }
  }

  // of those that end at a place of the contig or before it
  best(at) {
    let found
    for (let k = firstFrom(this.ends, at + 1); k > 0; k -= k & -k) {
      if (this.tree[k] && Ended.better(this.tree[k], found)) {
        found = this.tree[k]
      }
    }
    return found
  }
}

class Contig {
  constructor(bases, long, touched) {
    this.bases = bases
    this.worth = Math.max(WORTH, Math.min(WORTH_AT_MOST, touched / 50))
    this.size = long ? LONG_WORD : WORD
    this.often = long ? LONG_OFTEN : OFTEN
    this.step = long ? 16 : 8
    let slots = 1024
    while (slots < bases.length) {
      slots *= 2
    }
    this.mask = slots - 1
    // where each word starts, all of one slot together and in order: those of slot s are at
    // places[first[s]] up to places[first[s + 1]]
    this.first = new Int32Array(slots + 1)
    this.places = new Int32Array(bases.length)
    this.word = new Int32Array(bases.length)
    words(bases, this.size, (j, word) => {
      this.word[j] = word
      this.first[this.slot(word) + 1]++
    })
    for (let s = 0; s < slots; s++) {
      this.first[s + 1] += this.first[s]
    }
    const next = this.first.slice()
    words(bases, this.size, (j, word) => {
      this.places[next[this.slot(word)]++] = j
    })
  }

  slot(word) {
    return (Math.imul(word, 0x9e_37_79_b1) >>> 7) & this.mask
  }

  // the segments that it shares with the reference, by where they start there
  segments(reference, bands) {
    const { bases, size, first, places, word: at } = this
    const low = bands[0][0]
    const high = bands.at(-1)[1]
    // how far on the reference the segments of each shift go, past its end where there are to be none
    const until = new Int32Array(high - low + 1).fill(reference.length)
    for (const [from, to] of bands) {
      until.fill(0, from - low, to - low + 1)
    }
    const out = []
    words(reference, size, (i, word) => {
      const slot = this.slot(word)
      const last = first[slot + 1]
      if (i % this.step && last - first[slot] > this.often) {
        return
      }
      for (
        let k = firstFrom(places, i + low, first[slot], last);
        k < last && places[k] <= i + high;
        k++
      ) {
        const j = places[k]
        const shift = j - i
        if (
          at[j] !== word ||
          shift < low ||
          shift > high ||
          until[shift - low] > i
        ) {
          continue
        }
        let end = i + size
        for (
          let x = end, now = 0, best = 0;
          x < reference.length && x + shift < bases.length && now > best - DROP;
        ) {
          now += reference[x] === bases[x + shift] ? 2 : -UNLIKE
          x++
          if (now > best) {
            best = now
            end = x
          }
        }
        let start = i
        const floor = Math.max(until[shift - low], -shift, 0)
        for (
          let x = i - 1, now = 0, best = 0;
          x >= floor && now > best - DROP;
          x--
        ) {
          now += reference[x] === bases[x + shift] ? 2 : -UNLIKE
          if (now > best) {
            best = now
            start = x
          }
        }
        until[shift - low] = end
        // where in it the two differ
        const unlike = []
        for (let x = start; x < end; x++) {
          if (reference[x] !== bases[x + shift]) {
            unlike.push(x - start)
          }
        }
        const worth = 2 * (end - start) - (2 + UNLIKE) * unlike.length
        if (worth >= this.worth) {
          out.push({
            i: start,
            j: start + shift,
            n: end - start,
            shift,
            unlike,
            worth,
            cost: 0,
            has: 0,
          })
        }
      }
    })
    // the reference as it is comes first, and settles it for what is made of it
    this.many ??= out.length > MANY
    if (!this.many) {
      return out.toSorted((a, b) => a.i - b.i || a.j - b.j)
    }
    const room = [
      new Int32Array(reference.length / PLACE + 2),
      new Int32Array(bases.length / PLACE + 2),
    ]
    return out
      .toSorted((a, b) => b.worth - a.worth || a.i - b.i || a.j - b.j)
      .filter(({ i, j, n }) => {
        const free = [i, j].every((from, k) => {
          for (
            let place = placeOf(from);
            place <= placeOf(from + n - 1);
            place++
          ) {
            if (room[k][place] >= ABREAST) {
              return false
            }
          }
          return true
        })
        for (const [k, from] of free ? [i, j].entries() : []) {
          for (
            let place = placeOf(from);
            place <= placeOf(from + n - 1);
            place++
          ) {
            room[k][place]++
          }
        }
        return free
      })
      .toSorted((a, b) => a.i - b.i || a.j - b.j)
  }

  // the least cost of the bases left without a partner, and how much of [start, end) then has one
  lineUp(reference, start, end, { freeLeft, freeRight, bands }) {
    const { bases } = this
    const found = this.segments(reference, bands)
    const inside = (a, b) => Math.max(0, Math.min(b, end) - Math.max(a, start))
    let best = bases.length + (freeLeft || freeRight ? 0 : reference.length)
    let has = 0
    // those that end before a place on both, by where they end on the contig: the best to go on from
    const ended = found.toSorted((a, b) => a.i + a.n - b.i - b.n)
    const before = new Ended(found.map(one => one.j + one.n))
    let past = 0
    // those that lie over each place of the reference, and of the contig
    const near = []
    const costs = []
    const over = [reference, bases].map(of =>
      Array.from({ length: placeOf(of.length) + 1 }, () => []),
    )
    for (const one of found) {
      const { i, j, n, unlike } = one
      const own = 2 * unlike.length
      one.cost = j + (freeLeft ? 0 : i) + own
      one.has = inside(i, i + n)
      const take = (cost, taken) => {
        if (cost < one.cost || (cost === one.cost && taken < one.has)) {
          one.cost = cost
          one.has = taken
        }
      }
      const goOn = other => {
        const gapHere = i - other.i - other.n
        const gapThere = j - other.j - other.n
        const lap = -Math.min(gapHere, gapThere)
        if (
          other.i >= i ||
          other.j >= j ||
          lap <= 0 ||
          lap >= n ||
          lap >= other.n
        ) {
          return
        }
        // the two overlap, and one gives way to the other after `t` bases of this one: where that
        // leaves out the most bases that differ, and the most of the stretch if it is all the same
        const cost = other.cost + own + Math.abs(gapHere - gapThere)
        const from = other.n - lap
        let k = firstFrom(other.unlike, from)
        const ahead = firstFrom(unlike, lap)
        if (cost - 2 * (other.unlike.length - k + ahead) > one.cost) {
          return
        }
        let most = -1
        let least = 0
        const tryAt = (t, gone) => {
          const mine =
            inside(i + t, i + n) - inside(other.i + from + t, other.i + other.n)
          if (gone > most || (gone === most && mine < least)) {
            most = gone
            least = mine
          }
        }
        tryAt(0, other.unlike.length - k)
        for (let p = 0; p < ahead; p++) {
          const t = unlike[p] + 1
          while (k < other.unlike.length && other.unlike[k] < from + t) {
            k++
          }
          tryAt(t, other.unlike.length - k + p + 1)
        }
        // where the stretch starts, or ends, on the way
        for (const t of [start - other.i - from, end - i]) {
          if (t > 0 && t <= lap) {
            tryAt(
              t,
              other.unlike.length -
                firstFrom(other.unlike, from + t) +
                firstFrom(unlike, t),
            )
          }
        }
        take(cost - 2 * most, other.has + least)
      }
      for (
        ;
        past < ended.length && ended[past].i + ended[past].n <= i;
        past++
      ) {
        before.add(ended[past])
      }
      const last = before.best(j)
      if (last) {
        take(
          last.cost + i - last.i - last.n + j - last.j - last.n + own,
          last.has + inside(i, i + n),
        )
      }
      // what each that lies over the start of this one costs if it gives way right there. Later on it
      // can cost less only by the bases that differ in this one, so the others need no look
      let limit = one.cost
      let count = 0
      for (let k = 0; k < 2; k++) {
        const there = over[k][placeOf(k ? j : i)]
        for (let q = 0; q < there.length; q++) {
          const other = there[q]
          const apart = Math.abs(other.shift - one.shift)
          if (
            other.cost + apart - 2 * other.unlike.length > limit ||
            other.i >= i ||
            other.j >= j
          ) {
            continue
          }
          const lap = Math.max(other.i + other.n - i, other.j + other.n - j)
          if (lap <= 0 || lap >= n || lap >= other.n) {
            continue
          }
          const least =
            other.cost +
            apart -
            2 * (other.unlike.length - firstFrom(other.unlike, other.n - lap))
          if (least <= limit) {
            near[count] = other
            costs[count] = least
            count++
            limit = Math.min(limit, least + own)
          }
        }
      }
      for (let k = 0; k < count; k++) {
        if (costs[k] <= Math.min(limit, one.cost)) {
          goOn(near[k])
        }
      }
      for (let k = 0; k < 2; k++) {
        const at = k ? j : i
        for (let place = placeOf(at); place <= placeOf(at + n - 1); place++) {
          over[k][place].push(one)
        }
      }
      const whole =
        one.cost +
        bases.length -
        j -
        n +
        (freeRight ? 0 : reference.length - i - n)
      if (whole < best || (whole === best && one.has < has)) {
        best = whole
        has = one.has
      }
    }
    return [best, has]
  }
}

function weigh(reference, own, start, end, put, how) {
  const lost = end - start
  const touched = lost + put.length
  const contig = new Contig(
    own,
    Math.max(reference.length, own.length) > LONG,
    touched,
  )
  const change = stretch =>
    Buffer.concat([
      reference.subarray(0, start),
      stretch,
      reference.subarray(end),
    ])
  const [asItIs, has] = contig.lineUp(reference, start, end, how)
  const [changed] = contig.lineUp(change(put), 0, 0, how)
  const better = (changed + touched - asItIs) / (2 * touched)
  let turned = 0
  if (better < ENOUGH && lost) {
    const round = reference.subarray(start, end).toReversed()
    for (let i = 0; i < round.length; i++) {
      round[i] = partner[round[i]]
    }
    const [back] = contig.lineUp(change(round), 0, 0, how)
    turned = (changed - back + lost) / (2 * lost)
  }
  return [better, lost ? has / lost : 0, turned]
}

const chunk = Buffer.allocUnsafe(1 << 20)
let held = []
for (;;) {
  const n = readSync(0, chunk, 0, chunk.length, null)
  if (n === 0) {
    break
  }
  let from = 0
  for (
    let at = chunk.indexOf(10);
    at >= 0 && at < n;
    at = chunk.indexOf(10, from)
  ) {
    const line = Buffer.concat([...held, chunk.subarray(from, at)])
    held = []
    from = at + 1
    const cuts = [-1]
    while (cuts.length < 7) {
      cuts.push(line.indexOf(9, cuts.at(-1) + 1))
    }
    const field = i =>
      line.subarray(cuts[i] + 1, i < 6 ? cuts[i + 1] : line.length)
    const free = field(5).toString()
    const how = {
      freeLeft: free.includes('<'),
      freeRight: free.includes('>'),
      bands: field(6)
        .toString()
        .split(',')
        .map(band => band.split(':').map(Number)),
    }
    const answer = weigh(
      field(0),
      field(1),
      Number(field(2)),
      Number(field(3)),
      field(4),
      how,
    )
    writeSync(1, answer.map(x => x.toFixed(4)).join('\t') + '\n')
  }
  held.push(Buffer.from(chunk.subarray(from, n)))
}
