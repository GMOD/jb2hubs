import { bareCommonName, commonNameLabel } from 'hubtools/commonName'

import { IS_REFERENCE, accessionsOf } from '../lib/searchIndex.ts'

import type { HostedGenomeRef } from '../config/jbrowse.ts'
import type { IndexEntry } from '../lib/searchIndex.ts'

export function scoreTerm(term: string, field: string) {
  if (field.startsWith(term)) {
    return 3
  }
  if (field.includes(` ${term}`)) {
    return 2
  }
  if (field.includes(term)) {
    return 1
  }
  return 0
}

interface Name {
  full: string
  // `full` without a trailing abbreviated binomial: "potato S.tuberosum" and
  // "fly D.melanogaster" name their organism in what comes before it. Empty for
  // a virus, which is named after its host ("Potato virus P").
  core: string
}

function nameOf(full: string, viral: boolean): Name {
  return {
    full,
    core: viral ? '' : full.replace(/(\S) [a-z]\. ?[a-z-]+.*$/, '$1'),
  }
}

// English names the thing last, so "bread wheat" is a wheat and "wheat leaf
// rust" is not. A whole name beats that, and both beat a prefix.
function scoreName(term: string, { full, core }: Name) {
  return full === term
    ? 6
    : core === term
      ? 5
      : core.endsWith(` ${term}`)
        ? 4
        : scoreTerm(term, full)
}

// The GenBank and RefSeq accessions of one genome differ only in their prefix,
// and a UCSC db records whichever one its sourceName happened to carry — hg38 is
// GCA_000001405.15 while the GenArk row for the same genome is GCF_000001405.40.
// Matching on the prefixless digits makes either query find both.
function withoutAccessionPrefix(text: string) {
  return text.replace(/gc[af]_/g, '')
}

// Newer assemblies first, over a window wide enough for every year in the index.
function recency(year: number) {
  return year ? Math.min(1, Math.max(0, (year - 1995) / 35)) : 0
}

// Words that say what kind of thing is wanted, not which: "human genome"
const FILLER = new Set([
  'genome',
  'genomes',
  'assembly',
  'assemblies',
  'reference',
])

// A bare `gcf_` strips to nothing, and an empty term is a substring of every
// row: typed alone it matched all 52,727. So it is not a term at all. A filler
// word is one only when nothing else was typed.
function usableTerms(rawTerms: string[]) {
  const terms = rawTerms
    .map(term => term.trim())
    .filter(term => withoutAccessionPrefix(term) !== '')
  const meaningful = terms.filter(term => !FILLER.has(term))
  return meaningful.length > 0 ? meaningful : terms
}

const IRREGULAR_PLURALS: Record<string, string> = {
  mice: 'mouse',
  geese: 'goose',
  wolves: 'wolf',
  oxen: 'ox',
}

// What a plural may be the plural of: "octopuses" is not "octopuse", but only a
// whole word of a row matches, so a wrong guess finds nothing.
export function singulars(term: string) {
  const irregular = IRREGULAR_PLURALS[term]
  return irregular
    ? [irregular]
    : term.length < 4 || !/^[a-z]+s$/.test(term) || /(ss|us|is)$/.test(term)
      ? []
      : [
          term.slice(0, -1),
          ...(term.endsWith('es') ? [term.slice(0, -2)] : []),
          ...(term.endsWith('ies') ? [`${term.slice(0, -3)}y`] : []),
        ]
}

function lettersOf(text: string) {
  return text.replace(/[^a-z0-9]/g, '')
}

// What scoring reads off an entry, lowercased and joined once per index rather
// than once per entry per keystroke. Measured 2026-09-24 over all 53,056
// entries under node: rebuilding them cost 28–63 ms a query, reading them
// prepared costs 1–3 ms, and preparing them is under 80 ms once. `bonus` is the
// tiebreakers, which depend on the entry alone.
interface Searchable {
  entry: IndexEntry
  id: string
  // Without GenArk's parenthetical, which is scored with the assembly name
  commonName: Name
  // Names the index borrowed or was given, matched like the common name
  aliases: Name[]
  scientificName: string
  // Empty for a virus, whose first word is its host's
  genus: string
  // Then the parenthetical, which in "human (GRCh38.p14 2022)" names the
  // assembly and its year. Scored as the common name, it outranked hg38's own
  // assembly field for "GRCh38", and put hs1 18th for "t2t", under rows such as
  // "Swan (goose T2T HZ-2024a 2024)".
  assemblyName: string
  accessionText: string
  // accessionText with a space at each end, so a whole token is a substring
  accessionTokens: string
  all: string
  // What run-together words are looked for in, and the same with nothing but
  // letters and digits, which rules a row out without the regex
  looseText: string
  letters: string
  bonus: number
}

