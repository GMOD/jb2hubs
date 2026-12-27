# ADR 0009 — What is read off the graph says "skips", "adds" and "unknown", never "deletion" or "no call"

- **Status:** Accepted
- **Date:** 2026-12-27
- **Affected:** `website/src/pangenome/pangenomePanels.ts`,
  `website/src/pangenome/pangenomeWalkForms.ts`,
  `website/src/pangenome/pangenomeMapLooks.ts`, bandage-core's
  `src/skippedReference.ts`, gfa-to-tabix's claims gate and
  `scripts/check-deletions.mjs`

## Context

A pangenome graph stores each haplotype as a path. Where the path leaves out a
stretch of the reference, the haplotype can lack that stretch, or have it turned
round, further on, or as another copy in an array. The pages and the graph in
JBrowse called every such stretch a deletion.

- In the human graph, haplotypes skip 1 kb or more 476,571 times. In 67,188 of
  these the haplotype has the stretch near by or could not be checked.
- For human, a
  [list of moved copies](https://github.com/GMOD/gfa-to-tabix/blob/main/docs/moved-copies.md)
  names those haplotypes. It is made from the haplotypes' own assemblies and
  looks 100 kb to either side, 500 kb for long stretches. By a small sample,
  about 4,000 more skips have a copy further away than that.
- The other graphs have no list.

## Decision

Colin, 2026-12-27: "if we cant confidently say deletion we shouldnt and just say
skip", and "it should be for everything".

- **Text read off the graph says what the path does**, in every dataset: "skips
  37 kb", "adds 35 kb", "1.1 kb replaced by 4.9 kb", "19 kb inversion".
- **"Deletion" and "insertion" need an outside source**, such as the name that a
  paper gives an allele. A VCF from an outside caller would be one too.
- **What nothing is known of is "unknown"**, a plain grey block in a row. Colin,
  the same day: "the term 'no call' is similar to 'variant calling'", "which is
  something we've tried to now 'avoid' by using neutral terminology". A call is
  what an outside tool made.
- **A row is grey over what is unknown of its own haplotypes, and over nothing
  else.** At KIR, 15 kb are unknown of some haplotypes, inside a place of 112 kb
  that others change. Only the 15 kb are grey.
- **The human list stays.** Where a listed haplotype skips a stretch, its row is
  grey there, and the graph's label counts who is on the list: "316 of them may
  have it near by".

## Consequences

- The words are true without a list, so no other graph needs one, and human's
  needs no second version.
- The claims gate and `check-deletions` fail on any text read off the graph that
  says deletion or insertion, and the claims gate on a page that says "no call".
- A place where the haplotypes are unknown in many different ways can lose its
  list ("Changes here are not listed."), as dog chr26:25.99 Mb did.
- The pages don't tell whether DNA is lost. That takes the haplotype's assembly.
