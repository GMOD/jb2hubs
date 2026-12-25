---
name: gap-rules-left-on-the-pages
description:
  Where a gap in an assembly touches a place other haplotypes change, the
  pangenome pages can hide a change read whole or say there is none, the variant
  tables drop a few real genotypes, and two scripts take a gap for a change.
  Found in review on 2026-12-25; no listed example is affected.
metadata:
  category: ready
  area: pangenomes
  first_move:
    'Give pangenomeWalkForms.ts and gfa-to-tabix hubsTruth.mjs one rule for a
    place a gap only touches, then rerun the claims gate.'
  order: 11
---

# What is left of the gap rules

The pages give a haplotype no call at a gap in its assembly. The claims gate in
gfa-to-tabix (`hubsTruth.mjs`) holds the same rule in its own code, so the first
two need the change in both.

- **A change read whole goes with the "no call" beside it.** Changes that touch
  are one place, and a gap that touches the place takes all of it. At dog
  chr12:58,040,058-58,060,057 Wolf_GW#1 has a 10.2 kb insertion next to a gap,
  others have a 210 bp deletion over both, and its row reads "~200 bp insertion"
  with no call there. Sampled at gaps: 8 of 1,000 dog windows, 8 of fly's 631, 1
  of rice's 200, none of Arabidopsis's 244.
- **A gap that ends where others have an insertion is no "no call".**
  gfa-tabix's `calledOver` says no call at such a point (`gaps`), but
  `writtenForms` does not pass it `gaps` and asks about 1 bp and not a point.
  With a gap at 2,000-5,000 and others' insertion at 5,000, the haplotype is
  given none; with the gap at 5,000-8,000 it has no call. It was so before gaps
  were marked.
- **The variant tables drop a real genotype now and then**
  (`maskGapAlleles.py`). Alleles of neighbouring snarls that start at one base
  are one record, and a haplotype with a gap at either has no genotype in it.
  Dog has 8 such losses, of 63 to 2,659 bp, as Dingo_Sandy's at
  chr13:64,263,136. The raw VCF says which snarl an allele came from.
- **`checkPangenomeGraphs.mjs` and `checkForms/printWalkForms.ts` take a gap for
  a change**, so they call right rows wrong at a window like dog
  chr31:15,625,001-15,655,000. No example has one.
