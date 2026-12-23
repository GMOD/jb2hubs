// Curated examples on /pangenomes/rice, on AGIS-1.0, 0-based half-open, read off
// the Minigraph-Cactus walk file on 2026-12-14; no walk's change crosses a
// window's edge, so none widens.
//
// - GL7: each assembly's copies of AGIS-1.0's chr7:24,886,001-24,903,241 were
//   counted by aligning it to the assembly's chr7 with minimap2: one in
//   AGIS-1.0, IR64, Kasalath and SL190, then tandem copies 17.2 kb apart, two
//   in FNA, three in SL177 and four in SL039, whose walks run 17.1, 34.4 and
//   51.6 kb longer here.
// - sd1-d, dep1 and Pup1 are each a replacement in the walks (383 bp by 1 bp,
//   637 bp by 12 bp, 31 bp by 88.9 kb), so no row is named after them.
// - sd1, qSW5 and DEP1 fail a graph page's rules (checkPangenomeGraphs,
//   2026-12-18) and stay unlisted; a typed window still gets their rows.
//
// Declined in the minigraph build, since its sidecar did not show the paper's
// allele or no text states it:
// - PROG1: no 110 kb RPAD insertion for the three O. rufipogon members
// - DPL1: Kasalath, 9311 and four SL lines carry 520 bp inside the gene, but
//   only GenBank AB534829 calls it a transposon; Mizuta et al. 2010's abstract
//   says no more than that DPL1 is disrupted in indica
// - Sc: 9311's +67 kb is one of 19 copy-number forms in a single bubble

import { GL7_ROWS } from './pangenomeGl7Rows.ts'
import { PSTOL1_ROWS } from './pangenomePstol1Rows.ts'
import { SUB1A_ROWS } from './pangenomeSub1aRows.ts'

import type { KnownAllele } from './pangenomeKnownAlleles.ts'
import type { PangenomeLocus } from './pangenomeLoci.ts'

