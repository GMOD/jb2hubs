// What the session opens on, and how it is carried from the canonical onto the
// launched translation: a region of the map or one residue, the residues it
// names, and the chip, link and box forms it is read from.

import { alignmentTooLarge, sharedIsoformResidues } from 'p2s_mapper'

import { canonicalSequence } from './geneStructure.ts'
import { sharedCodons } from './isoformCodons.ts'

import type { Edit } from './editConsequence.ts'
import type { ExampleFocus } from './geneExamples.ts'
import type { GeneStructure } from './geneStructure.ts'
import type { ProteinRegion } from './proteinRegions.ts'
import type { ResidueRange } from './proteinSession.ts'

// Contiguous runs of an interface's residues, merged across gaps of up to
// `tolerance` — what the map draws instead of one bar from first to last.
export function residueRuns(residues: number[], tolerance = 2) {
  const runs: { start: number; end: number }[] = []
  for (const p of residues) {
    const last = runs.at(-1)
    if (last && p - last.end <= tolerance + 1) {
      last.end = p
    } else {
      runs.push({ start: p, end: p })
    }
  }
  return runs
}

// The narrowest domain or repeat holding a position — what a residue focus
// (R248) belongs to, and so which family alignment to offer for it.
export function regionContaining(regions: ProteinRegion[], position: number) {
  return regions
    .filter(
      r =>
        (r.kind === 'domain' || r.kind === 'repeat') &&
        r.start <= position &&
        position <= r.end,
    )
    .toSorted((a, b) => a.end - a.start - (b.end - b.start))[0]
}

// Whether two regions are the same one, for a toggle.
function sameRegion(a: ProteinRegion, b: ProteinRegion) {
  return (
    a.kind === b.kind &&
    a.accession === b.accession &&
    a.start === b.start &&
    a.end === b.end
  )
}

// What the session opens on: a region of the map, or one residue the reader
// named (a hotspot, a variant). Both are on the canonical sequence.
export type Focus =
  | { kind: 'region'; region: ProteinRegion }
  | { kind: 'residue'; position: number; label?: string; edit?: Edit }

// The residues a focus names. An interface is its contact runs, as the map
// draws them: TP53's homo-oligomer contacts span 17–356 end to end.
export function focusRanges(focus: Focus): ResidueRange[] {
  if (focus.kind === 'residue') {
    return [{ start: focus.position, end: focus.position }]
  }
  const { start, end, residues } = focus.region
  return residues?.length ? residueRuns(residues) : [{ start, end }]
}

function inverted(map: Map<number, number>) {
  return new Map([...map].map(([a, b]) => [b, a]))
}

// The alignment behind translationRanges is up to 40M cells (KMT2A), and a
// render asks for the same pair several times, in both directions; the
// reverse is the forward map inverted, so a residue carried there and back
// lands where it started.
const sharedCache = new Map<string, Map<number, number>>()
function sharedResidues(from: string, translation: string) {
  const key = `${from}>${translation}`
  let shared = sharedCache.get(key)
  if (!shared) {
    const reverse = sharedCache.get(`${translation}>${from}`)
    shared = reverse
      ? inverted(reverse)
      : sharedIsoformResidues(from, translation)
    if (sharedCache.size >= 4) {
      sharedCache.delete(sharedCache.keys().next().value!)
    }
    sharedCache.set(key, shared)
  }
  return shared
}

function carried(ranges: readonly ResidueRange[], onto: Map<number, number>) {
  const runs: ResidueRange[] = []
  for (const { start, end } of ranges) {
    for (let residue = start; residue <= end; residue++) {
      const index = onto.get(residue - 1)
      if (index !== undefined) {
        const last = runs.at(-1)
        if (last?.end === index) {
          last.end = index + 1
        } else {
          runs.push({ start: index + 1, end: index + 1 })
        }
      }
    }
  }
  return runs
}

