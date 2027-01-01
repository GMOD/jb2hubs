// How NCBI names the sequence a gene is on, and the names the gene pages show
// or search by. Datasets gives a chromosome its own name (17, 2L, VIII, MT), an
// unplaced scaffold "Unplaced Scaffold", and one placed only within a
// chromosome "27 Unlocalized Scaffold". The accession does not tell them apart:
// fly's chromosome arms are NT_ records.

interface Sequence {
  refName: string
  chromosome: string
}

// Whether the sequence is a scaffold the assembly has not placed, and the
// chromosome it is on or known to belong to
export function scaffoldPlacement({ chromosome, refName }: Sequence) {
  const unplaced =
    /unplaced/i.test(chromosome) ||
    (chromosome === refName && !refName.startsWith('NC_'))
  const unlocalized = /unlocalized/i.test(chromosome)
  return {
    loose: unplaced || unlocalized,
    chromosome: unplaced
      ? undefined
      : chromosome.replace(/\s*unlocalized scaffold$/i, ''),
  }
}

// The name UCSC's files give the sequence: chr17, chr2L, chrVIII, chrM, or its
// accession where NCBI gives it no short name of its own
export function ucscSequenceName({ chromosome, refName }: Sequence) {
  return chromosome === 'MT'
    ? 'chrM'
    : chromosome !== 'Un' && /^[A-Za-z0-9]{1,5}$/.test(chromosome)
      ? `chr${chromosome}`
      : refName
}

// NCBI's own name for the sequence, or its accession where that name says
// nothing about which scaffold, or is missing
export function sequenceLabel(name: string | undefined, accession: string) {
  return name && !/scaffold/i.test(name) ? name : accession
}

// Where Gene's position search looks: the chromosome by name, or the sequence
// by accession, since Gene can name a chromosome from a newer assembly than
// the one it gives positions on. Chinese hamster Tp53 is "7" there but placed
// on scaffold NW_003613643.1 of CHO-K1. The search does not know Datasets' name
// for such a scaffold, and searching it drew a quarter of the species in
// TP53's set as the query alone.
export function searchPlace(sequence: Sequence) {
  const { chromosome, refName } = sequence
  return scaffoldPlacement(sequence).loose
    ? `${refName}[All+Fields]`
    : `(${chromosome}[chromosome]+OR+${refName}[All+Fields])`
}

// Whether two sequences could be neighbors: one is an unplaced scaffold, and
// nothing says they are on different chromosomes
export function mayAdjoin(a: Sequence, b: Sequence) {
  const pa = scaffoldPlacement(a)
  const pb = scaffoldPlacement(b)
  return (
    (pa.loose || pb.loose) &&
    (pa.chromosome === undefined ||
      pb.chromosome === undefined ||
      pa.chromosome === pb.chromosome)
  )
}
