// What kind of mark PangenomeMap.tsx draws for a change, and the key entries
// for the kinds a map draws.

import { placement } from './pangenomeMapLayout.ts'
import { gains } from './pangenomeMarks.ts'
import { asMuchReplaced } from './pangenomePanels.ts'

import type { FormMark } from './pangenomeMarks.ts'
import type { ParsedRegion } from './pangenomeRegion.ts'

// A pale block narrower than this many pixels draws as a tick with an edge: a
// gain at a 1 bp site was 3 px at 30% opacity.
export const TICK_UNDER_PX = 4

const banded = (m: FormMark) => m.kind === 'replacement' || m.kind === 'net'

export const drawsAsTick = (
  m: FormMark,
  region: ParsedRegion,
  trackPx: number,
) =>
  (banded(m) || m.kind === 'deletion') &&
  placement(m, region).width * trackPx < TICK_UNDER_PX

export function markLook(m: FormMark, tick = false) {
  const band = `replacement ${gains(m) ? 'gain' : 'loss'}`
  return asMuchReplaced(m)
    ? 'replacement even'
    : banded(m)
      ? tick
        ? `${band} point`
        : band
      : m.kind === 'deletion' && tick
        ? 'deletion point'
        : m.kind
}

// `colour` is that of the look that stands for it in the key. A skip and a
// stretch that is shorter have one, as in JBrowse's synteny views, and so have
// what is added and what is longer: in the gene rows the shape tells them apart,
// a skip and an addition each coming to a point
const LEGEND = [
  { look: 'deletion', colour: 'deletion', says: 'skips' },
  { look: 'deletion point', colour: 'deletion', says: 'skips' },
  { look: 'replacement loss', colour: 'deletion', says: 'shorter here' },
  { look: 'replacement loss point', colour: 'deletion', says: 'shorter here' },
  { look: 'insertion', colour: 'insertion', says: 'adds' },
  { look: 'replacement gain', colour: 'insertion', says: 'longer here' },
  { look: 'replacement gain point', colour: 'insertion', says: 'longer here' },
  { look: 'duplication', colour: 'duplication', says: 'duplicated stretch' },
  { look: 'inversion', colour: 'inversion', says: 'inversion' },
  {
    look: 'replacement even',
    colour: 'replacement even',
    says: 'about the same length here, sequence not compared',
  },
  { look: 'uncalled', colour: 'uncalled', says: 'unknown' },
  // In the gene rows alone. The graph has no alignment there, or the display
  // leaves out a part of the row that stands far from the rest
  { look: 'blank', colour: 'blank', says: 'no alignment shown' },
]

// One entry a colour, with all that it means among the looks drawn
export function legendItems(drawn: ReadonlySet<string>) {
  const shown = LEGEND.filter(l => drawn.has(l.look))
  return [...new Set(shown.map(l => l.colour))].map(colour => ({
    says: [
      ...new Set(shown.filter(l => l.colour === colour).map(l => l.says)),
    ].join(', or '),
    look: colour,
  }))
}
