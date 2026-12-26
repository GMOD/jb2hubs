import assert from 'node:assert'
import { test } from 'node:test'

import {
  besideLoss,
  holdsGap,
  parseAlignment,
  parseWalk,
  sharesStretch,
  shownBy,
  stretchOver,
} from './pangenomeOwnLengths.ts'

import type { Segment, Site } from './pangenomeOwnLengths.ts'

// The reference as r1 r2 r3 r4 r5, r1 and r5 of 3,000 bp, r2 of 6,000, r3 of
// 1,000 and r4 of 200, with a1 and a2 in the place of r2, and b and c in that
// of r4
const lengths = {
  r1: 3000,
  r2: 6000,
  r3: 1000,
  r4: 200,
  r5: 3000,
}
const segments = new Map<string, Segment>([
  ['a1', { length: 9, start: 0, rank: 1 }],
  ['a2', { length: 9, start: 0, rank: 2 }],
  ['b', { length: 300, start: 0, rank: 1 }],
  ['c', { length: 5900, start: 0, rank: 1 }],
])
let at = 0
for (const [id, length] of Object.entries(lengths)) {
  segments.set(id, { length, start: at, rank: 0 })
  at += length
}

const step = (text: string) => parseWalk(text)[0]!
const site = (
  source: string,
  sink: string,
  start: number,
  end: number,
): Site => ({ chrom: 'R', start, end, source: step(source), sink: step(sink) })
const SITES = [
  site('>r1', '>r3', 3000, 9000),
  site('>r3', '>r5', 10_000, 10_200),
]
const [BIG] = SITES

const alignmentOf = (path: string, cigar: string, from = 0) => {
  const bp = (kinds: string) =>
    [...cigar.matchAll(/(\d+)([=XID])/g)]
      .filter(([, , kind]) => kinds.includes(kind!))
      .reduce((sum, [, n]) => sum + Number(n), 0)
  const length = parseWalk(path).reduce(
    (sum, { id }) => sum + segments.get(id)!.length,
    0,
  )
  return parseAlignment(
    [
      'S#1#c',
      1_000_000,
      from,
      from + bp('=XI'),
      '+',
      path,
      length,
      0,
      bp('=XD'),
      0,
      0,
      60,
      'tp:A:P',
      `cg:Z:${cigar}`,
    ].join('\t'),
    segments,
  )
}

// What an assembly on `path`, aligned as `cigar` says, shows of its call at
// the site from r1 to r3, by the route `walk`
function shownAt(
  path: string,
  cigar: string,
  walk: string,
  gaps: { assembly?: [number, number]; reference?: [number, number] } = {},
) {
  const a = alignmentOf(path, cigar)
  const source = a.path.findIndex(s => s.id === 'r1')
  const stretch = stretchOver(a, source, BIG!, segments)
  const routeBp = parseWalk(walk).reduce(
    (sum, { id }) => sum + segments.get(id)!.length,
    0,
  )
  const over = (gap?: [number, number]) =>
    new Map(gap ? [['x', [gap]]] : undefined)
  return (
    stretch &&
    shownBy(stretch, {
      delta: routeBp - (BIG!.end - BIG!.start),
      routeBp,
      alone: !sharesStretch(SITES, 0, stretch),
      gap:
        holdsGap(over(gaps.assembly), 'x', ...stretch.flanks) ||
        holdsGap(over(gaps.reference), 'x', stretch.refStart, stretch.refEnd),
    })
  )
}

test('a call stands where the assembly matches its route', () => {
  assert.equal(shownAt('>r1>r2>r3>r4>r5', '13200=', '>r2'), '=')
  assert.equal(shownAt('>r1>r3>r4>r5', '7200=', '*'), '=')
  // small indels beside the site change it by less than 50 bp
  assert.equal(shownAt('>r1>r3>r4>r5', '2900=10D90=1X60=5I4139=', '*'), '=')
})

// tomato chr1:12,244,784: a route 117 kb short, where the contig has 125 kb
// the graph lacks
test('a call takes the size of the contig where the graph lacks what the contig has', () => {
  assert.equal(shownAt('>r1>r3>r4>r5', '3000=6500I4200=', '*'), 500)
  assert.equal(shownAt('>r1>r3>r4>r5', '3000=5990I4200=', '*'), -10)
  assert.equal(shownAt('>r1>r3>r4>r5', '3000=2000I4200=', '*'), -4000)
  // and where it lacks what its route has: the reference's own allele over
  // 2,198 bp the contig has not, as FVB_NJ at chr8:4,124,638
  assert.equal(shownAt('>r1>r2>r3>r4>r5', '5000=2198D6002=', '>r2'), -2198)
})

