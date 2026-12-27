import fs from 'fs'
import { fileURLToPath } from 'url'

import { readNcbiGffAnnotation } from 'hubtools'

import { encodeGffAttribute } from './utils/encodeGffAttribute.ts'
import { getColNames } from './utils/getColNames.ts'
import { gzLines, tableRows } from './utils/gzLines.ts'
import { parseTableLine } from './utils/parseTableLine.ts'

import type { NcbiGffAnnotation } from 'hubtools'

export interface GenePred {
  name: string
  gene: string
  chrom: string
  strand: string
  txStart: number
  txEnd: number
  cdsStart: number
  cdsEnd: number
  exons: [number, number][]
  frames?: number[]
}

export interface NcbiTranscript {
  type: string
  attributes: string
  translExcept?: string
  geneDescription?: string
}

// The ncbiRefSeqLink column that holds a comma list (`A2MD,CPAMD5`). The others
// are prose: hg38's `product` has a comma in 163,098 rows.
const LIST_COLUMNS = new Set(['gene_synonym'])

const TYPE_OF_GBKEY: Record<string, string> = {
  mRNA: 'mRNA',
  ncRNA: 'ncRNA',
  rRNA: 'rRNA',
  tRNA: 'tRNA',
  precursor_RNA: 'primary_transcript',
  misc_RNA: 'transcript',
}

function numbers(list: string | undefined) {
  return (list ?? '').split(',').filter(Boolean).map(Number)
}

// Undefined for a row whose exons run backwards or outside the transcript: 9 of
// galGal2's xenoRefGene rows end an exon before it starts.
export function parseGenePred(
  row: Record<string, string | undefined>,
): GenePred | undefined {
  const name = [row.name, row.name2].find(Boolean) ?? ''
  let txStart = Number(row.txStart)
  let txEnd = Number(row.txEnd)
  if (txStart > txEnd) {
    ;[txStart, txEnd] = [txEnd, txStart]
  }
  const starts = numbers(row.exonStarts)
  const ends = numbers(row.exonEnds)
  const exons = starts.map((s, i) => [s, ends[i]!] as [number, number])
  if (
    !name ||
    !row.chrom ||
    starts.length === 0 ||
    starts.length !== ends.length ||
    exons.some(([s, e]) => !(s >= txStart && e > s))
  ) {
    return undefined
  }
  const frames =
    row.exonFrames === undefined ? undefined : numbers(row.exonFrames)
  return {
    name,
    gene: row.name && row.name2 ? row.name2 : `${name}-gene`,
    chrom: row.chrom,
    strand: row.strand === '-' ? '-' : '+',
    txStart,
    txEnd,
    cdsStart: Number(row.cdsStart),
    cdsEnd: Number(row.cdsEnd),
    exons,
    frames: frames?.length === exons.length ? frames : undefined,
  }
}

// Exact placement, so an enrichment never lands on a transcript NCBI drew
// differently: on danRer11, 18 accession.versions differ in structure.
export function structureKey(
  name: string,
  txStart: number,
  txEnd: number,
  exons: [number, number][],
) {
  return [name, txStart, txEnd, ...exons.flat()].join(',')
}

// The CDS within each exon, in genomic order, with its GFF3 phase. The table's
// exonFrames are authoritative where present: UCSC takes them from NCBI, so
// they hold the frameshifts that counting bases from cdsStart gets wrong.
export function codingSegments(t: GenePred) {
  if (t.cdsStart >= t.cdsEnd) {
    return []
  }
  const segments = t.exons
    .map(([s, e], i) => ({
      start: Math.max(s, t.cdsStart),
      end: Math.min(e, t.cdsEnd),
      frame: t.frames?.[i] ?? -1,
    }))
    .filter(s => s.start < s.end)
  if (!segments.every(s => s.frame >= 0 && s.frame <= 2)) {
    let bases = 0
    for (const s of t.strand === '-' ? segments.toReversed() : segments) {
      s.frame = bases % 3
      bases += s.end - s.start
    }
  }
  return segments.map(({ start, end, frame }) => ({
    start,
    end,
    phase: (3 - frame) % 3,
  }))
}

