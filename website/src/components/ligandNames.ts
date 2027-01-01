// What a reader calls a PDB ligand: biologists' names for the common ones, PDBe's
// where it reads as a word, else a synonym from RCSB.

import {
  type Guarded,
  checked,
  isAbsentOr,
  isArrayOf,
  isNullable,
  isShape,
  isString,
} from 'hubtools/guards'

import { fetchServiceJson } from '../lib/fetchJson.ts'

import type { ProteinRegion } from './proteinRegions.ts'

const RCSB_GRAPHQL = 'https://data.rcsb.org/graphql'

// A ligand a reader knows by name. PDBe uses the chemical component
// dictionary's names: RIFAMPICIN reads as a word, a systematic name does not.
// These common cofactors read best as biologists name them, and a residue's
// list puts them last because half the proteins in the PDB bind one.
export const COFACTORS = new Set(
  'HEM HEC HEA NAG ZN MG CA FE FE2 MN ATP ADP ANP AGS GTP GDP GNP FUC'.split(
    ' ',
  ),
)

const LIGAND_NAMES: Record<string, string> = {
  HEM: 'haem',
  HEC: 'haem',
  HEA: 'haem',
  NAG: 'a glycan',
  ZN: 'zinc',
  MG: 'magnesium',
  CA: 'calcium',
  FE: 'iron',
  FE2: 'iron',
  MN: 'manganese',
  ATP: 'ATP',
  ADP: 'ADP',
  ANP: 'an ATP analogue',
  AGS: 'an ATP analogue',
  GTP: 'GTP',
  GDP: 'GDP',
  GNP: 'a GTP analogue',
  FUC: 'fucose',
  // The plant phytochromes' bilin, which RCSB names only systematically
  // (Arabidopsis phyB 4OUR; Burgie et al. 2014, doi:10.1073/pnas.1403096111).
  O6E: 'phytochromobilin',
  // Methylene quinuclidinone after its Michael addition to a cysteine, which
  // RCSB names only as 2-methylquinuclidin-3-one. PRIMA-1 and APR-246 convert
  // to it and it reactivates mutant p53 (Zhang et al. 2018,
  // doi:10.1038/s41419-018-0463-7). Its PDB entries are p53 core domains
  // (Degtjarik et al. 2021, doi:10.1038/s41467-021-27142-6).
  QNN: 'methylene quinuclidinone (APR-246’s active form)',
  QN8: 'methylene quinuclidinone (APR-246’s active form)',
}
// A short all-capital word is an abbreviation (ATP, NADH) and keeps its case;
// a longer one is a name in the dictionary's capitals (RIFAMPICIN).
const ABBREVIATION_LENGTH = 4

const keepsCase = (w: string) =>
  w.length === 1 ||
  /^[IVX]+$/.test(w) ||
  /[a-z][A-Z]/.test(w) ||
  (w.length <= ABBREVIATION_LENGTH && w === w.toUpperCase() && w !== 'ION')

function readable(name: string) {
  return /^[A-Za-z][A-Za-z -]{2,24}$/.test(name)
    ? name
        .split(' ')
        .map(w => (keepsCase(w) ? w : w.toLowerCase()))
        .join(' ')
    : undefined
}

export function ligandName({ id, name }: { id: string; name: string }) {
  return LIGAND_NAMES[id] ?? readable(name)
}

const LOOKED_UP_LIGANDS = 10

// The ligands touching a residue that PDBe names only systematically, best
// attested first. A drug often has its common name among the component's
// synonyms: ERG11 Tyr132's 1YN is itraconazole.
export function unnamedLigands(position: number, sites: ProteinRegion[]) {
  return [
    ...new Set(
      sites.flatMap(s =>
        (s.ligands ?? [])
          .filter(l => l.residues.includes(position) && !ligandName(l))
          .map(l => l.id),
      ),
    ),
  ].slice(0, LOOKED_UP_LIGANDS)
}

export const isRcsbChemComps = isShape({
  data: isAbsentOr(
    isShape({
      chem_comps: isAbsentOr(
        isArrayOf(
          isNullable(
            isShape({
              chem_comp: isAbsentOr(isShape({ id: isAbsentOr(isString) })),
              rcsb_chem_comp_synonyms: isAbsentOr(
                isArrayOf(isShape({ name: isAbsentOr(isString) })),
              ),
            }),
          ),
        ),
      ),
    }),
  ),
})

type RcsbChemComps = Guarded<typeof isRcsbChemComps>

// The first synonym that reads as a word, per component; one with none stays
// unnamed unless LIGAND_NAMES knows it, as it knows TP53 Arg248's QNN.
export function parseLigandSynonyms(json: RcsbChemComps) {
  const names = new Map<string, string>()
  for (const c of json.data?.chem_comps ?? []) {
    const id = c?.chem_comp?.id
    const name = (c?.rcsb_chem_comp_synonyms ?? [])
      .map(syn => readable(syn.name ?? ''))
      .find(Boolean)
    if (id && name) {
      names.set(id, name)
    }
  }
  return names
}

// RCSB's GraphQL answers a GET, so one request names every ligand without a
// CORS preflight, about 0.1 s.
export async function fetchLigandSynonyms(ids: string[]) {
  const query = `{chem_comps(comp_ids:${JSON.stringify(ids)}){chem_comp{id} rcsb_chem_comp_synonyms{name}}}`
  const url = `${RCSB_GRAPHQL}?query=${encodeURIComponent(query)}`
  return parseLigandSynonyms(
    checked(
      await fetchServiceJson(url, 'RCSB', 'ligand names'),
      isRcsbChemComps,
      url,
    ),
  )
}
