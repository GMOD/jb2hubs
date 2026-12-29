import assert from 'node:assert'
import { test } from 'node:test'

import {
  STRIP_PX,
  barHint,
  barsOf,
  countedText,
  kindsSeen,
  namedBars,
  nameText,
} from './pangenomeDiffersLayout.ts'
import { legendItems } from './pangenomeMapLooks.ts'

import type { DiffersStrip, NamedCount } from './pangenomeDiffers.ts'

// 10 bases a pixel
const region = { chrom: 'chr1', start: 0, end: 8000 }
const PX = 800

const strip = (
  at: DiffersStrip['at'],
  named: NamedCount[] = [],
  haplotypes = 200,
): DiffersStrip => ({ haplotypes, at, named })

const spot = (
  start: number,
  end: number,
  counts: DiffersStrip['at'][number]['counts'],
) => ({ start, end, counts })

test('a bar is as tall as the share of haplotypes that differ, all of them at the top', () => {
  const { small } = barsOf(
    strip([
      spot(100, 101, { small: 200 }),
      spot(300, 301, { small: 50 }),
      spot(500, 600, { small: 1 }),
    ]),
    region,
    PX,
  )
  assert.deepEqual(small, [
    { x: 10, width: 1, from: 0, to: STRIP_PX },
    { x: 30, width: 1, from: 0, to: STRIP_PX / 4 },
    { x: 50, width: 10, from: 0, to: 0.5 },
  ])
})

test('a pixel shows the base of it at which most differ, not the sum of its bases', () => {
  const { small, skips } = barsOf(
    strip([
      spot(100, 101, { small: 20 }),
      spot(104, 105, { small: 120 }),
      spot(107, 108, { skips: 60, small: 10 }),
    ]),
    region,
    PX,
  )
  assert.deepEqual(skips, [{ x: 9, width: 3, from: 0, to: 30 }])
  // of changes of 50 bp or more too
  assert.equal(
    barsOf(
      strip([spot(100, 101, { adds: 60 }), spot(104, 105, { adds: 20 })]),
      region,
      PX,
    ).adds[0]?.to,
    30,
  )
  assert.deepEqual(small, [{ x: 10, width: 1, from: 30, to: 60 }])
})

test('changes of 50 bp or more stand on each other, each at its own share', () => {
  const { small, skips, adds, inversion } = barsOf(
    strip([
      spot(1000, 2000, { inversion: 20, skips: 40, adds: 60, small: 20 }),
    ]),
    region,
    PX,
  )
  assert.deepEqual(inversion, [{ x: 100, width: 100, from: 0, to: 10 }])
  assert.deepEqual(skips, [{ x: 100, width: 100, from: 10, to: 30 }])
  assert.deepEqual(adds, [{ x: 100, width: 100, from: 30, to: 60 }])
  assert.deepEqual(small, [{ x: 100, width: 100, from: 60, to: 70 }])
})

test('one haplotype with a change of 50 bp or more is seen, 2 px high and 3 wide', () => {
  const { adds, small } = barsOf(
    strip([spot(4000, 4001, { adds: 1 }), spot(6000, 6001, { small: 1 })]),
    region,
    PX,
  )
  assert.deepEqual(adds, [{ x: 399, width: 3, from: 0, to: 2 }])
  assert.deepEqual(small.at(-1), { x: 600, width: 1, from: 0, to: 0.5 })
})

test('those unknown fill the strip from its top, so what is left between is known', () => {
  const { unknown, skips } = barsOf(
    strip([spot(1000, 2000, { skips: 100, unknown: 50 })]),
    region,
    PX,
  )
  assert.deepEqual(unknown, [{ x: 100, width: 100, from: 75, to: STRIP_PX }])
  assert.equal(skips[0]?.to, 50)
})

test("a strip's key has a word for each kind to be seen on it, five at most, and none says shorter or longer", () => {
  const seen = (...at: DiffersStrip['at']) =>
    kindsSeen(barsOf(strip(at), region, PX))
  assert.deepEqual(
    seen(spot(0, 9, { small: 2, inversion: 2, skips: 2, adds: 2, unknown: 2 })),
    ['small', 'inversion', 'skips', 'adds', 'unknown'],
  )
  // one of 200 is half a pixel, and a change of 50 bp or more is drawn as two
  assert.deepEqual(
    seen(spot(0, 9, { small: 1, unknown: 1 }), spot(100, 900, { skips: 1 })),
    ['skips'],
  )
  // those that skip a base differ there, and none of them by under 50 bp
  assert.deepEqual(seen(spot(100, 900, { skips: 150 })), ['skips'])
  assert.deepEqual(
    legendItems(
      new Set(['small', 'deletion', 'insertion', 'inversion', 'uncalled']),
    ).map(l => l.says),
    ['changes under 50 bp', 'skips', 'adds', 'inversion', 'unknown'],
  )
})

