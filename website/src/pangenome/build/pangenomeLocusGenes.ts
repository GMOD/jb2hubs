// Gene models for genes GRCh38's primary assembly lacks, which CAT therefore
// never projects. GENCODE annotates them on GRCh38's alt contigs, so each
// locus maps those transcripts into every haplotype's window, where the window
// is the haplotype's walk across the GRCh38 span that holds the genes, or
// beside the insertion that does.

import { isArrayOf, isNumber, isShape, isString } from 'hubtools/guards'

import { gffAttribute } from '../pangenomeGff3.ts'

import type { CatTranscript, GeneModel } from './pangenomeGeneModels.ts'
import type { Guard } from 'hubtools/guards'

type Range = [number, number]

export interface GeneLocus {
  id: string
  window: { refName: string; start: number; end: number }
  // GENCODE transcript ids from the alt-aware annotation, by gene name; each
  // hit in a window is named by the candidate that aligns best there
  genes: Record<string, string[]>
  // CAT models a locus model replaces where they overlap it on its strand, by
  // name. Without it the locus only fills in copies: a model is added where CAT
  // has no coding gene on that strand, since CAT gives some further copies of a
  // gene no model
  replaces?: RegExp
  // The longest intron minimap2 may splice over, where copies of the genes stand
  // so close that a copy takes its first exon from the one before it
  maxIntron?: number
}

