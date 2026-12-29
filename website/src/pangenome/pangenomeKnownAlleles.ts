// Named alleles a pangenome page tells the story of: what each is, what it
// does, who in the panel carries it and the paper that found it. One list per
// dataset, beside its loci, feeds both the page and the "Known alleles" track
// every launch over one opens. `generatePangenomeKnownAlleles.ts` writes the
// track's GFF3 into `pangenome-config/<graph>/`, and `upload.sh` publishes it
// beside the graph config.
//
// Every claim cites a paper whose abstract or text states it, checked on
// PubMed; every span and carrier list was read off the dataset's sidecar, or for
// an allele under 50 bp off its walks and dbSNP.

import { bucketUrl, mirroredFile } from './pangenomeBucket.ts'
import { gffAttributes } from './pangenomeGff3.ts'
import { gains, isChange, sizeOf } from './pangenomeMarks.ts'

import type { PangenomeDataset } from './pangenomeDataset.ts'
import type { DiffersStrip, NamedPlace } from './pangenomeDiffers.ts'
import type { FormMark, Owner } from './pangenomeMarks.ts'

// How the map draws a haplotype that differs from the reference here, and
// what to call it. Where the reference carries the allele, the drawn change is
// its absence: GRCh38 is Hp2, so a 1.7 kb deletion at HP is Hp1.
interface DrawnChange {
  gain: boolean
  bp: number
  label: string
  // bases on the change's other side, where it is not 0: rpm1-null's 3.87 kb
  // leave 186 bp of other sequence. Only a replacement of both sizes is it
  left?: number
  // where on the reference the change lies, where that is one place in the
  // allele's span: GSTM1's copy beside the deletion
  at?: number
  // the card's words for a haplotype making it without the allele's other
  // changes, where "alone" would say more than its walk does
  without?: string
}

// An allele under 50 bp, which no row names. The strip of a page without rows
// marks it over `start` to `end`, the reference's bases that it replaces, and
// counts the haplotypes whose path has as many bases as `alt` there instead. A
// path has no bases, so an entry goes in once every such haplotype's own
// assembly is found to have `alt`
interface SmallAllele {
  // what the strip calls it, where the card has its whole name
  label: string
  dbSnp: string
  // on the reference's strand, as dbSNP writes them
  ref: string
  alt: string
  // haplotypes whose assembly has the allele where their own reads don't
  notIn?: string[]
}

// A repeat that haplotypes have more or fewer copies of, `copies` on the
// reference over `start` to `end`. The strip says how few and how many
interface RepeatAllele {
  label: string
  unit: string
  copies: number
}

export interface KnownAllele {
  id: string
  name: string
  // 0-based half-open, on the dataset's reference
  chrom: string
  start: number
  end: number
  // What the allele is, what it does and what the reference carries.
  about: string
  // Who in the panel carries it, for the track, which cannot count; the page
  // counts live from the window's forms.
  inPanel: string
  // Empty where the map draws the allele in pieces: GSTM1's 18 kb deletion
  // sits beside an 18 kb insertion of a copy on 40 haplotypes.
  drawn: DrawnChange[]
  // Changes the box counts the rows' haplotypes with, named as here, which
  // the map does not rename: GSTM1's deletion and the copy beside it
  told?: DrawnChange[]
  // One under 50 bp, which a page names on its strip and nowhere else
  small?: SmallAllele | RepeatAllele
  citations: { label: string; url: string }[]
}

// The places of a sequence that its strip names, as the walks' reader asks for
// them
export const namedPlaces = (
  alleles: readonly KnownAllele[],
  chrom: string,
): NamedPlace[] =>
  alleles.flatMap(({ id, start, end, small, chrom: on }): NamedPlace[] =>
    small === undefined || on !== chrom
      ? []
      : 'unit' in small
        ? [
            {
              id,
              start,
              end,
              repeat: { unitBp: small.unit.length, copies: small.copies },
            },
          ]
        : [
            {
              id,
              start,
              end,
              altLength: small.alt.length,
              ...(small.notIn ? { notIn: small.notIn } : {}),
            },
          ],
  )

// The alleles a page tells of: each larger one in its window, and each small one
// that its strip names, so none that nobody has and none on a page with rows
export const allelesTold = (
  alleles: readonly KnownAllele[],
  strip?: DiffersStrip,
) => alleles.filter(a => !a.small || strip?.named.some(n => n.id === a.id))

export const overlapsAllele = (
  a: Pick<KnownAllele, 'chrom' | 'start' | 'end'>,
  region: { chrom: string; start: number; end: number },
) => a.chrom === region.chrom && a.start < region.end && region.start < a.end

// The allele a bare visit's example tells of, which the index names each
// dataset by
export const leadAllele = (
  dataset: Pick<PangenomeDataset, 'loci' | 'knownAlleles'>,
) => {
  const lead = dataset.loci.find(l => !l.unlisted)
  return lead
    ? dataset.knownAlleles.find(a => overlapsAllele(a, lead))
    : undefined
}

// A haplotype's own walk places an insertion a few bases from where the
// paper's record does. A sidecar mark is the record itself, so it lies in the
// allele's span or is another record: at qSW5 a +240 bp insertion 266 bp
// before the allele's site named a haplotype with Kasalath's allele there the
// 950 bp deletion too.
const PLACEMENT_SLACK_BP = 1000

