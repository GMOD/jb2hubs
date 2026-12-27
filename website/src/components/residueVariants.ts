// What UniProt reports at one residue: the Proteins API's variation query,
// about a second for one position where a whole gene is 2–14 MB. Curator
// notes carry the biology ("Hb S; at heterozygosity confers resistance to
// malaria"); the rest are ClinVar classes.

import {
  checked,
  isAbsentOr,
  isArrayOf,
  isShape,
  isString,
  isStringArray,
} from 'hubtools/guards'

import { fetchJsonOr404 } from '../lib/fetchJson.ts'

import type { Guard } from 'hubtools/guards'

const PROTEINS_API = 'https://www.ebi.ac.uk/proteins/api'
type VariantClass = 'pathogenic' | 'uncertain' | 'benign' | 'unclassified'

// UniProt's curator note on a substitution, with every alternate sharing it:
// TP53 R248Q and R248W are one note, "Li-Fraumeni syndrome; germline …".
interface VariantNote {
  alts: string[]
  text: string
}

export interface ResidueVariants {
  position: number
  wildType?: string
  substitutions: { alt: string; class: VariantClass }[]
  // worst class first, then the most-cited
  notes: VariantNote[]
}

const CLASS_ORDER: VariantClass[] = [
  'pathogenic',
  'uncertain',
  'benign',
  'unclassified',
]

const CLASS_LABEL: Record<VariantClass, string> = {
  pathogenic: 'pathogenic',
  uncertain: 'uncertain significance',
  benign: 'benign',
  unclassified: 'no clinical class',
}

// Every record's ClinVar class for one substitution, read together, so records
// that disagree make it uncertain however the API splits them. `\b` keeps
// "Conflicting interpretations of pathogenicity" out of pathogenic.
function variantClass(significances: string[]): VariantClass {
  const has = (re: RegExp) => significances.some(t => re.test(t))
  const pathogenic = has(/pathogenic\b/i)
  const benign = has(/benign/i)
  return pathogenic && benign
    ? 'uncertain'
    : pathogenic
      ? 'pathogenic'
      : benign
        ? 'benign'
        : has(/uncertain|conflicting/i)
          ? 'uncertain'
          : 'unclassified'
}

interface ProteinsApiVariant {
  begin?: string | null
  end?: string | null
  wildType?: string | null
  alternativeSequence?: string | null
  consequenceType?: string | null
  clinicalSignificances?: { type: string }[] | null
  descriptions?: { value: string; sources?: string[] | null }[] | null
  evidences?: unknown[] | null
  association?: { name?: string | null }[] | null
}

interface VariationAnswer {
  features?: ProteinsApiVariant[] | null
}

export const isVariationAnswer: Guard<VariationAnswer> = isShape({
  features: isAbsentOr(
    isArrayOf(
      isShape({
        begin: isAbsentOr(isString),
        end: isAbsentOr(isString),
        wildType: isAbsentOr(isString),
        alternativeSequence: isAbsentOr(isString),
        consequenceType: isAbsentOr(isString),
        clinicalSignificances: isAbsentOr(
          isArrayOf(isShape({ type: isString })),
        ),
        descriptions: isAbsentOr(
          isArrayOf(
            isShape({ value: isString, sources: isAbsentOr(isStringArray) }),
          ),
        ),
        evidences: isAbsentOr((v: unknown): v is unknown[] => Array.isArray(v)),
        association: isAbsentOr(
          isArrayOf(isShape({ name: isAbsentOr(isString) })),
        ),
      }),
    ),
  ),
})

const SUBSTITUTIONS = new Set(['missense', 'stop gained'])

// UniProt names a disease by acronym in a note ("SKCA; Hb S; …") and spells it
// out in the same records' associations ("Sickle cell disease (SKCA)"). Of
// several spellings the shortest reads best: "Colorectal cancer" over
// "Carcinoma of colon".
function diseaseAcronyms(features: ProteinsApiVariant[]) {
  const names = new Map<string, string>()
  for (const a of features.flatMap(f => f.association ?? [])) {
    const m = /^(.+) \(([A-Z][A-Z0-9-]+)\)$/.exec(a.name ?? '')
    const known = m && names.get(m[2]!)
    if (m && (!known || m[1]!.length < known.length)) {
      names.set(m[2]!, m[1]!)
    }
  }
  return names
}

const NOTE_LENGTH = 220

// The drug abbreviations UniProt's resistance notes use and spell out in the
// same or a sibling entry's comments (M. tuberculosis embB: "ethambutol [...
// EMB]"), from 1,010 resistance notes across 338 reviewed entries, 2026-10-11.
// Expanded only in a clause about resistance: outside one, PAS is periodic
// acid-Schiff and PI a pea germplasm accession.
const DRUG_ABBREVIATIONS: Record<string, string> = {
  EMB: 'ethambutol',
  PAS: 'para-aminosalicylic acid',
  GCV: 'ganciclovir',
  INH: 'isoniazid',
  ETH: 'ethionamide',
  PFA: 'foscarnet',
}

export function spelledOut(clause: string, acronyms: Map<string, string>) {
  const disease = acronyms.get(clause)
  if (disease) {
    return disease
  }
  return /resist|suscep|sensitiv/i.test(clause)
    ? clause.replace(/\b[A-Z]{3}\b/g, abbr => DRUG_ABBREVIATIONS[abbr] ?? abbr)
    : clause
}