// Ranges on one isoform carried onto another's translation, split wherever the
// translation lacks residues and dropped where it lacks them all. Undefined
// for a pair too long to align. A residue carries only inside a stretch the two
// spell letter for letter (p2s_mapper's sharedIsoformResidues, which carries
// the 2026-09-25 measurement), so a paralogous exon carries nothing.
export function translationRanges(
  ranges: readonly ResidueRange[],
  from: string,
  translation: string,
) {
  return from === translation
    ? ranges
    : alignmentTooLarge(translation.length, from.length)
      ? undefined
      : carried(ranges, sharedResidues(from, translation))
}

// The canonical's residues on the launched translation's, by the codons the
// two transcripts share. Only where a RefSeq isoform spells the canonical;
// otherwise the two proteins are aligned (translationRanges).
const codonCache = new WeakMap<GeneStructure, Map<number, number>>()
function canonicalCodons(structure: GeneStructure) {
  const { canonicalIsoform } = structure
  const cached = codonCache.get(structure)
  const shared =
    cached ??
    (canonicalIsoform
      ? sharedCodons(canonicalIsoform.transcript, structure.transcript)
      : undefined)
  if (shared && !cached) {
    codonCache.set(structure, shared)
  }
  return shared
}

function unmapped(length: number, mapped: Set<number>) {
  return residueRuns(
    Array.from({ length }, (_, i) => i).flatMap(i =>
      mapped.has(i) ? [] : [i + 1],
    ),
    0,
  )
}

// The residues each of the two isoforms has to itself, 1-based: an exon the
// other skips or swaps for another, and the codons split across its junctions.
export function privateResidues(structure: GeneStructure) {
  const shared = canonicalCodons(structure)
  const { canonical, proteinSequence } = structure
  return shared && canonical
    ? {
        canonical: unmapped(canonical.length, new Set(shared.keys())),
        launched: unmapped(proteinSequence.length, new Set(shared.values())),
      }
    : undefined
}

// A focus is numbered on the canonical, and the plugin lights residues of the
// launched translation. Undefined where the canonical is missing or the pair is
// too long to align (TTN): canonical numbers read as the translation's land
// thousands of residues off, on a neighbouring repeat.
export function toTranslation(
  structure: GeneStructure,
  ranges: readonly ResidueRange[],
) {
  const codons = canonicalCodons(structure)
  const canonical = canonicalSequence(structure)
  return codons
    ? carried(ranges, codons)
    : canonical
      ? translationRanges(ranges, canonical, structure.proteinSequence)
      : undefined
}

// The translation's residues back on the canonical the map counts on
export function toCanonical(
  structure: GeneStructure,
  ranges: readonly ResidueRange[],
) {
  const codons = canonicalCodons(structure)
  const canonical = canonicalSequence(structure)
  return codons
    ? carried(ranges, inverted(codons))
    : canonical
      ? translationRanges(ranges, structure.proteinSequence, canonical)
      : undefined
}

// The variant or residue a label names (E6V, R248, S450L): wild type, number
// and, for a variant, the new residue.
export function namedResidue(label: string | undefined) {
  return /\b([A-Z])(\d+)([A-Z*])?(?!\w)/.exec(label ?? '')
}

// What the ruler's flag calls a residue: the one its label names, else its
// number.
export function residueFlag(focus: { position: number; label?: string }) {
  return namedResidue(focus.label)?.[0] ?? String(focus.position)
}

export function focusLabel(focus: Focus) {
  if (focus.kind === 'residue') {
    return focus.label ?? `residue ${focus.position}`
  }
  const { region } = focus
  const span =
    region.start === region.end
      ? `${region.start}`
      : `${region.start}–${region.end}`
  return region.kind === 'interface'
    ? `${region.name} interface ${span}`
    : region.kind === 'ligand'
      ? `${region.name} site ${span}`
      : `${region.name} ${span}`
}

