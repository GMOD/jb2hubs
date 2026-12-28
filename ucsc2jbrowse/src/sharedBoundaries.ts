import { isNumber, isShape, isString } from 'hubtools'

import type { EdgeGroup, EdgeGroups } from './combinedEdges.ts'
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

export const STANDS_OUT = '#d2691e'

const MOST = 'most'
const ORGAN = 'organ'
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

/** Gathers each sample's edges, and writes the boundaries they make. */
export class SharedBoundaries {
  private edges = new Map<string, Map<string, Set<number>>>()

  private groupOf = new Map<string, string>()

  private plan: EdgeGroups

  private organs: EdgeGroup[]

  constructor(plan: EdgeGroups, organs: EdgeGroup[]) {
    this.plan = plan
    this.organs = organs
  }

  add(sample: string, group: string, edges: Map<string, Set<number>>) {
    this.groupOf.set(sample, group)
    for (const [refName, at] of edges) {
      const called = this.edges.get(refName) ?? new Map<string, Set<number>>()
      this.edges.set(refName, called.set(sample, at))
    }
  }

  private countByGroup(samples: Iterable<string>) {
    const counts = new Map<string, number>()
    for (const sample of samples) {
      const group = this.groupOf.get(sample)!
      counts.set(group, (counts.get(group) ?? 0) + 1)
    }
    return counts
  }

  private boundaries(sizeOf: (refName: string) => number) {
    return [...this.edges].flatMap(([refName, edges]) => {
      const calledBy = this.countByGroup(edges.keys())
      return mergeEdges(edges).map(({ at, samples }) => {
        const by = this.countByGroup(samples)
        const all: Count = { n: samples.size, called: edges.size }
        const organs = new Map(
          this.plan.groups.map(({ name }): [string, Count] => [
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
          organs,
          differs: this.standsOut(all, organs),
        }
      })
    })
  }

  /** The organ furthest from the other samples, where one is far enough. */
  private standsOut(all: Count, organs: Map<string, Count>) {
    return this.organs
      .flatMap(({ name }) => {
        const own = organs.get(name)!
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
   * The percent of each group's samples with each boundary, and again in a
   * column of its own for an organ that differs. A percent is of the samples
   * with calls on that chromosome: 193 of the 3D Genome Browser's 464 have none
   * on chrY.
   */
  shareLines(sizeOf: (refName: string) => number) {
    const { samples, groups } = this.plan
    return this.boundaries(sizeOf)
      .map(({ span, all, organs, differs }) => {
        return [
          ...span,
          cell(all, samples),
          ...groups.map(g => cell(organs.get(g.name)!, g.count)),
          ...this.organs.map(g =>
            g.name === differs?.name ? rounded(percentOf(differs.own)) : '',
          ),
        ].join('\t')
      })
      .map(line => `${line}\n`)
      .join('')
  }

  summaryLines(sizeOf: (refName: string) => number) {
    return this.boundaries(sizeOf)
      .flatMap(({ span, all, differs }) => {
        const percent = percentOf(all)
        const organ = differs?.name.toLowerCase()
        return differs || percent >= MIN_PERCENT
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
                ].join('. '),
                rounded(percent),
                differs ? ORGAN : percent >= MOST_PERCENT ? MOST : SOME,
                // the organ alone left open which way it differs
                differs
                  ? `${differs.points > 0 ? 'more' : 'less'} in ${organ}`
                  : '',
              ].join('\t'),
            ]
          : []
      })
      .map(line => `${line}\n`)
      .join('')
  }
}

export const SUMMARY_HEADER = `#${['chrom', 'chromStart', 'chromEnd', 'name', 'percent', 'kind', 'organ'].join('\t')}\n`

export function summaryDisplay(trackId: string, height: number) {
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
              domain: [MOST, ORGAN, SOME],
              range: ['#1d4f86', STANDS_OUT, '#b9c6d3'],
              names: [
                `In ${MOST_PERCENT}% or more of samples`,
                'Differs by organ',
                'In some samples',
              ],
            },
            legend: { title: 'Boundary' },
          },
        },
      },
      {
        mark: 'text',
        encoding: { y: 'percent', text: 'organ', color: { value: '#a04a0c' } },
      },
    ],
  }
}
