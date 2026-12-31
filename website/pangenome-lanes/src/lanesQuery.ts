import { isUnder } from './urlUnder.ts'

import type { LaneChange } from './laneChanges.ts'

export const LANES_PAGE_PATH = '/pangenome-lanes/'

const CONFIG_ROOT = 'https://jbrowse.org/pangenome/'
const MIN_ROW_HEIGHT = 10
const MAX_ROW_HEIGHT = 200

export interface Lane {
  haplotype: string
  label: string
  // what the row's hover says
  about?: string
}

export interface LanesQuery {
  config: string
  trackId: string
  loc: string
  lanes: Lane[]
  first?: string
  // the lanes' stacking order, in place of `first` alone. It may place the
  // reference too, by the name its span has
  sort?: string[]
  // `rows.spans`: a lane's stretch of its contig, by lane name, or the
  // reference's by the config's name for it (`lanesConfig` checks which)
  spans?: Record<string, string>
  // px per row, in place of the display's own pitch (lanesConfig)
  rowHeight?: number
  // px of width from which the rows' names fit on their gene rows; a narrower
  // page prints each name above its row
  inlineFrom?: number
  // the reference's row's name, in place of the one the config gives it
  reference?: string
  // what each row's badge says it is compared with
  against?: string
  // the colour the graph lights a lane's row in, where it lights it: the map
  // beside the graph shows the same swatch by the same row's name, so a row is
  // the same colour wherever it is read. Only the rows the graph lights have
  // one, which is four of them
  colours?: Readonly<Record<string, string>>
  // each lane's changes from the reference, as the page's map draws them
  changes?: Readonly<Record<string, readonly LaneChange[]>>
}

// `insertion:42126000-42126000:12200`, a change's look, the reference's bases it
// is over and the lane's own bases there, where they are known, or `gap`, where its
// assembly has one
const CHANGE = /^([a-z ]+):(\d+)-(\d+):(\d*|gap)$/

function changeOf(written: string): LaneChange | undefined {
  const [, look, start, end, own] = CHANGE.exec(written) ?? []
  return look === undefined
    ? undefined
    : {
        look,
        start: Number(start),
        end: Number(end),
        ...(own === 'gap' ? { gap: true } : own ? { own: Number(own) } : {}),
      }
}

// The changes, after the `#` of the page's address: the host refuses an address
// past 8 kB, which a window of HLA class II with 115 of them was, and a browser
// sends it none of this part. So go the rows' hovers
export function lanesHash(
  changes: LanesQuery['changes'] = {},
  lanes: readonly Lane[] = [],
) {
  const params = new URLSearchParams()
  for (const { haplotype, about } of lanes) {
    if (about !== undefined) {
      params.append('about', `${haplotype}=${about}`)
    }
  }
  for (const [lane, made] of Object.entries(changes)) {
    for (const { look, start, end, own, gap } of made) {
      const has = gap ? 'gap' : (own ?? '')
      params.append('change', `${lane}=${look}:${start}-${end}:${has}`)
    }
  }
  return params.toString()
}

export function lanesQueryString({
  config,
  trackId,
  loc,
  lanes,
  first,
  sort,
  spans,
  rowHeight,
  inlineFrom,
  reference,
  against,
  colours,
}: LanesQuery) {
  const params = new URLSearchParams({ config, track: trackId, loc })
  for (const { haplotype, label } of lanes) {
    params.append('lane', haplotype)
    params.append('label', label)
  }
  if (first) {
    params.set('first', first)
  }
  for (const lane of sort ?? []) {
    params.append('sort', lane)
  }
  for (const [lane, span] of Object.entries(spans ?? {})) {
    params.append('span', `${lane}=${span}`)
  }
  if (rowHeight !== undefined) {
    params.set('rowheight', String(rowHeight))
  }
  if (inlineFrom !== undefined) {
    params.set('inlinefrom', String(inlineFrom))
  }
  if (reference) {
    params.set('reference', reference)
  }
  if (against) {
    params.set('against', against)
  }
  for (const [lane, colour] of Object.entries(colours ?? {})) {
    params.append('colour', `${lane}=${colour}`)
  }
  return params.toString()
}

