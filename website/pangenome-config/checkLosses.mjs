/**
 * Holds every genotype of a loss in a variant table to the walk file its page reads, with the
 * reader the page uses (@gmod/gfa-tabix). It shares no code with the builder.
 *
 * A haplotype may carry a loss of LEAST bp or more (1,000) only where
 *
 * - REF holds no gap of the reference's own, 10 N or more in a row (`reference gap`)
 * - the bases its walks step on make up 5% of the stretch or less, whichever of its contigs they
 *   are on. A walk that spans the stretch and jumps over it steps on none of it (`has it`). In a
 *   repeat the walk can have the loss a little to one side: it holds as well where the reference
 *   with the one taken out is the reference with the other taken out, base for base
 * - one contig has the reference on both sides of the stretch, the same way round, and nothing
 *   missing between: no gap in the assembly and no contig that the graph lacks (`not joined`)
 * - no gain of the haplotype beside the loss holds the lost bases turned round (`turned round`)
 * - no gain of the haplotype within the length of the loss holds them as far from the outer side
 *   of the two as the reference has them: a copy that the graph set down beside its place
 *   (`in line`)
 * - it has no other loss that overlaps this one (`lost twice`)
 *
 * Usage: node checkLosses.mjs table.vcf.gz x.walks.gz prefix segments [--least 1000] [--jobs 8]
 *          [--out f.tsv]
 *   segments  the prefix of segments.py's store of the graph's segments
 *
 * Prints a count for each fault, and a line for the first of each; --out lists every one. Exits 1
 * if a genotype fails, or if the table has no loss to hold.
 */
import { spawn } from 'node:child_process'
import { closeSync, createWriteStream, openSync, readSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import { WalkFile } from '@gmod/gfa-tabix'

const say = text => process.stdout.write(`${text}\n`)

const LOST = 0.95
const TURNED = 0.5
const IN_LINE = 0.5
const WORD = 21
const GAIN = 50
// losses this near each other are read from the walk file at once
const WINDOW = 200_000

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    least: { type: 'string', default: '1000' },
    jobs: { type: 'string', default: '8' },
    out: { type: 'string' },
    sequence: { type: 'string' },
  },
})
const [table, walks, prefix, segments] = positionals
if (!segments) {
  console.error(
    'usage: checkLosses.mjs table.vcf.gz x.walks.gz prefix segments [--least bp] [--jobs n] [--out file]',
  )
  process.exit(2)
}
const least = Number(values.least)

async function* linesOf(command, args) {
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'inherit'] })
  const closed = new Promise((resolve, reject) => {
    child.on('error', reject)
    child.on('close', code => {
      if (code) {
        reject(new Error(`${command} ${args.join(' ')} exited ${code}`))
      } else {
        resolve()
      }
    })
  })
  yield* createInterface({ input: child.stdout, crlfDelay: Infinity })
  await closed
}

const COMPLEMENT = { A: 'T', C: 'G', G: 'C', T: 'A' }
const turnRound = bases =>
  Array.from(bases, b => COMPLEMENT[b] ?? 'N')
    .toReversed()
    .join('')

// Where each word of a sequence is in it
function placesOf(bases) {
  const places = new Map()
  for (let i = 0; i + WORD <= bases.length; i++) {
    const word = bases.slice(i, i + WORD)
    const at = places.get(word)
    if (at) {
      at.push(i)
    } else {
      places.set(word, [i])
    }
  }
  return places
}

// The share of `lost` in words that `fits` says the gain has where it should
function share(lost, fits) {
  let bases = 0
  let upto = 0
  for (let i = 0; i + WORD <= lost.length; i++) {
    if (fits(lost.slice(i, i + WORD), i)) {
      bases += i + WORD - Math.max(i, upto)
      upto = i + WORD
    }
  }
  return bases / lost.length
}

// REF and ALT less the bases they share at either end
function change(pos, ref, alt) {
  const n = Math.min(ref.length, alt.length)
  let head = 0
  while (head < n && ref[head] === alt[head]) {
    head++
  }
  let tail = 0
  while (tail < n - head && ref.at(-1 - tail) === alt.at(-1 - tail)) {
    tail++
  }
  return {
    start: pos - 1 + head,
    end: pos - 1 + ref.length - tail,
    lost: ref.slice(head, ref.length - tail),
    gained: alt.slice(head, alt.length - tail),
  }
}

// The bases of the graph's segments, by id, from segments.py's three files
function openSegments(at) {
  const files = ['bases', 'start', 'size'].map(kind =>
    openSync(`${at}.${kind}`),
  )
  const read = (file, offset, length) => {
    const bytes = Buffer.alloc(length)
    if (readSync(file, bytes, 0, length, offset) !== length) {
      throw new Error(`${at} ends before a segment the walk file names`)
    }
    return bytes
  }
  return {
    basesOf(id) {
      const start = Number(read(files[1], 8 * id, 8).readBigUInt64LE())
      return read(files[0], start, read(files[2], 4 * id, 4).readUInt32LE())
        .toString('latin1')
        .toUpperCase()
    },
    close: () => files.forEach(closeSync),
  }
}

