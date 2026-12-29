import assert from 'node:assert'
import { test } from 'node:test'

import { differencesOf, differsAt, namedCounts } from './pangenomeDiffers.ts'
import { differsOfWalks } from './pangenomeWalkForms.ts'
import { MAX_READ_BP, isUnread, isWide } from './pangenomeWindow.ts'

import type { Difference, NamedPlace } from './pangenomeDiffers.ts'
import type { StripRequest } from './pangenomeWalkFormsClient.ts'
import type { Departure, HaplotypeDepartures } from '@gmod/gfa-tabix'

const WINDOW = { start: 1000, end: 11_000 }

const change = (
  refStart: number,
  refEnd: number,
  altLength: number,
  more: Partial<Departure> = {},
): Departure => ({
  refStart,
  refEnd,
  altLength,
  invertedBp: 0,
  repeatedBp: 0,
  ...more,
})

const walk = (
  haplotype: string,
  departures: Departure[] = [],
  covered: [number, number][] = [[0, 12_000]],
): HaplotypeDepartures => ({ haplotype, covered, departures })

const strip = (
  haplotypes: HaplotypeDepartures[],
  request?: Partial<StripRequest>,
) =>
  differsOfWalks(haplotypes, WINDOW, { misread: [], named: [], ...request })
    .strip

// What the strip has at a base
const at = (
  { at: stretches }: Pick<ReturnType<typeof strip>, 'at'>,
  base: number,
) => stretches.find(s => s.start <= base && base < s.end)?.counts ?? {}

const run = (parts: Departure[], invertedBp = 0) => ({
  parts,
  refStart: parts[0]!.refStart,
  refEnd: parts.at(-1)!.refEnd,
  delta: parts.reduce((n, d) => n + d.altLength - (d.refEnd - d.refStart), 0),
  invertedBp,
})

test('each haplotype counts once at a base, and every one that differs is counted', () => {
  const s = strip([
    walk('A#1', [change(2000, 2001, 1)]),
    walk('A#2', [change(2000, 2001, 1)]),
    walk('B#1', [change(1990, 2300, 0)]),
    walk('B#2'),
  ])
  assert.equal(s.haplotypes, 4)
  assert.deepEqual(at(s, 2000), { small: 2, skips: 1 })
  assert.deepEqual(at(s, 1999), { skips: 1 })
  assert.deepEqual(at(s, 2300), {})
  // two of one haplotype's own over a base, once, as the later kind
  const own: Difference[] = [
    { start: 5, end: 9, kind: 'adds' },
    { start: 0, end: 9, kind: 'small' },
  ]
  assert.deepEqual(differsAt([own], { start: 0, end: 10 }), [
    { start: 0, end: 5, counts: { small: 1 } },
    { start: 5, end: 9, counts: { adds: 1 } },
  ])
})

// LPA's repeats: 26 kb of them give way to 100 kb of the same
test('a stretch replaced by another skips where 50 bases fewer are left, adds where 50 more, and is unknown between, over the whole of it', () => {
  const kinds = (refLength: number, altLength: number) =>
    differencesOf(run([change(3000, 3000 + refLength, altLength)]))
  const all = (kind: string, end: number) => [{ start: 3000, end, kind }]
  assert.deepEqual(kinds(2600, 10_000), all('adds', 5600))
  assert.deepEqual(kinds(2300, 610), all('skips', 5300))
  assert.deepEqual(kinds(33, 620), all('adds', 3033))
  // as many of its own may be the same ones: chr2:88,807,587
  assert.deepEqual(kinds(2672, 2672), all('unknown', 5672))
  assert.deepEqual(kinds(2605, 2654), all('unknown', 5605))
  assert.deepEqual(kinds(2605, 2655), all('adds', 5605))
  assert.deepEqual(kinds(2605, 2555), all('skips', 5605))
  assert.deepEqual(kinds(50, 50), all('unknown', 3050))
  // a repeat of LPA's, 20 bp shorter
  assert.deepEqual(kinds(55, 35), all('small', 3055))
  // a pure skip is over what it skips, and added sequence at the base after it
  assert.deepEqual(kinds(500, 0), all('skips', 3500))
  assert.deepEqual(kinds(0, 500), all('adds', 3001))
})

