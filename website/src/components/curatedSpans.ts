import {
  type Guarded,
  checked,
  isAbsentOr,
  isArrayOf,
  isNumber,
  isShape,
  isString,
  isStringArray,
} from 'hubtools/guards'

import { fetchServiceJson } from '../lib/fetchJson.ts'
import { spelledOut } from './residueVariants.ts'
import { UNIPROT } from './uniprotEntries.ts'

// What UniProt's curators mark on the protein besides domains: the chains a
// precursor is cut into (SARS-CoV-2 Spike's S1 and S2), named regions and
// motifs, and single residue features (an active site, a modification, what a
// mutation did in an experiment), often a model organism's whole story. About
// 29 KB for TP53.
export interface CuratedSpan {
  kind: 'chain' | 'region' | 'site' | 'mutagen'
  // site only: UniProt's feature type, which words the clause
  type?: string
  name: string
  start: number
  end: number
  // mutagen only: the residue replaced and what replaced it
  original?: string
  alts?: string[]
}

export const isUniProtFeatures = isShape({
  features: isAbsentOr(
    isArrayOf(
      isShape({
        type: isAbsentOr(isString),
        description: isAbsentOr(isString),
        location: isAbsentOr(
          isShape({
            start: isAbsentOr(isShape({ value: isAbsentOr(isNumber) })),
            end: isAbsentOr(isShape({ value: isAbsentOr(isNumber) })),
          }),
        ),
        alternativeSequence: isAbsentOr(
          isShape({
            originalSequence: isAbsentOr(isString),
            alternativeSequences: isAbsentOr(isStringArray),
          }),
        ),
      }),
    ),
  ),
})

type UniProtFeatures = Guarded<typeof isUniProtFeatures>

const SITE_TYPES = new Set([
  'Active site',
  'Modified residue',
  'Lipidation',
  'Glycosylation',
  'Site',
])

// A mutagenesis note's first sentence, which says what the mutation did;
// the rest is conditions and backgrounds.
function firstSentence(text: string) {
  return (text.split(/\.\s/)[0] ?? text).replace(/\.$/, '')
}

export function parseCuratedSpans(json: UniProtFeatures) {
  return (json.features ?? []).flatMap((f): CuratedSpan[] => {
    const start = f.location?.start?.value
    const end = f.location?.end?.value
    const name = f.description ?? ''
    if (!start || !end || !name || name === 'Disordered') {
      return []
    }
    if (f.type === 'Mutagenesis') {
      const original = f.alternativeSequence?.originalSequence
      const alts = f.alternativeSequence?.alternativeSequences ?? []
      return start === end && original && alts.length
        ? [
            {
              kind: 'mutagen',
              name: spelledOut(firstSentence(name), new Map()),
              start,
              end,
              original,
              alts,
            },
          ]
        : []
    }
    if (SITE_TYPES.has(f.type ?? '')) {
      return [{ kind: 'site', type: f.type ?? undefined, name, start, end }]
    }
    const kind =
      f.type === 'Chain'
        ? 'chain'
        : f.type === 'Region' || f.type === 'Motif'
          ? 'region'
          : undefined
    return kind ? [{ kind, name, start, end }] : []
  })
}

export async function fetchCuratedSpans(uniprotId: string) {
  const url = `${UNIPROT}/${encodeURIComponent(uniprotId)}.json?fields=ft_chain,ft_region,ft_motif,ft_act_site,ft_mod_res,ft_lipid,ft_carbohyd,ft_site,ft_mutagen`
  return parseCuratedSpans(
    checked(
      await fetchServiceJson(url, 'UniProt', uniprotId),
      isUniProtFeatures,
      url,
    ),
  )
}

// A region wider than this maps where a partner binds (TP53's "Interaction with
// CCAR2" is 1–320) and says little about one residue.
const MAX_REGION_SPAN = 100

// The chain a residue is in, when the protein is cut into several and this
// one is not most of it, and the narrowest curated region holding it.
export function curatedSpansAt(
  position: number,
  spans: CuratedSpan[],
  length: number,
) {
  const holding = spans.filter(s => s.start <= position && position <= s.end)
  const chains = spans.filter(s => s.kind === 'chain')
  const chain =
    chains.length > 1
      ? holding.find(
          s => s.kind === 'chain' && s.end - s.start + 1 < 0.9 * length,
        )
      : undefined
  const region = holding
    .filter(s => s.kind === 'region' && s.end - s.start < MAX_REGION_SPAN)
    .toSorted((a, b) => a.end - a.start - (b.end - b.start))[0]
  // a cleavage site names the bond between two residues
  const sites = holding.filter(s => s.kind === 'site' && s.end - s.start <= 1)
  const mutagens = holding.filter(s => s.kind === 'mutagen')
  return { chain, region, sites, mutagens }
}

export function siteText(site: CuratedSpan) {
  return site.type === 'Active site'
    ? `is the active site: ${site.name}`
    : site.type === 'Site'
      ? `is UniProt's site “${site.name}”`
      : `is modified: ${site.name}`
}