// A haplotype's bases on a stretch, each once, over all its contigs
function stepped(on, start, end) {
  let n = 0
  let at = start
  for (const [a, b] of on) {
    const from = Math.max(a, at)
    const to = Math.min(b, end)
    if (to > from) {
      n += to - from
      at = to
    }
  }
  return n
}

/**
 * What each haplotype does over a window: the stretches of the reference its walks step on, in
 * order, and the stretches of the reference that one contig runs along or past, one way round
 * with nothing missing, from its first base there to its last. `skips` are the stretches it passes
 * over on the way, each with the bp of its own in their place
 */
function readRuns(runs) {
  const of = new Map()
  const at = name => {
    const haplotype = name.split('#').slice(0, 2).join('#')
    if (!of.has(haplotype)) {
      of.set(haplotype, { on: [], joined: [], skips: [] })
    }
    return of.get(haplotype)
  }
  const BEYOND = 0
  const { walks: w, stretches: s, departing: d } = runs
  for (let p = 0; p < w.names.length; p++) {
    const { on, joined, skips } = at(w.names[p])
    let run
    const first = w.offsets[p]
    const last = w.offsets[p + 1] - 1
    for (let k = first; k <= last; k++) {
      const start = s.starts[k]
      const end = start + s.bp[k]
      const against = s.against[k]
      on.push([start, end])
      if (
        run &&
        run.against === against &&
        (against ? end <= run.lo : start >= run.hi)
      ) {
        const own = s.offBefore[k]
        skips.push(against ? [end, run.lo, own] : [run.hi, start, own])
        run.lo = Math.min(run.lo, start)
        run.hi = Math.max(run.hi, end)
      } else {
        run = { against, lo: start, hi: end }
        joined.push(run)
      }
      // a walk that goes on past the window, the same way round, or came from before it
      if (
        k === first &&
        w.before.kinds[p] === BEYOND &&
        !w.before.missingBp[p] &&
        w.before.reversed[p] === against
      ) {
        run.lo = Math.min(run.lo, w.before.pos[p])
        run.hi = Math.max(run.hi, w.before.pos[p])
      }
      if (
        k === last &&
        w.after.kinds[p] === BEYOND &&
        !w.after.missingBp[p] &&
        w.after.reversed[p] === against
      ) {
        run.lo = Math.min(run.lo, w.after.pos[p])
        run.hi = Math.max(run.hi, w.after.pos[p])
      }
    }
  }
  for (let i = 0; i < d.names.length; i++) {
    const [from, to] = [d.leavePos[i], d.rejoinPos[i]]
    const against = d.leaveReversed[i]
    if (
      !d.missingBp[i] &&
      against === d.rejoinReversed[i] &&
      (against ? to <= from : to >= from)
    ) {
      // both ends stand on a base outside the window
      at(d.names[i]).joined.push({
        against,
        lo: Math.min(from, to) - 1,
        hi: Math.max(from, to) + 1,
      })
    }
  }
  for (const { on } of of.values()) {
    on.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  }
  return of
}

