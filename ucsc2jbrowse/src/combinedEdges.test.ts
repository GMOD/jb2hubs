import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  edgesOf,
  isEdgePlan,
  parseTable,
  planEdges,
  shareDisplays,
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
  rows.map(([id]) => ({ id, label: `cell ${id}`, calls: 1 }))
const byOrgan = { groupBy: 'Organ' }

describe('planEdges', () => {
  const rows = [...many('Skin', 5), ...many('Blood', 6), ...many('Eye', 2)]
  const { samples, plan } = planEdges(sourcesOf(rows), table(rows), byOrgan)
  const { groups } = plan.compared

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
    const twins = planEdges(
      [
        { id: 'a', label: 'K562', calls: 1 },
        { id: 'b', label: 'K562', calls: 1 },
      ],
      table([
        ['a', 'Blood'],
        ['b', 'Blood'],
      ]),
      byOrgan,
    )
    assert.deepEqual(
      twins.samples.map(s => s.name),
      ['Blood: K562 (a)', 'Blood: K562 (b)'],
    )
    // no group is large enough to stand alone, so none is drawn
    assert.deepEqual(twins.plan.compared.groups, [])
  })

  it('keeps a sample the table lacks, and refuses a table with none of them', () => {
    const more = planEdges(
      [...sourcesOf(rows), { id: 'new', label: 'new', calls: 1 }],
      table(rows),
      byOrgan,
    )
    assert.equal(more.samples.at(-1)!.name, 'Unspecified: new')
    assert.equal(more.plan.compared.groups.at(-1)!.count, 3)
    assert.throws(
      () =>
        planEdges([{ id: 'x', label: 'x', calls: 1 }], table(rows), byOrgan),
      /no source has a Organ/,
    )
    assert.throws(() => parseTable('A\tB\n1\t2', 'Id'), /no Id column/)
  })
})

