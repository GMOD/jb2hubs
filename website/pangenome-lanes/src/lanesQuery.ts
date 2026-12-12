import { isUnder } from './urlUnder.ts'

export const LANES_PAGE_PATH = '/pangenome-lanes/'

const CONFIG_ROOT = 'https://jbrowse.org/pangenome/'

export interface Lane {
  haplotype: string
  label: string
}

export interface LanesQuery {
  config: string
  trackId: string
  loc: string
  lanes: Lane[]
  first?: string
}

export function lanesQueryString({
  config,
  trackId,
  loc,
  lanes,
  first,
}: LanesQuery) {
  const params = new URLSearchParams({ config, track: trackId, loc })
  for (const { haplotype, label } of lanes) {
    params.append('lane', haplotype)
    params.append('label', label)
  }
  if (first) {
    params.set('first', first)
  }
  return params.toString()
}

export class BadLanesQuery extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BadLanesQuery'
  }
}

export function parseLanesQuery(search: string): LanesQuery {
  const params = new URLSearchParams(search)
  const config = params.get('config') ?? ''
  const trackId = params.get('track') ?? ''
  const loc = params.get('loc') ?? ''
  const haplotypes = params.getAll('lane')
  const labels = params.getAll('label')
  const first = params.get('first') ?? undefined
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
            : undefined
  if (problem) {
    throw new BadLanesQuery(problem)
  }
  return {
    config,
    trackId,
    loc,
    lanes: haplotypes.map((haplotype, i) => ({
      haplotype,
      label: labels[i] ?? haplotype,
    })),
    first,
  }
}