const count = (
  id: string,
  start: number,
  haplotypes: number,
  copies?: readonly [number, number],
): NamedCount => ({
  id,
  start,
  end: start + 1,
  haplotypes,
  ...(copies ? { copies } : {}),
})

test('the top of the scale says where some of the panel are not aligned', () => {
  assert.equal(countedText(462, 462), 'all 462')
  assert.equal(countedText(122, 462), 'all 122 aligned here')
})

test('the key says how many bases a bar stands for, where it is more than one', () => {
  const over = (bases: number) =>
    barHint({ chrom: 'c', start: 1000, end: 1000 + bases }, 720)
  assert.equal(over(493_000), 'Each bar is the most changed of about 680 bases')
  assert.equal(
    over(2_000_000),
    'Each bar is the most changed of about 2,800 bases',
  )
  assert.equal(over(1440), 'Each bar is the most changed of about 2 bases')
  assert.equal(over(1000), undefined)
})

test('a name says how many haplotypes have the allele, and of a repeat how few and how many copies', () => {
  assert.equal(nameText('ε4', count('a', 1, 65)), 'ε4 · 65 haplotypes')
  assert.equal(nameText('HbC', count('a', 1, 1)), 'HbC · 1 haplotype')
  assert.equal(
    nameText('CAG repeat', count('a', 1, 420, [9, 28])),
    'CAG repeat · 9 to 28 copies',
  )
})

const label = (id: string, text: string) => ({
  id,
  small: { label: text, dbSnp: 'rs1', ref: 'C', alt: 'T' },
})
const hits = (
  a: { left: number; right: number; bottom: number; top: number },
  b: typeof a,
) =>
  a.left < b.right && b.left < a.right && a.bottom < b.top && b.bottom < a.top

test('names stand beside their own bars, over no other name or named bar, and inside the strip', () => {
  const named = [
    // one pixel, as HBB's sickle cell and HbC
    count('s', 4001, 17),
    count('c', 4002, 3),
    // and three, as CYP2C19's
    count('17', 600, 34),
    count('3', 1900, 4),
    count('2', 1980, 39),
    // the last at the strip's end
    count('end', 7990, 100),
  ]
  const alleles = [
    label('s', 'sickle cell'),
    label('c', 'HbC'),
    label('17', '*17'),
    label('3', '*3'),
    label('2', '*2'),
    label('end', 'C677T'),
  ]
  const names = namedBars(strip([], named), alleles, region, PX)
  assert.equal(names.length, 6)
  const boxes = names.map(n => ({
    left: n.left,
    right: n.left + n.text.length * 6,
    bottom: n.bottom,
    top: n.bottom + 15,
  }))
  for (const [i, n] of names.entries()) {
    const box = boxes[i]!
    assert.ok(box.left >= 0 && box.right <= PX, n.text)
    assert.ok(box.bottom >= 0 && box.top <= STRIP_PX, n.text)
    assert.ok(!boxes.some((b, k) => k !== i && hits(b, box)), n.text)
    assert.ok(
      !names.some(
        ({ bar }, k) =>
          k !== i &&
          hits(
            { left: bar.x, right: bar.x + bar.width, bottom: 0, top: bar.to },
            box,
          ),
      ),
      n.text,
    )
    // on the bar's own side of it, or joined to it by a line
    const beside = Math.min(
      Math.abs(box.left - (n.bar.x + n.bar.width)),
      Math.abs(n.bar.x - (n.left + n.text.length * 6.3)),
    )
    assert.ok(beside < 5, `${n.text} ${beside}`)
    assert.equal(
      n.stemFrom !== undefined,
      n.bottom > Math.max(5, n.bar.to),
      n.text,
    )
  }
})

test('a name with no room on either side of its bar stands over it', () => {
  const [first] = namedBars(
    strip([], [count('a', 10, 5), count('b', 60, 150)]),
    [label('a', 'A'), label('b', 'B')],
    region,
    PX,
  )
  assert.ok(first!.left >= 0)
  assert.ok(first!.bottom >= 75, `${first!.bottom}`)
  assert.equal(first!.stemFrom, first!.bar.to)
})

