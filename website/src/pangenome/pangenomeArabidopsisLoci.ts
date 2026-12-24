// Curated examples on /pangenomes/arabidopsis, on TAIR10, 0-based half-open,
// read off the Minigraph-Cactus walk file on 2026-12-15; no walk's change
// crosses the edge of a listed window the page maps, so none widens. The
// alternates are in agent-docs/reference/PANGENOME_PAGES.md.
//
// - RPP5, RPP1, the S-locus and MAM draw rows and a graph keeping every
//   graph-page rule since the refusal keeps the graph in a window whose rows
//   it withholds (2026-12-18). Col-0.6909 alone keeps TAIR10's structure at
//   RPP5 and RPP1, as in the minigraph callset.
// - The knob, at 1.28 Mb, opens in JBrowse only: a window over 150 kb maps no
//   forms on the page.
//
// Measured in the minigraph build and declined:
// - FRI (Chr4:266,000-274,000): its known lesions are a 16 bp deletion, under
//   minigraph's size floor, and one in an accession outside the 26.
// - RPP8 (Chr5:17,450,000-17,480,000): 36 SVs, with bubbles crossing both edges
//   of the window.
// - RPP7 (Chr1:21,680,000-21,780,000): a 257-segment bubble runs
//   21,738,364-21,841,126, so the cluster needs over 150 kb.

import { HPA1_ROWS } from './pangenomeHpa1Rows.ts'
import { RPM1_ROWS } from './pangenomeRpm1Rows.ts'

import type { KnownAllele } from './pangenomeKnownAlleles.ts'
import type { PangenomeLocus } from './pangenomeLoci.ts'

