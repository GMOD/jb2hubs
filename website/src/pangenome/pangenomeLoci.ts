// Curated loci where genome structure varies between haplotypes, offered as
// examples on /pangenomes/<id>. Coordinates are 0-based half-open, on the
// dataset's own sequence names. `id` is a stable slug
// `check-pangenome-launches --loci` filters on. The human loci are below, on
// GRCh38; the other graphs' are in `pangenome{Mouse,Bovine,Arabidopsis}Loci.ts`.

import { AMY1_ROWS } from './pangenomeAmy1Rows.ts'
import { C4_ROWS } from './pangenomeC4Rows.ts'
import { FCGR_ROWS } from './pangenomeFcgrRows.ts'
import { PGA_ROWS } from './pangenomePgaRows.ts'
import { SMN_ROWS } from './pangenomeSmnRows.ts'

import type { KnownAllele } from './pangenomeKnownAlleles.ts'
import type { LocusLanes } from './pangenomeLocusLanes.ts'

export interface PangenomeLocus {
  id: string
  gene: string
  // What a typed name opens this example by, besides the whole of `gene`: a
  // gene the window holds, or the family it is known by. A gene the label
  // names and the window only clips (CFH, RHCE) is left to the gene lookup.
  names?: string[]
  fullName: string
  chrom: string
  start: number
  end: number
  // The graph is a bare thread over the window, which reads as an empty result,
  // so no graph launch is offered. Minigraph merges near-identical segmental
  // duplications onto one path (SMN1/SMN2), and it has no bubble for an
  // inversion (Arabidopsis's chromosome 4 knob).
  graphCollapsed?: boolean
  // The callset's matrix is blank over the window, so the graph launch opens
  // without it: either the callset has no record there, where the matrix never
  // leaves "Loading…", or none of 50 bp or more that draws at the window's
  // zoom. Measured 2026-10-08 on the release 2 `pgbi.vcf.gz`; each locus says
  // which.
  callsetBlank?: boolean
  // The graph lines up near-identical copies wrongly here: some haplotypes' gene
  // on GRCh38's other copy. Its walks, its VCF and every picture of either then
  // state a gene lost that the haplotype's own assembly has, or the wrong one
  // lost. The page shows no rows, graph or launch over the window and says why.
  // Found by aligning HPRC release 2 assemblies to GRCh38 (2026-12-22); it goes
  // once the drawing agrees with them.
  wrongCopy?: boolean
  // The graph draws some haplotypes' gene as a loss with the same gene inserted
  // beside it, and the hosted list of moved copies names every one of them, so
  // what the page reads off their paths is right: they are unknown there. The
  // graph and the callset read no list. The page shows its strip and the lanes,
  // and no graph or launch
  wrongGraph?: boolean
  // The stretch where each haplotype's path was held to its own assembly. A page
  // whose rows are withheld has a strip only inside one, or at a `wrongGraph`
  // locus
  pathsChecked?: { start: number; end: number }
  // Haplotypes left out of the rows and the graph over the window: the graph
  // draws a gene of theirs lost that their own assembly has, or the wrong copy
  // lost. The rest of the panel is drawn right. Every row's members were
  // aligned to the reference (2026-12-22, PANGENOME_PAGES.md).
  misread?: string[]
  // Those of `misread` that the graph draws as their assembly has them, where
  // the assembly is wrong: joined over genes that the person's reads have
  misjoined?: string[]
  // The walks pair near-identical copies wrongly here, so lanes read off them
  // would join one gene to another, and no window over the locus opens any. A row
  // compares a haplotype with the reference alone, so the rows stay.
  walkLanesWrong?: boolean
  // Not offered as an example, since no launch shows enough. The locus stays
  // for its flags, which a typed window over it still needs.
  unlisted?: boolean
  // Lanes of the locus's own, opened where its window's rows are withheld:
  // rows a build picked, aligned to each other rather than read off the walks.
  lanes?: LocusLanes
}

