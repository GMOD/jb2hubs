import { isArrayOf, isNumber, isOptional, isShape, isString } from 'hubtools'

import type { Guard } from 'hubtools'

/**
 * How a family whose sources are domain calls (TADs) is drawn. Domains abut, so
 * a row of them is a solid bar; what tells samples apart is where their edges
 * fall. The family makes two tracks: a tick per edge with a row per sample,
 * banded by `groupBy`, and the percent of each group's samples with an edge
 * there. `groupBy` is a column of the composite's `metaDataUrl` table.
 */
export interface EdgesSpec {
  groupBy: string
  label: string
  /** what a reader has to know before comparing samples */
  note?: string
  shareHeight: number
}

export const isEdgesSpec: Guard<EdgesSpec> = isShape({
  groupBy: isString,
  label: isString,
  note: isOptional(isString),
  shareHeight: isNumber,
})

export interface EdgeGroup {
  name: string
  count: number
  color: string
}

/** Written beside the files it describes, so the config never disagrees with them. */
export interface EdgeGroups {
  samples: number
  groups: EdgeGroup[]
}

export const isEdgeGroups: Guard<EdgeGroups> = isShape({
  samples: isNumber,
  groups: isArrayOf(
    isShape({ name: isString, count: isNumber, color: isString }),
  ),
})

export interface EdgeSample {
  id: string
  /** `Blood: K562`, which `rows.groups` reads the organ back from */
  name: string
  group: string
}

export interface Span {
  refName: string
  start: number
  end: number
}

// A percent of fewer samples says little, so smaller groups share one
const MIN_GROUP = 5
const OTHER = 'Other'
const OTHER_COLOR = '#c4c4c4'
const ALL_COLOR = '#333333'
const UNSPECIFIED = 'Unspecified'

// The callers work in 5 to 40 kb bins
const TICK = 10_000
const BIN = 25_000

/** What a feature of the ticks file is: a sample's is there, and unseen. */
const EDGE = 'edge'
const SAMPLE = 'sample'

export function parseTable(tsv: string, key: string) {
  const [header = [], ...rows] = tsv
    .trimEnd()
    .split('\n')
    .map(line => line.split('\t'))
  const at = header.indexOf(key)
  if (at === -1) {
    throw new Error(`the metadata table has no ${key} column`)
  }
  return new Map(
    rows.map(row => [
      row[at] ?? '',
      new Map(header.map((column, i) => [column, row[i] ?? ''])),
    ]),
  )
}

/**
 * Names each source for its row and puts it in a group, largest group first.
 */
export function planEdges(
  sources: { id: string; label: string; color?: string }[],
  table: Map<string, Map<string, string>>,
  groupBy: string,
): { samples: EdgeSample[]; groups: EdgeGroup[] } {
  if (!sources.some(s => table.get(s.id)?.get(groupBy))) {
    throw new Error(`no source has a ${groupBy} in the metadata table`)
  }
  const values = sources.map(s => {
    const value = table.get(s.id)?.get(groupBy)
    return value === undefined || value === '' ? UNSPECIFIED : value
  })
  const counts = new Map<string, number>()
  for (const value of values) {
    counts.set(value, (counts.get(value) ?? 0) + 1)
  }
  const big = [...counts]
    .filter(([value, n]) => n >= MIN_GROUP && value !== UNSPECIFIED)
    .toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  const named = new Set(big.map(([value]) => value))
  const rest = values.filter(value => !named.has(value)).length
  const names = sources.map((s, i) => `${values[i]}: ${s.label}`)
  return {
    samples: sources.map((s, i) => {
      const name = names[i]!
      return {
        id: s.id,
        name:
          names.indexOf(name) === names.lastIndexOf(name)
            ? name
            : `${name} (${s.id})`,
        group: named.has(values[i]!) ? values[i]! : OTHER,
      }
    }),
    groups: [
      ...big.map(([name, count]) => ({
        name,
        count,
        color: `rgb(${sources[values.indexOf(name)]?.color ?? '136,136,136'})`,
      })),
      ...(rest > 0 && big.length > 0
        ? [{ name: OTHER, count: rest, color: OTHER_COLOR }]
        : []),
    ],
  }
}

/** A sample's edges, once each: two domains that abut share one. */
export function edgesOf(spans: Span[]) {
  const edges = new Map<string, Set<number>>()
  for (const { refName, start, end } of spans) {
    const at = edges.get(refName) ?? new Set()
    edges.set(refName, at.add(start).add(end))
  }
  return edges
}

export function ticksHeader(idColumn: string) {
  return `#${['chrom', 'chromStart', 'chromEnd', 'name', 'kind', idColumn].join('\t')}\n`
}