test('a change is of 50 bp or more by the bases that its pieces leave fewer or more of in all', () => {
  const kinds = (parts: Departure[]) =>
    differencesOf(run(parts)).map(d => d.kind)
  assert.deepEqual(kinds([change(3000, 3049, 0)]), ['small'])
  assert.deepEqual(kinds([change(3000, 3050, 0)]), ['skips'])
  assert.deepEqual(kinds([change(3000, 3000, 49)]), ['small'])
  assert.deepEqual(kinds([change(3000, 3000, 50)]), ['adds'])
  // BRCA1's repeat at 43,100,538: 14 bp more, in pieces of 44 bp for 58
  assert.deepEqual(
    kinds([change(3000, 3022, 0), change(3040, 3062, 58 - 22)]),
    ['small', 'small'],
  )
  // 60 bp for 65, all in small pieces
  assert.deepEqual(
    kinds([
      change(3000, 3030, 0),
      change(3040, 3070, 0),
      change(3080, 3080, 30),
      change(3090, 3090, 35),
    ]),
    ['small', 'small', 'small', 'small'],
  )
  // a copy skipped and as long a one 20 bp on
  assert.deepEqual(kinds([change(3000, 5000, 0), change(5020, 5020, 2002)]), [
    'unknown',
    'unknown',
  ])
  // a repeat's 60 bp that the graph splits in three, 20 bp from each other
  const split = [3000, 3020, 3040].map(p => change(p, p, 20))
  assert.deepEqual(kinds(split), ['adds', 'adds', 'adds'])
  const s = strip([walk('A#1', split)])
  assert.deepEqual(at(s, 3020), { adds: 1 })
  assert.deepEqual(at(s, 3010), {})
  // 60 bp away it is another
  assert.deepEqual(
    at(
      strip([walk('A#1', [change(3000, 3000, 30), change(3060, 3060, 30)])]),
      3000,
    ),
    { small: 1 },
  )
})

test('a stretch walked the other way is an inversion, not skipped or added', () => {
  assert.deepEqual(
    at(
      strip([walk('A#1', [change(4000, 6000, 2000, { invertedBp: 2000 })])]),
      5000,
    ),
    { inversion: 1 },
  )
  // turned round and 500 bp shorter
  assert.deepEqual(
    differencesOf(run([change(4000, 6000, 1500)], 1500)).map(d => d.kind),
    ['skips'],
  )
})

test('what is not known of a haplotype is unknown, not a difference', () => {
  const gap = change(3000, 5000, 100, { gap: true, loaded: false })
  const unread = change(7000, 8000, 5, { loaded: false })
  const s = strip([
    walk('GAP#1', [gap]),
    walk('UNREAD#1', [unread]),
    walk('SHORT#1', [], [[0, 9000]]),
    walk('WHOLE#1'),
  ])
  assert.deepEqual(at(s, 4000), { unknown: 1 })
  assert.deepEqual(at(s, 7500), { unknown: 1 })
  assert.deepEqual(at(s, 10_000), { unknown: 1 })
  assert.deepEqual(at(s, 6000), {})
})

test('the strip is of the haplotypes the page compares: none misread there, no second reference, none without sequence here', () => {
  const skips = [change(2000, 3000, 0)]
  const all = [
    walk('A#1', skips),
    walk('MISREAD#1', skips),
    walk('CHM13#0', skips),
    walk('Y#1', [], []),
    walk('B#1'),
  ]
  const misread = [{ start: 0, end: 5000, haplotypes: ['MISREAD#1'] }]
  const s = strip(all, { misread })
  assert.equal(s.haplotypes, 2)
  assert.deepEqual(at(s, 2500), { skips: 1 })
  // misread at another locus, it is read here
  const far = [{ start: 20_000, end: 30_000, haplotypes: ['MISREAD#1'] }]
  assert.equal(strip(all, { misread: far }).haplotypes, 3)
})

