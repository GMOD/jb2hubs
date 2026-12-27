import { resolve } from './util.ts'

import type { RaStanza, TrackDbFile } from '@gmod/ucsc-hub'

const htmlEscapes: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

function escapeHTML(str: string) {
  return str.replaceAll(/[&<>"']/g, c => htmlEscapes[c]!)
}

// `html` is hub-supplied text going into markup that ends up in a published
// config, so it is escaped on both sides of the tag rather than relying on
// whatever sanitizer happens to sit at the far end of a reader
export function createHtmlLink(html: string, trackDbUrl: string): string {
  return `<a href="${escapeHTML(resolve(html, trackDbUrl))}">${escapeHTML(html)}</a>`
}

// A supertrack says `superTrack on`, with or without a visibility. A member may
// name it there instead of in `parent`, as hs1's STRchive does with
// `superTrack strVar pack`.
const isSuperTrack = (superTrack: string) => /^on\b/.test(superTrack)

/**
 * The parent's name; trackDb writes `parent name on` or `parent name off`,
 * older hubs such as VGP's vgp577way write `subTrack` for `parent`, and a
 * supertrack's member may write `superTrack name visibility`.
 */
export function parentOf({
  parent,
  subTrack,
  superTrack = 'on',
}: Record<string, string | undefined>) {
  const named =
    parent ?? subTrack ?? (isSuperTrack(superTrack) ? '' : superTrack)
  return named.split(' ')[0] ?? ''
}

export const parentName = (stanza: RaStanza | undefined) =>
  parentOf(stanza?.data ?? {})

/** The ancestors of a track, outermost first. */
export function extractParentTracks(
  trackName: string,
  trackDb: TrackDbFile,
): RaStanza[] {
  const parents: RaStanza[] = []
  const seen = new Set([trackName])
  let name = parentName(trackDb.data[trackName])
  while (name && !seen.has(name) && trackDb.data[name]) {
    seen.add(name)
    parents.unshift(trackDb.data[name]!)
    name = parentName(trackDb.data[name])
  }
  return parents
}

/** A trackDb setting as the track sees it: its own, else its nearest parent's. */
export function inheritedSetting(
  trackName: string,
  trackDb: TrackDbFile,
  key: string,
) {
  return [
    trackDb.data[trackName],
    ...extractParentTracks(trackName, trackDb).toReversed(),
  ]
    .map(stanza => stanza?.data[key])
    .find(value => value !== undefined)
}

export function isMetaTrack({ data }: RaStanza) {
  return (
    'compositeTrack' in data ||
    'container' in data ||
    'view' in data ||
    (data.superTrack !== undefined && isSuperTrack(data.superTrack))
  )
}

// Chain/Net tracks are legacy UCSC chain/net tracks that we replace with
// our own synteny tracks using PIF format
export function isChainNetTrack(obj: RaStanza) {
  const { shortLabel, longLabel, type } = obj.data
  return (
    (shortLabel?.includes('Chain/Net') ?? false) ||
    (longLabel?.includes('Chain/Net') ?? false) ||
    (type?.startsWith('bigChain') ?? false)
  )
}