const NO_ALIASES: string[] = []

function prepare(entry: IndexEntry): Searchable {
  const viral = entry[5] === 'viral'
  const commonName = entry[1].toLowerCase()
  const borrowed = entry[11]?.[0]?.toLowerCase()
  const aliases =
    entry[11]?.length || entry[13]?.length
      ? [...(entry[11] ?? []), ...(entry[13] ?? [])].map(name =>
          name.toLowerCase(),
        )
      : NO_ALIASES
  const scientificName = entry[2].toLowerCase()
  const assemblyName = entry[3].toLowerCase()
  const bare = bareCommonName(commonName)
  const label = commonNameLabel(commonName)
  const accessions = accessionsOf(entry).join(' ').toLowerCase()
  const accessionText = `${accessions} ${withoutAccessionPrefix(accessions)}`
  const names = `${aliases.join(' ')} ${scientificName} ${assemblyName}`
  // "hsapiens" and "celegans" run an abbreviated binomial together. A virus
  // has none, and its label names a host ("H.sapiens-wt/GIN/...").
  const looseText = viral
    ? `${bare} ${names}`
    : `${commonName} ${names} ${scientificName.replace(/^(\S)\S* /, '$1 ')}`
  return {
    entry,
    id: entry[0].toLowerCase(),
    commonName: nameOf(bare, viral),
    aliases: aliases.map(name => nameOf(name, false)),
    scientificName,
    genus: viral ? '' : scientificName.split(' ', 1)[0]!,
    assemblyName: label ? `${assemblyName} ${label}` : assemblyName,
    accessionText,
    accessionTokens: ` ${accessionText} `,
    all: `${accessionText} ${commonName} ${names}`,
    looseText,
    letters: lettersOf(looseText),
    bonus: tiebreak(entry, borrowed ? bareCommonName(borrowed) : bare),
  }
}

// Tiebreakers between equally-matching rows, each band an order of magnitude
// below the one above so a stronger signal always decides. They stay well
// under 1 so they never outrank a better textual match. A row with borrowed
// names is measured by the first of them, which is the name search matches it
// by: "A. gambiae" is short because it is abbreviated, and put anoGam3 above
// "African clawed frog" for "african".
function tiebreak(entry: IndexEntry, bareName: string) {
  // Prefer the least cluttered common name, so "human (GRCh38.p14 2022)" beats
  // "human papillomavirus type 85 (...)" for the query "human".
  let bonus = 0.5 / (1 + bareName.length)

  // Curation: the assembly someone deliberately designated as *the* one for this
  // species. UCSC building a full browser for a db and NCBI designating a
  // reference genome are the two such signals we have, and both must outweigh
  // recency — otherwise the 464 HPRC haplotypes (2024) bury hg38 and GRCh38.
  //
  // TWO BANDS, not one, because the two signals do not buy a user the same
  // thing: a UCSC db opens with that genome's whole track catalog, a GenArk
  // accession with whatever its hub carries. Flat at 0.03 each they tied, and
  // "human" then came down to recency — which put GCF_000001405.40 (GRCh38.p14,
  // an NCBI reference, 2022) above hg38 (2013) and hs1, i.e. the sparser browser
  // first. The gap here (0.03) is wider than recency can ever be (0.02), so a
  // UCSC db outranks a GenArk reference of the same genome at every pair of
  // years.
  if (entry[5] === 'ucsc') {
    bonus += 0.06
  }
  if (entry[7] & IS_REFERENCE) {
    bonus += 0.03
  }

  // Recency, which is what separates current assemblies from retired ones within
  // a species: mm39 (2020) over mm7 (2005), danRer11 (2017) over danRer3 (2005).
  bonus += 0.02 * recency(entry[8])

  // Prefer more complete assemblies. Note this band never fires for a UCSC db:
  // those rows carry an empty assemblyStatus, so it is a small standing bonus
  // for GenArk rows rather than a comparison between the two sources. It sits
  // an order of magnitude below recency, so nothing above it turns on this.
  const status = entry[4].toLowerCase()
  if (status === 'chromosome') {
    bonus += 0.002
  } else if (status === 'complete genome') {
    bonus += 0.001
  }

  // Last resort between same-year UCSC dbs: UCSC's own ordering for the species.
  if (entry[9]) {
    bonus += 0.0005 / entry[9]
  }
  return bonus
}

