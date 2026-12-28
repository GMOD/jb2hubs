import { isArrayOf, isNumber, isOptional, isShape, isString } from 'hubtools'

import {
  MIN_GROUP,
  OTHER,
  STANDS_OUT,
  isSummarySpec,
} from './sharedBoundaries.ts'
import { isDomainsSpec } from './sharedDomains.ts'

import type { SummarySpec } from './sharedBoundaries.ts'
import type { DomainsSpec } from './sharedDomains.ts'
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
  /**
   * A sample with fewer domains counts in no percent, arc or summary bar. How
   * many a sample has follows how deeply it was sequenced: ENCODE's have 4 to
   * 10,276 on hg38, and the shallow ones lack boundaries nearly every other has.
   * They keep their rows of ticks.
   */
  minCalls?: number
  /** a track of one bar per boundary (sharedBoundaries.ts) */
  summary?: SummarySpec
  /** where domains leave gaps and nest, a third track, of arcs */
  domains?: DomainsSpec
}

export const isEdgesSpec: Guard<EdgesSpec> = isShape({
  groupBy: isString,
  label: isString,
  note: isOptional(isString),
  shareHeight: isNumber,
  minCalls: isOptional(isNumber),
  summary: isOptional(isSummarySpec),
  domains: isOptional(isDomainsSpec),
})

export interface EdgeGroup {
  name: string
  count: number
}

export interface EdgeGroups {
  samples: number
  groups: EdgeGroup[]
}

/** Written beside the files it describes, so the config never disagrees with them. */
export interface EdgePlan {
  /** the rows of ticks */
  all: EdgeGroups
  /** the samples the other tracks count, `minCalls` applied */
  compared: EdgeGroups
}

const isEdgeGroups: Guard<EdgeGroups> = isShape({
  samples: isNumber,
  groups: isArrayOf(isShape({ name: isString, count: isNumber })),
})

export const isEdgePlan: Guard<EdgePlan> = isShape({
  all: isEdgeGroups,
  compared: isEdgeGroups,
})

export interface EdgeSample {
  id: string
  /** `Blood: K562`, which `rows.groups` reads the organ back from */
  name: string
  group: string
  /** its group is one of every second, which have a tint behind their rows */
  shaded: boolean
}

export interface Span {
  refName: string
  start: number
  end: number
}

const UNSPECIFIED = 'Unspecified'

// The names beside the rows say which organ is which, so color only has to show
// where one ends: two shades take turns. UCSC's 16 organ colors hid the edges
// and broke up the stripe of a boundary most samples share.
const INK = '#444'
const TINT = 'rgba(47,109,179,0.1)'
const STRIP = ['#7fa6cf', '#c9d8e8']
const SHARES = ['#5b8dbf', '#8fa9c4']

function shadeOf(shades: string[], i: number) {
  return shades[i % shades.length]!
}

// The callers work in 5 to 40 kb bins
const TICK = 10_000

/** What a feature of the ticks file is: an edge, or a sample's row. */
const EDGE = 'edge'
const SAMPLE = 'sample'
const SHADED = 'shaded'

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
  sources: { id: string; label: string }[],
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
  const groups = [
    ...big.map(([name, count]) => ({ name, count })),
    ...(rest > 0 && big.length > 0 ? [{ name: OTHER, count: rest }] : []),
  ]
  return {
    samples: sources.map((s, i) => {
      const name = names[i]!
      const group = named.has(values[i]!) ? values[i]! : OTHER
      return {
        id: s.id,
        name:
          names.indexOf(name) === names.lastIndexOf(name)
            ? name
            : `${name} (${s.id})`,
        group,
        shaded: groups.findIndex(g => g.name === group) % 2 === 0,
      }
    }),
    groups,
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
 * the second, zooming in on a boundary drops the samples that lack it. It also
 * carries the tint behind every second organ, and is transparent on the others:
 * a filter on the mark would drop their rows.
 */
export function tickLines(
  { id, name, shaded }: EdgeSample,
  edges: Map<string, Set<number>>,
  sizeOf: (refName: string) => number,
) {
  return [...edges]
    .flatMap(([refName, at]) => {
      const size = sizeOf(refName)
      return [
        [refName, 0, size, name, shaded ? SHADED : SAMPLE, id],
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

/** The rows of the percents, the share file's first value columns in order. */
export function shareRows({ samples, groups }: EdgeGroups) {
  return [
    { name: `All samples (${samples})`, color: INK },
    ...groups.map((g, i) => ({
      name: `${g.name} (${g.count})`,
      color: shadeOf(SHARES, i),
    })),
  ]
}

// Ends the name of a column that has a row's percent again where the organ
// differs from the rest, since a bedGraph has no other way to mark one value
const DIFFERS = ' differs'

function differsColumns(organs: EdgeGroup[]) {
  return organs.map(g => `${g.name} (${g.count})${DIFFERS}`)
}

export function shareHeader(groups: EdgeGroups, organs: EdgeGroup[]) {
  return `#${['chrom', 'start', 'end', ...shareRows(groups).map(r => r.name), ...differsColumns(organs)].join('\t')}\n`
}

function escapeRegExp(text: string) {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)
}

/**
 * The ticks' display: one ink for every tick, a tint behind every second group,
 * and beside the rows a strip and each group's name written up its rows.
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
        scale: {
          domain: [EDGE, SHADED, SAMPLE],
          range: [INK, TINT, 'rgba(0,0,0,0)'],
        },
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
                  range: groups.map((_, i) => shadeOf(STRIP, i)),
                },
              },
            ],
          }
        : {}),
    },
  }
}

/**
 * The percents' display, and before it, where some of `organs` are named, one
 * that paints an organ's bar orange where it differs from the rest. That one
 * needs JBrowse 5, so config.json leaves it out. The plain one has a color per
 * row and none per bar, so it hides those columns.
 */
export function shareDisplays(
  trackId: string,
  groups: EdgeGroups,
  organs: EdgeGroup[],
  height: number,
) {
  const rows = shareRows(groups)
  const encoding = { y: { scale: { domainMin: 0, domainMax: 100 } } }
  const arrangement = {
    sort: rows.map(r => r.name),
    colors: Object.fromEntries(rows.map(r => [r.name, r.color])),
  }
  const plain = {
    type: 'LinearWiggleDisplay',
    displayId: `${trackId}-LinearWiggleDisplay`,
    height,
    encoding,
    rows: { field: 'source', ...arrangement },
  }
  if (organs.length === 0) {
    return [plain]
  }
  return [
    {
      type: 'LinearMarkDisplay',
      displayId: `${trackId}-LinearMarkDisplay`,
      height,
      encoding,
      transform: [
        {
          type: 'formula',
          expr: `jexl:replace(feature.source,'${DIFFERS}','')`,
          as: 'row',
        },
      ],
      rows: { field: 'row', ...arrangement },
      marks: [
        { mark: 'bar', encoding: { y: 'score' } },
        {
          mark: 'bar',
          transform: [
            {
              type: 'filter',
              expr: `jexl:feature.source!=feature.row`,
            },
          ],
          encoding: { y: 'score', color: { value: STANDS_OUT } },
        },
      ],
    },
    { ...plain, rows: { ...plain.rows, hidden: differsColumns(organs) } },
  ]
}