export const PANGENOME_LOCI: PangenomeLocus[] = [
  {
    // A bare visit opens the first example, so it is the clearest map.
    id: 'cfhr',
    gene: 'CFH / CFHR',
    names: ['CFHR'],
    fullName: 'Complement factor H-related cluster',
    // The CFHR3–CFHR1 deletion, one 84,684 bp record at chr1:196,753,075, with
    // both genes and flanks.
    chrom: 'chr1',
    start: 196_740_000,
    end: 196_850_000,
    // The first 11 keep CFHR3: a 121.9 kb deletion takes CFHR1 and CFHR4
    // instead. The other two lack nothing: NucFlag calls a misjoin where their
    // assemblies lack CFHR3 and CFHR1, none of their HiFi reads crosses the join,
    // and their short reads have two copies of both genes (2026-12-28).
    misread: [
      'HG00280#2',
      'HG02109#1',
      'HG02129#2',
      'HG02559#1',
      'HG02559#2',
      'HG03195#1',
      'HG03195#2',
      'HG03239#2',
      'HG03521#1',
      'HG03540#2',
      'NA18505#2',
      'HG02273#2',
      'HG04204#1',
    ],
    misjoined: ['HG02273#2', 'HG04204#1'],
  },
  {
    id: 'mhc-hla',
    gene: 'HLA / MHC',
    names: ['HLA', 'MHC'],
    fullName: 'Major histocompatibility complex',
    // Class II's HLA-DQB1. HLA-DRB5 through HLA-DRB1, the tutorial's window,
    // reads its walks in 9 s on a laptop and every window over HLA-DRB1 or
    // HLA-DQA1 in 7 s or more, half a minute on a machine 4x slower; this one
    // reads in 3.6 s (2026-12-11). The whole MHC is 5 Mb.
    chrom: 'chr6',
    start: 32_655_000,
    end: 32_670_000,
    // Off the example list: the window fails a graph page's rule
    // (PANGENOME_PAGES.md, "A graph page"), and individual walks are for a
    // multiway synteny view, not this page (2026-11-28).
    unlisted: true,
  },
  {
    id: 'amy1',
    gene: 'AMY1',
    fullName: 'Salivary amylase cluster',
    // Holds the whole copy-number bubble (chr1:103,620,901-103,732,636 in the
    // v2.1 bubble index) and AMY1C, with no bubble crossing either edge. A cut
    // that starts inside a bubble draws its allele as a short arm.
    chrom: 'chr1',
    start: 103_610_000,
    end: 103_760_000,
    // 64 records of 50 bp or more, the longest 1,456 bp: the copy-number
    // bubble's parent has no record.
    callsetBlank: true,
    // Off the example list: the window fails a graph page's rule
    // (PANGENOME_PAGES.md, "A graph page"). Its walks pair gene copies by
    // graph node, wrongly, so the page opens the ribbon build's rows instead
    // (generatePangenomeAmy1Ribbons.ts, generatePangenomeAmy1Page.ts).
    unlisted: true,
    walkLanesWrong: true,
    lanes: {
      trackId: 'hprc_amy1_ribbons',
      rows: AMY1_ROWS,
      title: 'One haplotype of each common arrangement',
      // rows about 50 px: at the display's 34 px the ribbons between rows
      // are too thin to follow
      rowHeight: 50,
      // the caption last, directly above the figure
      about: [
        'The rows are the common arrangements; rarer ones, and assemblies split across contigs, are not shown.',
        "Bands join stretches that align closely: pink in the same direction, blue in the opposite one. Blue does not prove an inversion, and its absence does not rule one out, because copies within a row face both ways. Not every match is drawn. White along a row means no close match was found; past a row's end no sequence is shown. Bands do not show which copy is which; count copies from the genes.",
      ],
    },
  },
  {
    id: 'c4',
    gene: 'C4A / C4B',
    names: ['C4A', 'C4B'],
    fullName:
      'Immune system gene, in one to three copies on the chromosomes shown',
    chrom: 'chr6',
    start: 31_980_000,
    end: 32_050_000,
    // "adds 33 kb, skips 33 kb", 95 haplotypes: HG00235#2, NA20799#1 and
    // HG04187#2 run along GRCh38 for 150 kb with both genes. "skips 33 kb,
    // 6.3 kb replaced by 33 kb", 13: HG03050#2 and HG03471#2 lack
    // the 6.4 kb of C4B's long form and nothing else.
    wrongCopy: true,
    // Read from each assembly's own sequence, not from the walks
    // (buildHprcC4Lanes.py), so the example shows these where a typed window
    // over C4 stays withheld
    lanes: {
      trackId: 'hprc_c4_copies',
      rows: C4_ROWS,
      title: 'C4 copies side by side, in five genomes',
      rowHeight: 100,
      inlineFrom: 920,
      figure: {
        src: 'https://jbrowse.org/pangenome/hprc-grch38/c4-loop.svg',
        width: 520,
        height: 458,
        alt: 'One loop drawn as a graph, with a line for each of three genomes. Once round is one copy of C4. HG00438 goes round once, the reference genome twice and HG04157 three times. A bulge in the loop is a 6.4 kb insertion, which two of the three copies in HG04157 skip.',
        key: [
          {
            color: '#555555',
            name: 'HG00438',
            text: 'goes round once: 1 copy',
          },
          {
            color: '#1f9e3a',
            name: 'Reference genome',
            text: 'goes round twice: 2 copies',
          },
          {
            color: '#b83fd0',
            name: 'HG04157',
            text: 'goes round three times: 3 copies',
          },
        ],
        notes: [
          'Each color follows one chromosome through this stretch: that of the reference genome, or of a person whose genome was read, named by an HG number.',
          'The bulge is an insertion inside the gene that only some copies have. The thin lines are the two copies in HG04157 that skip it.',
          'The DNA is not a circle. The copies of the gene sit side by side, and because they are nearly identical this drawing runs them round one loop.',
        ],
      },
      about: [
        'Each orange bar is one copy of the repeat that holds C4, with the gene below it. C4A is blue and C4B is red. The brown part of a bar is the 6.4 kb insertion, left by an ancient virus; copies without it are shorter. Tan bands join matching copies in neighboring rows, and gray bands join the DNA on either side. White means one row has DNA that the next one lacks: the insertion, or a whole extra copy. An extra copy in the upper row stays white even though it is nearly identical to the copy below.',
        "The reference genome is on top. The people below it were picked to show different numbers of copies and are sorted by that number. Each row is one chromosome, and a person has two, which can differ. The counts come from each person's assembled genome.",
      ],
    },
  },
  {
    id: 'lpa',
    gene: 'LPA',
    fullName: 'Lipoprotein(a) — kringle IV repeats',
    // The KIV-2 repeat inside LPA.
    chrom: 'chr6',
    start: 160_525_000,
    end: 160_655_000,
    // Off the example list: the window fails a graph page's rule
    // (PANGENOME_PAGES.md, "A graph page"), and individual walks are for a
    // multiway synteny view, not this page (2026-11-28).
    unlisted: true,
    // The path gives the gene the length that its model has on the haplotype's
    // own assembly, within 60 bp, in 440 of the 445 read across it: longer than
    // GRCh38's in 439. The other five models leave repeats out (2026-12-29).
    pathsChecked: { start: 160_511_000, end: 160_685_000 },
  },
  {
    id: 'rhd',
    gene: 'RHD / RHCE',
    names: ['RHD'],
    fullName: 'Rh blood group',
    chrom: 'chr1',
    // Holds the whole 97 kb VCF site, 25,265,417-25,362,422, of the 70.3 kb
    // RHD deletion.
    start: 25_260_000,
    end: 25_370_000,
  },
  {
    id: 'smn',
    gene: 'SMN1 / SMN2',
    names: ['SMN', 'SMN1', 'SMN2'],
    fullName: 'Spinal muscular atrophy genes, one to three on a chromosome',
    chrom: 'chr5',
    start: 70_910_000,
    end: 70_970_000,
    graphCollapsed: true,
    // No callset record in the window.
    callsetBlank: true,
    // Its walks give 24 forms over a 1.6 Mb snarl whose routes come in over 60
    // sizes, so the rows are read from the assemblies (buildHprcSmnLanes.py)
    lanes: {
      trackId: 'hprc_smn_copies',
      rows: SMN_ROWS,
      // 2.2 Mb, where the locus's window is SMN1 alone
      headed: true,
      title: 'SMN1 and SMN2 on five chromosomes',
      alone: true,
      rowHeight: 100,
      // no page is wide enough for names this long to clear the genes, so they
      // print above them, without the accession and coordinates
      inlineFrom: 10_000,
      about: [
        'SMN1 is red and SMN2 is blue, each named by the one base in exon 7 that tells them apart. Purple is an SMN gene that has lost exon 7. Arrows show which way a gene points. The gray genes, MARVELD2 and BDP1, mark the ends of the region.',
        "The strip above each person's genes is green where their own sequencing reads support the assembly, and gray where the reads fit more than one place and cannot tell. It would be orange at a possible error, and these four have none.",
        "Each person's row is one chromosome with the usual layout for its set of genes. Ten of the 411 counted have other sets. Bands join matching stretches of neighboring rows, pink in the same direction and blue in the opposite one. The region is mostly repeats, so each stretch is joined only to its longest match, and matches under 75 kb are left out.",
      ],
    },
  },
  {
    id: 'kir',
    gene: 'KIR',
    fullName: 'Killer-cell immunoglobulin-like receptors',
    chrom: 'chr19',
    start: 54_750_000,
    end: 54_840_000,
    // Drawn without KIR2DL4 and KIR3DP1, which they have; HG02723#1 lacks
    // KIR2DL3 and is drawn without KIR2DL1.
    misread: [
      'HG00738#2',
      'HG01074#2',
      'HG01167#2',
      'HG01175#1',
      'HG01258#1',
      'HG01261#2',
      'HG01361#2',
      'HG01433#1',
      'HG02155#2',
      'HG02723#1',
      'NA18565#2',
      'NA19776#2',
      'NA20129#2',
    ],
    // Off the example list: the window fails a graph page's rule
    // (PANGENOME_PAGES.md, "A graph page"), and individual walks are for a
    // multiway synteny view, not this page (2026-11-28).
    unlisted: true,
  },
  {
    id: 'fcgr',
    gene: 'FCGR (1q23.3)',
    // and the genes its lanes draw, whose own windows are withheld
    names: ['FCGR', 'FCGR2A', 'HSPA6', 'FCGR3A', 'FCGR2C', 'FCGR3B', 'FCGR2B'],
    fullName: 'Fc-gamma receptor cluster',
    chrom: 'chr1',
    start: 161_495_000,
    end: 161_640_000,
    // "skips 81 kb, and 2 more changes", 36 haplotypes, drawn over FCGR2A and
    // FCGR3A: HG03050#2, HG03471#2, HG04187#2 and NA20503#1 have both and lack
    // the copy that holds FCGR3B.
    wrongCopy: true,
    unlisted: true,
    // Read from each assembly's own sequence, not from the walks
    // (buildHprcFcgrLanes.py), so its name shows these where a typed window
    // over it stays withheld
    lanes: {
      trackId: 'hprc_fcgr_copies',
      rows: FCGR_ROWS,
      above: 1,
      headed: true,
      title: "FCGR genes on the reference and three people's chromosomes",
      alone: true,
      rowHeight: 100,
      // no page is wide enough for names this long to clear the genes
      inlineFrom: 10_000,
      about: [
        'Orange is FCGR3A and dark blue is FCGR3B. FCGR2A/2C starts as FCGR2A and ends as FCGR2C.',
        "Each row but the reference is one chromosome of a person's pair, so a gene missing here may be on the other. Of the 459 chromosomes counted, 369 have the reference's genes. Tan joins matching DNA; the black line above the bottom row is the reference again.",
      ],
    },
  },
  {
    id: 'hp',
    gene: 'HP',
    fullName: 'Haptoglobin',
    chrom: 'chr16',
    start: 72_040_000,
    end: 72_090_000,
    // "16 kb replaced by 64 kb": HPR is drawn lost, and they have four copies.
    misread: [
      'HG02668#2',
      'HG02723#2',
      'HG02841#1',
      'HG02984#2',
      'HG03369#2',
      'NA18906#1',
      'NA19043#1',
      'NA19240#2',
    ],
  },
  {
    id: 'cyp2d6',
    gene: 'CYP2D6',
    fullName: 'Debrisoquine 4-hydroxylase (drug metabolism)',
    chrom: 'chr22',
    start: 42_120_000,
    end: 42_140_000,
  },
  {
    id: 'hba',
    gene: 'HBA (α-globin)',
    names: ['HBA'],
    fullName: 'Alpha-globin cluster',
    chrom: 'chr16',
    start: 130_000,
    end: 185_000,
  },
  {
    id: 'mns',
    gene: 'GYPA / GYPB',
    names: ['GYPA', 'GYPB'],
    fullName: 'MNS blood group (glycophorins)',
    chrom: 'chr4',
    start: 143_990_000,
    end: 144_140_000,
    // 22 records of 50 bp or more, none visible at 150 kb.
    callsetBlank: true,
    // Its whole window cuts too large to fold, and no walk-rows page was
    // reviewed for it.
    unlisted: true,
  },
  {
    id: 'prss',
    gene: 'PRSS1 / PRSS2',
    names: ['PRSS1', 'PRSS2'],
    fullName: 'Trypsinogen cluster',
    chrom: 'chr7',
    start: 142_740_000,
    end: 142_780_000,
    // 111 records of 50 bp or more, none visible at 40 kb.
    callsetBlank: true,
  },
  {
    id: 'ugt2b17',
    gene: 'UGT2B17',
    fullName: 'UDP-glucuronosyltransferase 2B17',
    chrom: 'chr4',
    // Holds the whole deletion site, 68,508,113-68,625,427; the window this
    // replaced started inside it.
    start: 68_500_000,
    end: 68_650_000,
    // No record of 50 bp or more: the 117 kb deletion is a skipped path.
    callsetBlank: true,
  },
  {
    id: 'nphp1',
    gene: 'NPHP1',
    fullName: 'Nephrocystin-1',
    chrom: 'chr2',
    start: 110_080_000,
    end: 110_210_000,
    // 3 records of 50 bp or more, the longest 109 bp.
    callsetBlank: true,
    // The nephronophthisis deletion is rare: of the 122 haplotypes aligned here
    // HG00733#2 has it, and neither of HPRC's annotations finds NPHP1 on that
    // assembly.
    unlisted: true,
  },
  {
    id: 'gstm1',
    gene: 'GSTM1',
    fullName: 'Glutathione S-transferase Mu 1',
    chrom: 'chr1',
    start: 109_680_000,
    end: 109_715_000,
    // "18 kb replaced by 18 kb", 82 haplotypes, drawn past GSTM1: HG00235#2,
    // NA19036#1 and NA20799#1 have the gene. The list of moved copies names
    // them. By 31-base words of the gene's own in all 464 assemblies, each of the
    // 305 haplotypes that skip it lacks it, and each of the 156 others read here
    // has it (2026-12-28).
    wrongGraph: true,
    unlisted: true,
  },
  {
    id: 'gstt1',
    gene: 'GSTT1',
    fullName: 'Glutathione S-transferase theta 1',
    // GRCh38 carries GSTT1 only on chr22_KI270879v1_alt, so on chr22 the gene
    // is a side branch beside GSTT4, walked by about half the haplotypes. The
    // window holds all of the 37.2 kb that haplotypes skip from 23.93 Mb in
    // 150 kb, the widest the page maps.
    chrom: 'chr22',
    start: 23_900_000,
    end: 24_050_000,
  },
  {
    id: 'pga',
    gene: 'PGA3/4/5',
    names: ['PGA', 'PGA3', 'PGA4', 'PGA5'],
    fullName: 'Stomach enzyme genes, one to seven on a chromosome',
    chrom: 'chr11',
    start: 61_195_000,
    end: 61_258_000,
    // They lack PGA5, and are drawn without PGA4.
    misread: ['NA18508#1', 'NA19443#2', 'NA19909#2', 'NA20282#1', 'NA21309#1'],
    // Its walks leave nine rows of "adds 19 kb", "11 bp replaced by 19 kb" and
    // the like, which do not say that each 19 kb is one gene
    lanes: {
      trackId: 'hprc_pga_copies_NA19043',
      rows: PGA_ROWS,
      title: 'PGA copies side by side, in five genomes',
      rowHeight: 100,
      inlineFrom: 920,
      figure: {
        src: 'https://jbrowse.org/pangenome/hprc-grch38/pga-loop-NA19043.svg',
        width: 560,
        height: 390,
        alt: 'One loop drawn as a graph, with a line for each of three genomes. Each pass through the marked gene is one copy of PGA. NA20799 passes it once, the reference genome three times and NA19043 six times.',
        key: [
          {
            color: '#555555',
            name: 'NA20799',
            text: '1 copy',
          },
          {
            color: '#1f9e3a',
            name: 'Reference genome',
            text: '3 copies',
          },
          {
            color: '#b83fd0',
            name: 'NA19043',
            text: '6 copies',
          },
        ],
        genes: [{ color: '#1f5fa8', mark: 'line', name: 'PGA gene' }],
        notes: [
          'Each color follows one chromosome. HG and NA numbers name people whose genomes were read. The DNA is not a circle: the copies sit side by side, but they are so alike that this drawing runs them round one loop.',
        ],
      },
      about: [
        'Each orange bar is one copy, with its gene in blue below. Pale orange bands join matching copies in neighboring rows, and gray bands join the DNA on either side.',
        "Each row is one chromosome, picked to show a different number of copies. A person has two, which can differ. Only the reference's copies have numbers in their names.",
      ],
    },
  },
  {
    id: 'flna',
    gene: 'FLNA / EMD',
    names: ['FLNA', 'EMD'],
    fullName: 'Filamin A and emerin',
    // The block between the inverted repeats flanking FLNA and EMD, which the
    // graph walks reversed on about half the haplotypes.
    chrom: 'chrX',
    start: 154_340_000,
    end: 154_440_000,
    // Off the example list: the window fails a graph page's rule
    // (PANGENOME_PAGES.md, "A graph page"), and individual walks are for a
    // multiway synteny view, not this page (2026-11-28).
    unlisted: true,
  },
  {
    id: 'srgap2',
    gene: 'SRGAP2',
    fullName: 'SRGAP2 human-specific duplications',
    chrom: 'chr1',
    start: 206_190_000,
    end: 206_330_000,
    // A 5-node graph.
    graphCollapsed: true,
    // No record of 50 bp or more, and no structural form.
    callsetBlank: true,
    unlisted: true,
  },
  {
    id: 'defb',
    gene: 'DEFB (8p23.1)',
    fullName: 'Beta-defensin cluster',
    chrom: 'chr8',
    start: 7_850_000,
    end: 7_930_000,
    // A 7-node graph and one lane.
    graphCollapsed: true,
    // Inside a 550 kb stretch with no callset record
    // (chr8:7,546,668-8,096,808).
    callsetBlank: true,
    unlisted: true,
  },
]