export const ARABIDOPSIS_PANGENOME_LOCI: PangenomeLocus[] = [
  {
    // A bare visit opens the first example, so it draws its allele whole.
    id: 'rpm1',
    gene: 'RPM1',
    fullName: 'Disease resistance gene that some lines have lost',
    chrom: 'Chr3',
    start: 2_219_000,
    end: 2_234_000,
    lanes: {
      trackId: 'arabidopsis_rpm1_rows',
      rows: RPM1_ROWS,
      title: 'RPM1 and the genes beside it, in four lines',
      rowHeight: 100,
      inlineFrom: 800,
      figure: {
        src: 'https://jbrowse.org/pangenome/arabidopsis-tair10/rpm1-routes.svg',
        width: 560,
        height: 126,
        alt: 'Two routes through one stretch of DNA. The reference line passes through the gene RPM1. Elh-2 takes a shortcut past it. Both share the genes on either side, AT3G07030 and NSN1.',
        key: [
          { color: '#1f9e3a', name: 'Reference', text: 'has RPM1' },
          { color: '#b83fd0', name: 'Elh-2', text: 'cuts past it: no RPM1' },
        ],
        genes: [
          { color: '#1f5fa8', mark: 'outline', name: 'RPM1 gene' },
          { color: '#888888', mark: 'outline', name: 'Genes beside it' },
        ],
        notes: [
          'Each line follows chromosome 3 of one Arabidopsis plant line. They run together where the DNA is the same. The short thick piece on the route without RPM1 is the DNA found in its place, about 200 bp long.',
        ],
      },
      about: [
        'Each row is one plant line, with its genes drawn as blocks. RPM1 is blue, and the orange bar above it marks the stretch that lines without the gene lack. Pale orange bands join that stretch in neighboring rows, and gray bands join the DNA on either side.',
        "Of the 26 lines in this pangenome, two lack the gene: KBS-Mac-74 and Elh-2. The genes were found by searching each line's own DNA for the proteins.",
      ],
    },
  },
  {
    id: 'hpa1',
    gene: 'HPA1',
    names: ['HISN6A'],
    fullName:
      'Vital gene that some lines lost here and kept on another chromosome',
    chrom: 'Chr5',
    start: 3_240_500,
    end: 3_260_000,
    lanes: {
      trackId: 'arabidopsis_hpa1_rows',
      rows: HPA1_ROWS,
      title: 'HPA1 and the genes beside it, in four lines',
      rowHeight: 100,
      inlineFrom: 800,
      figure: {
        src: 'https://jbrowse.org/pangenome/arabidopsis-tair10/hpa1-routes.svg',
        width: 560,
        height: 163,
        alt: 'Two routes through one stretch of DNA. The reference line passes through the gene HPA1. Elh-2 takes a shorter route without it. Both share the genes on either side, AT5G10320 and AT5G10350.',
        key: [
          { color: '#1f9e3a', name: 'Reference', text: 'has HPA1 here' },
          {
            color: '#b83fd0',
            name: 'Elh-2',
            text: 'cuts past it: no HPA1 here',
          },
        ],
        genes: [
          { color: '#1f5fa8', mark: 'outline', name: 'HPA1 gene' },
          { color: '#888888', mark: 'outline', name: 'Genes beside it' },
        ],
        notes: [
          'Each line follows chromosome 5 of one Arabidopsis plant line. They run together where the DNA is the same. Thick lines are DNA, and thin lines only join it up. Elh-2 has its copy of the gene on chromosome 1.',
        ],
      },
      about: [
        'Each row is one plant line, with HPA1 and three genes beside it drawn as blocks. HPA1 is blue, and the orange bar above it marks the stretch that lines without the gene lack. Pale orange bands join that stretch in neighboring rows, and gray bands join the DNA on either side. In Elh-2 the start of the next gene, AT5G10340, is missing too.',
        "Of the 26 lines in this pangenome, five lack the gene here, and a sixth, Taz-0, has only a piece of it. All six have a whole copy on chromosome 1. In 12 other lines, KBS-Mac-74 among them, the chromosome 1 copy is the broken one. Five lines have one more, on chromosome 4. Every line has at least one whole copy. Whole does not always mean working: the reference line's copy on chromosome 1 is switched off, so it relies on this one.",
      ],
    },
  },
  {
    id: 'flc',
    gene: 'FLC',
    fullName: 'Flowering Locus C',
    // Four alleles of 1.2 to 4.8 kb in intron 1, each in one accession. The
    // window's 12.9 kb insertion is 13 kb outside the gene.
    chrom: 'Chr5',
    start: 3_165_000,
    end: 3_195_000,
    // Off the example list: none of these lines has the published weak allele.
    // Ler's 1.2 kb element (CM004363.1) is in at 3,175,903; KBS-Mac-74's, of
    // the same family, is 2.9 kb away and the other way round, and no paper
    // found says what it does (2026-12-23).
    unlisted: true,
  },
  {
    id: 'rpp5',
    gene: 'RPP5',
    fullName: 'RPP5 resistance gene cluster',
    // RPP4, SNC1, RPP5 and RLM3 beside them, where every accession but
    // Col-0.6909 replaces tens of kb of TAIR10 with a route of its own.
    chrom: 'Chr4',
    start: 9_475_000,
    end: 9_570_000,
    // Off the example list: too many accessions fit no row, so it draws nothing.
    unlisted: true,
  },
  {
    id: 'rpp1',
    gene: 'RPP1',
    fullName: 'RPP1 resistance gene cluster',
    // RPP1 through the last paralog, AT3G44670. The first paralog,
    // AT3G44400, sits where ET-86.4's 58 kb replacement starts, at
    // 16,038,577, which would take the window past 150 kb.
    chrom: 'Chr3',
    start: 16_080_000,
    end: 16_230_000,
    // Off the example list: too many accessions fit no row, so it draws nothing.
    unlisted: true,
  },
  {
    id: 'rps5',
    gene: 'RPS5',
    fullName: 'Resistance to P. syringae 5',
    // 4 kb replaced by 193 bp at 4,143,735-4,147,725, which removes most of
    // RPS5 (4,144,257-4,147,939), and TueWa1-2's 6.2 kb replacement beside
    // it. 25 kb wide, so the rows count changes from 1 kb, as the graph
    // draws them.
    chrom: 'Chr1',
    start: 4_132_000,
    end: 4_157_000,
  },
  {
    id: 's-locus',
    gene: 'S-locus',
    fullName: 'Self-incompatibility locus (SRK / SCR)',
    // Between PUB8 and ARK3, where 35-1 and 85-3 replace 32 kb with 39 kb
    // and other accessions take routes of their own.
    chrom: 'Chr4',
    start: 11_340_000,
    end: 11_405_000,
    // Off the example list: too many accessions fit no row, so it draws nothing.
    unlisted: true,
  },
  {
    id: 'mam',
    gene: 'MAM1 / MAM3',
    names: ['MAM1', 'MAM3'],
    fullName: 'Methylthioalkylmalate synthase locus',
    // Insertions of 2.1 to 8.2 kb and deletions of 2 to 6.7 kb across MAM1
    // and MAM3, in many combinations.
    chrom: 'Chr5',
    start: 7_690_000,
    end: 7_735_000,
    // Off the example list: too many accessions fit no row, so it draws nothing.
    unlisted: true,
  },
  {
    id: 'knob',
    gene: 'Chr4 knob',
    names: ['knob'],
    fullName: 'Chromosome 4 knob inversion',
    // SyRI's widest call (Chr4:1,612,605-2,782,621) with flank. A view under
    // 1,281 px wide draws it from the coarse tier. 13 accessions' walks leave
    // TAIR10 at 1.61 Mb and rejoin it at 2.78 to 3.06 Mb, little of it
    // aligned inverted; the inversion shows in the SyRI rows.
    chrom: 'Chr4',
    start: 1_558_000,
    end: 2_839_000,
    // Off the example list: too wide to map.
    unlisted: true,
  },
]

