// Whether a haplotype's contig bears out a change of the reference, by lining the two up end to
// end. lineUp.py asks it.
//
// A line on stdin has, by tabs: the reference and the contig between the same two places, the
// start and end on that reference of the stretch the change replaces, what the change puts there,
// which ends are free (`<`, `>`, both or none), where the contig stops and the reference goes on,
// and how far the contig is at least and at most ahead of the reference anywhere between the two
// places. The answer is a line of three numbers.
//
// 1. How much better the contig lines up with the reference as it is than with the change made to
//    it. Lined up means that as few bases of the two as can be are left without a partner. A change
//    the contig has brings the two closer by all the bases it touches, which is 0 here. One it does
//    not have takes them as far apart, which is 1. In a repeat it does not matter which of its units
//    a loss names: a contig one unit short bears out the loss of any, and a contig with a unit less
//    here and one more there bears out none.
// 2. How much of the stretch has a partner when the two are lined up, the least where several ways
//    are as good.
// 3. How much better the contig lines up with the stretch turned round in its place than with the
//    change made, on the same scale: 1 where it is an inversion.
//
// Bases have a partner where the two share WORD bases or more in a row, LONG_WORD over a long reach,
// and more where a repeat has over MANY such runs. Where less than ENOUGH of the stretch is on the
// contig at all, the first two are 0 with nothing lined up.
import { readSync, writeSync } from 'node:fs'

const WORD = 15
const LONG_WORD = 25
const LONG = 200_000
const MANY = 4000
const ENOUGH = 0.4

const code = new Int8Array(256).fill(-1)
for (const [i, base] of [...'ACGT'].entries()) {
  code[base.charCodeAt(0)] = i
}
const partner = new Uint8Array(256).fill('N'.charCodeAt(0))
for (const [a, b] of ['AT', 'CG', 'GC', 'TA']) {
  partner[a.charCodeAt(0)] = b.charCodeAt(0)
}

// calls each(place, word) for every WORD bases in a row
function words(bases, each) {
  let word = 0
  let known = 0
  for (let i = 0; i < bases.length; i++) {
    const c = code[bases[i]]
    word = ((word << 2) | (c & 3)) & 0x3f_ff_ff_ff
    known = c < 0 ? 0 : known + 1
    if (known >= WORD) {
      each(i - WORD + 1, word)
    }
  }
}

class Contig {
  constructor(bases) {
    this.bases = bases
    let size = 1024
    while (size < bases.length) {
      size *= 2
    }
    this.mask = size - 1
    this.head = new Int32Array(size).fill(-1)
    this.next = new Int32Array(bases.length)
    this.word = new Int32Array(bases.length)
    words(bases, (j, word) => {
      const slot = this.slot(word)
      this.word[j] = word
      this.next[j] = this.head[slot]
      this.head[slot] = j
    })
  }

  slot(word) {
    return (Math.imul(word, 0x9e_37_79_b1) >>> 7) & this.mask
  }

  // how many of these bases lie in words that it has anywhere
  holds(bases) {
    let held = 0
    let upto = 0
    words(bases, (i, word) => {
      for (let j = this.head[this.slot(word)]; j >= 0; j = this.next[j]) {
        if (this.word[j] === word) {
          held += i + WORD - Math.max(i, upto)
          upto = i + WORD
          break
        }
      }
    })
    return held
  }

  // every run of WORD bases or more that it shares with the reference, in the reference's order, as
  // [start on the reference, start on the contig, length, how many there are]
  runs(reference, low, high) {
    const { bases, head, next, word: at } = this
    const until = new Int32Array(high - low + 1).fill(-1)
    let I = new Int32Array(4096)
    let J = new Int32Array(4096)
    let N = new Int32Array(4096)
    let count = 0
    words(reference, (i, word) => {
      for (let j = head[this.slot(word)]; j >= 0; j = next[j]) {
        const shift = j - i
        if (
          at[j] === word &&
          shift >= low &&
          shift <= high &&
          until[shift - low] < i
        ) {
          let n = WORD
          while (
            i + n < reference.length &&
            j + n < bases.length &&
            reference[i + n] === bases[j + n]
          ) {
            n++
          }
          until[shift - low] = i + n - WORD
          if (count === I.length) {
            ;[I, J, N] = [I, J, N].map(old => {
              const more = new Int32Array(2 * count)
              more.set(old)
              return more
            })
          }
          I[count] = i
          J[count] = j
          N[count] = n
          count++
        }
      }
    })
    return [I, J, N, count]
  }

