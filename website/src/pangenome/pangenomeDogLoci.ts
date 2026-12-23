// Curated examples on /pangenomes/dog, on canFam4, 0-based half-open, read off
// the Minigraph-Cactus walk file on 2026-12-13; no walk's change crosses a
// window's edge, so none widens.
//
// - AMY2B: each haplotype's copies were counted as exact matches of three
//   32-mers from its coding exons on the assembly's own chromosome 6: 1 in
//   canFam4, Wolf_GW, the dingoes, the husky, both Bernese and the boxer, and
//   2 to 6 in the other dogs. Each extra copy adds about 14.85 kb to the walk.
//   MexicanWolf's haplotypes have one each, on that assembly's chromosome 8,
//   which it numbers differently, and walk canFam4's structure;
//   GreatDane_Zoey's holds none and replaces the gene's 22 kb, as an assembly
//   gap or error might. MixedBreed_N25-0066's 70 kb holds 5 or 6 of the
//   32-mers, so the rows keep their sizes and no copy-count name.
// - Both FGF4 retrogene insertions hold spliced FGF4: their callset ALTs
//   carry FGF4's exon 1–2 and 2–3 junctions, which the parent gene at
//   chr18:48.87 Mb splits with introns.
//
// SMAD2, KITLG, ASIP and EEF2 were measured on 2026-12-21, off the page's
// callset and its own rows:
//
// - SMAD2: the 9,955 bp deletion lifts to canFam3 chr7:43,794,129, where
//   Rimbault et al. place theirs, and Dog10K's Manta calls hold it at the same
//   two bases in 616 of 1,879 animals, none of them one of the 55 wolves.
// - KITLG: canFam3 has two copies of the element (Karyadi et al.), and canFam4
//   5,694 bp more there, so three. Rows of 1, 2, 3 and 4 copies hold 17, 2, 4
//   and 2 haplotypes.
// - ASIP: Bannasch et al.'s Supplementary Table 1 puts the hair cycle exon at
//   canFam3 chr24:23,378,686-23,378,834, inside HCP4's deletion, which canFam4
//   and the beagle carry. Its variants make HCP1 1,794 bp over canFam4's 461 bp
//   at 23,891,472, the length (1,792-1,795) of Cairn_CA611, both dingoes,
//   GreatDane_Zoey, Whippet_Lino, Melody and Wolf_GW. The same nine have the
//   ventral promoter's VP1. The rest are not assigned a haplotype here:
//   Boxer_Tasha_canFam6 is neither of the lengths its breed's typing gives.
// - EEF2: the insertion holds EEF2's mRNA over all 14 exon junctions; its parent
//   is at chr20:55.97 Mb. No paper found reports it, so it is an example with no
//   known allele.
//
// Measured and declined: SNX31's 47 kb deletion in both Bernese
// (chr13:2,567,802; Dog10K calls none), 59 kb with the PATE genes in the four
// wolf haplotypes alone (chr5:8,670,913; two wolves, and eight rows), CYP1A2's 20
// kb repeats (chr30:38.27 Mb; eight rows), and SAA1, KLK1, MGAM and SLC5A1, whose
// changes no paper found ties to a trait.

import { AMY2B_ROWS } from './pangenomeAmy2bRows.ts'

import type { KnownAllele } from './pangenomeKnownAlleles.ts'
import type { PangenomeLocus } from './pangenomeLoci.ts'

