// Where a focused residue sits and what it touches, as sentences: its InterPro
// domain and kinase landmark, the partners PDBe-KB has seen it touch split by
// species, the ligands it binds by a name a reader knows, UniProt's curated
// chains and regions, and PDBe-KB's conservation profile.

import { CONSERVED_SHARE } from './conservation.ts'
import { curatedSpansAt, siteText } from './curatedSpans.ts'
import { namedResidue, regionContaining } from './focus.ts'
import { KINASE_DOMAIN, kinaseLandmarks } from './kinaseLandmarks.ts'
import { COFACTORS, ligandName } from './ligandNames.ts'
import { isAntibody, needsOrigin } from './partnerOrigins.ts'

import type { ResidueConservation } from './conservation.ts'
import type { CuratedSpan } from './curatedSpans.ts'
import type { PartnerOrigin } from './partnerOrigins.ts'
import type { ProteinRegion } from './proteinRegions.ts'
import type { ResidueVariants } from './residueVariants.ts'

const NUCLEIC = new Set(['DNA', 'RNA'])

const contactRank = (r: ProteinRegion) =>
  NUCLEIC.has(r.accession ?? '') ? 0 : r.kind === 'ligand' ? 1 : 2

// The PDB entry that shows what a residue does: the one its nucleic-acid
// contact, else its best-attested ligand site, else its largest protein
// interface was seen in, antibodies aside; PDBe's lists arrive in those orders.
// Undefined when PDBe has seen nothing touch it, and the AlphaFold model opens.
export function entryShowing(
  position: number,
  partners: ProteinRegion[] = [],
  ligands: ProteinRegion[] = [],
) {
  return [...partners.filter(r => !isAntibody(r)), ...ligands]
    .toSorted((a, b) => contactRank(a) - contactRank(b))
    .map(r => r.entryAt?.get(position))
    .find(Boolean)
}

const SHOWN_CONTACTS = 3
const SHOWN_SPECIES = 2
const SHOWN_MUTAGENS = 2

