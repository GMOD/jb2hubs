// Which species a protein's partners are from, from one UniProt call, and which
// partners are antibodies rather than the protein's own.

import {
  type Guarded,
  checked,
  isAbsentOr,
  isArrayOf,
  isShape,
  isString,
} from 'hubtools/guards'

import { fetchServiceJson } from '../lib/fetchJson.ts'
import { UNIPROT } from './uniprotEntries.ts'

import type { ProteinRegion } from './proteinRegions.ts'

// Which species a partner is from, so a sentence can tell the protein's own
// partners from a pathogen's or a virus's: HBB's residue 7 touches S. aureus
// IsdH and IsdB, and neither haemoglobin chain.
export interface PartnerOrigin {
  species: string
  gene?: string
}

// UniProt's accession format. PDBe files an antibody chain under a pseudo
// accession (`IG-heavy chain`) that makes UniProt answer the whole accessions
// call with a 400.
const UNIPROT_ACCESSION =
  /^(?:[OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9](?:[A-Z][A-Z0-9]{2}[0-9]){1,2})$/

// An antibody or antibody fragment, as PDBe names one: a crystallisation
// chaperone, a therapeutic or a patient's, never the protein's own partner.
export function isAntibody(r: ProteinRegion) {
  return (
    /^IG[HKL]?[- ]/.test(r.accession ?? '') ||
    (/^IG[HKL]? |immunoglobulin|\bfab\b|antibod|nanobod|\bfv\b|\b(heavy|light) chain\b|\bigg\b/i.test(
      r.name,
    ) &&
      !/binding protein/i.test(r.name))
  )
}

// Whether only UniProt can say which species a partner is from. The protein
// itself, DNA, RNA and an antibody are placed without asking.
export function needsOrigin(uniprotId: string, r: ProteinRegion) {
  const accession = r.accession ?? ''
  return (
    !isAntibody(r) &&
    accession !== uniprotId &&
    UNIPROT_ACCESSION.test(accession)
  )
}

// The accessions whose species the sentence needs, or none when every partner
// is the protein itself or a nucleic acid.
export function partnerAccessions(
  uniprotId: string,
  partners: ProteinRegion[],
) {
  const others = partners
    .filter(r => needsOrigin(uniprotId, r))
    .map(r => r.accession ?? '')
  return others.length ? [uniprotId, ...new Set(others)] : []
}

export const isUniProtOrigins = isShape({
  results: isAbsentOr(
    isArrayOf(
      isShape({
        primaryAccession: isAbsentOr(isString),
        organism: isAbsentOr(isShape({ scientificName: isAbsentOr(isString) })),
        genes: isAbsentOr(
          isArrayOf(
            isShape({
              geneName: isAbsentOr(isShape({ value: isAbsentOr(isString) })),
            }),
          ),
        ),
      }),
    ),
  ),
})

type UniProtOrigins = Guarded<typeof isUniProtOrigins>

// "Staphylococcus aureus (strain MW2)" and "(strain NCTC 8325 / PS 47)" are
// one species to a reader.
export function parseOrigins(json: UniProtOrigins) {
  const origins = new Map<string, PartnerOrigin>()
  for (const r of json.results ?? []) {
    const species = r.organism?.scientificName?.replace(/\s*\(.*\)$/, '')
    if (r.primaryAccession && species) {
      origins.set(r.primaryAccession, {
        species,
        gene: r.genes?.[0]?.geneName?.value ?? undefined,
      })
    }
  }
  return origins
}

export async function fetchOrigins(accessions: string[]) {
  const url = `${UNIPROT}/accessions?accessions=${accessions.map(encodeURIComponent).join(',')}&fields=accession,organism_name,gene_primary&format=json`
  return parseOrigins(
    checked(
      await fetchServiceJson(url, 'UniProt', 'partner species'),
      isUniProtOrigins,
      url,
    ),
  )
}
