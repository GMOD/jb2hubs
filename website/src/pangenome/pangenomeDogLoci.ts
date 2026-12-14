// Curated examples on /pangenomes/dog, on canFam4, 0-based half-open, read off
// the Minigraph-Cactus walk file on 2026-12-13; no walk's change crosses a
// window's edge, so none widens.
//
// - AMY2B: each haplotype's copies were counted as exact matches of three
//   32-mers from its coding exons on the assembly's own chromosome 6: 1 in
//   canFam4, Wolf_GW, the dingoes, the husky, both Bernese and the boxer, and
//   2 to 6 in the other dogs. Each extra copy adds about 14.85 kb to the walk.
//   MexicanWolf's haplotypes hold none exactly and walk canFam4's structure;
//   GreatDane_Zoey's holds none and replaces the gene's 22 kb, as an assembly
//   gap or error might. MixedBreed_N25-0066's 70 kb holds 5 or 6 of the
//   32-mers, so the rows keep their sizes and no copy-count name.
// - Both FGF4 retrogene insertions hold spliced FGF4: their callset ALTs
//   carry FGF4's exon 1–2 and 2–3 junctions, which the parent gene at
//   chr18:48.87 Mb splits with introns.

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
    fullName: 'Pancreatic amylase, copied in dogs fed on starch',
    chrom: 'chr6',
    start: 47_370_000,
    end: 47_402_000,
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
      'AMY2B makes the pancreatic amylase that digests starch. Most dogs carry extra copies of it in tandem, which wolves lack, while dingoes and Arctic dogs carry few or none, a trace of dogs living beside early farmers. Here each extra copy lengthens a haplotype by about 15 kb; canFam4 has one copy.',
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
]
