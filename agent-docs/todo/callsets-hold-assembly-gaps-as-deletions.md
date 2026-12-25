---
name: callsets-hold-assembly-gaps-as-deletions
description:
  The five Minigraph-Cactus variant tables the pangenome pages' matrices read give a haplotype the deletion of the reference across a gap in its assembly; dog's has 158 of 10 kb and over, human's 27, fly's 24.
---

# A gap in an assembly reads as a deletion in the matrices

A run of N is a gap in an assembly, often 100 N whatever its real length. Minigraph-Cactus
keeps it as sequence, so `vg deconstruct` writes an allele of 100 N in place of the
reference across it, and `mcSvCallset.sh` keeps that as a deletion.

Counted 2026-12-25 in the hosted `.sv.v4.vcf.gz` files, as records whose ALT has 10 N or
more in a row:

| callset | records | with a gap in ALT | deletions of 10 kb and over among them | the largest |
|---|---|---|---|---|
| dog | 408,634 | 2,253 | 158 | 82.8 kb |
| HPRC v2.1 | 415,994 | 453 | 27 | 88.6 kb |
| fly | 47,906 | 235 | 24 | 82.5 kb |
| Arabidopsis | 81,769 | 65 | 8 | 48.6 kb |
| rice | 234,956 | 91 | 3 | 65.4 kb |

The real number is higher: vcfwave cuts one allele into several records, so the deletion can
be in a record with no N in it, beside the one that has them. Leaving out records with N is
not enough.

**The rule to build:** a haplotype has no genotype where its assembly has a gap. The walk
files with their gaps marked (gfa-to-tabix 6.8.0) list each gap by haplotype and where it
leaves and rejoins the reference, the `departure` rows with `nBp:i:`. After `bcftools norm`
in `mcSvCallset.sh`, set that haplotype to `.` in every record over the stretch, then drop a
record nobody carries. The merges and their checks come after, so none of them sees a gap.

Then publish as `.sv.v5`, beside v4, and point `pangenomeDataset.ts` at it. Each table builds
in under 5 minutes on ada from the wave VCF cached there.

The bubble files had the same fault. gfa-to-tabix 6.8.0 leaves such an allele out.
