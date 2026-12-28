import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  EdgeShares,
  edgesOf,
  parseTable,
  planEdges,
  shareHeader,
  tickLines,
  ticksDisplay,
} from './combinedEdges.ts'

const table = (rows: [string, string][]) =>
  parseTable(['Id\tOrgan', ...rows.map(r => r.join('\t'))].join('\n'), 'Id')
const many = (organ: string, n: number, from = 0) =>
  Array.from(
    { length: n },
    (_, i) => [`${organ}${i + from}`, organ] as [string, string],
  )
const sourcesOf = (rows: [string, string][]) =>
  rows.map(([id]) => ({ id, label: `cell ${id}` }))

describe('planEdges', () => {
  const rows = [...many('Skin', 5), ...many('Blood', 6), ...many('Eye', 2)]
  const { samples, groups } = planEdges(sourcesOf(rows), table(rows), 'Organ')

  it('puts the largest group first and pools the small ones', () => {
    assert.deepEqual(
      groups.map(g => [g.name, g.count]),
      [
        ['Blood', 6],
        ['Skin', 5],
        ['Other', 2],
      ],
    )
  })

  it('shades every second group', () => {
    assert.deepEqual(
      groups.map(g => samples.find(s => s.group === g.name)?.shaded),
      [true, false, true],
    )
  })

  it('names a pooled sample by its own organ', () => {
    assert.deepEqual(samples.at(-1), {
      id: 'Eye1',
      name: 'Eye: cell Eye1',
      group: 'Other',
      shaded: true,
    })
  })

  it('tells samples of one name apart by their id', () => {
    const plan = planEdges(
      [
        { id: 'a', label: 'K562' },
        { id: 'b', label: 'K562' },
      ],
      table([
        ['a', 'Blood'],
        ['b', 'Blood'],
      ]),
      'Organ',
    )
    assert.deepEqual(
      plan.samples.map(s => s.name),
      ['Blood: K562 (a)', 'Blood: K562 (b)'],
    )
    // no group is large enough to stand alone, so none is drawn
    assert.deepEqual(plan.groups, [])
  })

  it('keeps a sample the table lacks, and refuses a table with none of them', () => {
    const plan = planEdges(
      [...sourcesOf(rows), { id: 'new', label: 'new' }],
      table(rows),
      'Organ',
    )
    assert.equal(plan.samples.at(-1)!.name, 'Unspecified: new')
    assert.equal(plan.groups.at(-1)!.count, 3)
    assert.throws(
      () => planEdges([{ id: 'x', label: 'x' }], table(rows), 'Organ'),
      /no source has a Organ/,
    )
    assert.throws(() => parseTable('A\tB\n1\t2', 'Id'), /no Id column/)
  })
})

describe('ticks', () => {
  const edges = edgesOf([
    { refName: 'chr1', start: 5_000, end: 100_000 },
    { refName: 'chr1', start: 100_000, end: 995_000 },
  ])

  it('draws an edge two domains share once, inside the chromosome', () => {
    const lines = tickLines(
      { id: '7', name: 'Blood: K562', group: 'Blood', shaded: true },
      edges,
      () => 1_000_000,
    )
    assert.equal(
      lines,
      [
        'chr1\t0\t1000000\tBlood: K562\tshaded\t7',
        'chr1\t0\t15000\tBlood: K562\tedge\t7',
        'chr1\t90000\t110000\tBlood: K562\tedge\t7',
        'chr1\t985000\t1000000\tBlood: K562\tedge\t7',
        '',
      ].join('\n'),
    )
  })

  it('bands the rows by the organ their names start with', () => {
    const display = ticksDisplay(
      't',
      {
        samples: 9,
        groups: [
          { name: 'Nerve (tibial)', count: 7 },
          { name: 'Other', count: 2 },
        ],
      },
      300,
    )
    const { groups } = display.rows as { groups: { match: string }[] }
    const groupOf = (name: string) =>
      groups.findIndex(g => new RegExp(g.match).test(name))
    assert.equal(groupOf('Nerve (tibial): a'), 0)
    assert.equal(groupOf('Eye: Nerve (tibial): a'), 1)
    assert.equal(display.facet, 'group')
  })
})

describe('EdgeShares', () => {
  const groups = [
    { name: 'Blood', count: 2 },
    { name: 'Other', count: 2 },
  ]

  it('gives the percent of each group with an edge in the bin or beside it', () => {
    const shares = new EdgeShares(groups)
    const at = (p: number) => new Map([['chr1', new Set([p])]])
    shares.add('Blood', at(100_000))
    shares.add('Blood', at(125_000))
    shares.add('Other', at(100_000))
    // past the chromosome's end below, so it counts as called and draws no bin
    shares.add('Other', at(900_000))
    assert.equal(
      shareHeader({ samples: 4, groups }).split('\t')[3],
      'All samples (4)',
    )
    assert.deepEqual(
      shares
        .lines(4, () => 140_000)
        .trimEnd()
        .split('\n')
        .map(l => l.split('\t').slice(1))
        .toSorted((a, b) => Number(a[0]) - Number(b[0])),
      [
        ['62500', '87500', '50', '50', '50'],
        ['87500', '112500', '75', '100', '50'],
        ['112500', '137500', '75', '100', '50'],
        ['137500', '140000', '25', '50', '0'],
      ],
    )
  })

  it('counts a sample once in a bin two of its edges reach', () => {
    const shares = new EdgeShares(groups)
    shares.add('Blood', new Map([['chr1', new Set([100_000, 110_000])]]))
    shares.add('Blood', new Map([['chr1', new Set([900_000])]]))
    assert.match(
      shares.lines(3, () => 1e6),
      /^chr1\t87500\t112500\t50\t50\t$/m,
    )
  })

  it('takes the percent of the samples with calls on the chromosome', () => {
    const shares = new EdgeShares([
      { name: 'Prostate', count: 10 },
      { name: 'Breast', count: 27 },
      { name: 'Skin', count: 5 },
    ])
    const at = (refName: string, p: number) =>
      new Map([[refName, new Set([p])]])
    for (let i = 0; i < 6; i++) {
      shares.add('Prostate', at('chrY', i < 3 ? 100_000 : 900_000))
    }
    shares.add('Breast', at('chrY', 100_000))
    for (let i = 0; i < 4; i++) {
      shares.add('Skin', at('chrY', i < 1 ? 100_000 : 900_000))
    }
    // Prostate is 3 of the 6 called, not of 10; Breast's one of 27 says
    // nothing; Skin has under five called, but most of its samples
    assert.match(
      shares.lines(42, () => 1e6),
      /^chrY\t87500\t112500\t45.5\t50\t\t25$/m,
    )
  })
})
