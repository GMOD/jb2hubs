import { addRelativeUris } from '@jbrowse/core/util/addRelativeUris'
import {
  checked,
  isArrayOf,
  isOptional,
  isRecord,
  isShape,
  isString,
  isStringArray,
} from 'hubtools/guards'
import { lanePitch } from 'hubtools/lanePitch'

import { isUnder } from './urlUnder.ts'

import type { LanesQuery } from './lanesQuery.ts'

const CONFIG_DEADLINE_MS = 15_000
const PLUGIN_ROOT = 'https://jbrowse.org/plugins/'
const LANES_DISPLAY = 'MultiWaySyntenyDisplay'

// In the page's rows red is what a haplotype skips, pale red a stretch that is
// shorter there and orange an inversion. JBrowse's own band between two lanes
// that run the same way is pale red too, and read as a loss; here it is grey,
// and the rows' own orange where one of the two is turned round
const BANDS = {
  encoding: {
    opacity: 1,
    color: {
      field: 'strand',
      scale: { domain: ['1', '-1'], range: ['#ebebeb', '#ff7f00'] },
    },
  },
}

const isConfig = isShape({
  plugins: isOptional(
    isArrayOf(isShape({ name: isString, esmUrl: isOptional(isString) })),
  ),
  assemblies: isArrayOf(
    isShape({ name: isString, aliases: isOptional(isStringArray) }),
  ),
  tracks: isArrayOf(
    isShape({
      trackId: isString,
      assemblyNames: isStringArray,
      displays: isOptional(isArrayOf(isShape({ type: isString }))),
    }),
  ),
})

export class ConfigUnreadable extends Error {
  constructor(url: string, status: number) {
    super(`${url} answered ${status}`)
    this.name = 'ConfigUnreadable'
  }
}

// The config, read fresh (`fetchConfig`), has no lanes track of the name the
// page asks for: the config the page names was not uploaded with that track,
// or the page asks for one by a name it does not have. A reload reads the
// same config, so it helps neither.
export class ConfigLacksLanes extends Error {
  constructor(url: string, trackId: string) {
    super(`${url} has no ${LANES_DISPLAY} on a track ${trackId}`)
    this.name = 'ConfigLacksLanes'
  }
}

// Revalidated on every read: the hosted config has no Cache-Control, so a
// browser would otherwise serve a copy by its own guess at freshness, and a
// copy from before a track was added reads as a config without the track.
export async function fetchConfig(url: string) {
  const res = await fetch(url, {
    cache: 'no-cache',
    signal: AbortSignal.timeout(CONFIG_DEADLINE_MS),
  })
  if (!res.ok) {
    throw new ConfigUnreadable(url, res.status)
  }
  const json: unknown = await res.json()
  if (isRecord(json)) {
    addRelativeUris(json, new URL(url))
  }
  return json
}

// Whether the display prints a row's name over its genes (`labels.lanes`)
function overlaysNames(display: object) {
  const labels = 'labels' in display ? display.labels : undefined
  const lanes = isRecord(labels) ? labels.lanes : undefined
  return isRecord(lanes) && lanes.placement === 'overlay'
}

// The display's own label settings, its rows' names moved above the rows
const labelsAbove = (display: object) => ({
  ...('labels' in display && isRecord(display.labels) ? display.labels : {}),
  lanes: { placement: 'above' },
})

// The genome a span names: `{HG01123#2}CM089095.1` is one contig of it, as the
// display writes a row where `rows.field` is `refName`
const genomeOf = (lane: string) => /^\{([^}]+)\}/.exec(lane)?.[1] ?? lane

// The names alone where they print above their rows: the display writes the
// contig and its coordinates after each, which take the width a phone has. It
// keys a row by any name its assembly goes by, so each has its rule. It clips a
// name to a box as tall as its font size, which cuts the tails off g and p, so
// only the sides are clipped here.
// The square of colour a row carries before its name, the same one the map
// beside the graph shows for that row, so a reader can see which row above is
// which row below. Painted into the name's own box, so no element is added and
// nothing moves but the 12 px it takes
const swatched = (colour: string | undefined) =>
  colour === undefined
    ? ''
    : `padding-left:12px;background:linear-gradient(${colour},${colour}) left center/8px 8px no-repeat`