// A term as typed, and the other spellings a row may hold it in.
interface Term {
  text: string
  // with its GCA_/GCF_ dropped
  accession: string
  // "bats" -> "bat", matched as a whole word only
  singulars: { text: string; word: RegExp }[]
  // "t2t-chm13" -> "t2t chm13"
  spaced?: string
  // Any separators or none between the characters, for "ecoli" and "fruitfly"
  loose: { letters: string; pattern: RegExp }[]
}

// No lookbehind: Safari before 16.4 throws on one, and this runs on every page.
function wordStart(body: string) {
  return `(?:^|[^a-z0-9])${body}`
}

function wholeWord(body: string) {
  return new RegExp(`${wordStart(body)}(?![a-z0-9])`)
}

function prepareTerm(text: string): Term {
  const isAccession = /^gc[af]_/.test(text)
  const ones = singulars(text)
  const separated = !isAccession && /[a-z0-9][-_][a-z0-9]/.test(text)
  return {
    text,
    accession: withoutAccessionPrefix(text),
    singulars: ones.map(one => ({ text: one, word: wholeWord(one) })),
    spaced: separated ? text.replace(/[-_]/g, ' ') : undefined,
    // Not under three characters, which would match nearly anything. A term
    // with a separator may stop mid-word ("umd-3" for UMD_3.1); one without has
    // to end on a word, or "catro" is C. atrox.
    loose: isAccession
      ? []
      : [text, ...ones].map(lettersOf).flatMap(letters => {
          const body = letters.split('').join('[^a-z0-9]*')
          return letters.length < 3
            ? []
            : [
                {
                  letters,
                  pattern: separated
                    ? new RegExp(wordStart(body))
                    : wholeWord(body),
                },
              ]
        }),
  }
}

function prepareTerms(rawTerms: string[]) {
  return usableTerms(rawTerms).map(prepareTerm)
}

function scoreNames(term: string, commonName: Name, aliases: Name[]) {
  let best = scoreName(term, commonName)
  for (const name of aliases) {
    best = Math.max(best, scoreName(term, name))
  }
  return best
}

// The best match position across fields, using max (not sum) to avoid rewarding
// incidental matches in multiple fields
function scoreText(s: Searchable, text: string, accession = text) {
  return Math.max(
    scoreNames(text, s.commonName, s.aliases) * 4,
    // Weighted equal to the common name: users type genus names ("Arabidopsis",
    // "Drosophila", "Danio") at least as often, and ranking the common name
    // higher put viruses named after a host above the host itself.
    (text === s.genus ? 4 : scoreTerm(text, s.scientificName)) * 4,
    // "hs1" is the db, not "phage HS1", whose whole name it also is
    text === s.id ? 24 : 0,
    // A whole accession outranks one it is a prefix of: GCA_000001405.1 is
    // hg19, and as a prefix match it tied hg38's GCA_000001405.15, which then
    // won on recency.
    s.accessionTokens.includes(` ${accession} `)
      ? 8
      : scoreTerm(accession, s.accessionText) * 2,
    scoreTerm(text, s.assemblyName),
  )
}

// -1 when the row holds the term in no spelling
function scoreOne(s: Searchable, term: Term, loosely: boolean) {
  let best = s.all.includes(term.accession)
    ? scoreText(s, term.text, term.accession)
    : -1
  for (const one of term.singulars) {
    if (s.all.includes(one.text) && one.word.test(s.all)) {
      best = Math.max(best, scoreText(s, one.text))
    }
  }
  return best >= 0
    ? best
    : term.spaced && s.all.includes(term.spaced)
      ? scoreText(s, term.spaced)
      : loosely &&
          term.loose.some(
            l => s.letters.includes(l.letters) && l.pattern.test(s.looseText),
          )
        ? 4
        : -1
}

function score(s: Searchable, terms: Term[], loosely = false) {
  let total = terms.length > 0 ? s.bonus : -1
  for (const term of terms) {
    const value = scoreOne(s, term, loosely)
    if (value < 0) {
      return -1
    }
    total += value
  }
  return total
}

export function scoreEntry(entry: IndexEntry, rawTerms: string[]) {
  return score(prepare(entry), prepareTerms(rawTerms))
}