// APOE's on a phone, where a name is wider than what is on either side of its bar
test('on a narrow strip names stand over their bars, one over the other, and inside it', () => {
  for (const [width, at] of [
    [205, 4300],
    [150, 1870],
    [150, 5900],
  ] as const) {
    const [e4, e2] = namedBars(
      strip([], [count('e4', at, 28), count('e2', at + 100, 17)]),
      [label('e4', 'ε4'), label('e2', 'ε2')],
      region,
      width,
    )
    assert.ok(e4 && e2)
    for (const { left, text } of [e4, e2]) {
      assert.ok(left >= 0 && left + text.length * 6.3 <= width, `${width}`)
    }
    assert.ok(Math.abs(e4.bottom - e2.bottom) >= 15)
    assert.equal(e4.stemFrom, e4.bar.to)
    assert.equal(e2.stemFrom, e2.bar.to)
  }
})

// HBB's sickle cell and HbC are neighbouring bases
test('two names on one pixel stand on either side of it', () => {
  const [sickle, hbc] = namedBars(
    strip([], [count('s', 4001, 17), count('c', 4002, 3)]),
    [label('s', 'sickle cell'), label('c', 'HbC')],
    region,
    PX,
  )
  assert.ok(sickle && hbc)
  assert.equal(sickle.text, 'sickle cell · 17 haplotypes')
  assert.equal(sickle.bar.x, hbc.bar.x)
  assert.ok(sickle.left > sickle.bar.x)
  assert.ok(hbc.left < hbc.bar.x)
  assert.deepEqual([sickle.bottom, hbc.bottom], [5, 5])
})

// APOE's: ε4's bar is 4 px before ε2's, and its name stood past ε2's
test('no other named bar stands between a name and its own', () => {
  for (const apart of [10, 30, 40, 50, 70, 90, 400]) {
    const names = namedBars(
      strip([], [count('e4', 4000, 28), count('e2', 4000 + apart, 17)]),
      [label('e4', 'ε4'), label('e2', 'ε2')],
      region,
      PX,
    )
    const [e4, e2] = names
    for (const [n, other] of [
      [e4!, e2!],
      [e2!, e4!],
    ] as const) {
      const [from, to] =
        n.left > n.bar.x
          ? [n.bar.x + n.bar.width, n.left]
          : [n.left + n.text.length * 6.3, n.bar.x]
      const between = other.bar.x < to && other.bar.x + other.bar.width > from
      assert.ok(!between || n.bottom >= other.bar.to, `${n.text}, ${apart}`)
    }
  }
  const [e4, e2] = namedBars(
    strip([], [count('e4', 4000, 28), count('e2', 4040, 17)]),
    [label('e4', 'ε4'), label('e2', 'ε2')],
    region,
    PX,
  )
  // by its end, since a text's width is a guess
  assert.equal(e4!.right, e4!.bar.x - 4)
  assert.equal(e2!.right, undefined)
  assert.equal(e2!.left, e2!.bar.x + e2!.bar.width + 4)
})

test('a named bar is as tall as its own count, over its own bases, and seen when rare', () => {
  const [rare, repeat] = namedBars(
    strip(
      [spot(1000, 1001, { small: 90 })],
      [count('a', 1000, 1), { ...count('b', 3000, 50), end: 3600 }],
    ),
    [label('a', 'HbC'), label('b', 'repeat')],
    region,
    PX,
  )
  assert.deepEqual(rare?.bar, { x: 99, width: 3, from: 0, to: 2 })
  assert.deepEqual(repeat?.bar, { x: 300, width: 60, from: 0, to: 25 })
})

// A browser lays a page out at no width for a moment, which took the page down
test('a strip of any width draws inside itself', () => {
  const drawn = strip(
    [
      spot(0, 1, { adds: 1 }),
      spot(4000, 4001, { skips: 3, small: 9 }),
      spot(7999, 8000, { adds: 1, unknown: 2 }),
    ],
    [count('a', 0, 5), count('b', 4001, 5), count('c', 7999, 5)],
  )
  const alleles = [label('a', 'A'), label('b', 'B'), label('c', 'C')]
  for (const width of [1, 2, 3, 4, 7, 60, 800]) {
    const bars = [
      ...Object.values(barsOf(drawn, region, width)).flat(),
      ...namedBars(drawn, alleles, region, width).map(n => n.bar),
    ]
    assert.ok(bars.length > 3)
    for (const b of bars) {
      assert.ok(b.x >= 0 && b.width > 0 && b.x + b.width <= width, `${width}`)
    }
  }
})
