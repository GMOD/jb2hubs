// The sequences a whole-genome dotplot has axes for, off a chrom.sizes file. A
// genome's every sequence is hundreds of slivers beside its chromosomes: hg38
// lists 711, and a scaffold-level pair drew 29,886 by 1,958 and showed nothing.

import { hostedUrl } from '../config/jbrowse.ts'
import { fetchText } from './fetchJson.ts'

interface Sequence {
  name: string
  length: number
}

export interface MainSequences {
  names: string[]
  // bp of the whole genome
  total: number
}

// Alternate haplotypes and what is not placed on a chromosome, by UCSC's names
// and NCBI's
const ASIDE = /_(alt|fix|random|hap\d+)$|^chr(U|Un|Uextra)(_|$)|^N[TW]_/

// More axis labels than this do not fit, and a genome that needs more has no
// chromosomes to speak of.
const MOST = 100

const ROMAN: Record<string, number> = { I: 1, V: 5, X: 10 }

function romanValue(name: string) {
  const numeral = /^chr([IVX]+)$/.exec(name)?.[1]
  const digits = (numeral ?? '').split('').map(c => ROMAN[c] ?? 0)
  return numeral
    ? digits.reduce((sum, d, i) => sum + (d < (digits[i + 1] ?? 0) ? -d : d), 0)
    : undefined
}

// chr2 before chr10, and chrV before chrIX where all are numerals (yeast, worm)
function inOrder(names: string[]) {
  const values = new Map(names.map(name => [name, romanValue(name)]))
  const roman = names.every(name => values.get(name) !== undefined)
  return names.toSorted((a, b) =>
    roman
      ? values.get(a)! - values.get(b)!
      : a.localeCompare(b, 'en', { numeric: true }),
  )
}

export function parseChromSizes(text: string): Sequence[] {
  return text.split('\n').flatMap(line => {
    const [name, length] = line.split('\t')
    return name && Number(length) > 0 ? [{ name, length: Number(length) }] : []
  })
}

const lengthOf = (sequences: Sequence[]) =>
  sequences.reduce((sum, s) => sum + s.length, 0)

// The longest sequences that hold 99% of what is placed, or undefined where they
// are under 60% of the genome, which is then in too many pieces to plot.
export function mainSequences(all: Sequence[]): MainSequences | undefined {
  const total = lengthOf(all)
  const placed = all.filter(s => !ASIDE.test(s.name))
  const pool = placed.length > 0 ? placed : all
  const wanted = 0.99 * lengthOf(pool)
  const main: Sequence[] = []
  let covered = 0
  for (const s of pool.toSorted((a, b) => b.length - a.length)) {
    if (covered >= wanted || main.length === MOST) {
      break
    }
    main.push(s)
    covered += s.length
  }
  return total > 0 && covered / total >= 0.6
    ? { names: inOrder(main.map(s => s.name)), total }
    : undefined
}

// `path` as the catalog has it: on our bucket, or a url of UCSC's where the
// genome's files are not mirrored
export async function loadMainSequences(path: string) {
  const text = await fetchText(path.startsWith('/') ? hostedUrl(path) : path)
  return mainSequences(parseChromSizes(text))
}
