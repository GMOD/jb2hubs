---
name: ancient-dog-dna-demo
description:
  Ancient dog genomes (Botigué et al. 2026) as a new section of the dog10k_svs
  tutorial, on canFam4: a 16th-century dachshund-like dog's reads on the
  deposited FGF4 short-leg retrogene, and ancient-DNA reads beside Dog10K's.
---

# Ancient dog DNA as a JBrowse demo

Colin, 2026-12-11: the ancient dog genomes need not go in the dog graph, but
"could make a cool tutorial/demonstration of population genetics and/or ancient
dna". They cannot be graph members: they are short reads at a median 2x, not
assemblies.

## The study

Botigué, …, Veeramah and Kidd, "Lineages leading to European dog breeds diverged
by the high Middle Ages", Nature 2026,
https://doi.org/10.1038/s41586-026-11383-w.

- **Samples:** 51 new genomes from Spain (18), Germany (18) and Hungary (15),
  5,800 to 127 years BP, 0.62x to 17.5x, median 2.0x (Supplementary Table 1).
- **Data:** fastq only, in SRA under PRJNA1316715 (BioSamples
  SAMN51117010–SAMN51117060, 166 runs), Illumina NovaSeq 100 bp single end. No
  BAMs, callsets or the untreated MiSeq screening runs are deposited.
- **Damage:** most whole-genome libraries were USER-treated, which removes most
  of it; Supplementary Table 1.2, not in the PDF, says which.
- **Reference:** canFam4 (UU_Cfam_GSD_1.0) plus three ROS_Cfam_1.0 Y contigs, as
  Dog10K used. Reads were trimmed with AdapterRemoval (35 bp minimum), aligned
  with `bwa aln -l 1024 -n 0.01 -o 2` and `samse`, and kept at MAPQ 30 or more.
- **Medium-to-high coverage (7.5x or more):** NGD, Horst1, Soe5, CaVer1_1,
  CaXe1_1, SoNa2, SOTN01, FraHe1, Emp1, Essel1, CTC and HXH.

## Stories the paper gives a locus for

- **FGF4 retrogene, short legs:** Gra1 (1522–1657 cal CE, Gravenhorst monastery,
  Germany) shares as much drift with Dog10K's 17 dachshunds as they share with
  each other. Its reads span the exon-exon junctions of the CFA18 FGF4L1
  retrogene, inserted at canFam4 chr18:20,723,885 (Supplementary Note 12).
  TisLa4 (10th–12th century, Hungary) has reads across the chr18-to-exon-1
  junction only (Supplementary Fig. 35). The paper aligned them to a locus it
  built from DACH000001's discordant reads.
- **Body size:** Soe1 (about 1600 CE, Soest, a 65 cm watchdog) carries the
  derived ACSL4, IGSF1 and LCOR alleles, and Horst1 (1534 CE, a deerhound-like
  sighthound) the ancestral alleles at every gene except STC2 (Supplementary
  Note 12, Tables 4 and 5).
- **Breed precursors:** CanOli1 (1823 CE) is closest to the Ibizan hound, SoNa1
  and SoNa2 (12th–13th century, Spain) to the pointers and spaniels and to the
  galgo.

## What the tutorial could show

It extends jbrowse-components' `website/docs/tutorials/dog10k_svs.md`, whose
FGF4 section reads the retrogene as two intron deletions at the parent gene
(chr18:48.87 Mb) in Dog10K's calls, and loads the deposited retrocopies MF040222
(CFA18) and MF040221 (CFA12) as one-contig assemblies.

- **Gra1 on the retrocopy:** align Gra1 whole to canFam4 plus MF040222 as an
  extra contig. Exon reads then split between parent and copy at MAPQ 0 and fall
  to the MAPQ 30 filter; only the junction reads land on MF040222. TisLa4 beside
  it.
- **Ancient-DNA reads:** short fragments and thin coverage at the parent _FGF4_,
  beside the Dog10K records; damage only if Gra1's library was not USER-treated.
- **Through the pangenome:** in the Minigraph-Cactus walks Cairn_CA611 and
  MixedBreed_N25-0066 carry the CFA18 insertion (2,664 bp at chr18:20,723,876)
  and Beagle_D2023-6-2 the CFA12 one (3,206 bp at chr12:33,934,714); both hold
  FGF4's exon junctions. The dog page's `fgf4-cfa18` and `fgf4-cfa12` examples
  show them.
- **Ancient beside modern:** pseudo-haploid calls we make for the ancient dogs,
  beside Dog10K's modern dogs at a body-size site, rows ordered by age.

## Costs and open questions

- Gra1 is 2 runs, about 18 Gb raw; aligning it with `bwa aln` takes hours on
  ada.
- Check whether MF040222 holds enough chr18 flank for a chr18-to-exon-1 junction
  read to land.
- The data goes under jbrowse-components' `demos/` with a README crediting the
  study, and the build script beside `build_dog10k_fgf4_synteny.sh`.
- Check what PRJNA1316715's release terms allow before hosting BAM slices.
