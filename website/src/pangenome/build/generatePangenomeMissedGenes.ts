// Print the genes that HPRC's CAT v1.3 annotation leaves out of the haplotypes
// that have them, or has only pieces of, by the tests of
// `src/pangenome/build/pangenomeMissedGenes.ts`, for
// `pangenome-config/buildHprcGenes.sh` to change the gene files by: one line a
// row, sorted, the assembly's name, `+` for a gene to add or `-` for a piece that
// leaves, and then the BED12 row. It cuts the walk file over each GRCh38 gene that
// a file has no whole model of, for the haplotypes that lack it, range-reads their
// assemblies there, splices GRCh38's transcript onto them with minimap2, aligns
// what they have to every chromosome of GRCh38, and range-reads HPRC's Liftoff
// annotation where the other tests hold. What it reads stays in <work dir>, beside
// summary.txt, which says what was added.
//   node src/pangenome/build/generatePangenomeMissedGenes.ts <GRCh38.walks.gz, or its url>
//     <gencode.v48.annotation.gff3.gz> <GRCh38.fa.gz> <GRCh38.genes.bed.gz>
//     <dir of the haplotypes' gene files> <work dir>
import { spawn } from 'child_process'
import { once } from 'events'
import fs from 'fs'
import path from 'path'
import readline from 'readline'
import zlib from 'zlib'

import { panSNContig, panSNHaplotype, walksKept } from '@gmod/gfa-tabix'
import { RemoteFile } from 'generic-filehandle2'
import { mapWithConcurrency } from 'hubtools'

import {
  assemblyBasesReader,
  fetchRetrying,
  writeAtomically,
} from './pangenomeAssemblyBases.ts'
import {
  MAX_GENE_SPAN,
  bed12,
  bed12Model,
  length,
} from './pangenomeGeneModels.ts'
import {
  LIFTOFF_INDEX,
  httpsOf,
  indexByHaplotype,
} from './pangenomeHprcIndex.ts'
import { liftoffAt } from './pangenomeLiftoffAt.ts'
import {
  MIN_COVERAGE,
  MIN_IDENTITY,
  spliced,
  windowHit,
} from './pangenomeLocusGenes.ts'
import {
  codingPlace,
  copied,
  gencodeGeneReader,
  intronsOf,
  isAnnotated,
  isNearest,
  lacking,
  leaves,
  longestIntron,
  mayLeave,
  missedHere,
  pieceTest,
  sharing,
} from './pangenomeMissedGenes.ts'
import { walksAt } from './pangenomeWalksAt.ts'

import type { Stretch } from './pangenomeAssemblyBases.ts'
import type { GeneModel } from './pangenomeGeneModels.ts'
import type { CodingPlace, MissedGene } from './pangenomeMissedGenes.ts'

const [walksFile, gencode, grch38, referenceGenes, genesDir, work] =
  process.argv.slice(2)
if (
  !walksFile ||
  !gencode ||
  !grch38 ||
  !referenceGenes ||
  !genesDir ||
  !work
) {
  throw new Error(
    'usage: node src/pangenome/build/generatePangenomeMissedGenes.ts <walks.gz> <gencode.gff3.gz> <GRCh38.fa.gz> <GRCh38.genes.bed.gz> <genes dir> <work dir>',
  )
}

const READERS = 6
// The walk is cut this far past the gene, so that an alignment ends inside it
const PAD = 1000
// The haplotypes a cut keeps: RBFOX1's 1.7 Mb on 366 of them took 3 GB
const CUT = 100
// minimap2's longest intron
const LONGEST_INTRON = 200_000
// Liftoff's gene can start before GENCODE's transcript of it
const LIFTOFF_PAD = 100_000

const lines = (file: string) =>
  readline.createInterface({
    input: fs.createReadStream(file).pipe(zlib.createGunzip()),
    crlfDelay: Infinity,
  })

