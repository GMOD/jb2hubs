// The human alleles under 50 bp that a page names on its strip, where a gene is
// typed for one of them. Places and bases are dbSNP's on GRCh38, and what each
// does is from the abstract it cites (both read 2026-12-28).
//
// Each was held to three things (2026-12-28). Every haplotype whose path differs
// there has the allele in its own assembly, and no other has. For the 222 people
// that 1000 Genomes sequenced too, short reads give each as many copies of it
// (the 3202-sample high-coverage panel), but for one person at MTHFR C677T
// (`notIn`). And for the two repeats the fewest and most copies are those of the
// same bases, at HTT of EnsembleTR's short-read genotypes of the same people, and
// at FMR1, which has none on chrX, of those people's own HiFi reads.

import type { KnownAllele } from './pangenomeKnownAlleles.ts'

const doi = (label: string, id: string) => ({
  label,
  url: `https://doi.org/${id}`,
})
const pubmed = (label: string, id: number) => ({
  label,
  url: `https://pubmed.ncbi.nlm.nih.gov/${id}/`,
})

const MODIANO = doi('Modiano et al. 2001, Nature', '10.1038/35104556')

export const HUMAN_SMALL_ALLELES: KnownAllele[] = [
  {
    id: 'apoe-e4',
    name: 'APOE ε4 (rs429358)',
    chrom: 'chr19',
    start: 44_908_683,
    end: 44_908_684,
    about:
      "In 42 families with late-onset Alzheimer's disease, more copies of ε4 went with a higher risk and an earlier start: the mean age fell from 84 to 68. GRCh38 has ε3, neither ε4 nor ε2.",
    inPanel: '65 of the 462 haplotypes',
    drawn: [],
    small: { label: 'ε4', dbSnp: 'rs429358', ref: 'T', alt: 'C' },
    citations: [doi('Corder et al. 1993, Science', '10.1126/science.8346443')],
  },
  {
    id: 'apoe-e2',
    name: 'APOE ε2 (rs7412)',
    chrom: 'chr19',
    start: 44_908_821,
    end: 44_908_822,
    about:
      "ε2 protects against late-onset Alzheimer's disease: the risk was lowest in people with one ε2 and one ε3.",
    inPanel: '40 of the 462 haplotypes',
    drawn: [],
    small: { label: 'ε2', dbSnp: 'rs7412', ref: 'C', alt: 'T' },
    citations: [doi('Corder et al. 1994, Nat Genet', '10.1038/ng0694-180')],
  },
  {
    id: 'hbb-s',
    name: 'Sickle cell, HbS (rs334)',
    chrom: 'chr11',
    start: 5_227_001,
    end: 5_227_002,
    about:
      'One changed base turns a glutamic acid of β-globin into valine. Red cells full of this haemoglobin turn sickle-shaped and break, while one copy protects against severe malaria.',
    inPanel: '17 of the 462 haplotypes',
    drawn: [],
    small: { label: 'sickle cell', dbSnp: 'rs334', ref: 'T', alt: 'A' },
    citations: [
      doi('Kato et al. 2018, Nat Rev Dis Primers', '10.1038/nrdp.2018.10'),
      MODIANO,
    ],
  },
  {
    id: 'hbb-c',
    name: 'HbC (rs33930165)',
    chrom: 'chr11',
    start: 5_227_002,
    end: 5_227_003,
    about:
      "The base beside sickle cell's turns the same glutamic acid of β-globin into lysine. In Burkina Faso one copy lowered the risk of clinical malaria by 29%, and two by 93%.",
    inPanel: '3 of the 462 haplotypes',
    drawn: [],
    small: { label: 'HbC', dbSnp: 'rs33930165', ref: 'C', alt: 'T' },
    citations: [MODIANO],
  },
  {
    id: 'mthfr-c677t',
    name: 'MTHFR C677T (rs1801133)',
    chrom: 'chr1',
    start: 11_796_320,
    end: 11_796_321,
    about:
      'It makes the enzyme less active and less stable to heat. People with two copies have more homocysteine in their blood.',
    inPanel: '110 of the 462 haplotypes',
    drawn: [],
    small: {
      label: 'C677T',
      dbSnp: 'rs1801133',
      ref: 'G',
      alt: 'A',
      // 17 of its 24 HiFi reads have GRCh38's base, and by 34 short reads the
      // person has one copy, where both their haplotypes' assemblies have it
      notIn: ['HG01175#2'],
    },
    citations: [doi('Frosst et al. 1995, Nat Genet', '10.1038/ng0595-111')],
  },
  {
    id: 'mthfr-a1298c',
    name: 'MTHFR A1298C (rs1801131)',
    chrom: 'chr1',
    start: 11_794_418,
    end: 11_794_419,
    about:
      "It turns a glutamate into an alanine and lowers the enzyme's activity, more with two copies than with one.",
    inPanel: '105 of the 462 haplotypes',
    drawn: [],
    small: { label: 'A1298C', dbSnp: 'rs1801131', ref: 'T', alt: 'G' },
    citations: [
      doi('van der Put et al. 1998, Am J Hum Genet', '10.1086/301825'),
    ],
  },
  {
    id: 'cyp2c19-2',
    name: 'CYP2C19*2 (rs4244285)',
    chrom: 'chr10',
    start: 94_781_858,
    end: 94_781_859,
    about:
      'The main cause of poor metabolism of the drug mephenytoin: one changed base makes a wrong splice site, and the enzyme comes out short and does not work.',
    inPanel: '89 of the 462 haplotypes',
    drawn: [],
    small: { label: '*2', dbSnp: 'rs4244285', ref: 'G', alt: 'A' },
    citations: [pubmed('de Morais et al. 1994, J Biol Chem', 8195181)],
  },
  {
    id: 'cyp2c19-3',
    name: 'CYP2C19*3 (rs4986893)',
    chrom: 'chr10',
    start: 94_780_652,
    end: 94_780_653,
    about:
      'One changed base makes a stop codon, found in Japanese people who metabolise mephenytoin poorly.',
    inPanel: '8 of the 462 haplotypes',
    drawn: [],
    small: { label: '*3', dbSnp: 'rs4986893', ref: 'G', alt: 'A' },
    citations: [pubmed('De Morais et al. 1994, Mol Pharmacol', 7969038)],
  },
  {
    id: 'cyp2c19-17',
    name: 'CYP2C19*17 (rs12248560)',
    chrom: 'chr10',
    start: 94_761_899,
    end: 94_761_900,
    about:
      'A change in front of the gene that makes it more active. People with two copies break down omeprazole faster.',
    inPanel: '78 of the 462 haplotypes',
    drawn: [],
    small: { label: '*17', dbSnp: 'rs12248560', ref: 'C', alt: 'T' },
    citations: [
      doi('Sim et al. 2006, Clin Pharmacol Ther', '10.1016/j.clpt.2005.10.002'),
    ],
  },
  {
    id: 'ccr5-d32',
    name: 'CCR5 Δ32 (rs333)',
    chrom: 'chr3',
    start: 46_373_452,
    end: 46_373_484,
    about:
      'A 32-base deletion that leaves the receptor without function. White blood cells of a person with two copies were highly resistant to HIV-1.',
    inPanel: '15 of the 462 haplotypes',
    drawn: [],
    small: {
      label: 'Δ32',
      dbSnp: 'rs333',
      ref: 'ACAGTCAGTATCAATTCTGGAAGAATTTCCAG',
      alt: '',
    },
    citations: [doi('Samson et al. 1996, Nature', '10.1038/382722a0')],
  },
  {
    id: 'pcsk9-r46l',
    name: 'PCSK9 R46L (rs11591147)',
    chrom: 'chr1',
    start: 55_039_973,
    end: 55_039_974,
    about:
      'In two studies of people in Copenhagen, carriers had 11% to 16% less LDL cholesterol. Across three studies their risk of ischaemic heart disease was 30% lower.',
    inPanel: '5 of the 462 haplotypes',
    drawn: [],
    small: { label: 'R46L', dbSnp: 'rs11591147', ref: 'G', alt: 'T' },
    citations: [
      doi('Benn et al. 2010, J Am Coll Cardiol', '10.1016/j.jacc.2010.02.044'),
    ],
  },
  {
    id: 'tnf-308a',
    name: 'TNF −308A (rs1800629)',
    chrom: 'chr6',
    start: 31_575_253,
    end: 31_575_254,
    about:
      'A change in front of the gene. In a human B cell line it switched a test gene on much more strongly than the common base does.',
    inPanel: '42 of the 462 haplotypes',
    drawn: [],
    small: { label: '−308A', dbSnp: 'rs1800629', ref: 'G', alt: 'A' },
    citations: [doi('Wilson et al. 1997, PNAS', '10.1073/pnas.94.7.3195')],
  },
  {
    id: 'htt-cag',
    name: 'HTT CAG repeat',
    chrom: 'chr4',
    start: 3_074_876,
    end: 3_074_933,
    about:
      "Huntington's disease comes from a longer run of this repeat, 36 copies or more, though some people with 36 to 39 stay well into old age. GRCh38 has 19.",
    inPanel: '9 to 28 copies on the 462 haplotypes',
    drawn: [],
    small: { label: 'CAG repeat', unit: 'CAG', copies: 19 },
    citations: [
      doi(
        "Huntington's Disease Collaborative Research Group 1993, Cell",
        '10.1016/0092-8674(93)90585-e',
      ),
      pubmed('Rubinsztein et al. 1996, Am J Hum Genet', 8659522),
    ],
  },
  {
    id: 'fmr1-cgg',
    name: 'FMR1 CGG repeat',
    chrom: 'chrX',
    start: 147_912_050,
    end: 147_912_110,
    about:
      'Fragile X syndrome comes from a much longer run of this repeat. Unaffected people had 6 to 54 copies, and in fragile X families runs of 52 to over 200 could grow longer from mother to child. GRCh38 has 20.',
    inPanel: '16 to 59 copies on the 345 haplotypes with an X here',
    drawn: [],
    small: { label: 'CGG repeat', unit: 'CGG', copies: 20 },
    citations: [doi('Fu et al. 1991, Cell', '10.1016/0092-8674(91)90283-5')],
  },
]