function listed(names: string[], shown: number) {
  const head = names.slice(0, shown)
  const more = names.length - head.length
  const items = more > 0 ? [...head, `${more} more`] : head
  return items.length > 1
    ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`
    : (items[0] ?? '')
}

// Where a residue sits: its domain, which of the protein's own partners PDBe-KB
// has seen it touch (or none), what other species' proteins touch it, and which
// ligands it binds. DNA and RNA lead, then the protein itself, as the contacts
// a reader can place. Sites with no readable ligand name are counted. Without
// `origins`, which UniProt can fail to give, a partner whose species is unknown
// is left out: HBB's residue 7 would name S. aureus's IsdH as HBB's own.
type ContextClause = {
  kind:
    | 'domain'
    | 'chain'
    | 'region'
    | 'contacts'
    | 'foreign'
    | 'epitope'
    | 'binds'
    | 'sites'
    | 'site'
    | 'mutagen'
  text: string
  // mutagen only: what replaced the residue, for a headline
  mutagen?: {
    original: string
    alts: string[]
    effect: string
    position: number
  }
  // contacts only: DNA or RNA among them, which a headline adds
  nucleic?: string[]
}

// A clause as a line of its own: "Outside the protein's interfaces with …".
export function clauseLine({ text }: ContextClause) {
  const line = text.replace(/^is /, '')
  return line.charAt(0).toUpperCase() + line.slice(1)
}

const ownNames = (regions: ProteinRegion[]) => [
  ...new Set(regions.map(r => r.name)),
]

export function residueContextClauses(
  position: number,
  uniprotId: string,
  domains: ProteinRegion[],
  known: {
    partners?: ProteinRegion[]
    ligands?: ProteinRegion[]
    origins?: Map<string, PartnerOrigin>
    ligandSynonyms?: Map<string, string>
    sequence?: string
    curated?: CuratedSpan[]
  } = {},
): ContextClause[] {
  const { ligands, origins, ligandSynonyms, sequence, curated } = known
  const partners = known.partners?.filter(
    r => origins !== undefined || !needsOrigin(uniprotId, r),
  )
  const touches = (r: ProteinRegion) => !!r.residues?.includes(position)
  const ownSpecies = origins?.get(uniprotId)?.species
  const foreignSpecies = (r: ProteinRegion) => {
    const species = origins?.get(r.accession ?? '')?.species
    return ownSpecies && species && species !== ownSpecies ? species : undefined
  }
  const rank = (r: ProteinRegion) =>
    NUCLEIC.has(r.accession ?? '') ? 0 : r.accession === uniprotId ? 1 : 2
  const proteins = (partners ?? []).filter(r => !isAntibody(r))
  const epitope = (partners ?? []).some(r => isAntibody(r) && touches(r))
  const own = proteins
    .filter(r => !foreignSpecies(r))
    .toSorted((a, b) => rank(a) - rank(b))
  const ownTouching = ownNames(own.filter(touches))

  const bySpecies = new Map<string, Set<string>>()
  for (const r of proteins.filter(touches)) {
    const species = foreignSpecies(r)
    if (species) {
      const name = origins?.get(r.accession ?? '')?.gene ?? r.name
      bySpecies.set(species, (bySpecies.get(species) ?? new Set()).add(name))
    }
  }
  const foreign = listed(
    [...bySpecies].map(
      ([species, names]) => `${species} ${listed([...names], SHOWN_CONTACTS)}`,
    ),
    SHOWN_SPECIES,
  )

  const domain = regionContaining(domains, position)
  const {
    chain,
    region,
    sites: marks,
    mutagens,
  } = curatedSpansAt(
    position,
    curated ?? [],
    sequence?.length ?? Math.max(0, ...(curated ?? []).map(s => s.end)),
  )
  const kinase = domains.find(
    r =>
      r.kind === 'domain' &&
      KINASE_DOMAIN.test(r.name) &&
      r.start <= position &&
      position <= r.end,
  )
  const landmark =
    kinase && sequence
      ? kinaseLandmarks(sequence, kinase.start, kinase.end).find(
          l => l.start <= position && position <= l.end,
        )
      : undefined
  const sites = (ligands ?? []).filter(touches)
  // a drug or a named ligand before the cofactors (yeast actin D157's
  // latrunculin hid behind ATP and ADP)
  const touching = sites.flatMap(s =>
    (s.ligands ?? []).filter(l => l.residues.includes(position)),
  )
  const bound = [
    ...new Set(
      [
        ...touching.filter(l => !COFACTORS.has(l.id)),
        ...touching.filter(l => COFACTORS.has(l.id)),
      ].flatMap(l => ligandName(l) ?? ligandSynonyms?.get(l.id) ?? []),
    ),
  ]
  const clause = (kind: ContextClause['kind'], text: string | false) =>
    text ? [{ kind, text }] : []
  const nucleic = own
    .filter(r => touches(r) && NUCLEIC.has(r.accession ?? ''))
    .map(r => r.accession ?? '')
  return [
    ...clause(
      'domain',
      !!domain &&
        `lies in the ${domain.kind} “${domain.name}”${landmark ? `, in its ${landmark.name}` : ''}`,
    ),
    ...clause(
      'chain',
      !!chain && `is in ${chain.name} (${chain.start}–${chain.end})`,
    ),
    ...clause(
      'region',
      !!region &&
        `is in UniProt's “${region.name}” (${region.start}–${region.end})`,
    ),
    ...marks.flatMap(m => clause('site', siteText(m))),
    ...mutagens.slice(0, SHOWN_MUTAGENS).flatMap(m =>
      clause(
        'mutagen',
        `in experiments ${m.original}→${(m.alts ?? []).join('/')}: ${m.name}`,
      ).map(c => ({
        ...c,
        mutagen: {
          original: m.original ?? '',
          alts: m.alts ?? [],
          effect: m.name,
          position: m.start,
        },
      })),
    ),
    ...clause(
      'contacts',
      ownTouching.length > 0
        ? `contacts ${listed(ownTouching, SHOWN_CONTACTS)}`
        : own.length > 0 &&
            `is outside the protein's interfaces with ${listed(ownNames(own), SHOWN_CONTACTS)}`,
    ).map(c => (nucleic.length ? { ...c, nucleic } : c)),
    ...clause(
      'foreign',
      !!foreign &&
        (ownTouching.length > 0
          ? `also touches ${foreign}`
          : own.length > 0
            ? `touches only ${foreign}`
            : `touches ${foreign}`),
    ),
    ...clause('epitope', epitope && 'is in an antibody epitope'),
    ...(bound.length > 0
      ? clause('binds', `binds ${listed(bound, SHOWN_CONTACTS)}`)
      : clause(
          'sites',
          sites.length > 0 &&
            `is in ${sites.length} ligand site${sites.length > 1 ? 's' : ''}`,
        )),
  ]
}

const HEADLINE_LENGTH = 120

// What a substitution does, as UniProt's curators word it: BRAF V600E's
// "constitutive and elevated kinase activity", HBB E6V's "at heterozygosity
// confers resistance to malaria".
const FUNCTIONAL =
  /activit|resist|confer|bind|stabil|transform|abolish|impair|reduc|increas|decreas|enhanc|constitutiv|sensitiv|loss of|gain of|fold|aggregat/i