test('a page without rows has a graph only where a haplotype read whole makes a change it draws', () => {
  const branches = (departures: Departure[], notWhole: string[] = []) =>
    differsOfWalks(
      [walk('A#1', departures), walk('B#1')],
      WINDOW,
      undefined,
      notWhole,
    ).branches
  assert.equal(branches([]), false)
  assert.equal(branches([change(3000, 3999, 0)]), false)
  assert.equal(branches([change(3000, 4000, 0)]), true)
  assert.equal(branches([change(3000, 3000, 1000)]), true)
  assert.equal(branches([change(3000, 4500, 1500, { invertedBp: 1500 })]), true)
  // the drawing leaves out a haplotype not read whole
  assert.equal(branches([change(3000, 4000, 0)], ['A#1']), false)
  for (const more of [{ gap: true as const }, {}]) {
    assert.equal(
      branches([change(3000, 4000, 9, { loaded: false, ...more })]),
      false,
    )
  }
})

const allele = (more: Partial<NamedPlace> = {}): NamedPlace => ({
  id: 'e4',
  start: 5000,
  end: 5001,
  altLength: 1,
  ...more,
})

test('a name counts the haplotypes with its change at its own bases, and no other change beside or over it', () => {
  const named = [allele()]
  const count = (haplotypes: HaplotypeDepartures[], places = named) =>
    strip(haplotypes, { named: places }).named
  const has = walk('HAS#1', [change(5000, 5001, 1)])
  assert.deepEqual(
    count([
      has,
      walk('ALSO#1', [change(5000, 5001, 1)]),
      walk('BESIDE#1', [change(5001, 5002, 1)]),
      walk('OVER#1', [change(4900, 5100, 0)]),
      walk('LONGER#1', [change(5000, 5001, 2)]),
      walk('WIDER#1', [change(5000, 5003, 1)]),
      walk('EARLIER#1', [change(4999, 5001, 1)]),
      walk('GAP#1', [change(5000, 5001, 1, { gap: true, loaded: false })]),
      walk('NONE#1'),
    ]),
    [{ id: 'e4', start: 5000, end: 5001, haplotypes: 2 }],
  )
  // a deletion, whose allele has no bases
  const d32 = allele({ id: 'd32', end: 5032, altLength: 0 })
  assert.equal(
    count([walk('A#1', [change(5000, 5032, 0)]), has], [d32])[0]?.haplotypes,
    1,
  )
  // one whose own reads say that it doesn't have it
  assert.equal(
    count(
      [has, walk('ALSO#1', has.departures)],
      [allele({ notIn: ['HAS#1'] })],
    )[0]?.haplotypes,
    1,
  )
})

// Nobody in HPRC's panel has CFTR F508del
test('a place where nobody differs, or outside the window, has no name', () => {
  const haplotypes = [
    walk('A#1', [change(900, 901, 1), change(5000, 5001, 1)]),
    walk('B#1'),
  ]
  const ids = (named: NamedPlace[]) =>
    strip(haplotypes, { named }).named.map(n => n.id)
  assert.deepEqual(
    ids([
      allele(),
      allele({ id: 'nobody', start: 6000, end: 6001 }),
      allele({ id: 'outside', start: 900, end: 901 }),
    ]),
    ['e4'],
  )
})

test('a repeat says the fewest and most whole copies on the haplotypes read there', () => {
  const place: NamedPlace = {
    id: 'cag',
    start: 5000,
    end: 5057,
    repeat: { unitBp: 3, copies: 19 },
  }
  const [cag] = namedCounts(
    [
      walk('A#1', [change(5000, 5030, 0)]),
      walk('B#1', [change(5000, 5000, 27)]),
      // in two pieces, 7 copies fewer
      walk('C#1', [change(5000, 5015, 0), change(5052, 5058, 0)]),
      walk('SAME#1'),
      // no whole number of copies, and none known
      walk('ODD#1', [change(5000, 5000, 40)]),
      walk('GAP#1', [change(5010, 5022, 90, { gap: true, loaded: false })]),
      walk('SHORT#1', [change(5000, 5006, 0)], [[0, 5010]]),
    ],
    [place],
    WINDOW,
  )
  assert.deepEqual(cag?.copies, [9, 28])
  assert.equal(cag?.haplotypes, 3)
  assert.deepEqual(namedCounts([walk('SAME#1')], [place], WINDOW), [])
})

test('the page reads a window up to 500 kb, which JBrowse still draws from the coarse tier past 150', () => {
  const window = (bp: number) => ({ start: 1000, end: 1000 + bp })
  assert.equal(MAX_READ_BP, 500_000)
  assert.ok(!isUnread(window(500_000)))
  assert.ok(isUnread(window(500_001)))
  assert.ok(isWide(window(150_001)))
})
