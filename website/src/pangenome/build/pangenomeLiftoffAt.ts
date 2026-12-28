// Reads the genes at a place of HPRC's Liftoff annotation of a haplotype's
// release 2 assembly, its second one beside CAT's, by range request, kept as
// BED12 in a work dir so a rerun reads none twice.
//
// A file is 1.4 GB of plain GFF3 without an index. Its genes run in the order of
// contig name and start, each followed by its transcripts, so a place is found by
// halving the file. That reads whatever row it meets: a gene's rows can fill 3 MB
// before the next gene's.
import fs from 'fs'
import path from 'path'

import { writeAtomically } from './pangenomeAssemblyBases.ts'
import {
  bed12,
  bed12Model,
  liftoffGeneModelReader,
} from './pangenomeGeneModels.ts'

import type { Stretch } from './pangenomeAssemblyBases.ts'
import type { GenericFilehandle } from 'generic-filehandle2'

const BLOCK = 1 << 16
// longer than any row
const PROBE = 1 << 14
const CHUNK = 1 << 18

// `HG00097#1#CM094060.1` is the assembly's CM094060.1
const withoutHaplotype = (line: string) => line.replace(/^[^\t]*#/, '')

export function liftoffAt(file: GenericFilehandle, dir: string) {
  let stat: ReturnType<typeof file.stat> | undefined
  const rows = new Map<number, ReturnType<typeof rowAfter>>()

  // a character a byte, so an offset in the text is one in the file
  const read = async (start: number, length: number) =>
    new TextDecoder('latin1').decode(await file.read(length, start))

  // The place of the first whole row past a byte of the file
  async function rowAfter(start: number) {
    const [, refName, from] =
      /\n([^\t\n]+)\t[^\t\n]+\t[^\t\n]+\t(\d+)\t/.exec(
        await read(start, PROBE),
      ) ?? []
    return refName
      ? { refName: withoutHaplotype(refName), start: Number(from) - 1 }
      : undefined
  }

  // A byte that every gene at the place or past it comes after. A row before the
  // place is of a gene that starts before it
  async function before(refName: string, position: number, size: number) {
    let lo = 0
    let hi = Math.ceil(size / BLOCK)
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      const probe = rows.get(mid) ?? rowAfter(mid * BLOCK)
      rows.set(mid, probe)
      const row = await probe
      if (
        row &&
        (row.refName === refName ? row.start < position : row.refName < refName)
      ) {
        lo = mid
      } else {
        hi = mid
      }
    }
    return lo * BLOCK
  }

  // The rows of the genes that start in the stretch, and maybe of some before it
  async function rowsOf({ refName, start, end }: Stretch) {
    stat ??= file.stat()
    const { size } = await stat
    let text = ''
    for (let at = await before(refName, start, size); at < size; at += CHUNK) {
      text += await read(at, Math.min(CHUNK, size - at))
      const past = text
        .matchAll(/\n([^\t\n]+)\t[^\t\n]+\tgene\t(\d+)\t/g)
        .find(([, name, from]) => {
          const contig = withoutHaplotype(name!)
          return contig === refName ? Number(from) > end : contig > refName
        })
      if (past) {
        text = text.slice(0, past.index)
        break
      }
    }
    const first = /\n[^\t\n]+\t[^\t\n]+\tgene\t/.exec(text)
    return first ? text.slice(first.index + 1).split('\n') : []
  }

  // The coding genes that start in the stretch
  return async (w: Stretch) => {
    const kept = path.join(dir, `${w.refName}_${w.start}_${w.end}.bed`)
    if (!fs.existsSync(kept)) {
      const reader = liftoffGeneModelReader()
      for (const row of await rowsOf(w)) {
        reader.add(withoutHaplotype(row))
      }
      writeAtomically(
        kept,
        reader
          .finish()
          .models.filter(
            m =>
              m.cds.length &&
              m.refName === w.refName &&
              m.start >= w.start &&
              m.start < w.end,
          )
          .map(m => `${bed12(m)}\n`)
          .join(''),
      )
    }
    return fs
      .readFileSync(kept, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map(bed12Model)
  }
}