export function bareNamesCss(
  assemblies: readonly { name: string; aliases?: string[] }[],
  labels: Readonly<Record<string, unknown>>,
  colours: Readonly<Record<string, string>> = {},
) {
  return assemblies
    .flatMap(({ name, aliases = [] }) => {
      const names = [name, ...aliases]
      const label = names.map(n => labels[n]).find(isString)
      const paint = swatched(names.map(n => colours[n]).find(isString))
      return label === undefined
        ? []
        : names
            .flatMap(n => [
              `=${JSON.stringify(`multiway-lane-label-${n}`)}`,
              // a row that is one contig of the genome (`genomeOf`)
              `^=${JSON.stringify(`multiway-lane-label-{${n}}`)}`,
            ])
            .map(match => {
              const at = `.names-above [data-testid${match}]`
              return `${at}{font-size:0;overflow:clip visible!important}${at}::before{font-size:10px;content:${JSON.stringify(label)}${paint ? `;${paint}` : ''}}`
            })
    })
    .join('\n')
}

export function lanesConfig(
  json: unknown,
  query: LanesQuery,
  namesAbove = false,
) {
  const config = checked(json, isConfig, query.config)
  const [anchor] = config.assemblies
  const lanesTrack = config.tracks.find(t => t.trackId === query.trackId)
  const lanesDisplay = lanesTrack?.displays?.find(d => d.type === LANES_DISPLAY)
  if (!anchor || !lanesTrack || !lanesDisplay) {
    throw new ConfigLacksLanes(query.config, query.trackId)
  }
  const anchorNames = new Set([anchor.name, ...(anchor.aliases ?? [])])
  const haplotypes = query.lanes.map(l => l.haplotype)
  const stray = Object.keys(query.spans ?? {}).find(
    lane => !anchorNames.has(lane) && !haplotypes.includes(genomeOf(lane)),
  )
  if (stray !== undefined) {
    throw new Error(
      `a span names ${stray}, neither a lane asked for nor ${anchor.name}`,
    )
  }
  const wanted = new Set(haplotypes.filter(h => !anchorNames.has(h)))
  const laneAssemblies = config.assemblies.filter(
    a =>
      a !== anchor && [a.name, ...(a.aliases ?? [])].some(n => wanted.has(n)),
  )
  const kept = new Set([anchor.name, ...laneAssemblies.map(a => a.name)])
  // The display's own rows, then every rows setting the page sends: its
  // lanes, labels, order and spans. A lane naming the anchor counts once. The
  // display's own labels stay where the page sends none, so a config can name
  // the reference's row, which the page never lists.
  const ownRows =
    'rows' in lanesDisplay && isRecord(lanesDisplay.rows)
      ? lanesDisplay.rows
      : {}
  const ownLabels = isRecord(ownRows.labels) ? ownRows.labels : {}
  const rows = {
    // One lane alone would be read against the reference, under a badge that
    // says so, where two are each read against the one above
    field: 'assembly',
    ...ownRows,
    kept: haplotypes,
    labels: {
      ...ownLabels,
      ...(query.reference ? { [anchor.name]: query.reference } : {}),
      ...Object.fromEntries(query.lanes.map(l => [l.haplotype, l.label])),
    },
    ...(query.sort
      ? { sort: query.sort }
      : query.first
        ? { sort: [query.first] }
        : {}),
    ...(query.spans ? { spans: query.spans } : {}),
  }
  return {
    namesOverGenes: overlaysNames(lanesDisplay),
    labels: rows.labels,
    plugins: (config.plugins ?? []).flatMap(({ name, esmUrl }) =>
      esmUrl && isUnder(esmUrl, PLUGIN_ROOT) ? [{ name, esmUrl }] : [],
    ),
    assemblies: [anchor, ...laneAssemblies],
    tracks: [
      ...config.tracks.filter(
        t =>
          t !== lanesTrack &&
          t.assemblyNames.length === 1 &&
          t.assemblyNames.every(n => kept.has(n)),
      ),
      {
        ...lanesTrack,
        assemblyNames: [...kept],
        displays: [
          {
            // a track with band colours of its own keeps them
            ribbons: BANDS,
            ...lanesDisplay,
            rows,
            ...(namesAbove ? { labels: labelsAbove(lanesDisplay) } : {}),
            height: (query.rowHeight ?? lanePitch(true)) * (wanted.size + 1),
            legend: { show: false },
            // ticks along each lane with no number on them, which tell a reader
            // nothing
            axis: { show: false },
          },
        ],
      },
    ],
  }
}
