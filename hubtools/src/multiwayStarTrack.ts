import { isAccession } from './chainTracks.ts'
import { isPlainRecord, isStringArray } from './guards.ts'
import { KEY_ROW, lanePitch } from './lanePitch.ts'

import type { JBrowseConfig, Track } from './types.ts'

// a star of fewer pairs than this says nothing its pairwise tracks do not
export const MIN_MATES = 3
// the most lanes a star opens on; the lane picker offers every other mate
const MAX_DEFAULT_LANES = 9

/** the species most readers compare with, near human to far, by UCSC's name */
const FAMILIAR = [
  'Human',
  'Chimp',
  'Orangutan',
  'Rhesus',
  'Marmoset',
  'Mouse',
  'Rat',
  'Rabbit',
  'Dog',
  'Cow',
  'Pig',
  'Horse',
  'Opossum',
  'Chicken',
  'X. tropicalis',
  'Zebrafish',
]

interface Mate {
  name: string
  adapter: Record<string, unknown>
}

/** what a star needs to know about a genome: UCSC's genome list, or nothing */
export interface StarGenome {
  organism?: string
  orderKey?: unknown
  [key: string]: unknown
}

export interface MultiwayStarTrack extends Track {
  type: 'SyntenyTrack'
  name: string
  category: string[]
  assemblyNames: string[]
  adapter: {
    type: 'MultiPairwiseSyntenyAdapter'
    subadapters: Record<string, unknown>[]
    lanes: { name: string; label?: string; group?: string }[]
  }
  displays: Record<string, unknown>[]
}

/**
 * The mate of a `<anchor>_to_<mate>_liftOver` track, as the chain-track
 * builders name them; the chainBridge variant is a second file for the same
 * pair and would draw its lane twice
 */
export function liftOverMateOf(
  track: { trackId: string; assemblyNames: string[] },
  anchor: string,
) {
  const [first, mate] = track.assemblyNames
  return track.trackId.startsWith(`${anchor}_to_`) &&
    track.trackId.endsWith('_liftOver') &&
    first === anchor &&
    mate !== anchor
    ? mate
    : undefined
}

function liftOverMates(config: JBrowseConfig, anchor: string): Mate[] {
  return (config.tracks ?? []).flatMap(track => {
    const { assemblyNames, adapter } = track
    const mate =
      track.type === 'SyntenyTrack' &&
      isStringArray(assemblyNames) &&
      isPlainRecord(adapter)
        ? liftOverMateOf({ trackId: track.trackId, assemblyNames }, anchor)
        : undefined
    return mate !== undefined && isPlainRecord(adapter)
      ? [{ name: mate, adapter }]
      : []
  })
}

const words = (value: unknown) =>
  typeof value === 'string' ? value.split(/\s+/).filter(Boolean) : []

/**
 * The trackDb settings of whichever of the anchor's multiple alignments names
 * the most of these mates among its default species. UCSC curates a
 * `speciesDefaultOn` list and `sGroup_*` clades on every multiz track, in the
 * genome's trackDb whether or not the alignment itself was converted
 */
function speciesSettings(
  alignments: Record<string, unknown>[],
  mates: Set<string>,
) {
  const named = (settings: Record<string, unknown>) =>
    words(settings.speciesDefaultOn).filter(db => mates.has(db)).length
  const ucsc =
    alignments
      .filter(settings => named(settings) > 0)
      .toSorted((a, b) => named(b) - named(a))[0] ?? {}
  const groupOf = new Map<string, string>()
  for (const [key, value] of Object.entries(ucsc)) {
    if (key.startsWith('sGroup_')) {
      const group = key.slice('sGroup_'.length).replaceAll('_', ' ')
      for (const db of words(value)) {
        if (!groupOf.has(db)) {
          groupOf.set(db, group)
        }
      }
    }
  }
  return {
    defaultOn: words(ucsc.speciesDefaultOn),
    groupOf,
    groupOrder: words(ucsc.speciesGroups).map(g => g.replaceAll('_', ' ')),
  }
}

// panTro6 over panTro5: UCSC counts builds in the db name's trailing number
function buildOf(db: string) {
  return Number(/(\d+)$/.exec(db)?.[1] ?? 0)
}

function orderKeyOf(genome: StarGenome | undefined) {
  const key = genome?.orderKey
  return typeof key === 'number' ? key : Number.POSITIVE_INFINITY
}

/**
 * The lanes a star opens on, one per organism in its newest UCSC build: the
 * FAMILIAR species, then what UCSC's multiple alignment of the anchor shows by
 * default, then the rest in UCSC's genome-list order. A mate off that list is a
 * GenArk accession, often another assembly of the anchor's own species, or a
 * genome with no config here, whose lane has no name and no genes: those only
 * make up MIN_MATES.
 */