export const GENE_LOCI: GeneLocus[] = [
  {
    // 54 kb insertion at chr22:24,001,842 in 213 of 460 haplotypes. It is
    // inside GRCh38's GSTT4: a haplotype with GSTT1 has GSTT4 on one side of it
    // and GSTTP2 on the other, where CAT has one gene, GSTT4 on GSTTP2
    id: 'gstt1',
    window: { refName: 'chr22', start: 23_996_000, end: 24_008_000 },
    genes: {
      GSTT1: ['ENST00000612885.4'],
      GSTT4: ['ENST00000621179.6', 'ENST00000630463.3'],
      GSTTP2: ['ENST00000625476.2'],
    },
    replaces: /^GSTT(1|4|P2)$/,
  },
  {
    // GSTT2 and GSTT2B, a mirrored pair 99.8% alike
    id: 'gstt2',
    window: { refName: 'chr22', start: 23_950_000, end: 23_990_000 },
    genes: {
      GSTT2: ['ENST00000634759.1', 'ENST00000618279.3'],
      GSTT2B: ['ENST00000290765.9'],
    },
  },
  {
    // Two genes whose ends overlap, on opposite strands. A 2.2 kb inversion in
    // some haplotypes swaps their last exons: on HG01243#1 CAT's DDTL is DDT,
    // and DDTL, turned round beside it, has no model
    id: 'ddt',
    window: { refName: 'chr22', start: 23_960_000, end: 23_980_000 },
    genes: { DDT: ['ENST00000398344.9'], DDTL: ['ENST00000215770.6'] },
    replaces: /^DDTL?$/,
  },
  {
    // A chromosome can have two or more CYP2D6 side by side before CYP2D7, and
    // CAT gives 215 of the 509 no model. Every copy is aligned here, since
    // pangenomeGeneNames.ts tells a hybrid by the gene that aligns best. A
    // published file has a hybrid as CYP2D6/CYP2D7
    id: 'cyp2d6',
    window: { refName: 'chr22', start: 42_120_000, end: 42_150_000 },
    genes: {
      CYP2D6: ['ENST00000645361.2'],
      CYP2D7: ['ENST00000433992.2'],
    },
    replaces: /^CYP2D[67]\b/,
  },
  {
    // Further copies of HPR beside HP
    id: 'hpr',
    window: { refName: 'chr16', start: 72_040_000, end: 72_090_000 },
    genes: { HP: ['ENST00000355906.10'], HPR: ['ENST00000540303.7'] },
  },
  {
    // A third or fourth C4, whose name pangenomeGeneNames.ts reads again
    id: 'c4',
    window: { refName: 'chr6', start: 31_975_000, end: 32_045_000 },
    genes: { C4A: ['ENST00000428956.7'], C4B: ['ENST00000435363.7'] },
  },
  {
    // 6.7 kb insertion at chr19:54,297,005 in 359 of 460 haplotypes
    id: 'lilra3',
    window: { refName: 'chr19', start: 54_296_000, end: 54_298_000 },
    genes: { LILRA3: ['ENST00000620589.4'] },
    replaces: /^LILR/,
  },
  {
    // The DR haplotype's second expressed DRB gene, between DRB9 and DRB1:
    // DRB3 (DR52), DRB4 (DR53), DRB5 (DR51) or none (DR1, DR8). Candidates are
    // GENCODE's 13 coding DRB transcripts across GRCh38's eight MHC haplotypes.
    id: 'hla-drb',
    window: { refName: 'chr6', start: 32_474_000, end: 32_577_000 },
    genes: {
      'HLA-DRB1': [
        'ENST00000360004.6',
        'ENST00000399450.6',
        'ENST00000444645.6',
        'ENST00000437784.6',
        'ENST00000328980.11',
        'ENST00000419393.6',
      ],
      'HLA-DRB3': [
        'ENST00000426847.3',
        'ENST00000383126.8',
        'ENST00000307137.12',
      ],
      'HLA-DRB4': [
        'ENST00000411959.7',
        'ENST00000457451.7',
        'ENST00000411565.3',
      ],
      'HLA-DRB5': ['ENST00000374975.4'],
    },
    replaces: /^HLA-DRB/,
  },
  {
    // The KIR cluster, KIR3DL3 to KIR3DL2. GRCh38's chr19 has the A haplotype,
    // so CAT gives KIR2DL2, KIR2DL5, KIR2DS1, KIR2DS2, KIR2DS3, KIR2DS5 and
    // KIR3DS1 the names of the genes there: one KIR2DS3 is KIR2DL1 in some
    // haplotypes and KIR2DS4 in others. Every KIR gene competes for each copy,
    // the pseudogenes with them, since any two are over 90% alike. GENCODE's
    // KIR2DS3 and KIR2DS5 on KV575249.1 are left out: their coding sequence is
    // KIR2DL5's.
    id: 'kir',
    window: { refName: 'chr19', start: 54_723_000, end: 54_868_500 },
    genes: {
      KIR2DL1: ['ENST00000336077.11', 'ENST00000611611.4'],
      KIR2DL2: ['ENST00000614650.5', 'ENST00000612594.3'],
      KIR2DL3: ['ENST00000342376.4', 'ENST00000617150.4'],
      KIR2DL4: ['ENST00000345540.10', 'ENST00000619868.4'],
      // KIR2DL5A and KIR2DL5B, which one base of their coding sequence tells apart
      KIR2DL5: ['ENST00000621304.1', 'ENST00000611422.1', 'ENST00000611411.4'],
      KIR2DP1: ['ENST00000415311.1'],
      KIR2DS1: ['ENST00000617661.1', 'ENST00000612447.1'],
      KIR2DS2: ['ENST00000617284.5', 'ENST00000617984.1'],
      KIR2DS3: ['ENST00000611193.2', 'ENST00000614725.2'],
      KIR2DS4: ['ENST00000339924.12', 'ENST00000613654.1'],
      KIR2DS5: ['ENST00000618443.1', 'ENST00000614053.1'],
      KIR3DL1: ['ENST00000391728.8', 'ENST00000614720.4'],
      KIR3DL2: ['ENST00000326321.7', 'ENST00000610296.4'],
      KIR3DL3: ['ENST00000291860.2', 'ENST00000615690.1'],
      KIR3DP1: ['ENST00000580853.1', 'ENST00000616130.1'],
      KIR3DS1: ['ENST00000614217.4'],
    },
    replaces: /^KIR[23]D[LSP]/,
    // The longest in these transcripts is under 8 kb, and genes start 15 kb apart
    maxIntron: 10_000,
  },
]

export const MIN_IDENTITY = 0.95
export const MIN_COVERAGE = 0.9