/**
 * A tick per edge, and one feature across each chromosome the sample has calls
 * on. JBrowse draws no row for a sample with nothing drawn in view, so without
 * the second, zooming in on a boundary drops the samples that lack it. A filter
 * on the mark drops them too, so it is drawn, transparent.
 */
export function tickLines(
  { id, name }: EdgeSample,
  edges: Map<string, Set<number>>,
  sizeOf: (refName: string) => number,
) {
  return [...edges]
    .flatMap(([refName, at]) => {
      const size = sizeOf(refName)
      return [
        [refName, 0, size, name, SAMPLE, id],
        ...[...at].map(p => [
          refName,
          Math.max(0, p - TICK),
          Math.min(size, p + TICK),
          name,
          EDGE,
          id,
        ]),
      ]
    })
    .map(fields => `${fields.join('\t')}\n`)
    .join('')
}

/**
 * Counts, per bin and group, the samples with an edge in the bin or either
 * neighbour: two callers' bins put one boundary up to a bin apart.
 */
export class EdgeShares {
  private counts = new Map<string, Map<number, number[]>>()

  private groups: EdgeGroup[]

  constructor(groups: EdgeGroup[]) {
    this.groups = groups
  }

  add(group: string, edges: Map<string, Set<number>>) {
    const column = this.groups.findIndex(g => g.name === group)
    for (const [refName, at] of edges) {
      const bins = new Set(
        [...at].flatMap(p => {
          const bin = Math.round(p / BIN)
          return [bin - 1, bin, bin + 1]
        }),
      )
      const byBin = this.counts.get(refName) ?? new Map<number, number[]>()
      this.counts.set(refName, byBin)
      for (const bin of bins) {
        const row =
          byBin.get(bin) ??
          Array.from({ length: this.groups.length + 1 }, () => 0)
        row[0]!++
        if (column !== -1) {
          row[column + 1]!++
        }
        byBin.set(bin, row)
      }
    }
  }

  lines(samples: number, sizeOf: (refName: string) => number) {
    const totals = [samples, ...this.groups.map(g => g.count)]
    return [...this.counts]
      .flatMap(([refName, byBin]) =>
        [...byBin].flatMap(([bin, row]) => {
          const start = Math.max(0, bin * BIN - BIN / 2)
          const end = Math.min(sizeOf(refName), bin * BIN + BIN / 2)
          const percents = row.map((n, i) =>
            String(Math.round((1000 * n) / totals[i]!) / 10),
          )
          return start < end
            ? [[refName, start, end, ...percents].join('\t')]
            : []
        }),
      )
      .map(line => `${line}\n`)
      .join('')
  }
}

/** The share file's rows, its header's value columns in order. */
export function shareRows({ samples, groups }: EdgeGroups) {
  return [
    { name: `All samples (${samples})`, color: ALL_COLOR },
    ...groups.map(g => ({ name: `${g.name} (${g.count})`, color: g.color })),
  ]
}

export function shareHeader(groups: EdgeGroups) {
  return `#${['chrom', 'start', 'end', ...shareRows(groups).map(r => r.name)].join('\t')}\n`
}

function escapeRegExp(text: string) {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)
}

/**
 * The ticks' display: one ink for every tick, and beside the rows a color strip
 * and each group's name written up its rows.
 */
export function ticksDisplay(
  trackId: string,
  { groups }: EdgeGroups,
  height: number | undefined,
) {
  return {
    type: 'LinearMultiRowFeatureDisplay',
    displayId: `${trackId}-LinearMultiRowFeatureDisplay`,
    ...(height === undefined ? {} : { height }),
    encoding: {
      color: {
        field: 'kind',
        scale: { domain: [EDGE, SAMPLE], range: ['#444', 'rgba(0,0,0,0)'] },
      },
    },
    legend: { show: false },
    ...(groups.length > 0 ? { facet: 'group' } : {}),
    rows: {
      field: 'name',
      ...(groups.length > 0
        ? {
            groups: groups.map(({ name }) => ({
              match: name === OTHER ? '.' : `^${escapeRegExp(name)}: `,
              group: name,
            })),
            annotations: [
              {
                field: 'group',
                scale: {
                  domain: groups.map(g => g.name),
                  range: groups.map(g => g.color),
                },
              },
            ],
          }
        : {}),
    },
  }
}

export function shareDisplay(
  trackId: string,
  groups: EdgeGroups,
  height: number,
) {
  const rows = shareRows(groups)
  return {
    type: 'LinearWiggleDisplay',
    displayId: `${trackId}-LinearWiggleDisplay`,
    height,
    encoding: { y: { scale: { domainMin: 0, domainMax: 100 } } },
    rows: {
      field: 'source',
      sort: rows.map(r => r.name),
      colors: Object.fromEntries(rows.map(r => [r.name, r.color])),
    },
  }
}