export const DOG_PANGENOME_LOCI: PangenomeLocus[] = [
  {
    // A bare visit opens the first example, so it is the clearest map.
    id: 'fgf4-cfa18',
    gene: 'FGF4 retrogene (chr18)',
    fullName: 'FGF4 retrocopy behind short legs',
    chrom: 'chr18',
    start: 20_722_000,
    end: 20_725_500,
  },
  {
    id: 'fgf4-cfa12',
    gene: 'FGF4 retrogene (chr12)',
    fullName: 'FGF4 retrocopy behind short legs and disc disease',
    chrom: 'chr12',
    start: 33_932_000,
    end: 33_938_000,
  },
  {
    id: 'amy2b',
    gene: 'AMY2B',
    names: ['AMY2B'],
    fullName: 'Starch-digesting enzyme, with extra copies in most dogs',
    chrom: 'chr6',
    start: 47_370_000,
    end: 47_402_000,
    // Part of AMY2B is drawn lost in the first three, which have it beside more
    // copies. Zoey's assembly has a 19 kb gap here, drawn as sequence.
    misread: [
      'Alfie#2',
      'Cairn_CA611#1',
      'Labrador_ROS1#1',
      'GreatDane_Zoey#1',
    ],
    // Its walks give rows such as "~800 bp replaced by 71 kb", which do not say
    // how many copies a dog has
    lanes: {
      trackId: 'dog_amy2b_copies',
      rows: AMY2B_ROWS,
      title: 'AMY2B copies side by side, in six animals',
      rowHeight: 100,
      inlineFrom: 800,
      figure: {
        src: 'https://jbrowse.org/pangenome/dog-canfam4/amy2b-loop.svg',
        width: 440,
        height: 520,
        alt: 'One loop drawn as a graph, with a line for each of three animals. Once round is one copy of AMY2B, 14.9 kb. The Mexican wolf goes round once, the Basenji twice and the Labrador named Alfie six times.',
        key: [
          {
            color: '#555555',
            name: 'Mexican wolf',
            text: 'goes round once: 1 copy',
          },
          {
            color: '#1f9e3a',
            name: 'Basenji',
            text: 'goes round twice: 2 copies',
          },
          {
            color: '#b83fd0',
            name: 'Labrador named Alfie',
            text: 'goes round six times: 6 copies',
          },
        ],
        notes: [
          'Each color follows one chromosome of one animal through this stretch.',
          'The DNA is not a circle. The copies of the gene sit side by side, and because they are nearly identical this drawing runs them round one loop.',
        ],
      },
      about: [
        'Each orange bar is one copy of a 14.9 kb repeat, and the black marks below it are the parts of the AMY2B gene that code for its protein. Pale orange bands join the copies to matching ones in the animal above, and gray bands join the DNA on either side.',
        "The animals were picked to show different numbers of copies and are sorted by that number, not by how they are related. The reference dog, canFam4, is a German Shepherd. Each count is for one chromosome, not the whole animal, which has two of each, and they can differ. The counts come from each animal's assembled genome, which can hold fewer copies than the animal has. The Labrador's fourth copy is drawn in red: its code is broken in three places, which can be real or an error in the assembled genome.",
      ],
    },
  },
  {
    id: 'smad2',
    gene: 'SMAD2 deletion',
    fullName: 'Deletion past SMAD2, found in small breeds',
    chrom: 'chr7',
    start: 43_775_000,
    end: 43_802_000,
  },
  {
    // Over 25 kb, so its rows count changes from 1 kb and are the copies alone.
    id: 'kitlg',
    gene: 'KITLG copies',
    fullName: 'Repeat upstream of KITLG, tied to coat color',
    chrom: 'chr15',
    start: 30_114_000,
    end: 30_139_500,
  },
  {
    id: 'asip',
    gene: 'ASIP hair cycle exon',
    fullName: 'Agouti signalling protein, black saddles and yellow coats',
    chrom: 'chr24',
    start: 23_891_200,
    end: 23_892_600,
  },
  {
    id: 'eef2',
    gene: 'EEF2 retrocopy (chr14)',
    fullName: 'EEF2 retrocopy in the dingoes and the New Guinea singing dog',
    chrom: 'chr14',
    start: 52_647_900,
    end: 52_651_000,
    // Off the example list: no paper reports it, so the page cannot say why it
    // matters.
    unlisted: true,
  },
  {
    id: 'rspo2',
    gene: 'RSPO2',
    names: ['RSPO2'],
    fullName: 'R-spondin 2, the furnishings gene',
    // The furnishings insertion, 156–165 bp beside a 24 bp deletion in the
    // walks, folds into the reference, so the graph lights no row of its
    // own: not a graph page.
    chrom: 'chr13',
    start: 8_821_000,
    end: 8_825_500,
    unlisted: true,
  },
]

const BROWN_2017 = {
  label: 'Brown et al. 2017, PNAS',
  url: 'https://doi.org/10.1073/pnas.1709082114',
}

