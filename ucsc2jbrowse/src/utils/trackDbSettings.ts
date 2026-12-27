import { parentOf, splitOnFirst } from 'hubtools'

import type { TrackDbEntry } from '../types.ts'

/**
 * A trackDb entry's `settings` blob as a key -> value record: one setting per
 * line, the key running up to the first space, blank lines dropped.
 *
 * Three modules had their own copy of this loop (the big-file walk, the
 * multiWig folder and the metadata step), two of them reaching the same shape
 * through a cast.
 */
export function parseTrackDbSettings(settings: string): Record<string, string> {
  return Object.fromEntries(
    settings
      .split('\n')
      .map(line => splitOnFirst(line, ' '))
      .filter(([key]) => !!key),
  )
}

/** The parent track's name, however trackDb writes it, or undefined. */
export const parentTrackName = (settings: Record<string, string>) =>
  parentOf(settings) || undefined

/** A table's name and its parents' names, nearest first. */
export function trackDbLineage(
  tracksDb: Record<string, TrackDbEntry>,
  tableName: string,
): string[] {
  const entry = tracksDb[tableName]
  const parent = entry
    ? parentTrackName(parseTrackDbSettings(entry.settings))
    : undefined
  return [
    tableName,
    ...(parent && parent !== tableName ? trackDbLineage(tracksDb, parent) : []),
  ]
}

/** A trackDb setting as the track sees it: its own, else its nearest parent's. */
export function inheritedTrackDbSetting(
  tracksDb: Record<string, TrackDbEntry>,
  tableName: string,
  key: string,
): string | undefined {
  const entry = tracksDb[tableName]
  if (!entry) {
    return undefined
  }
  const settings = parseTrackDbSettings(entry.settings)
  const parent = parentTrackName(settings)
  return (
    settings[key] ??
    (parent ? inheritedTrackDbSetting(tracksDb, parent, key) : undefined)
  )
}
