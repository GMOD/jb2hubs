import { bareCommonName } from 'hubtools/commonName'

import { rowsMatching } from './searchScoring.ts'

import type { IndexEntry } from '../lib/searchIndex.ts'

type Include = (entry: IndexEntry) => boolean

interface Word {
  rows: number
  // one bit a letter, for ruling a word out before its distance is worked out:
  // a slip changes two of them at most
  letters: number
}

function lettersIn(word: string) {
  let bits = 0
  for (let i = 0; i < word.length; i++) {
    bits |= 1 << (word.charCodeAt(i) - 97)
  }
  return bits
}

function bitCount(bits: number) {
  let count = 0
  for (let left = bits; left !== 0; left &= left - 1) {
    count++
  }
  return count
}

// Every word of the names, with how many rows hold it. Not of the assembly
// names or the parentheticals, which are codes and not words anyone misspells.
function vocabularyOf(entries: IndexEntry[]) {
  const words = new Map<string, Word>()
  for (const entry of entries) {
    const names = [
      bareCommonName(entry[1]),
      entry[2],
      ...(entry[11] ?? []),
      ...(entry[13] ?? []),
    ]
    for (const word of new Set(
      names
        .join(' ')
        .toLowerCase()
        .split(/[^a-z]+/),
    )) {
      const known = words.get(word)
      if (known) {
        known.rows++
      } else if (word.length > 3) {
        words.set(word, { rows: 1, letters: lettersIn(word) })
      }
    }
  }
  return words
}

const vocabularies = new WeakMap<IndexEntry[], Map<string, Word>>()

function wholeVocabulary(index: IndexEntry[]) {
  let words = vocabularies.get(index)
  if (!words) {
    words = vocabularyOf(index)
    vocabularies.set(index, words)
  }
  return words
}

// Letters added, dropped, changed or swapped with their neighbour between two
// words, or Infinity where that is more than `most`.
export function editDistance(a: string, b: string, most: number) {
  if (Math.abs(a.length - b.length) > most) {
    return Infinity
  }
  let before: number[] = []
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1]
      const swapped = a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]
      row.push(
        Math.min(
          previous[j]! + 1,
          row[j - 1]! + 1,
          previous[j - 1]! + (same ? 0 : 1),
          swapped ? before[j - 2]! + 1 : Infinity,
        ),
      )
    }
    if (Math.min(...row) > most) {
      return Infinity
    }
    before = previous
    previous = row
  }
  const distance = previous[b.length]!
  return distance > most ? Infinity : distance
}

function undoubled(word: string) {
  return word.replace(/(.)\1+/g, '$1')
}

// The word nearest to one, the commonest among equals. Two slips are allowed
// only in a long word that starts with the right letter: otherwise they reach a
// different animal, as "mammoth" does the marmot. The wrong letter doubled is
// one slip, "gorrila" for "gorilla".
function nearestWord(words: Map<string, Word>, term: string) {
  const most = term.length < 8 ? 1 : 2
  const single = undoubled(term)
  const letters = lettersIn(term)
  let best: { word: string; distance: number; rows: number } | undefined
  for (const [word, { rows, letters: others }] of words) {
    if (word !== term && bitCount(letters ^ others) <= 2 * most) {
      const reach = word.startsWith(term.charAt(0)) ? most : 1
      const distance =
        letters === others && undoubled(word) === single
          ? 1
          : editDistance(term, word, reach)
      if (
        distance < Infinity &&
        (!best ||
          distance < best.distance ||
          (distance === best.distance && rows > best.rows))
      ) {
        best = { word, distance, rows }
      }
    }
  }
  return best?.word
}

// A gene symbol or an accession has digits, and a word of three or four letters
// typed alone is near too many others.
function mayBeMistyped(term: string, terms: string[]) {
  return /^[a-z]+$/.test(term) && term.length >= (terms.length > 1 ? 4 : 5)
}

// What a query that matches no genome was meant to be, or undefined where no
// near spelling of it matches one. `include` is the filter the reader has on.
export function suggestSpelling(
  index: IndexEntry[],
  terms: string[],
  include?: Include,
) {
  // First the words that are in no row at all, each put right by itself
  const query = terms.map(term =>
    mayBeMistyped(term, terms) && rowsMatching(index, [term]).length === 0
      ? (nearestWord(wholeVocabulary(index), term) ?? term)
      : term,
  )
  if (
    query.some((term, i) => term !== terms[i]) &&
    rowsMatching(index, query, include).length > 0
  ) {
    return query.join(' ')
  }
  // Then one word that is in some row, and in none beside the others, from the
  // names that hold the others: "galus" is in "megalus", and "gallus galus" is
  // a chicken
  if (query.length > 1) {
    for (const [i, term] of terms.entries()) {
      if (mayBeMistyped(term, terms)) {
        const beside = rowsMatching(index, query.toSpliced(i, 1), include)
        const word = nearestWord(vocabularyOf(beside), term)
        if (word) {
          return query.with(i, word).join(' ')
        }
      }
    }
  }
  return undefined
}
