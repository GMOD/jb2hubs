import { isNumber, isShape, isString } from 'hubtools'

import type { Span } from './combinedEdges.ts'
import type { Guard } from 'hubtools'

/**
 * An arc track over the domains several samples share, for a set whose domains
 * leave gaps and nest. A tick per edge cannot say there which start goes with
 * which end; where domains tile the chromosome, each is the space between two
 * ticks and arcs add nothing.
 */
export interface DomainsSpec {
  label: string
  height: number
  /** a domain fewer of the samples share gets no arc */
  minPercent: number
}

export const isDomainsSpec: Guard<DomainsSpec> = isShape({
  label: isString,
  height: isNumber,
  minPercent: isNumber,
})

interface Call {
  sample: string
  group: string
  start: number
  end: number
}

// Two calls with both ends this close are one domain, called by two samples
const BIN = 25_000
// Calls one sample makes alone outnumber the shared ones, and hide them
const MIN_SAMPLES = 2

/**
 * The percents where an arc's color changes. A ramp of one blue left thin arcs
 * looking alike, and so did three blues, so each step has a hue of its own. The
 * yellow stays clear of the orange that marks an organ in the summary above.
 */
const STEPS = [30, 40, 50, 60]
const STEP_COLORS = ['#3a4fc4', '#1597c9', '#2fa84f', '#dcb900', '#d7261e']

function stepNames(steps: number[]) {
  return [
    `Under ${steps[0]}%`,
    ...steps.slice(1).map((to, i) => `${steps[i]} to ${to}%`),
    `${steps.at(-1)}% or more`,
  ]
}

function median(values: number[]) {
  return values.toSorted((a, b) => a - b)[values.length >> 1]!
}

function samplesOf(calls: Call[]) {
  return new Map(calls.map(c => [c.sample, c.group]))
}

/** `Blood 9, Heart 3`, most samples first. */
function groupCounts(samples: Map<string, string>) {
  const counts = new Map<string, number>()
  for (const group of samples.values()) {
    counts.set(group, (counts.get(group) ?? 0) + 1)
  }
  return [...counts]
    .toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([group, n]) => `${group} ${n}`)
    .join(', ')
}

/**
 * The calls of one chromosome as domains: the pair of bins most samples call
 * takes the calls a bin away at either end, then the next pair left does.
 */
export function mergeCalls(calls: Call[]) {
  const cells = new Map<string, { a: number; b: number; calls: Call[] }>()
  for (const call of calls) {
    const a = Math.round(call.start / BIN)
    const b = Math.round(call.end / BIN)
    const cell = cells.get(`${a},${b}`) ?? { a, b, calls: [] }
    cells.set(`${a},${b}`, cell)
    cell.calls.push(call)
  }
  const size = new Map(
    [...cells].map(([key, cell]) => [key, samplesOf(cell.calls).size]),
  )
  const order = [...cells].toSorted(
    ([k1, c1], [k2, c2]) =>
      size.get(k2)! - size.get(k1)! || c1.a - c2.a || c1.b - c2.b,
  )
  return order.flatMap(([key, { a, b }]) => {
    if (!cells.has(key)) {
      return []
    }
    const near = [-1, 0, 1].flatMap(da =>
      [-1, 0, 1].flatMap(db => {
        const at = `${a + da},${b + db}`
        const found = cells.get(at)?.calls ?? []
        cells.delete(at)
        return found
      }),
    )
    return [
      {
        start: median(near.map(c => c.start)),
        end: median(near.map(c => c.end)),
        samples: samplesOf(near),
      },
    ]
  })
}

/** Gathers each sample's calls, and writes the domains enough samples share. */
export class SharedDomains {
  private calls = new Map<string, Call[]>()

  add(sample: string, group: string, spans: Span[]) {
    for (const { refName, start, end } of spans) {
      const calls = this.calls.get(refName) ?? []
      this.calls.set(refName, calls)
      calls.push({ sample, group, start, end })
    }
  }

  /** A percent is of the samples with calls on that chromosome. */
  lines(minPercent: number) {
    return [...this.calls]
      .flatMap(([refName, calls]) => {
        const called = samplesOf(calls).size
        return mergeCalls(calls).flatMap(({ start, end, samples }) => {
          const n = samples.size
          const percent = (100 * n) / called
          return n >= MIN_SAMPLES && percent >= minPercent
            ? [
                [
                  refName,
                  start,
                  end,
                  `${n} of ${called} samples: ${groupCounts(samples)}`,
                  Math.round(percent * 10) / 10,
                ].join('\t'),
              ]
            : []
        })
      })
      .map(line => `${line}\n`)
      .join('')
  }
}

export const DOMAINS_HEADER = `#${['chrom', 'chromStart', 'chromEnd', 'name', 'percent'].join('\t')}\n`

/** The link keeps its default shape: v5.0.0-beta.22 refuses `nested`. */
export function domainsDisplay(trackId: string, height: number) {
  return {
    type: 'LinearMarkDisplay',
    displayId: `${trackId}-LinearMarkDisplay`,
    height,
    // without it, hovering an arc says no more than its span and percent
    tooltip: 'name',
    marks: [
      {
        mark: 'link',
        encoding: {
          color: {
            field: 'percent',
            scale: {
              type: 'threshold',
              domain: STEPS,
              range: STEP_COLORS,
              names: stepNames(STEPS),
            },
            legend: { title: 'Share of samples', descending: true },
          },
          strokeWidth: 2.5,
        },
      },
    ],
  }
}