async function* linesOf(command: string, args: string[], input = '') {
  const run = spawn(command, args, { stdio: ['pipe', 'pipe', 'ignore'] })
  const closed = once(run, 'close')
  run.stdin.end(input)
  yield* readline.createInterface({ input: run.stdout, crlfDelay: Infinity })
  await closed
  if (run.exitCode !== 0) {
    throw new Error(`${command} ${args.join(' ')} exited with ${run.exitCode}`)
  }
}

const assemblyOf = (haplotype: string) => haplotype.replace('#', '.')

async function modelsOf(file: string) {
  const models: GeneModel[] = []
  for await (const line of lines(file)) {
    models.push(bed12Model(line))
  }
  return models
}
const genesOf = (haplotype: string) =>
  modelsOf(path.join(genesDir, `${assemblyOf(haplotype)}.genes.bed.gz`))

const gencodeGenes = gencodeGeneReader()
for await (const line of lines(gencode)) {
  gencodeGenes.add(line)
}
const { copies, spans } = gencodeGenes
const doubled = gencodeGenes.doubled()
if (!doubled.size) {
  throw new Error(`${gencode} types no gene an artifact`)
}

const reference = await modelsOf(referenceGenes)
const isPiece = pieceTest(reference)
const walks = walksAt(walksFile)
const liftoff = await indexByHaplotype(LIFTOFF_INDEX)
const lackedBy = new Map<GeneModel, string[]>()
// Each haplotype's pieces, as rows, which take less room than models
const piecesOf = new Map<string, string[]>()
for (const haplotype of (await walks.getHeader()).haplotypes) {
  // HG002's one annotation is Liftoff's, and GRCh38 and CHM13 have none here
  if (liftoff.has(haplotype)) {
    const own = await genesOf(haplotype)
    for (const gene of lacking(reference, own)) {
      lackedBy.set(gene, [...(lackedBy.get(gene) ?? []), haplotype])
    }
    piecesOf.set(haplotype, own.filter(isPiece).map(bed12))
  }
}

// Where the walks of these haplotypes cross a stretch of GRCh38
async function crossings(
  { refName, start, end }: Stretch,
  haplotypes: string[],
) {
  const sequence = await walks.getSequenceName('GRCh38', refName)
  if (!sequence) {
    throw new Error(`${walksFile} has no ${refName}`)
  }
  const found: (Stretch & { haplotype: string })[] = []
  for (let i = 0; i < haplotypes.length; i += CUT) {
    const some = haplotypes.slice(i, i + CUT)
    const { fragments } = await walks.getCutForRange(sequence, start, end, {
      keep: walksKept(some, sequence),
      context: 0,
      links: 'none',
      unabridged: 'all',
      stepBudget: Infinity,
      byteBudget: Infinity,
      departureByteBudget: Infinity,
    })
    for (const f of fragments) {
      const haplotype = panSNHaplotype(f.name)
      if (haplotype && some.includes(haplotype)) {
        found.push({
          haplotype,
          refName: copied(panSNContig(f.name)),
          start: f.hapStart,
          end: f.hapEnd,
        })
      }
    }
  }
  return found
}

const windows = new Map<string, { gene: GeneModel; window: Stretch }[]>()
for (const [gene, lackers] of lackedBy) {
  for (const { haplotype, ...window } of await crossings(
    {
      refName: gene.refName,
      start: Math.max(0, gene.start - PAD),
      end: gene.end + PAD,
    },
    lackers,
  )) {
    // a shorter stretch cannot hold enough of the transcript
    if (
      window.end - window.start >=
      MIN_IDENTITY * MIN_COVERAGE * length(gene.exons)
    ) {
      windows.set(haplotype, [
        ...(windows.get(haplotype) ?? []),
        { gene, window },
      ])
    }
  }
}

// GRCh38's file names chr1 `1`
const region = (refName: string, start: number, end: number) =>
  `${refName.replace('chr', '')}:${start + 1}-${end}`