const prepared = new WeakMap<IndexEntry[], Searchable[]>()

function searchable(index: IndexEntry[]) {
  let rows = prepared.get(index)
  if (!rows) {
    rows = index.map(prepare)
    prepared.set(index, rows)
  }
  return rows
}

type Include = (entry: IndexEntry) => boolean

interface VersionedAccession {
  prefix: string
  digits: string
  version: number
}

function parseVersioned(text: string): VersionedAccession | undefined {
  const [, prefix, digits, version] =
    /^(gc[af])_(\d{9})\.(\d+)$/.exec(text) ?? []
  return prefix && digits
    ? { prefix, digits, version: Number(version) }
    : undefined
}

// How far a row is from the accession asked for; under 1 is that accession.
// Then one it is the start of, which may be half typed: `.4` on the way to
// `.40`. Then the next higher version a row records, which for a patch release is the
// assembly it patches, then the same version under the other prefix.
function accessionDistance(s: Searchable, want: VersionedAccession) {
  let best = Infinity
  for (const accession of accessionsOf(s.entry)) {
    const token = accession.toLowerCase()
    const has = parseVersioned(token)
    if (has?.digits === want.digits) {
      const ahead = has.version - want.version
      const samePrefix = has.prefix === want.prefix
      const distance =
        samePrefix && ahead === 0
          ? token === s.id
            ? 0
            : 0.5
          : samePrefix && `${has.version}`.startsWith(`${want.version}`)
            ? 1
            : samePrefix && ahead > 0
              ? 1 + ahead / 1000
              : !samePrefix && ahead === 0
                ? 2
                : 3 + Math.abs(ahead) / 1000
      best = Math.min(best, distance)
    }
  }
  return best
}

export interface SearchResult {
  entries: IndexEntry[]
  // The accession typed, when no row holds it and `entries` hold other versions
  // of it
  otherVersionsOf?: string
}

// A versioned accession is looked up, not text-matched: GRC keeps one number
// across major versions, so GCA_000001405.25 (GRCh38.p10) and GCF_000001405.25
// (GRCh37.p13) are different genomes, and the reader has to be told when what
// is listed is not what was asked for.
function searchAccession(
  rows: Searchable[],
  typed: string,
  want: VersionedAccession,
  include?: Include,
): SearchResult {
  const found = rows
    .filter(s => s.accessionText.includes(want.digits))
    .map(s => ({ s, distance: accessionDistance(s, want) }))
    .filter(f => f.distance < Infinity)
    .toSorted((a, b) => a.distance - b.distance || b.s.bonus - a.s.bonus)
  // Judged before `include`, or a clade filter that hides the exact row would
  // report it as missing.
  const exact = found.filter(f => f.distance < 1)
  const entries = (exact.length > 0 ? exact : found)
    .map(f => f.s.entry)
    .filter(entry => !include || include(entry))
  return exact.length > 0 || entries.length === 0
    ? { entries }
    : { entries, otherVersionsOf: typed.toUpperCase() }
}

// "9606", or an id said to be one: "taxid 9606", "txid9606", "NCBI:txid9606"
function parseTaxonId(terms: string[]) {
  const [, label, id] =
    /^((?:ncbi:?)?(?:txid|taxid|taxonid|taxon):?)?(\d+)$/.exec(
      terms.join(''),
    ) ?? []
  return id && (label || terms.length === 1)
    ? { id: Number(id), labelled: !!label }
    : undefined
}

// The assemblies of the taxon, best first. A bare number may also be part of a
// strain's or an assembly's name ("NBRC 13702"), so rows that hold it follow.
function searchTaxon(
  rows: Searchable[],
  terms: string[],
  taxon: { id: number; labelled: boolean },
  include?: Include,
) {
  const ofTaxon = rows
    .filter(s => s.entry[6] === taxon.id && (!include || include(s.entry)))
    .toSorted((a, b) => b.bonus - a.bonus)
    .map(s => s.entry)
  return taxon.labelled
    ? ofTaxon
    : [
        ...ofTaxon,
        ...searchText(rows, terms, include).filter(
          entry => entry[6] !== taxon.id,
        ),
      ]
}

// More than any sum of a query's term scores
const WHOLE_NAME = 1000

