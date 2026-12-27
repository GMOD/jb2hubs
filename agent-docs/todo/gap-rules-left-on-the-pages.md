---
name: gap-rules-left-on-the-pages
description:
  Where a gap in an assembly touches a place other haplotypes change, the
  pangenome pages can hide a change read whole or say there is none, the variant
  tables drop a few real genotypes, and the page's graph still joins a thread
  across contig the graph left out or N in the reference. Found in review on
  2026-12-25; no listed example is affected.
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
  chr12:58,040,058-58,060,057 Wolf_GW#1 adds 10.2 kb next to a gap, others skip
  210 bp over both, and its row reads "adds ~200 bp" with no call there. Sampled
  at gaps: 8 of 1,000 dog windows, 8 of fly's 631, 1 of rice's 200, none of
  Arabidopsis's 244.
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
- **The page's graph draws a thread across contig the graph left out, and across
  N in the reference**, where the rows give the haplotype no call. bandage-core
  stops a thread at a gap in the assembly (`nBp`) alone. A core that stops one
  at `missingBp` too settles the first; its words for a gap, "gap in the
  assembly", are not true of it. For the second it would have to be told where
  the reference has N (`pangenomeReferenceGaps.ts`).
- **A jump beside a contig's own first or last base still reads as a deletion**,
  where 1 bp of the contig lies on its far side. Arabidopsis T690 reads "del
  639bp" at Chr1:1,286, 1 bp from where its contig starts. The walk file doesn't
  say where a contig ends, so gfa-tabix can't tell.
- **A loss 200-999 bp before a gap may need more contig beside it.** In fly, 25
  of 92 such losses have the lost sequence elsewhere within 200 kb on the same
  contig, and 14 of 135 with no gap near. gfa-tabix asks for 50 bp, and mouse's
  and tomato's tables for 2 kb.
- **The mouse and tomato builds don't test whether a contig is laid on another
  copy of a repeat.** That was done once, by hand (`mouseContradictedLosses.tsv`
  and `tomatoContradictedLosses.tsv`): 202 of mouse's 1,681 doubtful losses and
  92 of tomato's 1,239 were contradicted. The test belongs in the build, for
  each loss of 1 kb or more whose two 20 kb flanks match 1.5 points or more
  apart, or one under 95%.
- **The Method's "no call means" leaves out two kinds**: a haplotype that covers
  the stretch twice (dog Sonar#1, chr26:25,990,000-26,040,000), and a copy the
  graph moved.
- **On mouse's, tomato's and cattle's pages a change that every assembly has
  says nothing.** `structuralForms` drops a site with one state, so all of them
  read "Same length as GRCm39". It counts such sites (`nonReferenceMajority`),
  and no page shows the count.
- **Rows are withheld where a tenth of the haplotypes have no call at any place
  that another one changes**, and with them a change the others do have: 48 at
  chr8:6,996,787-7,015,890, 1 at chr13:83,908,353-83,913,465, 2 at
  chrX:55,079,940-55,093,873, and 2 in fly at chr2R:3,239,922-3,242,599.
  gfa-tabix doesn't place such a haplotype, so it gets no row for its stretches
  without a call. With every haplotype that the window holds placed (`placedBy`
  in `pangenomeWalkForms.ts`), 10 more of 222 known windows list their rows, the
  first three here among them, and none loses its own. But it gives three of
  fly's examples a row named by three to five places without a call
  (2026-12-27).
- **While the page reads, it says "Decoding the haplotypes' walks over the 10 kb
  their changes span"** (`readingPhase` in `pangenomeProse.ts`), which goes by
  the skips before the list of moved copies is applied. It stands for a moment.