const exonList = path.join(work, 'exons.txt')
writeAtomically(
  exonList,
  reference
    .flatMap(m => m.exons.map(([s, e]) => `${region(m.refName, s, e)}\n`))
    .join(''),
)
const exons = new Map<string, string>()
let exon = ''
for await (const line of linesOf('samtools', [
  'faidx',
  '-n',
  '0',
  '-r',
  exonList,
  grch38,
])) {
  if (line.startsWith('>')) {
    exon = line.slice(1)
  } else {
    exons.set(exon, line.toUpperCase())
  }
}
const transcripts = reference.map(m =>
  spliced(m, (start, end) => {
    const bases = exons.get(region(m.refName, start, end))
    // samtools says nothing of a sequence name it does not know
    if (bases?.length !== end - start) {
      throw new Error(`${grch38} has no ${region(m.refName, start, end)}`)
    }
    return bases
  }),
)

const crossed = new Set(
  [...windows.values()].flatMap(ws => ws.map(w => w.gene)),
)
const queries = new Map(
  reference.flatMap((gene, i) => {
    if (!crossed.has(gene)) {
      return []
    }
    const { bases, cds } = transcripts[i]!
    const file = path.join(work, 'transcripts', `${i}.fa`)
    writeAtomically(file, `>${gene.name}\n${bases}\n`)
    return [
      [
        gene,
        {
          file,
          cds,
          introns: intronsOf(gene),
          sharers: sharing(gene, reference),
          longIntron: longestIntron(gene) > LONGEST_INTRON,
        },
      ] as const,
    ]
  }),
)

const readBases = assemblyBasesReader(path.join(work, 'bases'))
const whole: (MissedGene & { haplotype: string })[] = []
await mapWithConcurrency([...windows], READERS, async ([haplotype, ws]) => {
  const own = (await genesOf(haplotype)).filter(m => m.cds.length)
  const texts = await readBases(
    haplotype,
    ws.map(w => w.window),
  )
  for (const [i, { gene, window }] of ws.entries()) {
    const { file, cds, introns, sharers, longIntron } = queries.get(gene)!
    const hits = []
    for await (const line of linesOf(
      'minimap2',
      [
        '-c',
        '-x',
        'splice:hq',
        '-uf',
        '-N',
        '50',
        '-p',
        '0.5',
        // no intron is longer than the window, and a haplotype's can be longer
        // than GRCh38's
        ...(longIntron ? ['-G', `${window.end - window.start}`] : []),
        '-',
        file,
      ],
      texts[i],
    )) {
      hits.push(windowHit(line, gene.name, cds, introns))
    }
    const bases = texts[i]!.split('\n')[1]!.toUpperCase()
    for (const missed of missedHere(
      gene,
      hits,
      bases,
      window.start,
      own,
      sharers,
    )) {
      whole.push({ haplotype, ...missed })
    }
  }
})

// Test 4 once for all haplotypes, over the distinct copies they have: against
// every transcript of GRCh38, since a chromosome's alignment can lose a short
// exon or run into the gene beside it, and against every chromosome, since
// GENCODE has some pseudogenes only in part
const keyOf = ({ bases, cds }: MissedGene) => `${cds.join('-')} ${bases}`
const distinct = [...new Map(whole.map(g => [keyOf(g), g])).values()]
const copyFile = path.join(work, 'copies.fa')
writeAtomically(
  copyFile,
  distinct.map(({ bases }, i) => `>${i}\n${bases}\n`).join(''),
)
const transcriptFile = path.join(work, 'transcripts.fa')
writeAtomically(
  transcriptFile,
  transcripts.map(({ bases }, i) => `>${i}\n${bases}\n`).join(''),
)
const placesOf = new Map(distinct.map(g => [keyOf(g), [] as CodingPlace[]]))
async function placeOn(
  fasta: string[],
  onGrch38: (place: CodingPlace) => CodingPlace,
) {
  for await (const line of linesOf('bash', [
    '-o',
    'pipefail',
    '-c',
    '"$@" | minimap2 -t 4 -c --eqx -x splice:hq -uf -w 10 -N 200 -p 0.2 --end-bonus 10 - "$0"',
    copyFile,
    ...fasta,
  ])) {
    const copy = distinct[Number(line.split('\t', 1)[0])]!
    const place = codingPlace(line, copy.cds)
    if (place) {
      placesOf.get(keyOf(copy))!.push(onGrch38(place))
    }
  }
}
await placeOn(['cat', transcriptFile], ({ refName: i, differences }) => {
  const { name: gene, refName, start, end } = reference[Number(i)]!
  return { gene, refName, start, end, differences }
})
for (const refName of new Set(reference.map(m => m.refName))) {
  await placeOn(
    ['samtools', 'faidx', grch38, refName.replace('chr', '')],
    p => ({ ...p, refName }),
  )
}
const named = Map.groupBy(reference, m => m.name)
const nearest = whole.filter(g => {
  const { name } = g.model
  return isNearest(name, placesOf.get(keyOf(g))!, named.get(name)!, copies)
})

