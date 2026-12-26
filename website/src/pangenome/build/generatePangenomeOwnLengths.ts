// Prints, for each line of an assembly's calls, what its own sequence shows
// there (`pangenomeOwnLengths.ts`): `=` the call's own length, `.` nothing, or
// the size change to state in its place.
//
// <calls.bed> is `minigraph --call`'s, one line per bubble of the graph:
//   chrom start end >source >sink walk[:length:strand:contig:start:end]
// where `.` is no call and `*` a walk with no segment. <segments.tsv> has each
// segment's id, length, start and rank. A gap list is `sequence start end`.
//
// <beside.tsv> gets the losses that inLineLosses.py is to look at, those with
// about as much sequence of the contig's own beside them (`besideLoss`): the
// call's line, from 0, the reference, the site and the bp lost of it, the
// reference out to where they are looked at, and the contig there.
//
//   node src/pangenome/build/generatePangenomeOwnLengths.ts <calls.bed> \
//     <segments.tsv> <assembly gaps.bed> <reference gaps.bed> <beside.tsv> \
//     <alignments.gaf>...
import fs from 'fs'
import readline from 'readline'

import {
  besideLoss,
  holdsGap,
  parseAlignment,
  parseWalk,
  sharesStretch,
  shownBy,
  stretchOver,
} from './pangenomeOwnLengths.ts'

import type { Segment, Shown, Step } from './pangenomeOwnLengths.ts'

const [
  callsFile,
  segmentsFile,
  assemblyGaps,
  referenceGaps,
  besideFile,
  ...gafs
] = process.argv.slice(2)
if (
  !callsFile ||
  !segmentsFile ||
  !assemblyGaps ||
  !referenceGaps ||
  !besideFile ||
  gafs.length === 0
) {
  throw new Error(
    'usage: node src/pangenome/build/generatePangenomeOwnLengths.ts <calls.bed> <segments.tsv> <assembly gaps.bed> <reference gaps.bed> <beside.tsv> <alignments.gaf>...',
  )
}

const rowsOf = (file: string) =>
  fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter(line => line !== '' && !line.startsWith('#'))
    .map(line => line.split('\t'))

const gapsOf = (file: string) =>
  Map.groupBy(
    rowsOf(file).map(([name, start, end]) => ({
      name: name!,
      gap: [Number(start), Number(end)] as const,
    })),
    r => r.name,
  )

const listed = (file: string) =>
  new Map([...gapsOf(file)].map(([name, rows]) => [name, rows.map(r => r.gap)]))

const segments = new Map<string, Segment>(
  rowsOf(segmentsFile).map(([id, length, start, rank]) => [
    id!,
    { length: Number(length), start: Number(start), rank: Number(rank) },
  ]),
)
const assembly = listed(assemblyGaps)
const reference = listed(referenceGaps)

const stepOf = (text: string): Step => parseWalk(text)[0]!

const sites = rowsOf(callsFile).map(
  ([chrom, start, end, source, sink, call]) => {
    const [walk = '.', , , contig, from, to] = call!.split(':')
    return {
      chrom: chrom!,
      start: Number(start),
      end: Number(end),
      source: stepOf(source!),
      sink: stepOf(sink!),
      walk: walk === '.' ? undefined : parseWalk(walk),
      // where minigraph read the call, which tells apart two alignments that
      // take one route
      read:
        contig === undefined
          ? undefined
          : {
              contig,
              start: Math.min(Number(from), Number(to)),
              end: Math.max(Number(from), Number(to)),
            },
    }
  },
)
const bySource = new Map(sites.map((site, n) => [site.source.id, n]))
const lengthOf = (walk: readonly Step[]) =>
  walk.reduce((sum, { id }) => sum + segments.get(id)!.length, 0)
// what each alignment over a site shows of its call
const found = new Map<number, Shown[]>()
const beside: string[] = []

for (const gaf of gafs) {
  for await (const line of readline.createInterface({
    input: fs.createReadStream(gaf, { highWaterMark: 1 << 22 }),
    crlfDelay: Infinity,
  })) {
    const alignment = parseAlignment(line, segments)
    const besideOf = besideLoss(alignment, segments)
    alignment.path.forEach(({ id }, at) => {
      const n = bySource.get(id)
      const site = n === undefined ? undefined : sites[n]
      if (n === undefined || !site?.walk) {
        return
      }
      const stretch = stretchOver(alignment, at, site, segments)
      const { read } = site
      if (
        !stretch ||
        (read !== undefined &&
          (read.contig !== stretch.contig ||
            read.start > stretch.end ||
            read.end < stretch.start))
      ) {
        return
      }
      const routeBp = lengthOf(site.walk)
      const delta = routeBp - (site.end - site.start)
      const shown = shownBy(stretch, {
        delta,
        routeBp,
        alone: !sharesStretch(sites, n, stretch),
        // a gap in what minigraph read the call from too, out to its nearest
        // seeds: cerasiforme_BGV006232 has 13 kb of a repeat between one and a
        // jump of 306 kb at tomato chr6:14.62 Mb
        gap:
          holdsGap(assembly, stretch.contig, ...stretch.flanks) ||
          (read !== undefined &&
            holdsGap(assembly, read.contig, read.start, read.end)) ||
          holdsGap(reference, site.chrom, stretch.refStart, stretch.refEnd),
      })
      found.set(n, (found.get(n) ?? []).concat(shown))
      const lossBp = shown === '.' ? 0 : -(shown === '=' ? delta : shown)
      const own = besideOf(stretch, lossBp)
      if (own) {
        beside.push(
          [
            n,
            site.chrom,
            site.start,
            site.end,
            lossBp,
            ...own.ref,
            stretch.contig,
            ...own.contig,
          ].join('\t'),
        )
      }
    })
  }
}

const shown = sites.map((_, n): Shown => {
  const [first = '.', ...others] = found.get(n) ?? []
  return others.every(s => s === first) ? first : '.'
})
fs.writeFileSync(besideFile, beside.map(line => `${line}\n`).join(''))
fs.writeSync(1, shown.map(s => `${s}\n`).join(''))