export const RICE_PANGENOME_LOCI: PangenomeLocus[] = [
  {
    // A bare visit opens the first example, so it is the clearest map.
    id: 'gl7',
    gene: 'GL7 / GW7',
    names: ['GL7', 'GW7', 'SLG7'],
    fullName: 'Grain length gene, in one to four copies in the genomes shown',
    chrom: 'chr7',
    start: 24_880_000,
    end: 24_905_000,
    // Drawn without LOC4343837, which they have, beside one and two more copies
    // of 17.5 kb.
    misread: ['FNA#1', 'SL177#1'],
    // Its walks leave one row, "92 bp replaced by 52 kb", which does not say it
    // is three more copies of the gene
    lanes: {
      trackId: 'rice_gl7_copies',
      rows: GL7_ROWS,
      title: 'GL7 copies side by side, in four genomes',
      rowHeight: 100,
      inlineFrom: 800,
      figure: {
        src: 'https://jbrowse.org/pangenome/rice-agis1/gl7-loop.svg',
        width: 500,
        height: 490,
        alt: 'One loop drawn as a graph, with a line for each of three rice genomes. Once round is one copy of GL7, 17.2 kb. The reference genome goes round once, FNA twice and SL039 four times.',
        key: [
          {
            color: '#555555',
            name: 'Reference genome',
            text: 'goes round once: 1 copy',
          },
          {
            color: '#1f9e3a',
            name: 'FNA',
            text: 'goes round twice: 2 copies',
          },
          {
            color: '#b83fd0',
            name: 'SL039',
            text: 'goes round four times: 4 copies',
          },
        ],
        notes: [
          'Each color follows chromosome 7 of one rice genome through this stretch. FNA and SL039 are names of rice lines. The rows below add SL177, with three copies.',
          'The DNA is not a circle. The copies of the gene sit side by side, and because they are nearly identical this drawing runs them round one loop.',
        ],
      },
      about: [
        'Each orange bar is one copy of a 17.2 kb repeat, and the black marks below it are the parts of the GL7 gene that code for its protein. Every copy has all of them. Pale orange bands join matching copies in neighboring rows, and gray bands join the DNA on either side. Where the lower row has an extra copy, the band widens to cover it: the copies are too alike to say which one is new.',
        "The reference genome is the variety Nipponbare. The other rice lines were picked to show different numbers of copies and are sorted by that number. The counts come from each line's assembled genome. They show how many copies there are, not what three or four do to the grain.",
      ],
    },
  },
  {
    id: 'sd1',
    gene: 'sd1',
    names: ['SD1', 'GA20ox2', 'OsGA20ox2'],
    fullName: 'SEMI-DWARF 1, the Green Revolution gene',
    // The 383 bp sd1-d deletion folds into the reference, so the graph lights
    // no row of its own: not a graph page.
    chrom: 'chr1',
    start: 39_008_000,
    end: 39_020_000,
    unlisted: true,
  },
  {
    id: 'qsw5',
    gene: 'qSW5 / GW5',
    names: ['qSW5', 'GW5', 'GSE5'],
    fullName: 'grain width QTL on chromosome 5',
    // The 950 bp deletion's row holds 11 haplotypes whose walks make other
    // changes than it names, and three outside the no-deletion row make
    // exactly its changes: not a graph page.
    chrom: 'chr5',
    start: 5_374_000,
    end: 5_390_000,
    unlisted: true,
  },
  {
    id: 'dep1',
    gene: 'DEP1',
    names: ['DEP1', 'qPE9-1', 'DN1'],
    fullName: 'DENSE AND ERECT PANICLE 1',
    // Ends before CW15's 91 kb insertion at 20,797,899. dep1's 625 bp folds
    // into the reference, so the graph lights no row of its own: not a graph
    // page.
    chrom: 'chr9',
    start: 20_786_000,
    end: 20_797_800,
    unlisted: true,
  },
  {
    id: 'pstol1',
    gene: 'PSTOL1 / Pup1',
    names: ['PSTOL1', 'Pup1'],
    fullName: 'Gene for growing in poor soil, which the reference genome lacks',
    // The walks give five rows of about 24 kb replaced, tangled in the graph,
    // which do not say who has the gene
    chrom: 'chr12',
    start: 15_863_000,
    end: 15_892_500,
    lanes: {
      trackId: 'rice_pstol1_rows',
      rows: PSTOL1_ROWS,
      title: 'Who has PSTOL1, in four genomes',
      rowHeight: 100,
      inlineFrom: 800,
      figure: {
        src: 'https://jbrowse.org/pangenome/rice-agis1/pstol1-routes.svg',
        width: 560,
        height: 322,
        alt: 'Two routes through one stretch of DNA. PI653432 goes round a long loop of extra DNA that holds the gene PSTOL1. The reference genome takes a shorter route without it.',
        key: [
          { color: '#1f9e3a', name: 'PI653432', text: 'has PSTOL1' },
          {
            color: '#555555',
            name: 'Reference',
            text: 'takes a shorter route: no PSTOL1',
          },
        ],
        genes: [{ color: '#1f5fa8', mark: 'outline', name: 'PSTOL1 gene' }],
        notes: [
          'Each line follows chromosome 12 of one rice genome. They run together where the DNA is the same. The loop is the stretch marked by the orange bars below. PI653432 is the name of a rice line.',
        ],
      },
      about: [
        'Each row is one rice genome. The orange bar is a stretch of about 110 kb that holds PSTOL1, and the small mark below it is the gene. Pale orange bands join that stretch where it matches in neighboring rows, and gray bands join matching DNA on either side. White means no match of 1.5 kb or more. The reference is the variety Nipponbare.',
        "PSTOL1 is in 17 of the 48 rice genomes in this pangenome, and 12 of those have it whole. The other five are broken: an early stop, a break or extra DNA changes the protein or cuts it short. SL120's copy, in red, has an early stop. An error in an assembled genome can look the same. The gene was found by searching each genome's own DNA for the protein.",
      ],
    },
  },
  {
    id: 'sub1a',
    gene: 'SUB1A',
    names: ['Sub1A', 'SUB1'],
    fullName: 'Flood survival gene, which the reference genome lacks',
    // The gene lies past SUB1B, not between it and SUB1C, so the minigraph
    // build's search between them found nothing.
    chrom: 'chr9',
    start: 10_701_000,
    end: 10_774_000,
    lanes: {
      trackId: 'rice_sub1a_rows',
      rows: SUB1A_ROWS,
      title: 'Who has SUB1A, in four genomes',
      rowHeight: 100,
      inlineFrom: 800,
      figure: {
        src: 'https://jbrowse.org/pangenome/rice-agis1/sub1a-routes.svg',
        width: 560,
        height: 290,
        alt: 'Two routes through one stretch of DNA. Kasalath goes round a long arc of extra DNA that holds the gene SUB1A. The reference genome takes a shorter route without it. Both share the genes SUB1C and SUB1B.',
        key: [
          {
            color: '#1f9e3a',
            name: 'Kasalath',
            text: 'has SUB1A, in the form that helps',
          },
          {
            color: '#555555',
            name: 'Reference',
            text: 'takes a shorter route: no SUB1A',
          },
        ],
        genes: [
          { color: '#1f5fa8', mark: 'outline', name: 'SUB1A gene' },
          { color: '#888888', mark: 'outline', name: 'Genes beside it' },
        ],
        notes: [
          'Each line follows chromosome 9 of one rice genome. They run together where the DNA is the same. Thick lines are DNA, and thin lines only join it up: the reference has about 28 kb where Kasalath has 95.',
        ],
      },
      about: [
        'Each row is one rice genome. The orange bar is a stretch of 90 to 95 kb that holds SUB1A, and the blue mark below it is the gene. The gray marks are its relatives SUB1C and SUB1B, which every genome here has. Pale orange bands join the stretch where it matches in neighboring rows, and gray bands join matching DNA on either side. White is where no long match was found.',
        'SUB1A is in 12 of the 48 rice genomes in this pangenome, whole in all of them. Four, Kasalath among them, have the form that helps in a flood. Eight, IR64 among them, have the form that does not. Having the gene does not prove that a plant would survive.',
      ],
    },
  },
]