async function checkSequence(sequence, report) {
  const count = { held: 0 }
  const fail = (fault, loss, haplotype, more) => {
    count[fault] = (count[fault] ?? 0) + 1
    report(fault, sequence, loss, haplotype, more)
  }
  const samples = []
  for await (const line of linesOf('tabix', ['-H', table])) {
    if (line.startsWith('#CHROM')) {
      samples.push(...line.split('\t').slice(9))
    }
  }
  const losses = []
  const gains = new Map()
  for await (const line of linesOf('tabix', [table, sequence])) {
    const f = line.split('\t')
    const [, pos, , ref, alt, , , info] = f
    if (f[0] !== sequence || info.split(';').includes('SVTYPE=INV')) {
      continue
    }
    const size = alt.length - ref.length
    if (size > -least && size < GAIN) {
      continue
    }
    const record = {
      ...change(Number(pos), ref.toUpperCase(), alt.toUpperCase()),
      size,
      who: [],
    }
    for (let i = 9; i < f.length; i++) {
      const alleles = f[i].split(':')[0].split(/[|/]/)
      for (const [copy, allele] of alleles.entries()) {
        if (allele !== '0' && allele !== '.') {
          const key = `${samples[i - 9]}#${copy}`
          record.who.push(key)
          if (size > 0) {
            if (!gains.has(key)) {
              gains.set(key, [])
            }
            gains.get(key).push(record)
          }
        }
      }
    }
    if (size < 0) {
      losses.push(record)
    }
  }
  if (losses.length === 0) {
    return count
  }
  const file = new WalkFile({ walksPath: walks })
  const bases = openSegments(segments)
  const refName = prefix + sequence
  // a genotype's copies are haplotypes 1 and 2 of the walks, or their 0, the only one
  const { haplotypes } = await file.getHeader()
  const known = new Set(haplotypes)
  const nameOf = key => {
    const at = key.lastIndexOf('#')
    const [sample, copy] = [key.slice(0, at), Number(key.slice(at + 1))]
    const name = `${sample}#${copy + 1}`
    return known.has(name) || copy > 0 ? name : `${sample}#0`
  }

  // what a gain of the haplotype holds of a loss, each pair of records once
  const pairs = new Map()
  const pairOf = (loss, gain) => {
    let of = pairs.get(loss)
    if (!of) {
      of = new Map()
      pairs.set(loss, of)
    }
    if (!of.has(gain)) {
      gain.places ??= placesOf(gain.gained)
      const near = Math.max(100, (loss.end - loss.start) / 50)
      const after = gain.start >= loss.end
      const apart = Math.max(gain.start - loss.end, loss.start - gain.end, 0)
      const longer = gain.gained.length - (loss.end - loss.start)
      // from the outer side of the loss the copy lies the way between the two further on, or as
      // far from the outer side of the gain, less what it is longer
      const shift = after ? -apart : apart
      const most = gain.gained.length / (loss.end - loss.start)
      const found = share(loss.lost, (word, i) =>
        gain.places
          .get(word)
          ?.some(
            p =>
              Math.abs(p - i - shift) <= near ||
              Math.abs(p - i - shift - longer) <= near,
          ),
      )
      let turned = 0
      if (apart <= -loss.size / 8) {
        gain.turned ??= placesOf(turnRound(gain.gained))
        const same = share(loss.lost, word => gain.places.has(word))
        turned =
          same < 0.5 ? share(loss.lost, word => gain.turned.has(word)) : 0
      }
      of.set(gain, {
        inLine: Math.min(found, most),
        turned: Math.min(turned, most),
      })
    }
    return of.get(gain)
  }

  const referenceBases = async (start, end) => {
    if (end <= start) {
      return ''
    }
    const nodes = await file.getReferenceNodes(refName, start, end)
    nodes.sort((a, b) => a.start - b.start)
    const text = nodes.map(node =>
      node.reversed
        ? turnRound(bases.basesOf(node.id))
        : bases.basesOf(node.id),
    )
    return text.join('').slice(start - nodes[0].start, end - nodes[0].start)
  }
  // What a haplotype's walk has in place of a stretch it passes over, along the reference
  const ownBases = async (haplotype, start, end) => {
    const cut = await file.getCutForRange(
      refName,
      Math.max(0, start - 1),
      end + 1,
      {
        haplotypes: [haplotype],
        links: 'none',
        stepBudget: Infinity,
        byteBudget: Infinity,
        departureByteBudget: Infinity,
      },
    )
    const { nodes, walks: w } = cut.tables()
    for (let p = 0; p < w.names.length; p++) {
      let from
      for (let k = w.offsets[p]; k < w.offsets[p + 1]; k++) {
        const node = w.steps[k]
        if (w.names[p].startsWith(`${haplotype}#`) && nodes.ranks[node] === 0) {
          const lo = nodes.starts[node]
          const hi = lo + nodes.lengths[node]
          if (
            from !== undefined &&
            (from.hi === start ? lo === end : from.lo === end && hi === start)
          ) {
            const own = Array.from(w.steps.subarray(from.k + 1, k), (n, i) => {
              const text = bases.basesOf(Number(nodes.names[n]))
              return w.reversed[from.k + 1 + i] ? turnRound(text) : text
            }).join('')
            return from.hi === start ? own : turnRound(own)
          }
          from = { k, lo, hi }
        }
      }
    }
    throw new Error(
      `no walk of ${haplotype} passes over ${refName}:${start}-${end}`,
    )
  }
  // Whether the walk has a loss of the same length that leaves the same sequence
  const readsTheSame = async (loss, haplotype, { on, skips }) => {
    for (const [a, b, own] of skips) {
      if (
        b - a - own === -loss.size &&
        stepped(on, a, b) <= (1 - LOST) * (b - a) &&
        a < loss.end - 2 * loss.size &&
        b > loss.start + 2 * loss.size
      ) {
        const left = Math.min(a, loss.start)
        const right = Math.max(b, loss.end)
        const [before, after, start, end, there] = await Promise.all([
          referenceBases(left, loss.start),
          referenceBases(loss.end, right),
          referenceBases(left, a),
          referenceBases(b, right),
          own ? ownBases(haplotype, a, b) : '',
        ])
        if (before + loss.gained + after === start + there + end) {
          return true
        }
      }
    }
    return false
  }

  losses.sort((a, b) => a.start - b.start)
  // where each haplotype's losses so far reach to
  const reach = new Map()
  for (let i = 0; i < losses.length;) {
    const window = [losses[i++]]
    let end = window[0].end
    while (i < losses.length && losses[i].start < window[0].start + WINDOW) {
      end = Math.max(end, losses[i].end)
      window.push(losses[i++])
    }
    const start = window[0].start
    const names = [...new Set(window.flatMap(loss => loss.who.map(nameOf)))]
    // as far each side as the longest loss, where a walk can have one that reads the same
    const side = Math.max(1000, ...window.map(loss => loss.end - loss.start))
    const runs = await file.getRunsForRange(
      refName,
      Math.max(0, start - side),
      end + side,
      {
        haplotypes: names,
        byteBudget: Infinity,
        departureByteBudget: Infinity,
      },
    )
    const of = readRuns(runs)
    for (const loss of window) {
      const gap = /N{10}/.test(loss.lost)
      for (const key of loss.who) {
        count.held++
        const haplotype = nameOf(key)
        const does = of.get(haplotype) ?? { on: [], joined: [], skips: [] }
        const { on, joined } = does
        const before = reach.get(key) ?? 0
        reach.set(key, Math.max(before, loss.end))
        const has = stepped(on, loss.start, loss.end) / (loss.end - loss.start)
        if (gap) {
          fail('reference gap', loss, haplotype)
        } else if (loss.start < before) {
          fail('lost twice', loss, haplotype)
        } else if (
          !joined.some(run => run.lo < loss.start && run.hi > loss.end)
        ) {
          fail('not joined', loss, haplotype)
        } else if (
          has > 1 - LOST &&
          !(await readsTheSame(loss, haplotype, does))
        ) {
          fail('has it', loss, haplotype, has)
        } else {
          for (const gain of gains.get(key) ?? []) {
            const size = loss.end - loss.start
            if (
              gain.start - loss.end <= size &&
              loss.start - gain.end <= size &&
              gain.size >= IN_LINE * TURNED * size
            ) {
              const { inLine, turned } = pairOf(loss, gain)
              if (turned >= TURNED) {
                fail('turned round', loss, haplotype, turned)
                break
              } else if (inLine >= IN_LINE) {
                fail('in line', loss, haplotype, inLine)
                break
              }
            }
          }
        }
      }
      pairs.delete(loss)
    }
  }
  bases.close()
  return count
}

