import { isNumber, isShape, isString } from 'hubtools'

import type { EdgeGroup } from './combinedEdges.ts'
import type { Guard } from 'hubtools'

/**
 * A track of one bar per boundary, which picks out the two kinds worth a look:
 * those most samples have, and those one organ has and the others lack, or the
 * reverse. The percents by organ and the ticks have both, in over 100 rows.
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

/** Gathers each sample's edges, and writes the boundaries enough of them share. */
export class SharedBoundaries {
  private edges = new Map<string, Map<string, Set<number>>>()

  private groupOf = new Map<string, string>()

  private organs: string[]

  constructor(organs: EdgeGroup[]) {
    this.organs = organs.map(o => o.name)
  }

  add(sample: string, group: string, edges: Map<string, Set<number>>) {
    this.groupOf.set(sample, group)
    for (const [refName, at] of edges) {
      const called = this.edges.get(refName) ?? new Map<string, Set<number>>()
      this.edges.set(refName, called.set(sample, at))
    }
  }

  /** The organ furthest from the other samples, where one is far enough. */
  private standsOut(called: string[], samples: Set<string>) {
    return this.organs
      .flatMap(organ => {
        const own = called.filter(s => this.groupOf.get(s) === organ)
        const rest = called.filter(s => this.groupOf.get(s) !== organ)
        const n = own.filter(s => samples.has(s)).length
        const others = rest.filter(s => samples.has(s)).length
        const points =
          100 * (n / (own.length || 1) - others / (rest.length || 1))
        return own.length >= MIN_ORGAN &&
          rest.length >= MIN_REST &&
          Math.abs(points) >= ORGAN_POINTS
          ? [
              {
                points,
                label: points > 0 ? organ : `less in ${organ}`,
                text: `${organ}: ${n} of ${own.length}. Other samples: ${others} of ${rest.length}`,
              },
            ]
          : []
      })
      .toSorted((a, b) => Math.abs(b.points) - Math.abs(a.points))[0]
  }

  /** A percent is of the samples with calls on that chromosome. */
  lines(sizeOf: (refName: string) => number) {
    return [...this.edges]
      .flatMap(([refName, edges]) => {
        const called = [...edges.keys()]
        return mergeEdges(edges).flatMap(({ at, samples }) => {
          const percent = (100 * samples.size) / called.length
          const organ = this.standsOut(called, samples)
          return organ || percent >= MIN_PERCENT
            ? [
                [
                  refName,
                  Math.max(0, at - HALF_BAR),
                  Math.min(sizeOf(refName), at + HALF_BAR),
                  [
                    `${samples.size} of ${called.length} samples`,
                    ...(organ ? [organ.text] : []),
                  ].join('. '),
                  Math.round(percent * 10) / 10,
                  organ ? ORGAN : percent >= MOST_PERCENT ? MOST : SOME,
                  organ?.label ?? '',
                ].join('\t'),
              ]
            : []
        })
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
              range: ['#1d4f86', '#d2691e', '#b9c6d3'],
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