function defaultLanes(
  mates: Mate[],
  anchor: string,
  genomes: Record<string, StarGenome>,
  defaultOn: string[],
) {
  const organismOf = (name: string) => genomes[name]?.organism ?? name
  const listed = mates.filter(({ name }) => genomes[name] !== undefined)
  const newest = new Map<string, string>()
  for (const { name } of listed) {
    const organism = organismOf(name)
    const held = newest.get(organism)
    if (
      organism !== organismOf(anchor) &&
      (held === undefined || buildOf(name) > buildOf(held))
    ) {
      newest.set(organism, name)
    }
  }
  const byListOrder = [...newest].toSorted(
    ([, a], [, b]) =>
      orderKeyOf(genomes[a]) - orderKeyOf(genomes[b]) || a.localeCompare(b),
  )
  const organisms = new Set([
    ...FAMILIAR,
    ...defaultOn.map(organismOf),
    ...byListOrder.map(([organism]) => organism),
  ])
  const lanes = [...organisms].flatMap(organism => newest.get(organism) ?? [])
  const unlisted = mates
    .map(({ name }) => name)
    .filter(name => genomes[name] === undefined)
    .toSorted((a, b) => Number(isAccession(b)) - Number(isAccession(a)))
  return lanes.length < MIN_MATES
    ? [...lanes, ...unlisted].slice(0, MIN_MATES)
    : lanes.slice(0, MAX_DEFAULT_LANES)
}

/**
 * The trackDb settings of every multiple alignment a config or a trackDb
 * holds for its genome: a converted track's `metadata.ucsc`, and each
 * trackDb entry's parsed settings
 */
export function alignmentSettings(
  config: JBrowseConfig,
  trackDb: Record<string, string>[] = [],
) {
  return [
    ...(config.tracks ?? []).flatMap(track => {
      const { metadata } = track
      return isPlainRecord(metadata) && isPlainRecord(metadata.ucsc)
        ? [metadata.ucsc]
        : []
    }),
    ...trackDb,
  ].filter(settings => typeof settings.speciesDefaultOn === 'string')
}

/**
 * One multi-way synteny track over every liftOver PIF the anchor's config
 * already references: a MultiPairwiseSyntenyAdapter whose children are the
 * pairwise tracks' own adapters, so it hosts nothing new. Its lanes are
 * labelled by organism and grouped by the anchor's multiple-alignment clades,
 * clade by clade, and it opens on `defaultLanes`; the display fetches only the
 * lanes it draws, so the other mates cost nothing until a reader picks them.
 */
export function multiwayStarTrack({
  config,
  assemblyName,
  anchor = assemblyName,
  label,
  genomes,
  labelOf,
  geneTrackId,
  alignments = [],
}: {
  config: JBrowseConfig
  /** the UCSC db name or the GenArk accession, which `genomes` is keyed by */
  assemblyName: string
  /** the config's own assembly name, which the tracks name */
  anchor?: string
  /** a reader's name for the anchor, which the track name puts before `assemblyName` */
  label?: string
  genomes: Record<string, StarGenome>
  /** what the pairwise liftOver track calls a mate, '' when nothing */
  labelOf: (mate: string) => string
  geneTrackId: string | undefined
  /** see `alignmentSettings` */
  alignments?: Record<string, unknown>[]
}): MultiwayStarTrack | undefined {
  const mates = liftOverMates(config, anchor)
  if (mates.length < MIN_MATES) {
    return undefined
  }
  const { defaultOn, groupOf, groupOrder } = speciesSettings(
    alignments,
    new Set(mates.map(mate => mate.name)),
  )
  const rank = (mate: Mate) => {
    const group = groupOf.get(mate.name)
    const index = group === undefined ? -1 : groupOrder.indexOf(group)
    return group === undefined
      ? Number.POSITIVE_INFINITY
      : index < 0
        ? groupOrder.length
        : index
  }
  const ordered = mates.toSorted(
    (a, b) =>
      rank(a) - rank(b) ||
      orderKeyOf(genomes[a.name]) - orderKeyOf(genomes[b.name]) ||
      a.name.localeCompare(b.name),
  )
  const lanes = defaultLanes(ordered, assemblyName, genomes, defaultOn)
  return {
    type: 'SyntenyTrack',
    trackId: `${anchor}_liftOver_multiway`,
    name: `${label ? `${label} (${assemblyName})` : assemblyName} vs ${mates.length} genomes (liftOver, multi-way)`,
    category: ['Pairwise alignments'],
    assemblyNames: [anchor, ...lanes],
    adapter: {
      type: 'MultiPairwiseSyntenyAdapter',
      subadapters: ordered.map(mate => mate.adapter),
      lanes: ordered.map(mate => {
        const mateLabel = labelOf(mate.name)
        const group = groupOf.get(mate.name)
        return {
          name: mate.name,
          ...(mateLabel ? { label: mateLabel } : {}),
          ...(group ? { group } : {}),
        }
      }),
    },
    displays: [
      {
        type: 'MultiWaySyntenyDisplay',
        displayId: `${anchor}_liftOver_multiway-MultiWaySyntenyDisplay`,
        // one lane short, and JBrowse draws no mate's genes, not even in the
        // lanes that fit
        height:
          Math.ceil(
            ((1 + lanes.length) * lanePitch(geneTrackId !== undefined) +
              KEY_ROW) /
              10,
          ) * 10,
        ...(geneTrackId ? { laneGeneTracks: [geneTrackId] } : {}),
      },
    ],
  }
}
