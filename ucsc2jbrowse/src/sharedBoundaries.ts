import { isNumber, isShape, isString } from 'hubtools'

import type { EdgeGroup, EdgeGroups, Subgroup } from './combinedEdges.ts'
import type { Guard } from 'hubtools'

/**
 * A track of one bar per boundary, which picks out the two kinds worth a look:
 * those most samples have, and those one organ has and the others lack, or the
 * reverse. The percents have the same boundaries, a row per organ.
 */
export interface SummarySpec {
  label: string
  height: number
}

export const isSummarySpec: Guard<SummarySpec> = isShape({
  label: isString,
  height: isNumber,
})

// Two samples' edges this close are one boundary
const BIN = 25_000
// Half a bar's width, so that one is a few pixels wide over 5 Mb
const HALF_BAR = 10_000

/** A boundary in fewer samples is left to the other tracks. */
const MIN_PERCENT = 20
export const MOST_PERCENT = 80
/** how many points an organ's percent is from the other samples' to be named */
export const ORGAN_POINTS = 60
// hg38's 5 blood vessel samples were this far from the rest at 246 boundaries,
// and at 64 with the organs shuffled among samples of like depth. The 7 colon
// samples were at 21 and 8, the 9 heart samples at 282 and 10.
const MIN_ORGAN = 7
const MIN_REST = 20
// A percent of fewer samples says little, so smaller groups share one
export const MIN_GROUP = 5
export const OTHER = 'Other'

// The summary and the percents open together, so a color means one thing in
// both, and has the same words in both keys. A key's line of more than about 35
// characters wraps, and the percents' key then covers their first row. Text a
// reader sees says tissue: UCSC's column is Organ, and blood is in it.
export const PALE = '#b9c6d3'
export const ORGAN_DIFFERS = {
  value: '#d2691e',
  name: `Tissue vs all others: ${ORGAN_POINTS}+ points`,
}

export function subgroupsApart(subgroups: Subgroup[]) {
  return {
    value: '#2a8c82',
    name: `${subgroups.map(g => g.name).join(' vs ')}: ${ORGAN_POINTS}+ points`,
  }
}

const MOST = 'most'
const DIFFERS = 'differs'
const SUBGROUPS = 'subgroups'
const SOME = 'some'

function median(values: number[]) {
  return values.toSorted((a, b) => a - b)[values.length >> 1]!
}

/**
 * One chromosome's edges as boundaries: the bin most samples have an edge in
 * takes the edges of the bins beside it, then the next bin left does.
 */
export function mergeEdges(edges: Map<string, Iterable<number>>) {
  const bins = new Map<number, { samples: Set<string>; at: number[] }>()
  for (const [sample, positions] of edges) {
    for (const p of positions) {
      const key = Math.round(p / BIN)
      const bin = bins.get(key) ?? { samples: new Set(), at: [] }
      bins.set(key, bin)
      bin.samples.add(sample)
      bin.at.push(p)
    }
  }
  const order = [...bins]
    .map(([key, { samples }]) => ({ key, size: samples.size }))
    .toSorted((a, b) => b.size - a.size || a.key - b.key)
  return order.flatMap(({ key }) => {
    if (!bins.has(key)) {
      return []
    }
    const near = [key - 1, key, key + 1].flatMap(k => {
      const bin = bins.get(k)
      bins.delete(k)
      return bin ? [bin] : []
    })
    return [
      {
        at: median(near.flatMap(bin => bin.at)),
        samples: new Set(near.flatMap(bin => [...bin.samples])),
      },
    ]
  })
}

/**
 * The groups large enough to be named where they differ from the rest, in a
 * family with a summary. The 3D Genome Browser's has none: its 10 trachea
 * samples are one study's, and differed at 492 boundaries, more than any organ
 * from several studies.
 */
export function namedOrgans(
  { groups }: EdgeGroups,
  summary: SummarySpec | undefined,
) {
  return summary === undefined
    ? []
    : groups.filter(g => g.name !== OTHER && g.count >= MIN_ORGAN)
}

/**
 * Whether a group has the calls on a chromosome for a percent of them: on chrY
 * one breast sample of 27 does, and every boundary of its would read as 100%.
 * JBrowse draws nothing for the blank written instead.
 */