const slackOf = (m: FormMark) =>
  isChange(m) && m.state === undefined ? 0 : PLACEMENT_SLACK_BP

// 10%, which keeps KIT's 6.9 kb long allele apart from its 6.0 kb
// intermediate one.
const SIZE_TOLERANCE = 0.1

const gainOf = (m: FormMark) =>
  m.kind === 'insertion' || m.kind === 'duplication'
    ? true
    : m.kind === 'deletion'
      ? false
      : m.kind === 'replacement' || m.kind === 'net'
        ? gains(m)
        : undefined

// A change lies at an allele's change where it is near the place the change
// is stated at, else where it overlaps the allele's span
const placedAt = (
  c: { start: number; end: number },
  a: KnownAllele,
  d: DrawnChange,
  slack = PLACEMENT_SLACK_BP,
) =>
  d.at === undefined
    ? a.start - slack <= c.end && c.start <= a.end + slack
    : Math.abs(c.start - d.at) <= slack && Math.abs(c.end - d.at) <= slack

const sizedAs = (bp: number, stated: number) =>
  Math.abs(stated - bp) <= SIZE_TOLERANCE * Math.max(stated, bp)

// A mark's size is the difference of its sides
const isChangeOf = (m: FormMark, a: KnownAllele, d: DrawnChange) =>
  placedAt(m, a, d, slackOf(m)) &&
  d.gain === gainOf(m) &&
  sizedAs(sizeOf(m), d.bp - (d.left ?? 0))

// The drawn change a mark is, if it is one.
export function drawnChangeOf(m: FormMark, alleles: readonly KnownAllele[]) {
  return alleles
    .flatMap(allele =>
      allele.drawn
        .filter(drawn => isChangeOf(m, allele, drawn))
        .map(drawn => ({ allele, drawn })),
    )
    .at(0)
}

// A haplotype's own change on a walk page, read whole, is the allele's where
// it is of its kind, a gain only an insertion and a loss only a deletion
// unless the allele states what is left, at its place, and of its size within
// a tenth
const isOwnOf = (o: Owner, a: KnownAllele, d: DrawnChange) => {
  const [size, left] = d.gain
    ? [o.altLength, o.refLength]
    : [o.refLength, o.altLength]
  return sizedAs(left, d.left ?? 0) && placedAt(o, a, d) && sizedAs(size, d.bp)
}

// The drawn change a haplotype's own change on a walk page is, if it is one
// and inside the window: a row naming it says nothing of the window's edges
export function ownAlleleOf(o: Owner, alleles: readonly KnownAllele[]) {
  return alleles
    .flatMap(allele =>
      allele.drawn
        .filter(drawn => !o.past && isOwnOf(o, allele, drawn))
        .map(drawn => ({ allele, drawn })),
    )
    .at(0)
}

// Each change the box counts an allele by, drawn or told, with whether a mark
// is it, and on a walk page whether a haplotype's own change is
export const countedChanges = (allele: KnownAllele) =>
  [...allele.drawn, ...(allele.told ?? [])].map(change => ({
    label: change.label,
    without: change.without,
    is: (m: FormMark) => isChangeOf(m, allele, change),
    isOwn: (o: Owner) => isOwnOf(o, allele, change),
  }))

const KNOWN_ALLELES_FILE = 'known-alleles.gff3'

// The bucket copy beside the graph config, CORS-open as the config is.
export const knownAllelesUrl = (dataset: PangenomeDataset) =>
  bucketUrl(dataset.graphBrowser, KNOWN_ALLELES_FILE)

// The committed copy `upload.sh` publishes there
export const knownAllelesFile = (dataset: PangenomeDataset) =>
  mirroredFile(dataset.graphBrowser, KNOWN_ALLELES_FILE)

const knownAllelesTrackId = (dataset: PangenomeDataset) =>
  `${dataset.id}-known-alleles`

// The track a launch opens where a known allele is in its window, as an
// inline session track so the reference configs need not carry it.
export function knownAllelesTrack(
  dataset: PangenomeDataset,
  region: { chrom: string; start: number; end: number },
) {
  return dataset.knownAlleles.some(a => overlapsAllele(a, region))
    ? {
        type: 'FeatureTrack',
        trackId: knownAllelesTrackId(dataset),
        name: 'Known alleles',
        assemblyNames: [dataset.reference.assembly],
        adapter: { type: 'Gff3Adapter', uri: knownAllelesUrl(dataset) },
      }
    : undefined
}

// One `sequence_alteration` per allele. JBrowse's feature details link a url
// inside a value, so each citation names its paper and then its url.
export function knownAllelesGff3(alleles: readonly KnownAllele[]) {
  const lines = [...alleles]
    .toSorted((a, b) =>
      a.chrom === b.chrom ? a.start - b.start : a.chrom < b.chrom ? -1 : 1,
    )
    .map(a =>
      [
        a.chrom,
        'jb2hubs',
        'sequence_alteration',
        a.start + 1,
        a.end,
        '.',
        '.',
        '.',
        gffAttributes([
          ['ID', a.id],
          ['Name', a.name],
          ['Note', a.about],
          ['in_panel', a.inPanel],
          ['citation', a.citations.map(c => `${c.label} ${c.url}`)],
        ]),
      ].join('\t'),
    )
  return `##gff-version 3\n${lines.join('\n')}\n`
}
