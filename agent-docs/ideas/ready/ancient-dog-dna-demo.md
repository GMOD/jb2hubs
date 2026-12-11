---
name: ancient-dog-dna-demo
description:
  A JBrowse tutorial on ancient dog genomes (Botigué et al. 2026), all on
  canFam4: post-mortem damage in the reads, a 16th-century dog's FGF4
  short-leg retrogene, and ancient dogs beside modern ones. Its reads join no
  pangenome graph.
---

# Ancient dog DNA as a JBrowse demo

Colin, 2026-12-11: the ancient dog genomes need not go in the dog graph, but
"could make a cool tutorial/demonstration of population genetics and/or ancient
dna". They cannot be graph members: they are short, damaged reads at a median
2x, not assemblies.

## The study

Botigué, …, Veeramah and Kidd, "Lineages leading to European dog breeds diverged
by the high Middle Ages", Nature 2026,
https://doi.org/10.1038/s41586-026-11383-w.

- **Samples:** 51 new genomes from Spain (18), Germany (18) and Hungary (15),
  5,800 to 127 years BP, 0.62x to 17.5x, median 2.0x (Supplementary Table 1).
  Analysed beside 30 published ancient genomes and Dog10K's modern dogs.
- **Data:** fastq only, in SRA under PRJNA1316715 (BioSamples
  SAMN51117010–SAMN51117060, 166 runs), Illumina NovaSeq 100 bp single end. No
  BAMs or callsets are deposited.
- **Reference:** canFam4 (UU_Cfam_GSD_1.0) plus three ROS_Cfam_1.0 Y contigs, as
  Dog10K used. Reads were trimmed with AdapterRemoval (35 bp minimum), aligned
  with `bwa aln -l 1024 -n 0.01 -o 2` and `samse`, and kept at MAPQ 30 or more.
- **Medium-to-high coverage (7.5x or more):** NGD, Horst1, Soe5, CaVer1_1,
  CaXe1_1, SoNa2, SOTN01, FraHe1, Emp1, Essel1, CTC and HXH. Only these carry
  the paper's body-size calls.

## Stories the paper gives a locus for

- **FGF4 retrogene, short legs:** Gra1 (1522–1657 cal CE, Gravenhorst monastery,
  Germany) shares as much drift with Dog10K's 17 dachshunds as they share with
  each other. Its reads span the exon-exon junctions of the CFA18 FGF4L1
  retrogene inserted at canFam4 chr18:20,723,885 (Parker et al. 2009). TisLa4
  (10th–12th century, Hungary) has reads across the chr18-to-exon-1 junction
  only (Supplementary Fig. 35, drawn in IGV). The paper aligned them to a locus
  it built from DACH000001's discordant reads.
- **Body size:** Soe1 (about 1600 CE, Soest, a 65 cm watchdog) carries the
  derived ACSL4, IGSF1 and LCOR alleles, and Horst1 (1534 CE, a deerhound-like
  sighthound) the ancestral alleles at every gene except STC2 (Supplementary
  Note 12, Tables 4 and 5).
- **Breed precursors:** CanOli1 (1823 CE) is closest to the Ibizan hound, SoNa1
  and SoNa2 (12th–13th century, Spain) to the pointers and spaniels and to the
  galgo.

## What the tutorial could show

- **Damage in the reads:** Gra1 at the FGF4 site, with fragments of about 50 bp,
  C→T mismatches at the read ends and thin coverage, read in the alignments
  track.
- **The retrogene through the pangenome:** align Gra1's reads to a dog haplotype
  in the dog graph that carries the CFA18 insertion, in place of the paper's
  hand-built locus, so the junction reads land on a real assembly. Which panel
  haplotype carries it is still open: the minigraph sidecar could not tell, and
  the Minigraph-Cactus walks
  (`agent-docs/todo/walks-and-genes-for-every-pangenome.md`) should.
- **Ancient beside modern:** a VCF of the ancient dogs' calls beside Dog10K's
  modern dogs at a body-size site, rows ordered by age.

## Costs and open questions

- Gra1 is 2 runs and about 18 Gb raw; aligning it whole with `bwa aln` takes
  hours on ada. The whole genome must be aligned before a locus is sliced out,
  or the MAPQ filter is meaningless.
- The tutorial belongs in jbrowse-components' docs, and its data under `demos/`,
  with a README crediting the study.
- Check what PRJNA1316715's release terms allow before hosting derived BAM
  slices.
