---
name: pick-the-haplotypes-that-differ-most
description:
  One function in @gmod/gfa-tabix that picks a few haplotypes to draw by how far
  apart their structures are, for ggbandage and panbandage, where they are named
  by hand. Measured on LPA; the HPRC page should not use it.
---

# Pick the haplotypes that differ most

Drawing a pangenome locus starts with choosing a few of its hundreds of
haplotypes. `structuralForms` (`@gmod/gfa-tabix`) groups them by structure, and
nothing picks among the groups. ggbandage's and bandage-core's READMEs name
theirs by hand: HG00097 and HG00133 at LPA's KIV-2 repeat.

## The rule

Take the commonest form, then again and again the form farthest from those
taken. Two forms are as far apart as the bases they differ by, summed over
sites, so a repeat's extra copies compare by how many there are.

At LPA on 2026-12-25 (60 structures, 30 with 5 carriers or more):

| 8 rows or fewer | net change of the rows | 9 in 10 haplotypes within |
| --------------- | ---------------------- | ------------------------- |
| commonest       | +46 to +90 kb          | 22 kb of a row            |
| most different  | +23 to +134 kb         | 5.6 kb of a row           |

Unprompted, it takes HG00097#1 and HG00133#2 as the ends. At KIR and CYP2D6 both
rules take the same rows.

**It seeks out errors too.** Before the page's `misread` list was applied it
took HG00738#2 at KIR, which the graph draws wrongly. Give it only forms with
`minCarriers` or more, and none known to be misread.

## Where it belongs

- **`@gmod/gfa-tabix`,** beside `structuralForms`, so every tool shares one
  rule.
- **ggbandage:** a data frame of a region's forms (haplotype, carriers, net
  change, changes), and a count for `haplotypes`. A person or an agent filters
  the table for the question asked and passes the names on.
- **panbandage:** one item in the Haplotypes menu.
- **Not `/pangenomes`.** The page shows rows only where they hold nine in ten
  haplotypes, so there the commonest leave out little, and rows picked for
  difference hold fewer and would hide windows it shows today. It withholds LPA
  because lanes join haplotypes by graph node, which can pair the wrong copies
  of a repeat.

The call: whether to add it to gfa-tabix's public API, and release it.
