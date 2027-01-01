// What a launch opens on, which of the slow lists it reads for that, and what it
// still waits for. Pure, so the page, which reads through SWR, and
// scripts/checkProteinLaunches.ts, which awaits each read, decide alike.

import { focusFamily, focusFromPreset } from './focus.ts'
import { EAGER_PDB_ENTRIES } from './pdbeContacts.ts'
import { entryShowing } from './residueFacts.ts'

import type { Focus } from './focus.ts'
import type { ExampleFocus } from './geneExamples.ts'
import type { ProteinRegion } from './proteinRegions.ts'

// The chip's or link's focus, and what the reader picked since: `null` records
// that they cleared it, so a preset does not come back when the regions it
// names finish loading. `problem` says why a preset's residue cannot be opened.
export interface FocusChoice {
  preset?: ExampleFocus
  picked?: Focus | null
  problem?: string
}

// The residue in focus, known before any list is read.
export function focusedResidue({ preset, picked, problem }: FocusChoice) {
  return picked === undefined
    ? problem
      ? undefined
      : preset?.residue
    : picked?.kind === 'residue'
      ? picked.position
      : undefined
}

// Whether PDBe's partner and ligand lists are read unasked: the one the preset
// names a row of, and both for a focused residue on a protein in few enough PDB
// entries, for the sentence saying what it touches.
export function contactReads(
  preset: ExampleFocus | undefined,
  residue: number | undefined,
  entryCount: number | undefined,
) {
  const forResidue =
    residue !== undefined &&
    entryCount !== undefined &&
    entryCount <= EAGER_PDB_ENTRIES
  return {
    forResidue,
    partners: !!preset?.partner || forResidue,
    ligands: !!preset?.ligand || forResidue,
  }
}

// The focus the lists read so far can honour, the family whose seed it opens
// with, and the PDB entry a residue is seen touching something in.
export function launchFocus({
  preset,
  picked,
  problem,
  regions,
  partners,
  ligands,
}: FocusChoice & {
  regions: ProteinRegion[] | undefined
  partners: ProteinRegion[] | undefined
  ligands: ProteinRegion[] | undefined
}) {
  const focus =
    picked === null
      ? undefined
      : (picked ??
        (problem
          ? undefined
          : focusFromPreset(preset, regions, partners, ligands)))
  return {
    focus,
    family: focusFamily(focus, regions ?? []),
    residueEntry:
      focus?.kind === 'residue'
        ? entryShowing(focus.position, partners, ligands)
        : undefined,
  }
}

// How long a residue's launch waits for InterPro to say which family it lies
// in. InterPro answers in half a second on a good day; on 2026-12-31 it took
// 20 s, or timed out at 30, for half an hour.
export const INTERPRO_WAIT_MS = 5_000

// What a launch still waits for. `family`: which alignment it carries.
// `contacts`: the lists a residue's sentence draws on. `open`: anything that
// could change what Open opens.
export function launchWaits({
  preset,
  picked,
  focus,
  residueEntry,
  structureNamed,
  forResidue,
  interproLate,
  reading,
}: FocusChoice & {
  focus: Focus | undefined
  residueEntry: string | undefined
  // the chip, the link or the reader named the structure
  structureNamed: boolean
  forResidue: boolean
  // InterPro has had INTERPRO_WAIT_MS, or has failed once
  interproLate: boolean
  // which reads are still out
  reading: {
    regions: boolean
    entryCount: boolean
    partners: boolean
    ligands: boolean
    entries: boolean
  }
}) {
  const asked = picked === undefined ? preset : undefined
  // A domain the preset names is the focus itself, so it is waited for to the
  // end; a residue opens either way, beside the orthologs without InterPro.
  const family =
    reading.regions &&
    (!!asked?.pfam || (focus?.kind === 'residue' && !interproLate))
  const contacts =
    reading.entryCount || (forResidue && (reading.partners || reading.ligands))
  const entry =
    focus?.kind === 'residue' &&
    !structureNamed &&
    (contacts || (reading.entries && !!residueEntry))
  return {
    family,
    contacts,
    open:
      family ||
      (reading.regions && !!asked?.interpro) ||
      (!!asked?.partner && (reading.partners || reading.entries)) ||
      (!!asked?.ligand && (reading.ligands || reading.entries)) ||
      entry,
  }
}