function saysEnough(called: number, size: number) {
  return called >= MIN_GROUP || called * 2 > size
}

interface Count {
  /** the samples with the boundary, of those with calls on the chromosome */
  n: number
  called: number
}

function percentOf({ n, called }: Count) {
  return called === 0 ? 0 : (100 * n) / called
}

function rounded(percent: number) {
  return String(Math.round(percent * 10) / 10)
}

/** A percent for the file, blank where too few samples have calls. */
function cell(count: Count, size: number) {
  return saysEnough(count.called, size) ? rounded(percentOf(count)) : ''
}

/** The groups with a row of percents, a group's subgroups after it. */
export function percentRows({ groups, subgroups = [] }: EdgeGroups) {
  return groups.flatMap((g): (EdgeGroup | Subgroup)[] => [
    g,
    ...subgroups.filter(({ of }) => of === g.name),
  ])
}

/** The groups with a second column of percents, for where they differ. */
export function markedGroups(plan: EdgeGroups, organs: EdgeGroup[]) {
  return [...organs, ...(plan.subgroups ?? [])]
}

/** Gathers each sample's edges, and writes the boundaries they make. */
export class SharedBoundaries {
  private edges = new Map<string, Map<string, Set<number>>>()

  private groupsOf = new Map<string, string[]>()

  private plan: EdgeGroups

  private organs: EdgeGroup[]

  constructor(plan: EdgeGroups, organs: EdgeGroup[]) {
    this.plan = plan
    this.organs = organs
  }

  /** `groups` are the sample's group and, where it has one, its subgroup. */
  add(sample: string, groups: string[], edges: Map<string, Set<number>>) {
    this.groupsOf.set(sample, groups)
    for (const [refName, at] of edges) {
      const called = this.edges.get(refName) ?? new Map<string, Set<number>>()
      this.edges.set(refName, called.set(sample, at))
    }
  }

  private countByGroup(samples: Iterable<string>) {
    const counts = new Map<string, number>()
    for (const sample of samples) {
      for (const group of this.groupsOf.get(sample)!) {
        counts.set(group, (counts.get(group) ?? 0) + 1)
      }
    }
    return counts
  }

  private boundaries(sizeOf: (refName: string) => number) {
    return [...this.edges].flatMap(([refName, edges]) => {
      const calledBy = this.countByGroup(edges.keys())
      return mergeEdges(edges).map(({ at, samples }) => {
        const by = this.countByGroup(samples)
        const all: Count = { n: samples.size, called: edges.size }
        const counts = new Map(
          percentRows(this.plan).map(({ name }): [string, Count] => [
            name,
            { n: by.get(name) ?? 0, called: calledBy.get(name) ?? 0 },
          ]),
        )
        return {
          span: [
            refName,
            Math.max(0, at - HALF_BAR),
            Math.min(sizeOf(refName), at + HALF_BAR),
          ],
          all,
          counts,
          differs: this.standsOut(all, counts),
          within: this.subgroupsDiffer(counts),
        }
      })
    })
  }

  /** The organ furthest from the other samples, where one is far enough. */
  private standsOut(all: Count, counts: Map<string, Count>) {
    return this.organs
      .flatMap(({ name }) => {
        const own = counts.get(name)!
        const rest = { n: all.n - own.n, called: all.called - own.called }
        const points = percentOf(own) - percentOf(rest)
        return own.called >= MIN_ORGAN &&
          rest.called >= MIN_REST &&
          Math.abs(points) >= ORGAN_POINTS
          ? [{ name, points, own, rest }]
          : []
      })
      .toSorted((a, b) => Math.abs(b.points) - Math.abs(a.points))[0]
  }

  /**
   * The two subgroups of an organ furthest apart, the higher first, where they
   * are far enough. Each organ's row is between them, so it cannot show this.
   */
  private subgroupsDiffer(counts: Map<string, Count>) {
    const { subgroups = [] } = this.plan
    return [...new Set(subgroups.map(g => g.of))].flatMap(of => {
      const ranked = subgroups
        .filter(g => g.of === of)
        .map(({ name }) => ({ name, count: counts.get(name)! }))
        .filter(({ count }) => count.called >= MIN_ORGAN)
        .toSorted((a, b) => percentOf(b.count) - percentOf(a.count))
      const [high, low] = [ranked[0], ranked.at(-1)]
      return high &&
        low &&
        percentOf(high.count) - percentOf(low.count) >= ORGAN_POINTS
        ? [{ high, low }]
        : []
    })[0]
  }