export class BadLanesQuery extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BadLanesQuery'
  }
}

export function parseLanesQuery(search: string, hash = ''): LanesQuery {
  const params = new URLSearchParams(search)
  const past = new URLSearchParams(hash.replace(/^#/, ''))
  const written = past.getAll('change')
  const abouts = past.getAll('about')
  const config = params.get('config') ?? ''
  const trackId = params.get('track') ?? ''
  const loc = params.get('loc') ?? ''
  const haplotypes = params.getAll('lane')
  const labels = params.getAll('label')
  const first = params.get('first') ?? undefined
  const sort = params.getAll('sort')
  // a lane name holds no `=`, so the first one ends it
  const spanned = params.getAll('span').map((s): [string, string] => {
    const at = s.indexOf('=')
    return at > 0 ? [s.slice(0, at), s.slice(at + 1)] : [s, '']
  })
  const named = new Set([...haplotypes, ...spanned.map(([lane]) => lane)])
  const rowHeightParam = params.get('rowheight')
  const rowHeight = rowHeightParam === null ? undefined : Number(rowHeightParam)
  const inlineFromParam = params.get('inlinefrom')
  const inlineFrom =
    inlineFromParam === null ? undefined : Number(inlineFromParam)
  const reference = params.get('reference')
  const against = params.get('against')
  // as `span`, a lane name holds no `=`, so the first one ends it
  const colours = Object.fromEntries(
    params.getAll('colour').flatMap((s): [string, string][] => {
      const at = s.indexOf('=')
      return at > 0 ? [[s.slice(0, at), s.slice(at + 1)]] : []
    }),
  )
  const changes = Object.fromEntries(
    haplotypes.flatMap((lane): [string, LaneChange[]][] => {
      const made = written.flatMap(s => {
        const change = s.startsWith(`${lane}=`)
          ? changeOf(s.slice(lane.length + 1))
          : undefined
        return change ? [change] : []
      })
      return made.length > 0 ? [[lane, made]] : []
    }),
  )
  const problem = !isUnder(config, CONFIG_ROOT)
    ? `config must be a config under ${CONFIG_ROOT}`
    : !trackId
      ? 'no track named'
      : !loc
        ? 'no window named'
        : haplotypes.length === 0
          ? 'no lane named'
          : labels.length !== haplotypes.length
            ? `${haplotypes.length} lanes with ${labels.length} labels`
            : spanned.find(([lane, span]) => !lane || !span)
              ? 'a span names no lane, or no stretch'
              : sort.find(lane => !named.has(lane))
                ? 'the order names a lane not asked for'
                : rowHeight !== undefined &&
                    !(
                      Number.isInteger(rowHeight) &&
                      rowHeight >= MIN_ROW_HEIGHT &&
                      rowHeight <= MAX_ROW_HEIGHT
                    )
                  ? `a row height must be a whole number of px from ${MIN_ROW_HEIGHT} to ${MAX_ROW_HEIGHT}`
                  : inlineFrom !== undefined &&
                      !(Number.isInteger(inlineFrom) && inlineFrom > 0)
                    ? 'the width names print inline from must be a whole number of px'
                    : undefined
  if (problem) {
    throw new BadLanesQuery(problem)
  }
  return {
    config,
    trackId,
    loc,
    lanes: haplotypes.map((haplotype, i) => {
      const about = abouts.find(a => a.startsWith(`${haplotype}=`))
      return {
        haplotype,
        label: labels[i] ?? haplotype,
        ...(about ? { about: about.slice(haplotype.length + 1) } : {}),
      }
    }),
    first,
    ...(sort.length > 0 ? { sort } : {}),
    ...(spanned.length > 0 ? { spans: Object.fromEntries(spanned) } : {}),
    ...(rowHeight !== undefined ? { rowHeight } : {}),
    ...(inlineFrom !== undefined ? { inlineFrom } : {}),
    ...(reference ? { reference } : {}),
    ...(against ? { against } : {}),
    ...(Object.keys(colours).length > 0 ? { colours } : {}),
    ...(Object.keys(changes).length > 0 ? { changes } : {}),
  }
}