function rawAttributes(column: string) {
  return new Map(
    column.split(';').flatMap(pair => {
      const i = pair.indexOf('=')
      return i > 0 ? [[pair.slice(0, i), pair.slice(i + 1)] as const] : []
    }),
  )
}

// What NCBI's GFF3 says about each transcript beyond UCSC's table, keyed by
// structureKey, with its parent gene's short description. Values are copied
// still encoded: the file holds `%2C` inside transl_except and `%25` in prose,
// and decoding them would need re-encoding.
export async function readNcbiTranscripts(
  lines: Iterable<string> | AsyncIterable<string>,
) {
  const transcripts = new Map<
    string,
    {
      name: string
      type: string
      start: number
      end: number
      parent?: string
      attributes: string
    }
  >()
  const exons = new Map<string, [number, number][]>()
  const translExcept = new Map<string, string>()
  const descriptions = new Map<string, string>()
  for await (const line of lines) {
    if (!line || line.startsWith('#')) {
      continue
    }
    const [, , type, start, end, , , , column = ''] = line.split('\t')
    const attrs = rawAttributes(column)
    const parent = attrs.get('Parent')
    if (type === 'exon' && parent) {
      const list = exons.get(parent) ?? []
      list.push([Number(start) - 1, Number(end)])
      exons.set(parent, list)
    } else if (type === 'CDS' && parent) {
      const except = attrs.get('transl_except')
      if (except) {
        translExcept.set(parent, except)
      }
    } else {
      const id = attrs.get('ID')
      const name = attrs.get('transcript_id')
      const description = attrs.get('description')
      if (id && description) {
        descriptions.set(id, description)
      }
      if (id && name && type) {
        transcripts.set(id, {
          name,
          type,
          start: Number(start) - 1,
          end: Number(end),
          parent,
          attributes: ['tag', 'exception']
            .flatMap(k => {
              const v = attrs.get(k)
              return v ? [`${k}=${v}`] : []
            })
            .join(';'),
        })
      }
    }
  }
  const byStructure = new Map<string, NcbiTranscript>()
  for (const [id, t] of transcripts) {
    const blocks = exons.get(id)
    if (blocks) {
      blocks.sort((a, b) => a[0] - b[0])
      byStructure.set(structureKey(t.name, t.start, t.end, blocks), {
        type: t.type,
        attributes: t.attributes,
        translExcept: translExcept.get(id),
        geneDescription: t.parent ? descriptions.get(t.parent) : undefined,
      })
    }
  }
  return byStructure
}

// The Link table's columns as GFF3 attributes, keyed by transcript. `id`
// repeats the transcript's ID, and `name` is the gene: JBrowse reads attribute
// keys case-insensitively, so a `name` would relabel every transcript.
export async function readLinkTable(
  colNames: string[],
  rows: Iterable<string> | AsyncIterable<string>,
) {
  const link = new Map<string, { gbkey?: string; attributes: string }>()
  for await (const line of rows) {
    const row = parseTableLine(line, colNames)
    const attributes = Object.entries(row)
      .filter(([key, val]) => key !== 'id' && val)
      .map(([key, val]) => {
        const values = LIST_COLUMNS.has(key) ? val.split(',') : [val]
        return `${key === 'name' ? 'gene_name' : key}=${values
          .filter(Boolean)
          .map(encodeGffAttribute)
          .join(',')}`
      })
      .join(';')
    link.set(row.id ?? '', { gbkey: row.gbkey, attributes })
  }
  return link
}

// The transcript and symbol columns of the tables UCSC names its id-named gene
// sets in: ensemblToGeneName, sgdToName and orfToGene, then flyBase2004Xref,
// then kgXref
const SYMBOL_COLUMNS = [
  ['name', 'value'],
  ['name', 'symbol'],
  ['kgID', 'geneSymbol'],
] as const

// The gene symbol of each transcript such a table names.
export async function readSymbolTable(
  colNames: string[],
  rows: Iterable<string> | AsyncIterable<string>,
) {
  const columns = SYMBOL_COLUMNS.find(pair =>
    pair.every(name => colNames.includes(name)),
  )
  if (!columns) {
    throw new Error(`no symbol column among ${colNames.join(', ')}`)
  }
  const [idColumn, symbolColumn] = columns
  const symbols = new Map<string, string>()
  for await (const line of rows) {
    const row = parseTableLine(line, colNames)
    const id = row[idColumn]
    const symbol = row[symbolColumn]
    if (id && symbol) {
      symbols.set(id, symbol)
    }
  }
  return symbols
}