describe('a plan with samples left out, subgroups and an order', () => {
  // id, organ, cell, type, calls, how the calls were made
  const sources: [string, string, string, string, number, string][] = [
    ['1', 'Blood', 'Jurkat', 'Line', 9, 'native'],
    ['2', 'Blood', 'B cell', 'Primary', 9, 'native'],
    ['3', 'Blood', 'Ramos', 'Line', 9, 'native'],
    ['4', 'Blood', 'T cell', 'Primary', 9, 'native'],
    ['5', 'Blood', 'Monocyte', 'Primary', 9, 'native'],
    ['6', 'Blood', 'Shallow T cell', 'Primary', 2, 'native'],
    ['7', 'Skin', 'Lifted', 'Line', 9, 'lifted'],
    ['8', 'Eye', 'Lens', 'Tissue', 9, 'native'],
  ]
  const spec = {
    groupBy: 'Organ',
    minCalls: 3,
    leaveOut: { column: 'Calls', value: 'lifted', note: 'lifted' },
    subgroups: [
      { of: 'Blood', name: 'T cells', column: 'Cell', match: 'T cell' },
      {
        of: 'Blood',
        name: 'B cells',
        column: 'Cell',
        match: '^B cell$|^Ramos$',
      },
    ],
    rowOrder: { column: 'Type', values: ['Tissue', 'Primary', 'Line'] },
  }
  const cells = parseTable(
    [
      'Id\tOrgan\tCell\tType\tCalls',
      ...sources.map(([id, organ, cell, type, , made]) =>
        [id, organ, cell, type, made].join('\t'),
      ),
    ].join('\n'),
    'Id',
  )
  const named = sources.map(([id, , label, , calls]) => ({ id, label, calls }))
  const { samples, plan } = planEdges(named, cells, spec)

  it('counts neither a sample with few calls nor one with the value to leave out', () => {
    assert.deepEqual(plan.compared, {
      samples: 6,
      groups: [
        { name: 'Blood', count: 5 },
        { name: 'Other', count: 1 },
      ],
      subgroups: [
        { name: 'T cells', of: 'Blood', count: 1 },
        { name: 'B cells', of: 'Blood', count: 2 },
      ],
    })
    assert.ok(isEdgePlan(JSON.parse(JSON.stringify(plan))))
  })

  it('orders the rows by group, subgroup, the column and name, the uncounted last', () => {
    assert.deepEqual(plan.all.rows, [
      'Blood: T cell',
      'Blood: B cell',
      'Blood: Ramos',
      'Blood: Monocyte',
      'Blood: Jurkat',
      'Eye: Lens',
      'Few calls: Shallow T cell (Blood)',
      'Few calls: Lifted (Skin)',
    ])
  })

  it('puts each row in the band of its group', () => {
    const { groups } = ticksDisplay('t', plan.all, 100).rows as {
      groups: { match: string; group: string }[]
    }
    assert.deepEqual(
      samples.map(
        s => groups.find(g => new RegExp(g.match).test(s.name))?.group,
      ),
      samples.map(s => s.group),
    )
  })

  it('has a row of percents for each subgroup under its group', () => {
    assert.deepEqual(
      shareHeader(plan.compared, plan.compared.subgroups!)
        .trimEnd()
        .split('\t')
        .slice(3),
      [
        'All samples (6)',
        'Blood (5)',
        'Blood: T cells (1)',
        'Blood: B cells (2)',
        'Other (1)',
        'Blood: T cells (1) differs',
        'Blood: B cells (2) differs',
      ],
    )
  })

  it('refuses a subgroup that no counted sample is in', () => {
    assert.throws(
      () =>
        planEdges(named, cells, {
          ...spec,
          subgroups: [
            { of: 'Blood', name: 'Mast cells', column: 'Cell', match: 'Mast' },
          ],
        }),
      /no counted sample is in the subgroup Mast cells/,
    )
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

describe('the percents', () => {
  const plan = {
    samples: 30,
    groups: [
      { name: 'Blood', count: 10 },
      { name: 'Eye', count: 5 },
      { name: 'Other', count: 15 },
    ],
  }
  const blood = plan.groups[0]!
  const rows = ['All samples (30)', 'Blood (10)', 'Eye (5)', 'Other (15)']

  it('have a second column for an organ that is named', () => {
    assert.deepEqual(
      shareHeader(plan, [blood]).trimEnd().split('\t').slice(3),
      [...rows, 'Blood (10) differs'],
    )
  })

  it('draw that column in its row for JBrowse 5, and hide it on the plain display', () => {
    const [marks, plain] = shareDisplays('t', plan, [blood], 100)
    assert.equal(marks!.type, 'LinearMarkDisplay')
    assert.deepEqual(marks!.rows.sort, rows)
    assert.deepEqual(plain!.rows.sort, rows)
    assert.deepEqual((plain!.rows as { hidden?: string[] }).hidden, [
      'Blood (10) differs',
    ])
  })

  it('have one color for every row, so that only a difference stands out', () => {
    const [display] = shareDisplays('t', plan, [blood], 100)
    assert.equal(new Set(Object.values(display!.rows.colors)).size, 1)
  })

  it('have a key that says what an organ and a subgroup are compared with', () => {
    const subgroups = [
      { name: 'T cells', of: 'Blood', count: 4 },
      { name: 'B cells', of: 'Blood', count: 4 },
    ]
    const [display] = shareDisplays('t', { ...plan, subgroups }, [blood], 100)
    const { marks } = display as {
      marks: { encoding: { color?: { name: string } } }[]
    }
    assert.deepEqual(
      marks.map(m => m.encoding.color?.name),
      [
        undefined,
        'Tissue vs all others: 60+ points',
        'T cells vs B cells: 60+ points',
      ],
    )
  })

  it('have the plain display alone where no organ is named', () => {
    assert.deepEqual(
      shareDisplays('t', plan, [], 100).map(d => d.type),
      ['LinearWiggleDisplay'],
    )
  })
})