export interface AltTranscript {
  id: string
  refName: string
  strand: string
  exons: Range[]
  cds: Range[]
}

// Reads the exons and CDS of the transcripts named in `ids` from GENCODE's
// alt-aware GFF3, a line at a time
export function altTranscriptReader(ids: Set<string>) {
  const transcripts = new Map<string, AltTranscript>()
  const add = (line: string) => {
    const f = line.split('\t')
    const type = f[2]
    if (type !== 'exon' && type !== 'CDS') {
      return
    }
    const id = gffAttribute(f[8]!, 'transcript_id')
    if (!id || !ids.has(id)) {
      return
    }
    let t = transcripts.get(id)
    if (!t) {
      t = { id, refName: f[0]!, strand: f[6]!, exons: [], cds: [] }
      transcripts.set(id, t)
    }
    ;(type === 'exon' ? t.exons : t.cds).push([Number(f[3]) - 1, Number(f[4])])
  }
  return { add, transcripts }
}

const COMPLEMENT: Record<string, string> = {
  A: 'T',
  C: 'G',
  G: 'C',
  T: 'A',
  a: 't',
  c: 'g',
  g: 'c',
  t: 'a',
}

const reverseComplement = (bases: string) =>
  bases
    .split('')
    .toReversed()
    .map(b => COMPLEMENT[b] ?? 'N')
    .join('')

// The transcript's bases 5' to 3' and its CDS in transcript coordinates, from
// `basesOf`, which gives its contig's bases. A pseudogene's CDS is empty
export function spliced(
  t: Pick<AltTranscript, 'strand' | 'exons' | 'cds'>,
  basesOf: (start: number, end: number) => string,
) {
  const exons = t.exons.toSorted((a, b) => a[0] - b[0])
  const forward = exons.map(([s, e]) => basesOf(s, e)).join('')
  const intoTranscript = (x: number) => {
    let n = 0
    for (const [s, e] of exons) {
      n += Math.max(0, Math.min(x, e) - s)
    }
    return n
  }
  const cds: Range = t.cds.length
    ? [
        intoTranscript(Math.min(...t.cds.map(c => c[0]))),
        intoTranscript(Math.max(...t.cds.map(c => c[1]))),
      ]
    : [0, 0]
  return t.strand === '-'
    ? {
        bases: reverseComplement(forward),
        cds: [forward.length - cds[1], forward.length - cds[0]] as Range,
      }
    : { bases: forward, cds }
}

export interface WindowHit {
  gene: string
  identity: number
  coverage: number
  model: CatTranscript
}