function gffRow(
  t: GenePred,
  source: string,
  type: string,
  start: number,
  end: number,
  phase: string,
  attributes: string,
) {
  return [
    t.chrom,
    source,
    type,
    start + 1,
    end,
    '.',
    t.strand,
    phase,
    attributes,
  ].join('\t')
}

export function transcriptRows(
  t: GenePred,
  {
    source,
    geneId,
    transcriptId = t.name,
    link,
    ncbi,
  }: {
    source: string
    geneId: string
    transcriptId?: string
    link?: { gbkey?: string; attributes: string }
    ncbi?: NcbiTranscript
  },
) {
  const id = encodeGffAttribute(transcriptId)
  const name = encodeGffAttribute(t.name)
  const cds = codingSegments(t)
  const type =
    ncbi?.type ??
    TYPE_OF_GBKEY[link?.gbkey ?? ''] ??
    (cds.length > 0 ? 'mRNA' : 'transcript')
  const attributes = [
    `ID=${id}`,
    `Parent=${encodeGffAttribute(geneId)}`,
    `Name=${name}`,
    `gene_id=${encodeGffAttribute(t.gene)}`,
    `transcript_id=${name}`,
    link?.attributes,
    ncbi?.attributes,
  ]
    .filter(Boolean)
    .join(';')
  const cdsAttributes = ncbi?.translExcept
    ? `Parent=${id};transl_except=${ncbi.translExcept}`
    : `Parent=${id}`
  return [
    gffRow(t, source, type, t.txStart, t.txEnd, '.', attributes),
    ...t.exons.map(([s, e]) =>
      gffRow(t, source, 'exon', s, e, '.', `Parent=${id}`),
    ),
    ...cds.map(c =>
      gffRow(t, source, 'CDS', c.start, c.end, String(c.phase), cdsAttributes),
    ),
  ]
}

export interface Placement {
  name: string
  strand: string
  start: number
  end: number
  symbol?: string
  description?: string
}

// The furthest apart that one gene's isoforms lie without overlapping: 197 kb
// in hg19's Ensembl genes, 36 kb at the median of the 35 such genes there.
const ISOFORM_GAP = 200_000

// The places on one chromosome that hold a gene of this name, in order.
// Transcripts that overlap on one strand are one place, and so are isoforms that
// lie near each other. A transcript aligned twice is two copies however near:
// xenoRefGene aligns each foreign mRNA wherever it fits, and one row over all of
// a name's copies spans tens of Mb, all of which JBrowse reads to draw any
// window inside it.
export function geneLoci(placements: Placement[]) {
  if (placements.length === 1) {
    return [placements]
  }
  const loci: Placement[][] = []
  for (const strand of ['+', '-']) {
    const clusters: { end: number; placements: Placement[] }[] = []
    for (const p of placements
      .filter(q => q.strand === strand)
      .toSorted((a, b) => a.start - b.start)) {
      const cluster = clusters.at(-1)
      if (cluster && p.start < cluster.end) {
        cluster.placements.push(p)
        cluster.end = Math.max(cluster.end, p.end)
      } else {
        clusters.push({ end: p.end, placements: [p] })
      }
    }
    let locus: Placement[] = []
    let locusEnd = -Infinity
    let names = new Set<string>()
    for (const { end, placements: cluster } of clusters) {
      if (
        cluster[0]!.start - locusEnd > ISOFORM_GAP ||
        cluster.some(p => names.has(p.name))
      ) {
        locus = []
        names = new Set()
        loci.push(locus)
      }
      locusEnd = end
      for (const p of cluster) {
        locus.push(p)
        names.add(p.name)
      }
    }
  }
  return loci.toSorted((a, b) => a[0]!.start - b[0]!.start)
}

// The first copy keeps the bare id, which readers of ncbiRefSeq.gff.gz take for
// the symbol. NCBI writes later ones `X-2`, but here that is the name of another
// gene: worms have both src and src-2.
export function copyId(id: string, copy: number) {
  return copy === 0 ? id : `${id}.copy${copy + 1}`
}