  /**
   * The percent of each group's samples with each boundary, and again in a
   * column of its own for an organ or subgroup that differs. A percent is of the samples
   * with calls on that chromosome: 193 of the 3D Genome Browser's 464 have none
   * on chrY.
   */
  shareLines(sizeOf: (refName: string) => number) {
    const rows = percentRows(this.plan)
    const marked = markedGroups(this.plan, this.organs)
    return this.boundaries(sizeOf)
      .map(({ span, all, counts, differs, within }) => {
        const names = [differs?.name, within?.high.name, within?.low.name]
        return [
          ...span,
          cell(all, this.plan.samples),
          ...rows.map(g => cell(counts.get(g.name)!, g.count)),
          ...marked.map(g =>
            names.includes(g.name)
              ? rounded(percentOf(counts.get(g.name)!))
              : '',
          ),
        ].join('\t')
      })
      .map(line => `${line}\n`)
      .join('')
  }

  summaryLines(sizeOf: (refName: string) => number) {
    return this.boundaries(sizeOf)
      .flatMap(({ span, all, differs, within }) => {
        const percent = percentOf(all)
        return differs || within || percent >= MIN_PERCENT
          ? [
              [
                ...span,
                [
                  `${all.n} of ${all.called} samples`,
                  ...(differs
                    ? [
                        `${differs.name}: ${differs.own.n} of ${differs.own.called}`,
                        `Other samples: ${differs.rest.n} of ${differs.rest.called}`,
                      ]
                    : []),
                  ...(within
                    ? [within.high, within.low].map(
                        ({ name, count }) =>
                          `${name}: ${count.n} of ${count.called}`,
                      )
                    : []),
                ].join('. '),
                rounded(percent),
                differs
                  ? DIFFERS
                  : within
                    ? SUBGROUPS
                    : percent >= MOST_PERCENT
                      ? MOST
                      : SOME,
                // the organ alone left open which way it differs
                differs
                  ? `${differs.points > 0 ? 'more' : 'less'} in ${differs.name.toLowerCase()}`
                  : within
                    ? `more in ${within.high.name}`
                    : '',
              ].join('\t'),
            ]
          : []
      })
      .map(line => `${line}\n`)
      .join('')
  }
}

export const SUMMARY_HEADER = `#${['chrom', 'chromStart', 'chromEnd', 'name', 'percent', 'kind', 'difference'].join('\t')}\n`

export function summaryDisplay(
  trackId: string,
  height: number,
  { subgroups = [] }: EdgeGroups,
) {
  const kinds = [
    {
      kind: MOST,
      value: '#1d4f86',
      name: `In ${MOST_PERCENT}% or more of samples`,
    },
    { kind: DIFFERS, ...ORGAN_DIFFERS },
    ...(subgroups.length > 0
      ? [{ kind: SUBGROUPS, ...subgroupsApart(subgroups) }]
      : []),
    { kind: SOME, value: PALE, name: 'In some samples' },
  ]
  return {
    type: 'LinearMarkDisplay',
    displayId: `${trackId}-LinearMarkDisplay`,
    height,
    tooltip: 'name',
    encoding: {
      y: {
        // past 100, for the organ's name over a bar
        scale: { domainMin: 0, domainMax: 115 },
        axis: { title: '% of samples' },
      },
    },
    marks: [
      {
        mark: 'bar',
        encoding: {
          y: 'percent',
          color: {
            field: 'kind',
            scale: {
              type: 'ordinal',
              domain: kinds.map(k => k.kind),
              range: kinds.map(k => k.value),
              names: kinds.map(k => k.name),
            },
            legend: { title: 'Boundary' },
          },
        },
      },
      {
        mark: 'text',
        encoding: {
          y: 'percent',
          text: 'difference',
          color: { value: '#444' },
        },
      },
    ],
  }
}