// IGK, IGH and IGL (NCBI Gene 50802, 3492 and 3535). HPRC sequenced B cells grown
// in culture, and a B cell cuts these loci to make its antibody: at ADAM6, in
// IGH, 103 of the 322 haplotypes aligned skip the gene, no two of them between
// the same two bases (2026-12-28). A strip would count them as people without it
export const IMMUNOGLOBULIN_LOCI = [
  { chrom: 'chr2', start: 88_857_360, end: 90_235_368 },
  { chrom: 'chr14', start: 105_586_436, end: 106_879_844 },
  { chrom: 'chr22', start: 22_026_075, end: 22_922_913 },
]

// Carriers read off the v3 sidecar on 2026-10-23 (GSTT1 and FLNA–EMD on
// 2026-11-13), of its 462 haplotypes. GSTM1's leaves out the 82 the walks
// delete and put back (see `wrongCopy`).
export const HUMAN_KNOWN_ALLELES: KnownAllele[] = [
  {
    id: 'c4-copies',
    name: 'C4 copy number',
    chrom: 'chr6',
    start: 31_980_531,
    end: 32_046_123,
    about:
      'C4 makes a protein of the immune system, in two types, C4A and C4B. Among 1,241 European Americans, people had two to six copies in all, most often four, and having only two went with a higher risk of lupus. In a separate study, forms of C4 that make more C4A in the brain went with a higher risk of schizophrenia.',
    inPanel:
      'Of 24 chromosomes counted in their own assemblies, 2 have one copy, 20 have two and 2 have three',
    drawn: [],
    citations: [
      {
        label: 'Yang et al. 2007, Am J Hum Genet',
        url: 'https://doi.org/10.1086/518257',
      },
      {
        label: 'Sekar et al. 2016, Nature',
        url: 'https://doi.org/10.1038/nature16549',
      },
    ],
  },
  {
    id: 'pga-copies',
    name: 'PGA copy number',
    chrom: 'chr11',
    start: 61_201_852,
    end: 61_253_482,
    about:
      'PGA genes make pepsinogen, which the stomach turns into pepsin, an enzyme that digests protein. Chromosomes carry different numbers of these genes side by side, which changes how much of each form of pepsinogen a person makes. Counted for this page in the 462 chromosomes of this pangenome, 9 have one copy, 402 have two to four and 51 have five to seven. The reference genome has three: PGA3, PGA4 and PGA5.',
    inPanel:
      'Counted in their own assemblies, 9 haplotypes have one copy, 111 two, 119 three, 172 four, 33 five, 16 six and 2 seven',
    drawn: [],
    citations: [
      {
        label: 'Taggart et al. 1985, PNAS',
        url: 'https://doi.org/10.1073/pnas.82.18.6240',
      },
    ],
  },
  {
    id: 'fcgr3b-copies',
    name: 'FCGR3B copy number',
    chrom: 'chr1',
    start: 161_623_195,
    end: 161_631_176,
    about:
      'FCGR3B makes a receptor on neutrophils, a white blood cell, that binds antibodies. In people from the UK, having fewer than two copies, counting both chromosomes, went with a higher risk of lupus. FCGR3A, a near copy of it, is a gene of its own.',
    inPanel:
      'Of 459 haplotypes counted in their own assemblies, 37 have no FCGR3B, 381 have one, 38 two and 3 three. 4 have no FCGR3A',
    drawn: [],
    citations: [
      {
        label: 'Fanciulli et al. 2007, Nat Genet',
        url: 'https://doi.org/10.1038/ng2046',
      },
    ],
  },
  {
    id: 'smn-copies',
    name: 'SMN1 and SMN2 copy number',
    chrom: 'chr5',
    // SMN1's own span; SMN2 lies 850 kb before it, outside the example's window
    start: 70_925_086,
    end: 70_953_015,
    about:
      'SMN1 and SMN2 encode the same protein. Losing SMN1 from both chromosomes causes spinal muscular atrophy, and SMN2 does not fully make up for it, because one base in its exon 7 makes many of its transcripts skip that exon. Published estimates put carriers, who have one chromosome without a working SMN1, at 1 in 25 to 1 in 50 people. Some chromosomes carry SMN1 twice.',
    inPanel:
      'Of 411 haplotypes counted in their own assemblies, 275 have SMN1 and SMN2, 65 SMN1 alone, 54 SMN1 twice, 7 SMN1 and an SMN gene without exon 7, and 10 another set',
    drawn: [],
    citations: [
      {
        label: 'Lorson et al. 1999, PNAS',
        url: 'https://doi.org/10.1073/pnas.96.11.6307',
      },
      {
        label: 'Hendrickson et al. 2009, J Med Genet',
        url: 'https://doi.org/10.1136/jmg.2009.066969',
      },
    ],
  },
  {
    id: 'cfhr3-cfhr1-del',
    name: 'CFHR3–CFHR1 deletion',
    chrom: 'chr1',
    start: 196_758_725,
    end: 196_843_410,
    about:
      'A deletion of CFHR3 and CFHR1 on a common CFH haplotype that lowers the risk of age-related macular degeneration. People with two copies have neither protein in their serum.',
    inPanel: '125 of the 462 haplotypes',
    drawn: [{ gain: false, bp: 85_000, label: 'CFHR3–CFHR1 deletion' }],
    citations: [
      {
        label: 'Hughes et al. 2006, Nat Genet',
        url: 'https://doi.org/10.1038/ng1890',
      },
    ],
  },
  {
    id: 'rhd-del',
    name: 'RHD deletion (RhD negative)',
    chrom: 'chr1',
    start: 25_265_418,
    end: 25_335_744,
    about:
      'A deletion of the whole RHD gene inside the Rhesus boxes that flank it; two copies make a person RhD negative. Wagner and Flegel put the haplotype carrying it at about 40% in people of European descent.',
    inPanel: '86 of the 462 haplotypes',
    drawn: [{ gain: false, bp: 70_000, label: 'RHD deletion' }],
    citations: [
      {
        label: 'Wagner and Flegel 2000, Blood',
        url: 'https://pubmed.ncbi.nlm.nih.gov/10845894/',
      },
    ],
  },
  {
    id: 'gstm1-null',
    name: 'GSTM1 deletion (GSTM1*0)',
    chrom: 'chr1',
    start: 109_682_997,
    end: 109_701_443,
    about:
      'A deletion of GSTM1. People with no copy lack the glutathione transferase activity on trans-stilbene oxide that the gene encodes.',
    inPanel: 'About two thirds of the 462 haplotypes',
    drawn: [],
    told: [
      {
        gain: false,
        bp: 18_445,
        label: 'the deletion',
        without: 'the deletion without a copy beside it',
      },
      {
        gain: true,
        bp: 18_447,
        label: 'an insertion of a copy beside it',
        at: 109_702_377,
      },
    ],
    citations: [
      {
        label: 'Seidegård et al. 1988, PNAS',
        url: 'https://doi.org/10.1073/pnas.85.19.7293',
      },
    ],
  },
  {
    id: 'ugt2b17-del',
    name: 'UGT2B17 deletion',
    chrom: 'chr4',
    start: 68_508_113,
    end: 68_625_427,
    about:
      'A deletion of the whole UGT2B17 gene, which glucuronidates steroid hormones. Its frequency differs between populations.',
    inPanel: '229 of the 462 haplotypes',
    drawn: [{ gain: false, bp: 120_000, label: 'UGT2B17 deletion' }],
    citations: [
      {
        label: 'Wilson et al. 2004, Genomics',
        url: 'https://doi.org/10.1016/j.ygeno.2004.06.011',
      },
    ],
  },
  {
    id: 'hba-3.7',
    name: '−α3.7 deletion',
    chrom: 'chr16',
    start: 172_417,
    end: 176_222,
    about:
      'The rightward deletion that leaves one α-globin gene where there were two, an α-thalassaemia-2 allele found in African, Mediterranean and Chinese people alike.',
    inPanel: '30 of the 462 haplotypes',
    drawn: [{ gain: false, bp: 3800, label: '−α3.7' }],
    citations: [
      {
        label: 'Embury et al. 1980, J Clin Invest',
        url: 'https://doi.org/10.1172/JCI109984',
      },
    ],
  },
  {
    id: 'hp2-dup',
    name: 'Hp2 duplication',
    chrom: 'chr16',
    start: 72_057_479,
    end: 72_059_195,
    about:
      "Haptoglobin's Hp2 allele carries an intragenic duplication that a crossover between two Hp1 genes made. GRCh38 is Hp2, so a haplotype that skips 1.7 kb here is Hp1.",
    inPanel: '189 of the 462 haplotypes are Hp1',
    drawn: [{ gain: false, bp: 1700, label: 'Hp1' }],
    citations: [
      {
        label: 'Maeda et al. 1984, Nature',
        url: 'https://doi.org/10.1038/309131a0',
      },
    ],
  },
  {
    id: 'cyp2d6-5',
    name: 'CYP2D6*5',
    chrom: 'chr22',
    start: 42_123_230,
    end: 42_135_383,
    about:
      'A deletion of the entire CYP2D6 gene. Without a working copy a person is a poor metaboliser of debrisoquine, sparteine and over 25 drugs.',
    inPanel: '21 of the 462 haplotypes',
    drawn: [{ gain: false, bp: 12_000, label: 'CYP2D6*5' }],
    citations: [
      {
        label: 'Gaedigk et al. 1991, Am J Hum Genet',
        url: 'https://pubmed.ncbi.nlm.nih.gov/1673290/',
      },
    ],
  },
  {
    id: 'gstt1-null',
    name: 'GSTT1 deletion (GSTT1*0)',
    chrom: 'chr22',
    start: 24_000_854,
    end: 24_001_588,
    about:
      "A 54 kb deletion of GSTT1, made by recombination between the near-identical stretches that flank it. People with two copies have no glutathione transferase theta activity. GRCh38's chromosome 22 is the deleted allele and holds GSTT1 only on an alternate contig, so a haplotype that has the gene adds it here, in the rows named GSTT1 gene.",
    inPanel: '214 of the 462 haplotypes have the gene',
    drawn: [{ gain: true, bp: 54_000, label: 'GSTT1 gene' }],
    citations: [
      {
        label: 'Sprenger et al. 2000, Pharmacogenetics',
        url: 'https://doi.org/10.1097/00008571-200008000-00009',
      },
    ],
  },
  {
    id: 'flna-emd-inv',
    name: 'FLNA–EMD inversion',
    chrom: 'chrX',
    start: 154_347_246,
    end: 154_384_867,
    about:
      'FLNA and EMD lie between two 11.3 kb inverted repeats, and recombination inside the repeats inverts the stretch between them, often enough that both orientations are common: a third of women carry one of each. A haplotype drawn inverted here carries the orientation GRCh38 lacks.',
    inPanel:
      '190 of the 462 haplotypes are inverted relative to GRCh38, 156 are not and 116 are unknown',
    drawn: [],
    citations: [
      {
        label: 'Small et al. 1997, Nat Genet',
        url: 'https://doi.org/10.1038/ng0597-96',
      },
    ],
  },
]