// A minimap2 -c PAF line of a transcript spliced onto a window, whose target
// is named `<contig>:<start>-<end>`, as a model in contig coordinates: its
// exons from the cigar's introns, its coding span from the CDS's bases. Given
// `introns`, where the transcript has them, a gap that none of those is nearest
// to is no intron, but sequence that the window has more of inside an exon. What
// the alignment skips beside an intron is intron: FGFR1 has one that starts with
// GA, and minimap2 skips four bases to start it at a GT.
export function windowHit(
  paf: string,
  gene: string,
  cds: Range,
  introns?: number[],
): WindowHit {
  const f = paf.split('\t')
  const [qname, qlen, qstart, qend, strand, target, , tstart] = f
  const cigar = f.find(c => c.startsWith('cg:Z:'))?.slice(5)
  if (!cigar) {
    throw new Error(`${qname} on ${target} has no cg:Z: cigar; run minimap2 -c`)
  }
  const colon = target!.lastIndexOf(':')
  const refName = target!.slice(0, colon)
  const offset = Number(target!.slice(colon + 1).split('-')[0])
  const length = Number(qlen)
  const coding: Range =
    strand === '+' ? cds : [length - cds[1], length - cds[0]]
  let t = offset + Number(tstart)
  let q = strand === '+' ? Number(qstart) : length - Number(qend)
  const ops = [...cigar.matchAll(/(\d+)([MIDN=X])/g)]
  const gaps: number[] = []
  let at = q
  for (const [, n, op] of ops) {
    if (op === 'N') {
      gaps.push(at)
    } else if (op !== 'D') {
      at += Number(n)
    }
  }
  const isIntron = new Set(
    introns?.map(i => {
      const x = strand === '+' ? i : length - i
      return gaps.reduce(
        (a, b) => (Math.abs(b - x) < Math.abs(a - x) ? b : a),
        Infinity,
      )
    }) ?? gaps,
  )
  let exonStart = t
  const exons: Range[] = []
  let thick: Range | undefined
  for (const [, n, op] of ops) {
    const len = Number(n)
    if (op === 'M' || op === '=' || op === 'X') {
      const lo = Math.max(q, coding[0])
      const hi = Math.min(q + len, coding[1])
      if (lo < hi) {
        thick = [
          Math.min(thick?.[0] ?? Infinity, t + lo - q),
          Math.max(thick?.[1] ?? -Infinity, t + hi - q),
        ]
      }
      t += len
      q += len
    } else if (op === 'I') {
      q += len
    } else {
      if (isIntron.has(q)) {
        if (exonStart < t) {
          exons.push([exonStart, t])
        }
        exonStart = t + len
      }
      t += len
    }
  }
  exons.push([exonStart, t])
  const identity = Number(f[9]) / Number(f[10])
  return {
    gene,
    identity,
    coverage: (Number(qend) - Number(qstart)) / length,
    model: {
      id: `${qname}@${refName}:${exons[0]![0]}`,
      name: gene,
      refName,
      start: exons[0]![0],
      end: t,
      strand: strand!,
      exons,
      cds: thick
        ? exons
            .map(([s, e]): Range => [
              Math.max(s, thick[0]),
              Math.min(e, thick[1]),
            ])
            .filter(([s, e]) => s < e)
        : [],
      source: qname!,
      goodness: identity * 100,
    },
  }
}

const score = (h: WindowHit) => h.identity * h.coverage

const overlap = (a: GeneModel, b: GeneModel) =>
  a.refName === b.refName &&
  a.strand === b.strand &&
  a.start < b.end &&
  b.start < a.end

// Of hits that overlap on one strand, the best-aligned names the copy, kept
// when it aligns at MIN_IDENTITY over MIN_COVERAGE of the transcript
export function nameHits(hits: WindowHit[]) {
  const ranked = hits.toSorted((a, b) => score(b) - score(a))
  const named: WindowHit[] = []
  for (const h of ranked) {
    if (!named.some(n => overlap(n.model, h.model))) {
      named.push(h)
    }
  }
  return named.filter(
    h => h.identity >= MIN_IDENTITY && h.coverage >= MIN_COVERAGE,
  )
}

export interface LocusModel extends CatTranscript {
  locus: string
}

function isRange(v: unknown): v is Range {
  return (
    Array.isArray(v) &&
    v.length === 2 &&
    typeof v[0] === 'number' &&
    typeof v[1] === 'number'
  )
}

const isLocusModel: Guard<LocusModel> = isShape({
  id: isString,
  name: isString,
  refName: isString,
  start: isNumber,
  end: isNumber,
  strand: isString,
  exons: isArrayOf(isRange),
  cds: isArrayOf(isRange),
  source: isString,
  goodness: isNumber,
  locus: isString,
})

export const isLocusModelRow = isShape({
  haplotype: isString,
  model: isLocusModel,
})

// The locus models in place of the annotation's models they replace, and those
// of a locus that replaces none where the annotation has no coding gene, both on
// the strand of the locus model
export function mergeLocusModels(
  models: GeneModel[],
  locusModels: LocusModel[],
  loci = GENE_LOCI,
): GeneModel[] {
  const replaces = new Map(loci.map(l => [l.id, l.replaces]))
  const coding = models.filter(t => t.cds.length)
  const added = locusModels.filter(
    l =>
      replaces.get(l.locus) !== undefined || !coding.some(t => overlap(l, t)),
  )
  const replaced = (t: GeneModel) =>
    added.some(l => !!replaces.get(l.locus)?.test(t.name) && overlap(l, t))
  return [...models.filter(t => !replaced(t)), ...added]
}