// Changes 80 bp before the site, with no 50 matching bases between, as those
// that gave AKR_J a loss of 49 kb at chrX:121,830,619, a site of 2 bp
test('what the contig gains or loses beside the site is no change of the site', () => {
  assert.equal(shownAt('>r1>r3>r4>r5', '2920=6000I40=1X39=4200=', '*'), '.')
  assert.equal(shownAt('>r1>r3>r4>r5', '2900=6000I100=4200=', '*'), '=')
  assert.equal(
    shownAt('>r1>r2>r3>r4>r5', '2520=400D40=1X39=10200=', '>r2'),
    '.',
  )
  // a tenth of the size may be the aligner's choice of place
  assert.equal(shownAt('>r1>r3>r4>r5', '2720=200D40=1X39=4200=', '*'), -6200)
})

// BALB_cJ's 492 bp of 93% between a gap and 10 kb of chr5 it has not
test('a call stands only where the contig runs on along the graph for 2 kb each side', () => {
  const ragged = Array.from({ length: 20 }, () => '10=10X').join('')
  assert.equal(shownAt('>r1>r3>r4>r5', `2400=400X200=4200=`, '*'), '=')
  assert.equal(shownAt('>r1>r3>r4>r5', `2350=450X200=4200=`, '*'), '.')
  assert.equal(shownAt('>r1>r3>r4>r5', `3000=900=${ragged}2900=`, '*'), '=')
  assert.equal(
    shownAt('>r1>r3>r4>r5', `3000=800=${ragged}${ragged}100X2500=`, '*'),
    '.',
  )
  // other sequence up to 1,800 bp before the site, and up to 1,500
  assert.equal(shownAt('>r1>r3>r4>r5', '1000X200X1800=4200=', '*'), '=')
  assert.equal(shownAt('>r1>r3>r4>r5', '1500X1500=4200=', '*'), '.')
  // and a gap in its flank, though the bases before it match again
  const gap: [number, number] = [2000, 2300]
  assert.equal(shownAt('>r1>r3>r4>r5', '2000=300I1000=4200=', '*'), '=')
  assert.equal(
    shownAt('>r1>r3>r4>r5', '2000=300I1000=4200=', '*', { assembly: gap }),
    '.',
  )
})

test('a call over a run of N, in the assembly or in the reference, is none', () => {
  const across = '3000=700I4200='
  assert.equal(shownAt('>r1>r3>r4>r5', across, '*'), -5300)
  assert.equal(
    shownAt('>r1>r3>r4>r5', across, '*', { assembly: [3200, 3400] }),
    '.',
  )
  assert.equal(
    shownAt('>r1>r3>r4>r5', across, '*', { assembly: [5700, 5800] }),
    -5300,
  )
  assert.equal(
    shownAt('>r1>r3>r4>r5', '7200=', '*', { reference: [5000, 5100] }),
    '.',
  )
  // the reference's own allele over the assembly's N, which read "same length"
  assert.equal(
    shownAt('>r1>r2>r3>r4>r5', '5000=500X7700=', '>r2', {
      assembly: [5000, 5500],
    }),
    '.',
  )
})

// r3 holds no 50 matching bases here, so both sites lie in one stretch
const POOR = Array.from({ length: 25 }, () => '39=1X').join('')

test('a call beside another site stands where the contig leaves no doubt, and is none where it does', () => {
  const beside = (inserted: string, route = 'b', length = 300) =>
    shownAt(`>r1>r3>${route}>r5`, `3000=${inserted}${POOR}${length}=3000=`, '*')
  assert.equal(beside(''), '=')
  // what the contig has beyond the routes could lie at either site: 500 bp is
  // under a tenth of this one's 6,000, and 700 is not
  assert.equal(beside('500I'), '=')
  assert.equal(beside('700I'), '.')
  // over both sites the contig is as long as the reference to within 300 bp
  assert.equal(beside('', 'c', 5900), '.')
  // 40 bp here and there is what two species differ by, unless it adds up at
  // the site
  const scattered = Array.from({ length: 25 }, () => '32=40I8=').join('')
  const between = (inserted: string) =>
    shownAt('>r1>r3>b>r5', `3000=${inserted}${scattered}300=3000=`, '*')
  assert.equal(between(''), '=')
  assert.equal(between('40I'), '=')
  assert.equal(
    shownAt(
      '>r1>r2>r3>b>r5',
      `3000=${Array.from({ length: 30 }, () => '160=40D').join('')}${POOR}300=3000=`,
      '>r2',
    ),
    '.',
  )
})

