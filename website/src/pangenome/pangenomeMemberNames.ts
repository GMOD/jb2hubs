// What a row is called on every page but the human one: the animals or lines it
// stands for. A panel of a few dozen has names a reader knows, and on dog the
// breed is the story, where "Group 3" said nothing (Colin, 2027-01-01). A human
// row can stand for hundreds of people, whose sample ids say nothing either.

// How a name in the files reads, where a dataset lists none. A dataset goes to the
// page as data, which holds no function
const SPELLINGS = {
  // "C57BL_6J_T2T": a strain's slash is written `_`, and a space too
  strain: (sample: string) => sample.replace('_', '/').replaceAll('_', ' '),
  // "BDSC_1349", "A4_HiFi" and "BS1_A3"
  line: (sample: string) => sample.replace(/_HiFi$/, '').replaceAll('_', ' '),
}

export type MemberNames =
  | Readonly<Record<string, string>>
  | keyof typeof SPELLINGS

interface Named {
  memberNames?: MemberNames
}

// The first few named, so that a name stays beside its row
const NAMED = 2

const sampleOf = (haplotype: string) => haplotype.split('#')[0] ?? haplotype

const nameOf = ({ memberNames }: Named, haplotype: string) => {
  const sample = sampleOf(haplotype)
  return typeof memberNames === 'string'
    ? SPELLINGS[memberNames](sample)
    : (memberNames?.[sample] ?? sample)
}

// "Whippet, mixed breed" or "Basenji, Beagle and 11 more", each name once
// though several haplotypes have it, or undefined where the dataset has none
export function rowMembers(dataset: Named, members: readonly string[]) {
  if (dataset.memberNames === undefined || members.length === 0) {
    return undefined
  }
  const names = [...new Set(members.map(m => nameOf(dataset, m)))]
  const more = names.length - NAMED
  return more > 0
    ? `${names.slice(0, NAMED).join(', ')} and ${more} more`
    : names.join(', ')
}
