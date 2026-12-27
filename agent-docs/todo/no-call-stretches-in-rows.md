---
name: no-call-stretches-in-rows
description:
  A row of the pangenome pages shows a stretch without a call only where some
  other haplotype has a change at that place, so a row can look unchanged over
  DNA that its haplotypes have elsewhere. Common since the human list of moved
  copies. Seen on 2026-12-27.
metadata:
  category: ready
  area: pangenomes
  first_move:
    'In writtenForms (pangenomeWalkForms.ts) make each stretch without a call,
    of the floor or more, a place of its own, and the same in gfa-to-tabix
    hubsTruth.mjs. Then the claims gate.'
  order: 12
---

# Stretches without a call that a row does not show

The page makes its places from changes, and writes "no call" and its dashed line
at those places alone. Where everybody who skips a stretch is on the list of
moved copies, nobody has a change there, so there is no place.

At chrX:52,115,748-52,121,771 the row of 122 haplotypes reads "~180 bp deletion"
and is plain over the 8 kb that they have turned round, 22 kb further on. The
graph under it shows them skipping it. The row states nothing false of the 8 kb,
but it looks as if they had it in place.

- 4 of the 34 windows of the claims gate that show rows hide such a stretch, and
  15 of 22 among 54 listed places drawn at random, many of them near centromeres
- The first row, "No change of 50 bp or more", is mended already: a haplotype
  with such a stretch isn't in it
- The gate can't see this today, since its own rule is the same

Also left from that day: while the page reads, it says "Decoding the haplotypes'
walks over the 10 kb their changes span" (`readingPhase` in
`pangenomeProse.ts`), which goes by the skips before the list is applied. It
stands for a moment.

The "~180 bp deletion" itself is false too. That is for the next list:
`moved-copies-list-second-version.md` in gfa-to-tabix's agent-docs/todo.
