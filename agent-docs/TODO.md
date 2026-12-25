---
name: todo
description:
  Index of the open action items in todo/, grouped by what to do first. Read
  when picking up work, and before filing anything new here.
---

# Todo

One file per item under [todo/](todo/). Each item's frontmatter holds its table
row: `metadata.category` picks the table, `area` and `first_move` are the
columns, and `order` sets the row's position. No script generates this index, so
add or remove a row here when you add or remove an entry.

Commitment, not size, separates an item here from a proposal in
[ideas/](ideas/).

## Ready to take

| Item                                                                                               | Area         | First move                                                                                                                     |
| -------------------------------------------------------------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| [Walks and genes for every pangenome](todo/walks-and-genes-for-every-pangenome.md)                 | pangenomes   | Fly's build finished on 2026-11-22: set the clipped-fraction ceiling from its stats, then check fly's gates.                   |
| [Catch JBrowse main's renames automatically](todo/catch-main-spelling-renames.md)                  | scripts      | Rebase main-spellings and check droppedSpellings.mjs's patterns against main's current warnings.                               |
| [derive.sh: temp cleanup and a dead helper](todo/derive-sh-temp-cleanup.md)                        | lib          | Ride along with the next lib/derive.sh change; do not start a re-derivation for it alone.                                      |
| [RefSeq GFF for 27 older UCSC assemblies](todo/ucsc-ncbi-gff-from-sequence-aliases.md)             | ucsc2jbrowse | Check that `datasets summary` lists an annotation for each of the 27 GCFs before writing the source.                           |
| [Leftovers of the /pangenomes trim](todo/pangenome-page-trim-leftovers.md)                         | pangenomes   | Reshoot genomes_hprc_loci and hprc_gstt1_lanes in jbrowse-components and reread the HPRC tutorials against the live page.      |
| [The lanes fold's failure lines and the claims sweep](todo/lanes-failure-lines-in-claims-sweep.md) | website      | Check whether the claims sweep in gfa-to-tabix can reach a failed lanes fold before adding its lines to templates.tsv.         |
| [What is left of the gap rules](todo/gap-rules-left-on-the-pages.md)                               | pangenomes   | Give pangenomeWalkForms.ts and gfa-to-tabix hubsTruth.mjs one rule for a place a gap only touches, then rerun the claims gate. |

## Measure first

| Item                                                                       | Area       | First move                                                                                     |
| -------------------------------------------------------------------------- | ---------- | ---------------------------------------------------------------------------------------------- |
| [Pangenome assemblies outside NCBI](todo/pangenome-non-ncbi-assemblies.md) | pangenomes | Look up whether Panagram's dog haplotypes and Zhou 2022's tomato set have NCBI accessions yet. |