// A clause every somatic or germline record carries; it says nothing about the
// substitution.
const FILLER = /^(somatic|germline) mutation$/i

// A variant's own name in a note, "Hb S" beside "Sickle cell disease".
const VARIANT_NAME_LENGTH = 8

const isVariantName = (c: string) => c.length <= VARIANT_NAME_LENGTH

// A curator note cut for a headline: the note's first clause (the disease or
// what the variant is called) and the variant's short name, then what the
// substitution does, then the rest, to the length budget.
function headlineNote(text: string) {
  const [first = '', ...rest] = text
    .replace(/; …$/, '')
    .split('; ')
    .filter(c => !FILLER.test(c))
  const ordered = [
    ...rest.filter(isVariantName),
    ...rest.filter(c => !isVariantName(c) && FUNCTIONAL.test(c)),
    ...rest.filter(c => !isVariantName(c) && !FUNCTIONAL.test(c)),
  ]
  let note = first
  for (const c of ordered) {
    if (note.length + c.length + 2 > HEADLINE_LENGTH) {
      return `${note}; …`
    }
    note = `${note}; ${c}`
  }
  return note
}

// The one fact a focused residue leads with: UniProt's note on the substitution
// the chip names, in the chip's numbering (HBB's "E6V — Sickle cell disease;
// …"), then the best-cited note, then what the residue binds or touches, then
// where it lies. A note gains the residue's DNA or RNA contact (TP53 R248
// reaches into DNA).
export function residueHeadline({
  variants,
  clauses,
  label,
  conservation,
  wildType = variants?.wildType,
}: {
  variants?: ResidueVariants
  clauses: ContextClause[]
  label?: string
  conservation?: ResidueConservation
  wildType?: string
}) {
  const named = namedResidue(label)
  const notes = variants?.notes ?? []
  const note =
    notes.find(n => named?.[3] && n.alts.includes(named[3])) ?? notes[0]
  const mutated = clauses.find(
    c => named?.[3] && c.mutagen?.alts.includes(named[3]),
  )?.mutagen
  const number = (position: number) => named?.[2] ?? String(position)
  if (!(variants && note) && mutated) {
    return `${mutated.original}${number(mutated.position)}${named?.[3]} — ${headlineNote(mutated.effect)}`
  }
  if (variants && note) {
    const at = `${named?.[1] ?? variants.wildType ?? ''}${named?.[2] ?? variants.position}`
    const nucleic = clauses.find(c => c.nucleic)?.nucleic
    const contact = nucleic ? ` · contacts ${nucleic.join(' and ')}` : ''
    return `${note.alts.map(a => `${at}${a}`).join(', ')} — ${headlineNote(note.text)}${contact}`
  }
  const experiment = clauses.find(c => c.mutagen)?.mutagen
  const lead = [
    clauses.find(c => c.kind === 'binds'),
    experiment && {
      kind: 'mutagen' as const,
      text: `${experiment.original}${number(experiment.position)}${experiment.alts.join('/')} — ${headlineNote(experiment.effect)}`,
    },
    clauses.find(c => c.nucleic),
    ...(
      ['site', 'contacts', 'region', 'foreign', 'domain', 'chain'] as const
    ).map(kind => clauses.find(c => c.kind === kind)),
  ].find(Boolean)
  const own = conservation?.profile.find(r => r.aa === wildType)
  const conserved =
    own && own.p >= CONSERVED_SHARE
      ? `conserved across homologues (${own.aa} ${Math.round(own.p * 100)}%)`
      : ''
  return lead
    ? `${clauseLine(lead)}${conserved ? ` · ${conserved}` : ''}`
    : conserved
      ? conserved.charAt(0).toUpperCase() + conserved.slice(1)
      : undefined
}

// The line a focused domain leads with: which of the protein's copies it is and
// what its alignment holds (NOTCH1's chip opens one of 36 EGF repeats against
// the Pfam seed).
export function domainHeadline(
  region: ProteinRegion,
  regions: ProteinRegion[],
  seedRows?: number,
) {
  const copies = regions
    .filter(r => r.kind === region.kind && r.accession === region.accession)
    .toSorted((a, b) => a.start - b.start)
  const index = copies.findIndex(r => r.start === region.start)
  const which =
    copies.length > 1 && index >= 0
      ? `${region.name} ${index + 1} of ${copies.length}`
      : region.name
  const seed =
    seedRows && region.pfam
      ? ` — opens beside ${seedRows} members of Pfam's ${region.pfam} seed`
      : ''
  return `${which} (${region.start}–${region.end})${seed}`
}
