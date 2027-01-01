// The same protein in other vertebrates, to open over the query's structure: the
// orthologs NCBI's set names in a few species, each with the AlphaFold model of
// its UniProt entry, and which residues of the query every one of them shares.
// All map to the query's transcript, so the plugin lays them residue on residue.

import { checked } from 'hubtools/guards'
import {
  alignmentTooLarge,
  fetchAlphaFoldModels,
  needlemanWunsch,
  pickAlphaFoldModel,
} from 'p2s_mapper'

import { withDeadline } from '../lib/fetchJson.ts'
import { isDatasetsGeneReports, taxonIdOf } from './genePlacements.ts'
import { fetchOrthologReports } from './ncbiFetch.ts'
import { COMMON_SPECIES } from './referenceSpecies.ts'
import { fetchUniProtCandidates, pickUniProt } from './uniprotEntries.ts'

import type { DatasetsGene } from './genePlacements.ts'
import type { GeneStructure } from './geneStructure.ts'

export interface OverlayModel {
  taxId: number
  // as the page names it: `Mouse`
  species: string
  symbol: string
  uniprotId: string
  // residues of the launched translation, 1-based, this species has the same
  // amino acid at
  same: ReadonlySet<number>
}

// The species offered, nearest to human first. NCBI's set for a vertebrate gene
// holds vertebrates alone.
const OVERLAY_TAXA = [9606, 10090, 9031, 8364, 7955]

const speciesName = (taxId: number) =>
  COMMON_SPECIES.find(s => s.taxId === taxId)?.label ?? String(taxId)

// The residues of `query`, 1-based, aligned to the same amino acid in `other`.
export function sharedResidues(query: string, other: string) {
  const { alignedSeq1, alignedSeq2 } = needlemanWunsch(query, other)
  const same = new Set<number>()
  let residue = 0
  for (let i = 0; i < alignedSeq1.length; i++) {
    if (alignedSeq1[i] !== '-') {
      residue++
      if (alignedSeq1[i] === alignedSeq2[i]) {
        same.add(residue)
      }
    }
  }
  return same
}

// One ortholog's model, or none. A gene can have several Swiss-Prot entries, one
// per unrelated product (PRNP's AltPrP), so the one most like the query leads.
// The model has to be of the whole protein: a polyprotein has one per product.
async function overlayModel(
  gene: DatasetsGene,
  query: string,
): Promise<OverlayModel | undefined> {
  const taxId = taxonIdOf(gene)
  const swissProt = gene.swiss_prot_accessions ?? []
  const accessions =
    swissProt.length > 0
      ? swissProt
      : [
          pickUniProt(
            await fetchUniProtCandidates(
              {
                geneId: gene.gene_id ?? '',
                symbol: gene.symbol ?? '',
                swissProt,
              },
              taxId,
            ),
          )?.accession,
        ].filter(a => a !== undefined)
  const found = await Promise.all(
    accessions.map(async uniprotId => {
      const model = pickAlphaFoldModel(
        (
          await fetchAlphaFoldModels(uniprotId, { signal: withDeadline() })
        ).filter(m => !m.accession.includes('-')),
        undefined,
      )
      return model && !alignmentTooLarge(query.length, model.sequence.length)
        ? [
            {
              taxId,
              species: speciesName(taxId),
              symbol: gene.symbol ?? uniprotId,
              uniprotId,
              same: sharedResidues(query, model.sequence),
            },
          ]
        : []
    }),
  )
  return found.flat().toSorted((a, b) => b.same.size - a.same.size)[0]
}

// The other species the launched protein can open beside, in OVERLAY_TAXA's
// order. Empty where NCBI's set names none of them, as for HBB, whose globins
// have no one-to-one ortholog, and for anything but a vertebrate.
export async function fetchOverlayModels({
  geneId,
  taxId,
  proteinSequence,
}: Pick<GeneStructure, 'geneId' | 'taxId' | 'proteinSequence'>) {
  const taxa = OVERLAY_TAXA.filter(t => t !== taxId)
  const json = checked(
    await fetchOrthologReports(geneId, taxa),
    isDatasetsGeneReports,
    `NCBI's orthologs of ${geneId}`,
  )
  const genes = (json.reports ?? []).flatMap(r => (r.gene ? [r.gene] : []))
  const models = await Promise.all(
    taxa.flatMap(t => {
      const gene = genes.find(g => taxonIdOf(g) === t)
      return gene ? [overlayModel(gene, proteinSequence)] : []
    }),
  )
  return models.filter(m => m !== undefined)
}

export const SAME = 'Same amino acid'
export const DIFFERS = 'Differs'

// Each residue of the launched translation by whether every overlaid species
// has the same amino acid there, as the plugin's `lookup` step takes values. A
// residue a species lacks counts as differing.
export function speciesValues(length: number, models: OverlayModel[]) {
  return Object.fromEntries(
    Array.from({ length }, (_, i) => [
      i + 1,
      models.every(m => m.same.has(i + 1)) ? SAME : DIFFERS,
    ]),
  )
}

// `Human, mouse and zebrafish`, led by the query's own species.
export function speciesList(own: string, models: OverlayModel[]) {
  const names = [own, ...models.map(m => m.species.toLowerCase())]
  return names.length > 1
    ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
    : own
}