export interface CopyIds {
  geneId: string
  transcriptId: string
}

// The ids of each placement of a gene, in the order of `placements`, or
// undefined for a gene with one locus and each transcript once.
export function copyIds(
  geneId: string,
  placements: Placement[],
  loci: Placement[][],
): CopyIds[] | undefined {
  const ids = new Map<Placement, CopyIds>()
  const seen = new Map<string, number>()
  for (const [i, locus] of loci.entries()) {
    for (const p of locus) {
      const copy = seen.get(p.name) ?? 0
      seen.set(p.name, copy + 1)
      ids.set(p, {
        geneId: copyId(geneId, i),
        transcriptId: copyId(p.name, copy),
      })
    }
  }
  return loci.length === 1 && seen.size === placements.length
    ? undefined
    : placements.map(p => ids.get(p)!)
}

// The row of one locus. The symbol is what the gene is shown and searched by;
// its gene_id stays the source's own, so both find it. The description is NCBI's
// short one for the gene a transcript matched, so a gene of several transcripts
// has a line under it as a gene of one does.
export function geneRow({
  id,
  gene,
  chrom,
  source,
  locus,
}: {
  id: string
  gene: string
  chrom: string
  source: string
  locus: Placement[]
}) {
  const symbol = locus.find(p => p.symbol)?.symbol ?? gene
  const description = locus.find(p => p.description)?.description
  return [
    chrom,
    source,
    'gene',
    locus.reduce((min, p) => Math.min(min, p.start), Infinity) + 1,
    locus.reduce((max, p) => Math.max(max, p.end), 0),
    '.',
    locus[0]!.strand,
    '.',
    [
      `ID=${encodeGffAttribute(id)}`,
      `Name=${encodeGffAttribute(symbol)}`,
      `gene_id=${encodeGffAttribute(gene)}`,
      description ? `description=${description}` : '',
    ]
      .filter(Boolean)
      .join(';'),
  ].join('\t')
}

// Which NCBI annotation the file's enrichment came from and how much of the
// table it reached, for the config build to put in the track's metadata.
// `sort-gff` keeps `#` lines at the top.
export function enrichmentHeader(
  annotation: NcbiGffAnnotation | undefined,
  matched: number,
  total: number,
) {
  return [
    ...(annotation?.annotationSource
      ? [`#!ncbi-annotation-source ${annotation.annotationSource}`]
      : []),
    ...(annotation?.annotationDate
      ? [`#!ncbi-annotation-date ${annotation.annotationDate}`]
      : []),
    `#!ncbi-matched-transcripts ${matched} of ${total}`,
  ]
}

async function* genePreds(sqlFile: string, txtGzFile: string) {
  const { colNames } = getColNames(fs.readFileSync(sqlFile, 'utf8'))
  for await (const line of tableRows(txtGzFile)) {
    yield parseGenePred(parseTableLine(line, colNames))
  }
}

class Output {
  private chunks: string[] = []
  private size = 0

  async write(line: string) {
    this.chunks.push(line, '\n')
    this.size += line.length + 1
    if (this.size > 1 << 20) {
      await this.flush()
    }
  }

  async flush() {
    const text = this.chunks.join('')
    this.chunks = []
    this.size = 0
    if (!process.stdout.write(text)) {
      await new Promise(resolve => process.stdout.once('drain', resolve))
    }
  }
}