// Carriers and spans read off the walk file on 2026-12-15, as the minigraph
// callset has them. TAIR10 is Col-0.
export const ARABIDOPSIS_KNOWN_ALLELES: KnownAllele[] = [
  {
    id: 'rpm1-null',
    name: 'Loss of RPM1',
    chrom: 'Chr3',
    start: 2_225_728,
    end: 2_229_594,
    about:
      'RPM1 lets a plant resist one kind of the leaf disease bacterium Pseudomonas syringae. Lines without that resistance lack the whole gene, with a short piece of DNA of unknown origin in its place. The reference line, Col-0, has the gene.',
    inPanel: 'KBS-Mac-74 and Elh-2',
    drawn: [{ gain: false, bp: 3870, left: 186, label: 'RPM1 missing' }],
    citations: [
      {
        label: 'Grant et al. 1998, PNAS',
        url: 'https://doi.org/10.1073/pnas.95.26.15843',
      },
    ],
  },
  {
    id: 'hpa1-null',
    name: 'Loss of HPA1 on chromosome 5',
    chrom: 'Chr5',
    start: 3_246_905,
    end: 3_253_309,
    about:
      'A plant needs this gene to make histidine, one of the building blocks of protein. Most Arabidopsis lines have a copy on chromosome 5 and one on chromosome 1, and different lines have lost the use of different ones. Cross a line that relies on one copy with a line that relies on the other, and some of the offspring get neither and die as embryos.',
    inPanel:
      'Areeiro-1, Elh-2, IP-Gra-0, Qar-8a and Rabacal-1; Taz-0 keeps a piece of the gene',
    drawn: [{ gain: false, bp: 6404, label: 'HPA1 missing' }],
    citations: [
      {
        label: 'Bikard et al. 2009, Science',
        url: 'https://doi.org/10.1126/science.1165917',
      },
      {
        label: 'Blevins et al. 2017, PNAS',
        url: 'https://doi.org/10.1073/pnas.1700368114',
      },
    ],
  },
  {
    id: 'rps5-del',
    name: 'RPS5 deletion',
    chrom: 'Chr1',
    start: 4_143_735,
    end: 4_147_725,
    about:
      'Accessions either have the RPS5 resistance gene or lack it, and the two alleles are old: the sequence around the deletion is unusually diverged, the mark of a polymorphism kept by balancing selection. The deletion was repaired by end joining, not unequal crossing over between resistance genes. Col-0 keeps RPS5.',
    inPanel:
      'KBS-Mac-74, Stiav-1, Nyl-7, TRA-01, Angit-1, Lerik1-4, IP-Cum-1, IP-Pva-1, IP-Gra-0, 35-1, 85-3, Elh-2 and Taz-0',
    drawn: [{ gain: false, bp: 3990, left: 193, label: 'RPS5 deletion' }],
    citations: [
      {
        label: 'Henk et al. 1999, Genetics',
        url: 'https://doi.org/10.1093/genetics/151.4.1581',
      },
      {
        label: 'Tian et al. 2002, PNAS',
        url: 'https://doi.org/10.1073/pnas.172203599',
      },
    ],
  },
]
