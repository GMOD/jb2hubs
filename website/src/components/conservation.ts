// How conserved a residue is, from PDBe-KB's profile of the protein's homologues.

import {
  checked,
  isAbsentOr,
  isArrayOf,
  isNumber,
  isRecord,
  isShape,
} from 'hubtools/guards'

import { fetchJsonOr404 } from '../lib/fetchJson.ts'

const PDBE_API = 'https://www.ebi.ac.uk/pdbe/api/v2'

// PDBe-KB's profile of the protein's homologues at one residue, from 3DPatch's
// profile HMM (Jakubec, Vondrášek & Finn 2018): each amino acid's emission
// probability at the column, which reads as its share among homologues.
export interface ResidueConservation {
  profile: { aa: string; p: number }[]
}

const isNumbers = isArrayOf(isNumber)

export const isConservationAnswer = isShape({ data: isAbsentOr(isRecord) })

export function parseConservation(json: {
  data?: Record<string, unknown> | null
}): ResidueConservation {
  const profile = Object.entries(json.data ?? {})
    .filter(([k]) => k.startsWith('probability_'))
    .map(([k, v]) => ({
      aa: k.slice('probability_'.length),
      p: (isNumbers(v) ? v[0] : undefined) ?? 0,
    }))
    .toSorted((a, b) => b.p - a.p)
  return { profile }
}

// Under 1 KB. A protein PDBe-KB has no profile for is a 404.
export async function fetchConservation(uniprotId: string, position: number) {
  const url = `${PDBE_API}/uniprot/sequence_conservation/${encodeURIComponent(uniprotId)}/${position}`
  const json = await fetchJsonOr404(url, 'PDBe', uniprotId)
  return json === undefined
    ? undefined
    : parseConservation(checked(json, isConservationAnswer, url))
}

// A column whose likeliest residue is under this share is near-uniform: the
// profile has too few homologues there to say anything (Spike 614's top is S
// at 12%).
const MIN_PROFILE_SIGNAL = 0.15
export const CONSERVED_SHARE = 0.5
const SHOWN_RESIDUES = 3

const pct = (p: number) => `${Math.round(p * 100)}%`

// "Conserved across homologues: R 62%, K 9%, Q 4%." The residue's own amino
// acid is added when it is not among the likeliest.
export function conservationText(
  wildType: string | undefined,
  c: ResidueConservation,
) {
  const top = c.profile[0]
  if (!top || top.p < MIN_PROFILE_SIGNAL) {
    return ''
  }
  const shown = c.profile.slice(0, SHOWN_RESIDUES)
  const own = c.profile.find(r => r.aa === wildType)
  const shares = [...shown, ...(own && !shown.includes(own) ? [own] : [])].map(
    r => `${r.aa} ${pct(r.p)}`,
  )
  const share = own?.p ?? 0
  const verdict =
    share >= CONSERVED_SHARE
      ? 'Conserved across homologues'
      : share < 0.2
        ? 'Variable across homologues'
        : 'Across homologues'
  return `${verdict}: ${shares.join(', ')}.`
}