export const THREE_LETTER: Record<string, string> = {
  ALA: 'A',
  ARG: 'R',
  ASN: 'N',
  ASP: 'D',
  CYS: 'C',
  GLN: 'Q',
  GLU: 'E',
  GLY: 'G',
  HIS: 'H',
  ILE: 'I',
  LEU: 'L',
  LYS: 'K',
  MET: 'M',
  PHE: 'F',
  PRO: 'P',
  SER: 'S',
  THR: 'T',
  TRP: 'W',
  TYR: 'Y',
  VAL: 'V',
  SEC: 'U',
  TER: '*',
}

const ONE_LETTER = /^[ACDEFGHIKLMNPQRSTVWYU*]$/

function aminoAcid(code: string | undefined) {
  if (!code) {
    return undefined
  }
  const upper = code.toUpperCase()
  return upper.length === 3
    ? THREE_LETTER[upper]
    : ONE_LETTER.test(upper)
      ? upper
      : undefined
}

// Why a residue is not on the protein as named: past its end, or another amino
// acid there, which is almost always another numbering: the sickle mutation is
// E6V in the literature and Glu7 here.
function residueProblem(
  position: number,
  wildType: string | undefined,
  sequence: string | undefined,
  length: number,
) {
  if (position < 1 || position > length) {
    return `Residue ${position} is not on this protein, which runs 1–${length}.`
  }
  const actual = sequence?.[position - 1]
  if (!sequence || !wildType || !actual || wildType === actual) {
    return undefined
  }
  const next = sequence[position] === wildType
  return `Residue ${position} is ${actual}, not ${wildType}.${next ? ` Residue ${position + 1} is ${wildType}, which a numbering without the initiator methionine calls ${position}.` : ''}`
}

// Why a link's, a chip's or a typed variant's residue cannot be opened. A label
// in another numbering than the residue's (HBB's `E6V (residue 7)`) says nothing
// about the letter at the residue.
export function presetProblem(
  preset: ExampleFocus | undefined,
  sequence: string | undefined,
  length: number | undefined,
) {
  if (!preset?.residue || length === undefined) {
    return undefined
  }
  const named = namedResidue(preset.residueLabel)
  return residueProblem(
    preset.residue,
    named?.[2] === String(preset.residue) ? named[1] : undefined,
    sequence,
    length,
  )
}

// What the residue box reads: a position, or a variant the way a paper writes
// one — `248`, `R248`, `V600E`, `p.R175H`, `p.Arg248Gln`. A wild-type letter
// is checked against the sequence (residueProblem).
export function parseResidue(
  text: string,
  sequence: string | undefined,
  length: number,
): { position: number; label?: string } | { error: string } {
  const compact = text.replaceAll(/[\s()]/g, '')
  const m =
    /^(?:p\.)?([A-Za-z]{3}|[A-Za-z])?(\d+)([A-Za-z]{3}|[A-Za-z*])?$/.exec(
      compact,
    )
  const wildType = aminoAcid(m?.[1])
  const variant = aminoAcid(m?.[3])
  if (!m || (m[1] && !wildType) || (m[3] && !variant)) {
    return {
      error: compact
        ? `${compact} is not a residue: type a position (248) or a variant (R248Q, p.Arg248Gln).`
        : 'Type a position (248) or a variant (R248Q, p.Arg248Gln).',
    }
  }
  const position = Number(m[2])
  const problem = residueProblem(position, wildType, sequence, length)
  if (problem) {
    return { error: problem }
  }
  const actual = sequence?.[position - 1]
  const letter = wildType ?? actual
  return letter
    ? { position, label: `${letter}${position}${variant ?? ''}` }
    : { position }
}

// A residue as a gene box takes one: a variant, or a letter and two digits or
// more, so that `cyclin D1` stays the name of a gene.
const BOX_RESIDUE =
  /^\(?(?:p\.\(?)?[A-Za-z]{1,3}(?:\d+(?:[A-Za-z]{1,3}|\*)|\d{2,})\)?\)?$/

