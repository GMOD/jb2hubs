// The genes on a graph's loops, each from the gene files of some of the
// haplotypes that take it: BED12 on each assembly's own contigs, one canonical
// model per gene (pangenome-config/buildHprcGenes.sh). The reference's genes
// say nothing of a loop, whose sequence the reference lacks.

import { HttpError } from '../lib/fetchJson.ts'
import { tabixFile } from './pangenomeTabix.ts'

// where a haplotype's walk has a loop's sequence, on its own contig
interface LoopCarrier {
  // a PanSN name, `HG00097#1#CM094060.1`
  path: string
  start: number
  bp: number
}

interface Loop<C extends LoopCarrier> {
  id: string
  length: number
  carriers?: readonly C[]
}

// The loops named and the haplotypes read for each: an annotation misses
// copies, so a gene is named by most of the haplotypes read. A loop fewer take
// has no name: RHD's on one haplotype drew the eye first
const LOOPS = 10
const CARRIERS = 5

export function parseBedGenes(lines: readonly string[]) {
  return lines.map(line => {
    const [refName = '', from, to, name = '', , strand, codingFrom, codingTo] =
      line.split('\t')
    const start = Number(from)
    const end = Number(to)
    const coding = { start: Number(codingFrom), end: Number(codingTo) }
    return {
      name,
      refName,
      start,
      end,
      strand: strand === '-' ? -1 : 1,
      // its whole span, as the page outlines the reference's genes
      exons: [{ start, end }],
      coding: coding.start < coding.end ? [coding] : [],
    }
  })
}

export type HaplotypeGene = ReturnType<typeof parseBedGenes>[number]

// `n` of them spread over the list, which runs by sample, so one population's
// panel does not speak for the loop
const spread = <T>(all: readonly T[], n: number) =>
  all.length <= n
    ? [...all]
    : Array.from(
        { length: n },
        (_, i) => all[Math.floor(((i + 0.5) * all.length) / n)]!,
      )

async function carrierGenes(
  genesUrl: string,
  { path, start, bp }: LoopCarrier,
  signal: AbortSignal,
) {
  const [sample, haplotype, contig = ''] = path.split('#')
  const file = tabixFile(
    `${genesUrl}/${sample}.${haplotype}.genes.bed.gz`,
    'csi',
  )
  const lines: string[] = []
  await file.getLines(contig, start, start + bp, {
    signal,
    lineCallback: line => {
      lines.push(line)
    },
  })
  // the page names coding genes alone, on the reference too
  return parseBedGenes(lines).filter(gene => gene.coding.length > 0)
}

// A loop is left unnamed where its files cannot be read, and is drawn still
const unread = (e: unknown) =>
  e instanceof HttpError ||
  (e instanceof Error &&
    ['FileUnreachable', 'TimeoutError', 'AbortError'].includes(e.name))

/**
 * What some of the haplotypes on each loop have there, by the loop's node: the
 * loops most haplotypes take first
 */
export async function loopGenes<C extends LoopCarrier>(
  genesUrl: string,
  nodes: readonly Loop<C>[],
  signal: AbortSignal,
) {
  const read = nodes
    .flatMap(({ id, length, carriers }) =>
      carriers && carriers.length >= CARRIERS ? [{ id, length, carriers }] : [],
    )
    .toSorted(
      (a, b) => b.carriers.length - a.carriers.length || b.length - a.length,
    )
    .slice(0, LOOPS)
  const loops = await Promise.all(
    read.map(async ({ id, carriers }) => {
      const reads = await Promise.all(
        spread(carriers, CARRIERS).map(carrier =>
          carrierGenes(genesUrl, carrier, signal).then(
            genes => [{ carrier, genes }],
            (e: unknown) => {
              if (unread(e)) {
                return []
              }
              throw e
            },
          ),
        ),
      )
      return [id, reads.flat()] as const
    }),
  )
  return new Map(loops.filter(([, reads]) => reads.length > 0))
}
