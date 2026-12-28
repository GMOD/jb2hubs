import { isArrayOf, isNumber, isOptional, isShape, isString } from 'hubtools'

import {
  MIN_GROUP,
  ORGAN_DIFFERS,
  OTHER,
  PALE,
  isSummarySpec,
  percentRows,
  subgroupsApart,
} from './sharedBoundaries.ts'
import { isDomainsSpec } from './sharedDomains.ts'

import type { SummarySpec } from './sharedBoundaries.ts'
import type { DomainsSpec } from './sharedDomains.ts'
import type { Guard } from 'hubtools'

/** Some of a group's samples: those with a value of `column` that `match` finds. */
export interface SubgroupSpec {
  of: string
  name: string
  column: string
  match: string
}

const isSubgroupSpec: Guard<SubgroupSpec> = isShape({
  of: isString,
  name: isString,
  column: isString,
  match: isString,
})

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
  /**
   * Samples with this value of a column count in none of them either. Of
   * ENCODE's calls on hg38, 5 are lifted from hg19, and those with 3,000 domains
   * have a fifth of the boundaries most other samples do. `note` says it to a
   * reader, after "those".
   */
  leaveOut?: { column: string; value: string; note: string }
  /** a row of percents each, under their group's */
  subgroups?: SubgroupSpec[]
  /** within a group, and after its subgroups, rows go by this column, then by name */
  rowOrder?: { column: string; values: string[] }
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
  leaveOut: isOptional(
    isShape({ column: isString, value: isString, note: isString }),
  ),
  subgroups: isOptional(isArrayOf(isSubgroupSpec)),
  rowOrder: isOptional(
    isShape({ column: isString, values: isArrayOf(isString) }),
  ),
  summary: isOptional(isSummarySpec),
  domains: isOptional(isDomainsSpec),
})

export interface EdgeGroup {
  name: string
  count: number
}

export interface Subgroup extends EdgeGroup {
  of: string
}

export interface EdgeGroups {
  samples: number
  groups: EdgeGroup[]
  subgroups?: Subgroup[]
}

/** Written beside the files it describes, so the config never disagrees with them. */
export interface EdgePlan {
  /** the rows of ticks, and their names in order where the spec has one */
  all: EdgeGroups & { rows?: string[] }
  /** the samples the other tracks count, `minCalls` and `leaveOut` applied */
  compared: EdgeGroups
}

const groupsShape = {
  samples: isNumber,
  groups: isArrayOf(isShape({ name: isString, count: isNumber })),
  subgroups: isOptional(
    isArrayOf(isShape({ name: isString, count: isNumber, of: isString })),
  ),
}

export const isEdgePlan: Guard<EdgePlan> = isShape({
  all: isShape({ ...groupsShape, rows: isOptional(isArrayOf(isString)) }),
  compared: isShape(groupsShape),
})

export interface EdgeSample {
  id: string
  /** `Blood: K562`, which `rows.groups` reads the organ back from */
  name: string
  /** its organ, `OTHER`, or `FEW_CALLS` where the other tracks leave it out */
  group: string
  subgroup?: string
  /** its group is one of every second, which have a tint behind their rows */
  shaded: boolean
}

export interface Span {
  refName: string
  start: number
  end: number
}

const UNSPECIFIED = 'Unspecified'
// Among the other rows, a blank for want of data reads as a boundary not there
export const FEW_CALLS = 'Few calls'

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
 * `calls` is how many domains a source has, for `minCalls`.
 */
