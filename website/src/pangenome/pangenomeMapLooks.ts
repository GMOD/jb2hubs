// What kind of mark PangenomeMap.tsx draws for a change, and the key entries
// for the kinds a map draws.

import { placement } from './pangenomeMapLayout.ts'
import { gains } from './pangenomeMarks.ts'
import { asMuchReplaced } from './pangenomePanels.ts'

import type { FormMark } from './pangenomeMarks.ts'
import type { ParsedRegion } from './pangenomeRegion.ts'

// A pale band narrower than this many pixels draws as a solid tick in its own
// colour: as a band, a gain at a 1 bp site was 3 px at 30% opacity.
export const TICK_UNDER_PX = 4

const banded = (m: FormMark) => m.kind === 'replacement' || m.kind === 'net'

export const drawsAsTick = (
  m: FormMark,
  region: ParsedRegion,
  trackPx: number,
) => banded(m) && placement(m, region).width * trackPx < TICK_UNDER_PX

export function markLook(m: FormMark, tick = false) {
  const band = `replacement ${gains(m) ? 'gain' : 'loss'}`
  return asMuchReplaced(m)
    ? 'replacement even'
    : banded(m)
      ? tick
        ? `${band} point`
        : band
      : m.kind === 'bypassed'
        ? 'uncalled'
        : m.kind
}

const LEGEND = [
  { look: 'deletion', says: 'deletion' },
  { look: 'insertion', says: 'insertion' },
  { look: 'duplication', says: 'duplicated stretch' },
  { look: 'inversion', says: 'inversion' },
  { look: 'replacement loss', says: 'shorter sequence here' },
  { look: 'replacement loss point', says: 'shorter sequence here' },
  { look: 'replacement gain', says: 'longer sequence here' },
  { look: 'replacement gain point', says: 'longer sequence here' },
  {
    look: 'replacement even',
    says: 'about the same length here, sequence not compared',
  },
  { look: 'rarer', says: 'another change, not named' },
  { look: 'uncalled', says: 'no call, or another route' },
]

// One entry per meaning, with a swatch for each look of it drawn
export function legendItems(drawn: ReadonlySet<string>) {
  const shown = LEGEND.filter(l => drawn.has(l.look))
  return [...new Set(shown.map(l => l.says))].map(says => ({
    says,
    looks: shown.filter(l => l.says === says).map(l => l.look),
  }))
}