if (values.sequence) {
  const { sequence } = values
  const count = await checkSequence(
    sequence,
    (fault, seq, loss, haplotype, more) => {
      say(
        [
          'fault',
          fault,
          seq,
          loss.start,
          loss.end,
          loss.size,
          haplotype,
          more === undefined ? '.' : more.toFixed(3),
        ].join('\t'),
      )
    },
  )
  say(['count', JSON.stringify(count)].join('\t'))
} else {
  const sequences = []
  for await (const line of linesOf('tabix', ['-l', table])) {
    sequences.push(line)
  }
  const total = {}
  const first = new Map()
  const out = values.out && createWriteStream(values.out)
  const work = async () => {
    for (;;) {
      const sequence = sequences.shift()
      if (sequence === undefined) {
        return
      }
      let told = false
      const args = [
        fileURLToPath(import.meta.url),
        table,
        walks,
        prefix,
        segments,
        '--least',
        values.least,
        '--sequence',
        sequence,
      ]
      for await (const line of linesOf(process.execPath, [
        '--max-old-space-size=8000',
        ...args,
      ])) {
        const [kind, ...f] = line.split('\t')
        if (kind === 'count') {
          told = true
          for (const [k, n] of Object.entries(JSON.parse(f[0]))) {
            total[k] = (total[k] ?? 0) + n
          }
        } else {
          out?.write(`${f.join('\t')}\n`)
          if (!first.has(f[0])) {
            first.set(f[0], f)
          }
        }
      }
      if (!told) {
        throw new Error(`${sequence} was not checked`)
      }
    }
  }
  await Promise.all(Array.from({ length: Number(values.jobs) }, work))
  out?.end()
  const { held = 0, ...faults } = total
  const failed = Object.values(faults).reduce((a, b) => a + b, 0)
  say(
    `${held} genotypes of a loss of ${least} bp or more held to the walks, ${failed} fail`,
  )
  for (const [fault, n] of Object.entries(faults)) {
    const [, sequence, start, end, size, haplotype, more] = first.get(fault)
    say(
      `  ${fault}: ${n}, as ${haplotype} at ${sequence}:${Number(start) + 1}-${end} (${size} bp${more === '.' ? '' : `, ${more}`})`,
    )
  }
  if (held === 0) {
    say('the table has no such loss, so nothing was checked')
  }
  process.exitCode = failed > 0 || held === 0 ? 1 : 0
}