// The taxa a binomial names in full, which goes before any row that matches its
// words apart: "Panthera leo" listed leopards first, and "Rattus rattus" the
// Norway rat. By taxon, since a UCSC db may have the species' older name.
function taxaNamed(rows: Searchable[], terms: string[]) {
  const name = terms.join(' ')
  return new Set(
    terms.length > 1
      ? rows
          .filter(s => `${s.scientificName} `.startsWith(`${name} `))
          .map(s => s.entry[6])
      : [],
  )
}

function searchText(rows: Searchable[], terms: string[], include?: Include) {
  const query = prepareTerms(terms)
  // "hg 38"
  const joined = terms.length > 1 ? terms.join('') : undefined
  const named = taxaNamed(rows, terms)
  const pass = (loosely: boolean) => {
    const scored: { entry: IndexEntry; score: number }[] = []
    if (query.length > 0) {
      for (const s of rows) {
        if (!include || include(s.entry)) {
          const value = joined === s.id ? 100 : score(s, query, loosely)
          if (value >= 0) {
            scored.push({
              entry: s.entry,
              score: named.has(s.entry[6]) ? value + WHOLE_NAME : value,
            })
          }
        }
      }
    }
    return scored
  }
  // Words run together ("ecoli", "fruitfly") are tried only when nothing
  // matches as typed, so they cannot reorder a query that works.
  const typed = pass(false)
  const scored =
    typed.length === 0 && query.some(t => t.loose.length > 0)
      ? pass(true)
      : typed
  return scored.toSorted((a, b) => b.score - a.score).map(s => s.entry)
}

// The rows that hold every term as typed, in no order
export function rowsMatching(
  index: IndexEntry[],
  terms: string[],
  include?: Include,
) {
  const query = prepareTerms(terms)
  return searchable(index)
    .filter(s => (!include || include(s.entry)) && score(s, query) >= 0)
    .map(s => s.entry)
}

// Best-first ranking over the whole index, shared by the search page and the
// header typeahead so both order results the same way. `include` narrows the
// candidates before scoring (the page's clade / reference-only filters). The
// index is prepared on its first ranking and reused for every later one.
export function searchGenomes(
  index: IndexEntry[],
  terms: string[],
  include?: Include,
): SearchResult {
  const rows = searchable(index)
  const [first = '', ...others] = terms
  const want = others.length === 0 ? parseVersioned(first) : undefined
  const taxon = parseTaxonId(terms)
  return want
    ? searchAccession(rows, first, want, include)
    : {
        entries: taxon
          ? searchTaxon(rows, terms, taxon, include)
          : searchText(rows, terms, include),
      }
}

// Whether the words are the whole of a row's db, accession or name, rather than
// parts of one: "fly" and "mm39" are, "house" is not.
export function namesGenome(index: IndexEntry[], terms: string[]) {
  const text = terms.join(' ')
  const isName = ({ full, core }: Name) => full === text || core === text
  return searchable(index).some(
    s =>
      s.id === text ||
      s.scientificName === text ||
      s.accessionTokens.includes(` ${text} `) ||
      isName(s.commonName) ||
      s.aliases.some(isName),
  )
}

export function otherVersionsNote(accession: string) {
  return `${accession} isn’t listed here. These share its number but may be a different assembly; check the assembly name.`
}

// Someone deliberately designated this assembly as *the* one for its species —
// either UCSC built a browser for it or NCBI marked it a reference genome. Also
// drives the "Reference assemblies only" filter, which is how a user cuts the
// alternate haplotypes and GenBank/RefSeq duplicates out of a big result set.
export function isCurated(entry: IndexEntry) {
  return entry[5] === 'ucsc' || !!(entry[7] & IS_REFERENCE)
}

// The genome a row opens in JBrowse: a UCSC row's accession field is its db, and
// a GenArk row that is a UCSC db's assembly opens the db, as its own page does.
// GRCh38.p14's hub is gone from hgdownload, so its GenArk config opens an old copy.
export function hostedGenome(entry: IndexEntry): HostedGenomeRef {
  return {
    accession: entry[0],
    ucscDb: entry[5] === 'ucsc' ? entry[0] : entry[14],
  }
}

// The gene page for a query no genome matches: one word that is not an accession
// may be a gene.
export function genePageHref(query: string) {
  return /^(?!GC[AF]_)[\w.@-]*[a-z][\w.@-]*$/i.test(query)
    ? `/gene/?gene=${encodeURIComponent(query)}`
    : undefined
}

export function entryHref(entry: IndexEntry) {
  return entry[5] === 'ucsc' ? `/ucsc/${entry[0]}/` : `/accession/${entry[0]}/`
}