// Carriers read off the walk file on 2026-12-13.
export const DOG_KNOWN_ALLELES: KnownAllele[] = [
  {
    id: 'amy2b-copies',
    name: 'AMY2B copy number',
    chrom: 'chr6',
    start: 47_380_000,
    end: 47_394_000,
    about:
      'AMY2B makes amylase, the enzyme that digests starch. Most dogs carry extra copies of it side by side, which most wolves lack. That fits dogs adapting to a starchy diet beside early farmers: dingoes and Arctic dogs, from places farming reached late or never, carry few or no extra copies. Each copy is about 15 kb of DNA, and the reference dog has one.',
    inPanel:
      'Alfie, Basenji_China, Beagle_D2023-6-2, Cairn_CA611, Labrador_ROS1, Labrador_UMich, Melody, MixedBreed_N25-0066, ShibaInu_2026, Sonar and Whippet_Lino carry extra copies; the wolves, dingoes, Husky_Sorin, both Bernese and Boxer_Tasha_canFam6 do not',
    drawn: [],
    citations: [
      {
        label: 'Axelsson et al. 2013, Nature',
        url: 'https://doi.org/10.1038/nature11837',
      },
      {
        label: 'Arendt et al. 2016, Heredity',
        url: 'https://doi.org/10.1038/hdy.2016.48',
      },
    ],
  },
  {
    id: 'fgf4-cfa18-retrogene',
    name: 'FGF4 retrogene on chromosome 18',
    chrom: 'chr18',
    start: 20_723_860,
    end: 20_723_890,
    about:
      "A 2.7 kb copy of FGF4's spliced mRNA, inserted on chromosome 18, gives the short legs of breeds such as the dachshund, corgi and basset hound. Cairn terriers carry it but not the chromosome 12 copy. canFam4, a German Shepherd, lacks it.",
    inPanel: 'Cairn_CA611 and MixedBreed_N25-0066',
    drawn: [{ gain: true, bp: 2665, label: 'FGF4 retrogene' }],
    citations: [
      {
        label: 'Parker et al. 2009, Science',
        url: 'https://doi.org/10.1126/science.1173275',
      },
      BROWN_2017,
    ],
  },
  {
    id: 'fgf4-cfa12-retrogene',
    name: 'FGF4 retrogene on chromosome 12',
    chrom: 'chr12',
    start: 33_934_700,
    end: 33_934_725,
    about:
      "A second, 3.2 kb copy of FGF4's spliced mRNA, on chromosome 12, shortens the legs and raises the risk of intervertebral disc disease in breeds such as the beagle, dachshund and French bulldog. canFam4 lacks it.",
    inPanel: 'Beagle_D2023-6-2',
    drawn: [{ gain: true, bp: 3209, label: 'FGF4 retrogene' }],
    citations: [BROWN_2017],
  },
  {
    id: 'rspo2-furnishings',
    name: 'RSPO2 furnishings insertion',
    chrom: 'chr13',
    start: 8_823_200,
    end: 8_823_225,
    about:
      "Furnishings, the moustache and eyebrows of wire-haired breeds, come from a 167 bp insertion in RSPO2's 3' UTR that raises its expression. canFam4, a German Shepherd, lacks it.",
    inPanel: 'Cairn_CA611 and MixedBreed_N25-0066',
    drawn: [{ gain: true, bp: 141, label: 'furnishings' }],
    citations: [
      {
        label: 'Cadieu et al. 2009, Science',
        url: 'https://doi.org/10.1126/science.1177808',
      },
    ],
  },
  {
    id: 'smad2-deletion',
    name: 'SMAD2 small-size deletion',
    chrom: 'chr7',
    start: 43_778_944,
    end: 43_795_837,
    about:
      'A 9.9 kb deletion 24 kb past SMAD2 goes with smaller body size across dog breeds, and is inherited together with a 5.7 kb deletion beside it. canFam4, a German Shepherd, has neither. The two lie 1.3 kb apart, so a haplotype with both is drawn as one change of 17 kb.',
    inPanel: 'MixedBreed_N25-0066 and Whippet_Lino',
    // Both deletions join into one 17 kb replaced by 1.2 kb, which is not a
    // deletion of either size
    drawn: [],
    citations: [
      {
        label: 'Rimbault et al. 2013, Genome Res',
        url: 'https://doi.org/10.1101/gr.157339.113',
      },
    ],
  },
  {
    id: 'kitlg-copies',
    name: 'KITLG upstream copy number',
    chrom: 'chr15',
    start: 30_120_876,
    end: 30_137_960,
    about:
      'A 5.7 kb element about 150 kb upstream of KITLG repeats in tandem. More copies go with more intense black or brown pigment. Every black Standard Poodle tested that had squamous cell carcinoma of the digit carried four copies or more on at least one chromosome. The reference dog, canFam4, has three copies, and so does every dog drawn here with no change.',
    inPanel:
      'one copy in 17 haplotypes, every wolf and dingo among them; two in Beagle_D2023-6-2 and Bernese_OD; three in Alfie#2, Bernese_BD, Boxer_Tasha_canFam6 and Labrador_ROS1; four in Cairn_CA611 and Sonar#1',
    drawn: [
      { gain: false, bp: 11_390, label: '1 copy' },
      { gain: false, bp: 5694, label: '2 copies' },
      { gain: true, bp: 5703, label: '4 copies' },
    ],
    citations: [
      {
        label: 'Weich et al. 2020, Genes',
        url: 'https://doi.org/10.3390/genes11010075',
      },
      {
        label: 'Karyadi et al. 2013, PLoS Genet',
        url: 'https://doi.org/10.1371/journal.pgen.1003409',
      },
    ],
  },
  {
    id: 'asip-hair-cycle-exon',
    name: 'ASIP hair cycle exon deletion',
    chrom: 'chr24',
    start: 23_891_464,
    end: 23_891_911,
    about:
      "ASIP sets where a dog's coat is yellow and where it is black. Dogs with a black saddle lack the first exon the gene uses during hair growth, and so does canFam4, a German Shepherd, so a haplotype with the exon is drawn as an insertion. Yellow dogs and white Arctic wolves share a form with the exon that probably came from an extinct canid.",
    inPanel:
      'Beagle_D2023-6-2 lacks the exon, as canFam4 does; Cairn_CA611, Dingo_Cooinda, Dingo_Sandy, GreatDane_Zoey, Melody, Whippet_Lino and Wolf_GW carry the form yellow dogs and Arctic wolves share',
    drawn: [{ gain: true, bp: 1534, label: 'hair cycle exon' }],
    citations: [
      {
        label: 'Bannasch et al. 2021, Nat Ecol Evol',
        url: 'https://doi.org/10.1038/s41559-021-01524-x',
      },
    ],
  },
]