export function planEdges(
  sources: { id: string; label: string; calls: number }[],
  table: Map<string, Map<string, string>>,
  { groupBy, minCalls = 0, leaveOut, subgroups = [], rowOrder }: PlanSpec,
): { samples: EdgeSample[]; plan: EdgePlan } {
  if (!sources.some(s => table.get(s.id)?.get(groupBy))) {
    throw new Error(`no source has a ${groupBy} in the metadata table`)
  }
  const cell = (id: string, column: string) => table.get(id)?.get(column) ?? ''
  const rows = sources.map(s => {
    const organ = cell(s.id, groupBy) || UNSPECIFIED
    return {
      ...s,
      organ,
      counted:
        s.calls >= minCalls &&
        !(leaveOut && cell(s.id, leaveOut.column) === leaveOut.value),
      subgroup: subgroups.find(
        g =>
          g.of === organ && new RegExp(g.match, 'u').test(cell(s.id, g.column)),
      )?.name,
    }
  })
  const counted = rows.filter(r => r.counted)
  const counts = new Map<string, number>()
  for (const { organ } of counted) {
    counts.set(organ, (counts.get(organ) ?? 0) + 1)
  }
  const big = [...counts]
    .filter(([organ, n]) => n >= MIN_GROUP && organ !== UNSPECIFIED)
    .toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  const named = new Set(big.map(([organ]) => organ))
  const rest = counted.filter(r => !named.has(r.organ)).length
  const groups = [
    ...big.map(([name, count]) => ({ name, count })),
    ...(rest > 0 && big.length > 0 ? [{ name: OTHER, count: rest }] : []),
  ]
  const few = rows.length - counted.length
  const bands = [
    ...groups,
    ...(few > 0 && big.length > 0 ? [{ name: FEW_CALLS, count: few }] : []),
  ]
  const names = rows.map(r =>
    r.counted
      ? `${r.organ}: ${r.label}`
      : `${FEW_CALLS}: ${r.label} (${r.organ})`,
  )
  const samples = rows.map((r, i) => {
    const name = names[i]!
    const group = !r.counted ? FEW_CALLS : named.has(r.organ) ? r.organ : OTHER
    return {
      id: r.id,
      name:
        names.indexOf(name) === names.lastIndexOf(name)
          ? name
          : `${name} (${r.id})`,
      group,
      ...(r.counted && r.subgroup !== undefined
        ? { subgroup: r.subgroup }
        : {}),
      shaded: bands.findIndex(g => g.name === group) % 2 === 0,
    }
  })
  for (const { name } of subgroups) {
    if (!samples.some(s => s.subgroup === name)) {
      throw new Error(`no counted sample is in the subgroup ${name}`)
    }
  }
  return {
    samples,
    plan: {
      all: {
        samples: samples.length,
        groups: bands,
        ...(rowOrder
          ? {
              rows: orderRows(samples, bands, subgroups, s =>
                rowOrder.values.indexOf(cell(s.id, rowOrder.column)),
              ),
            }
          : {}),
      },
      compared: {
        samples: counted.length,
        groups,
        ...(subgroups.length > 0
          ? {
              subgroups: subgroups.map(({ name, of }) => ({
                name,
                of,
                count: samples.filter(s => s.subgroup === name).length,
              })),
            }
          : {}),
      },
    },
  }
}

type PlanSpec = Pick<
  EdgesSpec,
  'groupBy' | 'minCalls' | 'leaveOut' | 'subgroups' | 'rowOrder'
>

function orLast(i: number) {
  return i === -1 ? Number.MAX_SAFE_INTEGER : i
}

/**
 * The rows' names, by group, subgroup, `rankOf` and name. Clustering them on
 * their boundaries was tried on 2026-12-28 and dropped: in each organ it put the
 * samples called on a 10 kb grid on one side and those on a 5 kb grid on the
 * other, a setting ENCODE's table does not give.
 */