// A gene box's text as a gene and the residue named after it (`TP53 R248Q`,
// `TP53:p.Arg248Gln`). Text whose second word is no residue is all gene, and so
// is one that starts with an ordinary word (`histone H2A`).
export function parseGeneQuery(text: string): {
  gene: string
  focus?: ExampleFocus
} {
  const typed = text.trim()
  const m = /^(\S+?)(?:\s+|:)(\S+)$/.exec(typed)
  const gene = m?.[1] ?? typed
  const residue = m?.[2] ?? ''
  if (!BOX_RESIDUE.test(residue) || /^[a-z]{5,}$/.test(gene)) {
    return { gene: typed }
  }
  const parsed = parseResidue(residue, undefined, Number.MAX_SAFE_INTEGER)
  return 'error' in parsed
    ? { gene: typed }
    : { gene, focus: { residue: parsed.position, residueLabel: parsed.label } }
}

export function sameFocus(a: Focus | undefined, b: Focus | undefined) {
  if (!a || !b || a.kind !== b.kind) {
    return a === b
  }
  return a.kind === 'region' && b.kind === 'region'
    ? sameRegion(a.region, b.region)
    : a.kind === 'residue' && b.kind === 'residue' && a.position === b.position
}

// The domain whose Pfam seed a focus can open with: the focused domain itself,
// or the narrowest domain whose Pfam match a focused residue sits in. A seed
// row covers only the match, so a residue outside it would be missing from the
// query row: HBB's E7 sits in InterPro's Globin entry (3–147) but before its
// PF00042 match (27–142). An interface or a ligand site is a patch on whatever
// domains it crosses, not a family, so it offers none.
export function focusFamily(
  focus: Focus | undefined,
  regions: ProteinRegion[],
) {
  if (!focus) {
    return undefined
  }
  if (focus.kind === 'region') {
    const { region } = focus
    return region.pfam &&
      region.kind !== 'interface' &&
      region.kind !== 'ligand'
      ? region
      : undefined
  }
  const { position } = focus
  return regionContaining(
    regions.filter(r => {
      const match = r.pfamSpan ?? r
      return r.pfam && match.start <= position && position <= match.end
    }),
    position,
  )
}

// Which of a chip's presets the map can honour yet: a residue at once, a
// domain once InterPro has answered, a partner or a ligand once PDBe has.
export function focusFromPreset(
  preset: ExampleFocus | undefined,
  regions: ProteinRegion[] | undefined,
  partners: ProteinRegion[] | undefined,
  ligands?: ProteinRegion[],
): Focus | undefined {
  if (preset?.residue) {
    return {
      kind: 'residue',
      position: preset.residue,
      label: preset.residueLabel,
      edit: preset.edit,
    }
  }
  const copies = preset?.pfam
    ? regions?.filter(r => r.pfam === preset.pfam)
    : preset?.interpro
      ? regions?.filter(r => r.accession === preset.interpro)
      : undefined
  const region = preset?.partner
    ? partners?.find(r => r.accession === preset.partner)
    : preset?.ligand
      ? ligands?.find(r => r.accession === preset.ligand)
      : (copies?.find(r => r.start === preset?.start) ?? copies?.[0])
  return region ? { kind: 'region', region } : undefined
}

// A focus in the shape a chip or a link names one, for the url: a residue, a
// binding partner, a ligand, or a domain by its Pfam family, else by its
// InterPro entry.
export function presetOf(focus: Focus | undefined): ExampleFocus | undefined {
  if (!focus) {
    return undefined
  }
  if (focus.kind === 'residue') {
    return {
      residue: focus.position,
      residueLabel: focus.label,
      edit: focus.edit,
    }
  }
  const { region } = focus
  return region.kind === 'interface' && region.accession
    ? { partner: region.accession }
    : region.kind === 'ligand' && region.accession
      ? { ligand: region.accession }
      : region.pfam
        ? { pfam: region.pfam, start: region.start }
        : region.accession &&
            (region.kind === 'domain' || region.kind === 'repeat')
          ? { interpro: region.accession, start: region.start }
          : undefined
}