const added: { haplotype: string; model: GeneModel }[] = []
await mapWithConcurrency(
  [...Map.groupBy(nearest, g => g.haplotype)],
  READERS,
  async ([haplotype, found]) => {
    const genesAt = liftoffAt(
      new RemoteFile(httpsOf(liftoff.get(haplotype)!.location!), {
        fetch: fetchRetrying,
      }),
      path.join(work, 'liftoff', assemblyOf(haplotype)),
    )
    await mapWithConcurrency(found, READERS, async ({ model, sharers }) => {
      const { refName, start, end } = model
      const upTo = (pad: number) =>
        genesAt({ refName, start: Math.max(0, start - pad), end })
      if (
        isAnnotated(model, [], sharers, doubled) ||
        isAnnotated(model, await upTo(LIFTOFF_PAD), sharers, doubled) ||
        isAnnotated(model, await upTo(MAX_GENE_SPAN), sharers, doubled)
      ) {
        added.push({ haplotype, model: { ...model, missed: true } })
      }
    })
  },
)
if (!added.length) {
  throw new Error('no haplotype has a gene that its file lacks')
}

// The pieces that leave, by the walk over all of their gene
const pieces = [...piecesOf].flatMap(([haplotype, rows]) => {
  const models = added.filter(g => g.haplotype === haplotype).map(g => g.model)
  return rows
    .map(row => ({ haplotype, models, piece: bed12Model(row) }))
    .filter(({ piece }) => mayLeave(piece, models))
})
const leaving: typeof added = []
for (const [name, ofGene] of Map.groupBy(pieces, p => p.piece.name)) {
  const haplotypes = [...new Set(ofGene.map(p => p.haplotype))]
  const stretches: Awaited<ReturnType<typeof crossings>> = []
  for (const span of spans.get(name)!) {
    stretches.push(...(await crossings(span, haplotypes)))
  }
  for (const { haplotype, models, piece } of ofGene) {
    const own = stretches.filter(s => s.haplotype === haplotype)
    if (leaves(piece, models, own)) {
      leaving.push({ haplotype, model: piece })
    }
  }
}

const changes = (sign: string, genes: typeof added) =>
  genes.map(
    ({ haplotype, model }) =>
      `${assemblyOf(haplotype)}\t${sign}\t${bed12(model)}\n`,
  )
process.stdout.write(
  [...changes('+', added), ...changes('-', leaving)].toSorted().join(''),
)

const files = new Map<string, Set<string>>()
for (const { haplotype, model } of added) {
  files.set(model.name, (files.get(model.name) ?? new Set()).add(haplotype))
}
const most = [...files]
  .toSorted(([a, x], [b, y]) => y.size - x.size || (a < b ? -1 : 1))
  .slice(0, 25)
  .map(([name, { size }]) => `${name} ${size}`)
const summary = `  ${added.length} rows of ${files.size} genes in ${new Set(added.map(g => g.haplotype)).size} files. The 25 genes added to most: ${most.join(', ')}`
writeAtomically(path.join(work, 'summary.txt'), `${summary}\n`)
console.error(
  `  ${[...windows.values()].flat().length} places of ${crossed.size} genes that a file lacks; ${whole.length} pass tests 1 to 3, ${nearest.length} test 4 too; ${leaving.length} pieces leave\n${summary}`,
)