function orderRows(
  samples: EdgeSample[],
  bands: EdgeGroup[],
  subgroups: SubgroupSpec[],
  rankOf: (sample: EdgeSample) => number,
) {
  const keys = (s: EdgeSample) => [
    bands.findIndex(g => g.name === s.group),
    orLast(subgroups.findIndex(g => g.name === s.subgroup)),
    orLast(rankOf(s)),
  ]
  return samples
    .map(s => ({ name: s.name, key: keys(s) }))
    .toSorted(
      (a, b) =>
        a.key.map((k, i) => k - b.key[i]!).find(d => d !== 0) ??
        a.name.localeCompare(b.name),
    )
    .map(s => s.name)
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
export function shareRows(plan: EdgeGroups) {
  return [
    `All samples (${plan.samples})`,
    ...percentRows(plan).map(g => rowName(g)),
  ]
}

function rowName(g: EdgeGroup | Subgroup) {
  return `${'of' in g ? `${g.of}: ` : ''}${g.name} (${g.count})`
}

// Ends the name of a column that has a row's percent again where the group
// differs from the rest, since a bedGraph has no other way to mark one value
const DIFFERS = ' differs'

function differsColumns(marked: EdgeGroup[]) {
  return marked.map(g => `${rowName(g)}${DIFFERS}`)
}

export function shareHeader(groups: EdgeGroups, marked: EdgeGroup[]) {
  return `#${['chrom', 'start', 'end', ...shareRows(groups), ...differsColumns(marked)].join('\t')}\n`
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
  { groups, rows }: EdgePlan['all'],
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
      ...(rows ? { sort: rows } : {}),
      ...(groups.length > 0
        ? {
            groups: groups.map(({ name }) => ({
              match:
                name === OTHER
                  ? `^(?!${FEW_CALLS}: )`
                  : `^${escapeRegExp(name)}: `,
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

/** Paints a row's bar again, in a color with a line in the key, where it differs. */
function differingBars(which: string, color: { value: string; name: string }) {
  return {
    mark: 'bar',
    transform: [
      {
        type: 'filter',
        expr: `jexl:feature.source!=feature.row && ${which}`,
      },
    ],
    encoding: { y: 'score', color },
  }
}

/**
 * The percents' display, and before it, where some groups are `marked`, one that
 * colors a group's bar where it differs, an organ from all other samples and a
 * subgroup from the other. It leaves every other bar pale, since a color per row
 * was read as having a meaning. It needs JBrowse 5, so config.json leaves it
 * out. The plain one has a color per row and none per bar, so it hides those
 * columns, and its rows touch, so two shades take turns.
 */
export function shareDisplays(
  trackId: string,
  groups: EdgeGroups,
  marked: EdgeGroup[],
  height: number,
) {
  const rows = shareRows(groups)
  const plain = {
    type: 'LinearWiggleDisplay',
    displayId: `${trackId}-LinearWiggleDisplay`,
    height,
    encoding: { y: { scale: { domainMin: 0, domainMax: 100 } } },
    rows: {
      field: 'source',
      sort: rows,
      colors: Object.fromEntries(
        rows.map((row, i) => [row, i === 0 ? INK : shadeOf(SHARES, i - 1)]),
      ),
    },
  }
  if (marked.length === 0) {
    return [plain]
  }
  const { subgroups = [] } = groups
  return [
    {
      type: 'LinearMarkDisplay',
      displayId: `${trackId}-LinearMarkDisplay`,
      height,
      // Room over a full bar, or two rows at 100% read as one tall one. The axis
      // is off since it would then say 115, once a row
      encoding: {
        y: { scale: { domainMin: 0, domainMax: 115 }, axis: { show: false } },
      },
      transform: [
        {
          type: 'formula',
          expr: `jexl:replace(feature.source,'${DIFFERS}','')`,
          as: 'row',
        },
      ],
      rows: {
        field: 'row',
        sort: rows,
        colors: Object.fromEntries(rows.map(row => [row, PALE])),
        axis: { grid: true },
      },
      marks: [
        { mark: 'bar', encoding: { y: 'score' } },
        differingBars(`!includes(feature.row,': ')`, ORGAN_DIFFERS),
        ...(subgroups.length > 0
          ? [
              differingBars(
                `includes(feature.row,': ')`,
                subgroupsApart(subgroups),
              ),
            ]
          : []),
      ],
    },
    { ...plain, rows: { ...plain.rows, hidden: differsColumns(marked) } },
  ]
}