const elsewhere = (c: string) => /^also (found|seen|observed) in\b/i.test(c)

// A note is clauses: a disease acronym, the strains it was isolated from, then
// what the substitution does. The strain list goes and the acronym is spelled
// out. A list of other cancers it was "also found in" moves last, since BRAF
// V600E's would otherwise push "constitutive and elevated kinase activity" to
// the edge of the budget; clauses past the budget go, keeping the first.
function curatorNote(text: string, acronyms: Map<string, string>) {
  const kept = text
    .split(/;\s*/)
    .filter(c => c && !/\bstrains?\b/i.test(c))
    .map(c => spelledOut(c, acronyms))
  const clauses = [
    ...kept.filter(c => !elsewhere(c)),
    ...kept.filter(elsewhere),
  ]
  let note = clauses[0] ?? ''
  for (const c of clauses.slice(1)) {
    if (note.length + c.length + 2 > NOTE_LENGTH) {
      return `${note}; …`
    }
    note = `${note}; ${c}`
  }
  return note
}

const classRank = (c: VariantClass) => CLASS_ORDER.indexOf(c)

// The API answers a position query with the neighbouring positions too, so
// the filter on begin and end is needed.
export function parseResidueVariants(
  json: VariationAnswer,
  position: number,
): ResidueVariants {
  const features = json.features ?? []
  // An in-frame deletion counts where it starts: UniProt files dog MC1R's
  // recessive-yellow stop as residues 306–317 deleted, the note on that record,
  // and mouse Cftr's ΔF508 as 508 deleted.
  const records = features.filter(
    f =>
      f.begin === String(position) &&
      ((f.end === String(position) &&
        SUBSTITUTIONS.has(f.consequenceType ?? '') &&
        !!f.alternativeSequence) ||
        f.consequenceType === 'inframe deletion'),
  )
  const acronyms = diseaseAcronyms(features)
  const byAlt = new Map<
    string,
    { significances: string[]; evidence: number; note?: string }
  >()
  for (const f of records) {
    const alt =
      f.consequenceType === 'inframe deletion' ? 'del' : f.alternativeSequence!
    const seen = byAlt.get(alt) ?? { significances: [], evidence: 0 }
    seen.significances.push(...(f.clinicalSignificances ?? []).map(c => c.type))
    seen.evidence += f.evidences?.length ?? 0
    const curated = f.descriptions?.find(d => d.sources?.includes('UniProt'))
    if (curated && !seen.note) {
      seen.note = curatorNote(curated.value, acronyms)
    }
    byAlt.set(alt, seen)
  }
  const substitutions = [...byAlt]
    .map(([alt, s]) => ({ alt, class: variantClass(s.significances) }))
    .toSorted(
      (a, b) =>
        classRank(a.class) - classRank(b.class) || a.alt.localeCompare(b.alt),
    )
  const notes = new Map<
    string,
    { alts: string[]; worst: number; evidence: number }
  >()
  for (const { alt, class: cls } of substitutions) {
    const { note, evidence } = byAlt.get(alt)!
    if (!note) {
      continue
    }
    const group = notes.get(note) ?? {
      alts: [],
      worst: classRank(cls),
      evidence: 0,
    }
    group.alts.push(alt)
    group.evidence += evidence
    notes.set(note, group)
  }
  // a deletion's wild type is every residue it removes: EGFR 747's first record
  // is LRE deleted
  const spelled = records.find(f => f.end === f.begin && f.wildType)
  return {
    position,
    wildType: (spelled ?? records[0])?.wildType?.[0],
    substitutions,
    notes: [...notes]
      .toSorted(([, a], [, b]) => a.worst - b.worst || b.evidence - a.evidence)
      .map(([text, { alts }]) => ({ alts, text })),
  }
}

// A whole gene's variants are 2-14 MB; one position is about a second. A
// protein UniProt holds no variation for is a 404.
export async function fetchResidueVariants(
  uniprotId: string,
  position: number,
): Promise<ResidueVariants | undefined> {
  const url = `${PROTEINS_API}/variation/${encodeURIComponent(uniprotId)}?format=json&location=${position}`
  const json = await fetchJsonOr404(url, 'UniProt', uniprotId)
  return json === undefined
    ? undefined
    : parseResidueVariants(checked(json, isVariationAnswer, url), position)
}

const SHOWN_NOTES = 2

const altName = (alt: string) => (alt === '*' ? 'stop' : alt)

// The variants as lines: where, the best-attested curator notes, and the
// substitutions no shown note covers, by class.
export function residueVariantLines(v: ResidueVariants) {
  const at = `residue ${v.position}${v.wildType ? ` (${v.wildType})` : ''}`
  if (v.substitutions.length === 0) {
    return { at, notes: [] }
  }
  const notes = v.notes.slice(0, SHOWN_NOTES)
  const noted = new Set(notes.flatMap(n => n.alts))
  const parts = CLASS_ORDER.flatMap(cls => {
    const alts = v.substitutions
      .filter(s => s.class === cls && !noted.has(s.alt))
      .map(s => altName(s.alt))
    return alts.length ? [`${CLASS_LABEL[cls]} → ${alts.join(', ')}`] : []
  })
  return {
    at,
    notes: notes.map(n => `${n.alts.map(altName).join(', ')} — ${n.text}`),
    rest: parts.length
      ? `${notes.length ? 'Also ' : ''}${parts.join('; ')}.`
      : undefined,
  }
}