test('an alignment that takes another route of the same length still shows the site', () => {
  assert.equal(shownAt('>r1>a2>r3>r4>r5', '7209=', '>a1'), '=')
})

test('a contig that runs against the reference reads as it does along it', () => {
  const back = (cigar: string) => {
    const a = alignmentOf('<r5<r4<r3<r1', cigar, 5000)
    return stretchOver(a, 3, BIG!, segments)
  }
  assert.deepEqual(back('4200=6500I3000='), {
    contig: 'S#1#c',
    start: 9200,
    end: 15_700,
    refStart: 3000,
    refEnd: 9000,
    indelBp: 6500,
    routeBp: 0,
    siteBp: 6500,
    flankMatch: 1,
    flanks: [7200, 17_700],
    leaves: 4200,
    meets: 4200,
  })
})

test('an alignment that does not reach across the site shows nothing of it', () => {
  assert.equal(shownAt('>r1>r2', '9000=', '>r2'), undefined)
  // it never matches 50 bases in a row past the site
  assert.equal(shownAt('>r1>r3', `3000=${POOR}`, '*'), undefined)
  assert.equal(
    shownBy(undefined, { delta: 0, routeBp: 0, alone: true, gap: false }),
    '.',
  )
})

// The contig lacks r2's 6,000 bp, and has as much of its own in r1 or past r3,
// inserted or on a segment the reference lacks
test('a loss with as much of the contig beside it is told, with its outer ends', () => {
  const beside = (path: string, cigar: string, lossBp = 6000) => {
    const a = alignmentOf(path, cigar, 100)
    const source = a.path.findIndex(s => s.id === 'r1')
    const stretch = stretchOver(a, source, BIG!, segments)
    return stretch && besideLoss(a, segments)(stretch, lossBp)
  }
  // it is read out to 6,000 bp of reference past the site, or to where the
  // alignment ends
  assert.deepEqual(beside('>r1>r3>r4>r5', '3000=500=5000I3700='), {
    ownBp: 5000,
    contig: [100, 12_300],
    ref: [0, 13_200],
  })
  assert.deepEqual(beside('>r1>r3>c>r5', '3000=1000=5900=3000='), {
    ownBp: 5900,
    contig: [100, 13_000],
    ref: [0, 13_200],
  })
  // 4,700 bp is under four fifths of it, and pieces under 50 bp don't count
  assert.equal(beside('>r1>r3>r4>r5', '3000=500=4700I3700='), undefined)
  const pieces = Array.from({ length: 200 }, () => '10=40I').join('')
  assert.equal(beside('>r1>r3>r4>r5', `3000=500=${pieces}1700=`), undefined)
  // what lies at the site is its own, and past a loss' length is not beside it
  assert.equal(beside('>r1>r3>r4>r5', '3000=5000I4200='), undefined)
  assert.equal(beside('>r1>r3>r4>r5', '3000=1500=5000I2700=', 1400), undefined)
  assert.equal(beside('>r1>r3>r4>r5', '3000=900=5000I3300=', 999), undefined)
  assert.equal(beside('>r1>r3>r4>r5', '3000=900=5000I3300=', 1000)?.ownBp, 5000)
  // against the reference it reads the same
  const back = alignmentOf('<r5<r4<r3<r1', '3700=5000I500=3000=', 100)
  const over = stretchOver(back, 3, BIG!, segments)
  assert.deepEqual(over && besideLoss(back, segments)(over, 6000), {
    ownBp: 5000,
    contig: [100, 12_300],
    ref: [0, 13_200],
  })
})

test('a GAF with no base-level CIGAR, or of another graph, is refused', () => {
  const line = (path: string, tag: string) =>
    ['S#1#c', 10, 0, 10, '+', path, 10, 0, 10, 10, 10, 60, 'tp:A:P', tag].join(
      '\t',
    )
  assert.throws(() => parseAlignment(line('>r1', 'cm:i:1'), segments), /cg tag/)
  assert.throws(
    () => parseAlignment(line('>r1', 'cg:Z:10M'), segments),
    /has M/,
  )
  assert.throws(
    () => parseAlignment(line('>zz', 'cg:Z:10='), segments),
    /no segment zz/,
  )
  assert.throws(() => parseAlignment(line('>r1', 'cg:Z:9='), segments), /span/)
})