// Carriers read off the walk file on 2026-12-14.
export const RICE_KNOWN_ALLELES: KnownAllele[] = [
  {
    id: 'sd1-d',
    name: 'sd1-d deletion',
    chrom: 'chr1',
    start: 39_013_075,
    end: 39_013_458,
    about:
      "SD1 encodes an oxidase of gibberellin biosynthesis, and the semi-dwarf sd1 alleles of the Green Revolution disable it. Dee-geo-woo-gen's is a 383 bp deletion from the middle of exon 1 to upstream of exon 2, which shifts the frame; IR64 carries it. AGIS-1.0 has the intact, tall allele.",
    inPanel: 'IR64, ZH8015, FNA, NJ11, J4155S, CX20, SL084, SL102 and SL177',
    drawn: [{ gain: false, bp: 383, label: 'sd1-d' }],
    citations: [
      {
        label: 'Monna et al. 2002, DNA Res',
        url: 'https://doi.org/10.1093/dnares/9.1.11',
      },
      {
        label: 'Sasaki et al. 2002, Nature',
        url: 'https://doi.org/10.1038/416701a',
      },
      {
        label: 'Bhuvaneswari et al. 2020, Plants',
        url: 'https://doi.org/10.3390/plants9091198',
      },
    ],
  },
  {
    id: 'qsw5-alleles',
    name: 'qSW5 deletions',
    chrom: 'chr5',
    start: 5_379_833,
    end: 5_380_337,
    about:
      "A deletion upstream of the grain-width gene qSW5/GW5 lowers its expression and widens the grain. It has three alleles: Kasalath's, with no deletion, an indica allele with a 950 bp deletion, and Nipponbare's 1,212 bp deletion. AGIS-1.0 is a Nipponbare, so the map draws the other two as gains.",
    inPanel:
      'no deletion: Kasalath, IR64, 9311 and 21 more; 950 bp deletion: 11, among them the weedy CX20, YZ-2 and PI653432',
    drawn: [
      { gain: true, bp: 1212, label: 'qSW5, no deletion' },
      { gain: true, bp: 262, label: 'qSW5, 950 bp deletion' },
    ],
    citations: [
      {
        label: 'Shomura et al. 2008, Nat Genet',
        url: 'https://doi.org/10.1038/ng.169',
      },
      {
        label: 'Lee et al. 2015, Rice',
        url: 'https://doi.org/10.1186/s12284-015-0066-1',
      },
      {
        label: 'Duan et al. 2017, Mol Plant',
        url: 'https://doi.org/10.1016/j.molp.2017.03.009',
      },
    ],
  },
  {
    id: 'dep1',
    name: 'dep1 truncation',
    chrom: 'chr9',
    start: 20_795_121,
    end: 20_795_758,
    about:
      'The erect-panicle dep1 allele, common to many Chinese high-yielding varieties, truncates its protein: a 637 bp stretch of the fifth exon is replaced by 12 bp. The Italian cultivar Balilla carries it, and so does every erect- or semi-erect-panicle japonica among the Chinese varieties resequenced. AGIS-1.0 has the non-erect allele.',
    inPanel: 'Balilla, Changxianggeng1813 and Wuyunjing8',
    drawn: [{ gain: false, bp: 625, label: 'dep1' }],
    citations: [
      {
        label: 'Huang et al. 2009, Nat Genet',
        url: 'https://doi.org/10.1038/ng.352',
      },
      {
        label: 'Ueda et al. 2025, Rice',
        url: 'https://doi.org/10.1186/s12284-025-00756-w',
      },
    ],
  },
  {
    id: 'gl7-copies',
    name: 'GL7 copy number',
    chrom: 'chr7',
    start: 24_895_210,
    end: 24_895_211,
    about:
      'GL7 lengthens rice grains. Having the stretch of DNA that holds GL7 twice, side by side, makes GL7 more active and quiets a nearby gene that works against it, so the grains grow longer and look better. The reference genome has one copy.',
    inPanel: 'FNA carries two copies, SL177 three and SL039 four',
    drawn: [{ gain: true, bp: 17_100, label: 'GL7 duplication' }],
    citations: [
      {
        label: 'Wang et al. 2015, Nat Genet',
        url: 'https://doi.org/10.1038/ng.3346',
      },
    ],
  },
  {
    id: 'pstol1',
    name: 'PSTOL1, present or absent',
    chrom: 'chr12',
    start: 15_866_609,
    end: 15_866_648,
    about:
      'PSTOL1, in the region called Pup1, helps rice take up phosphorus and grow in soil that is poor in it. The traditional variety Kasalath has the gene. The reference genome and many modern varieties that do badly in such soil lack it.',
    inPanel:
      'whole in J4155S, Moroberekan, PI653432, Pulut-Hitam-2, SL001, SL019, SL039, SL084, SL177, SL190, SL203 and ZH8015; broken in Kasalath, SL010, SL022, SL120 and SL121',
    drawn: [
      {
        gain: true,
        bp: 89_000,
        left: 31,
        label: 'Pup1 (Kasalath)',
      },
    ],
    citations: [
      {
        label: 'Gamuyao et al. 2012, Nature',
        url: 'https://doi.org/10.1038/nature11346',
      },
      {
        label: 'Vigueira et al. 2016, BMC Plant Biol',
        url: 'https://doi.org/10.1186/s12870-016-0783-7',
      },
    ],
  },
  {
    id: 'sub1a',
    name: 'SUB1A, present or absent',
    chrom: 'chr9',
    start: 10_737_098,
    end: 10_765_044,
    about:
      'SUB1A can help rice live through a flood. Most rice dies within a week under water, but a few varieties with one form of this gene last up to two weeks. Other rice has a second form, which does not help, or no SUB1A at all, like the reference genome.',
    inPanel:
      'the flood-tolerant form in CW09, Kasalath, SL022 and SL190; the other form in 9311, Cempo-Abang, Cempo-Ireng, IR64, PI653432, SL010, SL133 and YZ-2',
    drawn: [{ gain: true, bp: 90_400, left: 27_900, label: 'SUB1A present' }],
    citations: [
      {
        label: 'Xu et al. 2006, Nature',
        url: 'https://doi.org/10.1038/nature04920',
      },
    ],
  },
]