  // the fewest bases left without a partner, and how much of [start, end) then has one
  lineUp(reference, start, end, { freeLeft, freeRight, low, high }) {
    const { bases } = this
    const [I, J, N, all] = this.runs(
      reference,
      Math.max(low, -reference.length),
      Math.min(high, bases.length),
    )
    // how long a run has to be is settled by the reference as it is, and holds for what follows
    while (
      !this.least ||
      (this.least < 200 &&
        !this.settled &&
        N.subarray(0, all).filter(n => n >= this.least).length > MANY)
    ) {
      this.least = this.least
        ? 2 * this.least
        : reference.length > LONG
          ? LONG_WORD
          : WORD
    }
    this.settled = true
    let count = 0
    for (let r = 0; r < all; r++) {
      if (N[r] >= this.least) {
        I[count] = I[r]
        J[count] = J[r]
        N[count] = N[r]
        count++
      }
    }
    const inside = (a, b) => Math.max(0, Math.min(b, end) - Math.max(a, start))
    const cost = new Int32Array(count)
    const taken = new Int32Array(count)
    // how far on the reference any run up to this one goes
    const reach = new Int32Array(count)
    let best = bases.length + (freeLeft || freeRight ? 0 : reference.length)
    let has = 0
    for (let r = 0; r < count; r++) {
      const i = I[r]
      const j = J[r]
      const n = N[r]
      let now = j + (freeLeft ? 0 : i)
      let mine = inside(i, i + n)
      // from one that ends further back than the best so far costs, none can be better
      for (let q = r - 1; q >= 0 && i - reach[q] <= now; q--) {
        if (I[q] < i && J[q] < j) {
          const gap = i - I[q] - N[q]
          const own = j - J[q] - N[q]
          const over = -Math.min(gap, own)
          if (over <= 0) {
            const c = cost[q] + gap + own
            if (c <= now) {
              const t = taken[q] + inside(i, i + n)
              if (c < now || t < mine) {
                now = c
                mine = t
              }
            }
          } else if (over < n) {
            // the two overlap: one gives way to the other where that leaves the stretch out
            const c = cost[q] + Math.abs(gap - own)
            if (c <= now) {
              const to = I[q] + N[q]
              const leave = Math.min(Math.max(start, to - over), to)
              const t =
                taken[q] - inside(leave, to) + inside(leave + gap + over, i + n)
              if (c < now || t < mine) {
                now = c
                mine = t
              }
            }
          }
        }
      }
      cost[r] = now
      taken[r] = mine
      reach[r] = Math.max(i + n, r ? reach[r - 1] : 0)
      const whole =
        now + bases.length - j - n + (freeRight ? 0 : reference.length - i - n)
      if (whole < best || (whole === best && mine < has)) {
        best = whole
        has = mine
      }
    }
    return [best, has]
  }
}

function weigh(reference, own, start, end, put, how) {
  const contig = new Contig(own)
  const stretch = reference.subarray(start, end)
  const lost = end - start
  const touched = lost + put.length
  const made = Buffer.concat([
    reference.subarray(0, start),
    put,
    reference.subarray(end),
  ])
  // no more of the stretch can have a partner than is on the contig at all
  if ((contig.holds(stretch) + put.length) / touched < ENOUGH) {
    return [0, 0, turnedRound()]
  }
  const [asItIs, has] = contig.lineUp(reference, start, end, how)
  const [changed] = contig.lineUp(made, 0, 0, how)
  const better = (changed + touched - asItIs) / (2 * touched)
  return [better, lost ? has / lost : 0, better < ENOUGH ? turnedRound() : 0]

  function turnedRound() {
    const round = stretch.toReversed()
    for (let i = 0; i < round.length; i++) {
      round[i] = partner[round[i]]
    }
    if (contig.holds(round) < ENOUGH * lost || !lost) {
      return 0
    }
    const whole = Buffer.concat([
      reference.subarray(0, start),
      round,
      reference.subarray(end),
    ])
    const [back] = contig.lineUp(whole, 0, 0, how)
    const [without] = contig.lineUp(made, 0, 0, how)
    return (without - back + lost) / (2 * lost)
  }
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
    while (cuts.length < 8) {
      cuts.push(line.indexOf(9, cuts.at(-1) + 1))
    }
    const field = i =>
      line.subarray(cuts[i] + 1, i < 7 ? cuts[i + 1] : line.length)
    const free = field(5).toString()
    const how = {
      freeLeft: free.includes('<'),
      freeRight: free.includes('>'),
      low: Number(field(6)),
      high: Number(field(7)),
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