async function main(args: string[]) {
  const usage =
    'Usage: node genePredToGff.ts <table.sql> <table.txt.gz> [--link <link.sql> <link.txt.gz>] [--symbols <names.sql> <names.txt.gz>] [--ncbi-gff <genomic.gff.gz>]'
  const [sqlFile, txtGzFile, ...rest] = args
  const linkAt = rest.indexOf('--link')
  const symbolsAt = rest.indexOf('--symbols')
  const gffAt = rest.indexOf('--ncbi-gff')
  const linkSql = linkAt >= 0 ? rest[linkAt + 1] : undefined
  const linkTxt = linkAt >= 0 ? rest[linkAt + 2] : undefined
  const symbolsSql = symbolsAt >= 0 ? rest[symbolsAt + 1] : undefined
  const symbolsTxt = symbolsAt >= 0 ? rest[symbolsAt + 2] : undefined
  const gffFile = gffAt >= 0 ? rest[gffAt + 1] : undefined
  if (
    !sqlFile ||
    !txtGzFile ||
    (linkAt >= 0 && !linkTxt) ||
    (symbolsAt >= 0 && !symbolsTxt) ||
    (gffAt >= 0 && !gffFile)
  ) {
    console.error(usage)
    process.exit(1)
  }
  const source = getColNames(fs.readFileSync(sqlFile, 'utf8')).tableName
  const link =
    linkSql && linkTxt
      ? await readLinkTable(
          getColNames(fs.readFileSync(linkSql, 'utf8')).colNames,
          tableRows(linkTxt),
        )
      : undefined
  const symbols =
    symbolsSql && symbolsTxt
      ? await readSymbolTable(
          getColNames(fs.readFileSync(symbolsSql, 'utf8')).colNames,
          tableRows(symbolsTxt),
        )
      : undefined
  const ncbi = gffFile ? await readNcbiTranscripts(gzLines(gffFile)) : undefined
  const ncbiMatch = (t: GenePred) =>
    ncbi?.get(structureKey(t.name, t.txStart, t.txEnd, t.exons))

  // Every placement's name is the one string here: a name cut from its table
  // row would keep the whole row in memory
  const names = new Map<string, string>()
  const genes = new Map<
    string,
    { gene: string; chrom: string; placements: Placement[] }
  >()
  let skipped = 0
  let total = 0
  let matched = 0
  for await (const t of genePreds(sqlFile, txtGzFile)) {
    if (!t) {
      skipped += 1
      continue
    }
    total += 1
    const match = ncbiMatch(t)
    matched += match ? 1 : 0
    const name = names.get(t.name) ?? t.name
    names.set(name, name)
    const key = `${t.gene}\t${t.chrom}`
    const placement = {
      name,
      strand: t.strand,
      start: t.txStart,
      end: t.txEnd,
      symbol: symbols?.get(name),
      description: match?.geneDescription,
    }
    const known = genes.get(key)
    if (known) {
      known.placements.push(placement)
    } else {
      genes.set(key, {
        gene: t.gene,
        chrom: t.chrom,
        placements: [placement],
      })
    }
  }
  const out = new Output()
  await out.write('##gff-version 3')
  if (gffFile) {
    for (const line of enrichmentHeader(
      readNcbiGffAnnotation(gffFile),
      matched,
      total,
    )) {
      await out.write(line)
    }
  }
  // a gene named like one of its transcripts (exoniphy names each gene after its
  // only transcript) would make the transcript its own parent
  const geneId = (gene: string) => (names.has(gene) ? `gene:${gene}` : gene)
  // The ids of the genes with copies, last placement first: the second read of
  // the table meets the placements in the same order and takes them off the end
  const copies = new Map<string, CopyIds[]>()
  let named = 0
  for (const [key, { gene, chrom, placements }] of genes) {
    const id = geneId(gene)
    const loci = geneLoci(placements)
    for (const [i, locus] of loci.entries()) {
      await out.write(
        geneRow({ id: copyId(id, i), gene, chrom, source, locus }),
      )
    }
    const ids = copyIds(id, placements, loci)
    if (ids) {
      copies.set(key, ids.toReversed())
    }
    named += placements.some(p => p.symbol) ? 1 : 0
  }
  for await (const t of genePreds(sqlFile, txtGzFile)) {
    if (!t) {
      continue
    }
    const ids = copies.get(`${t.gene}\t${t.chrom}`)?.pop() ?? {
      geneId: geneId(t.gene),
    }
    for (const line of transcriptRows(t, {
      source,
      ...ids,
      link: link?.get(t.name),
      ncbi: ncbiMatch(t),
    })) {
      await out.write(line)
    }
  }
  await out.flush()

  if (skipped > 0) {
    console.error(
      `${txtGzFile}: skipped ${skipped} rows with inverted or out-of-range exons`,
    )
  }
  if (symbols) {
    console.error(
      `${txtGzFile}: ${named} of ${genes.size} genes have a symbol in ${symbolsTxt}`,
    )
  }
  if (ncbi) {
    console.error(
      `${txtGzFile}: ${matched} of ${total} transcripts matched ${gffFile} exactly`,
    )
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main(process.argv.slice(2))
}
