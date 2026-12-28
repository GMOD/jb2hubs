---
name: tad-boundaries-worth-a-look
description:
  ENCODE's TADs have 1,117 boundaries that differ by organ or blood cell type,
  and a reader meets one only by scrolling onto it; list the 20 clearest by
  gene, each opening a view with the summary, the percents and CTCF.
---

# A short list of the TAD boundaries that differ by organ

hg38's ENCODE summary track paints 575 boundaries orange and 542 teal, "more in
heart" or "more in B cells" (`ucsc2jbrowse/src/sharedBoundaries.ts`). Nothing
says where they are. Of the first 552, by organ alone, 368 were within 25 kb of
a coding gene, so a gene can name them.

## What to build

- **About 20 links**, picked by hand from the ranking below, each a gene, a line
  of what differs, and a launch. A list of all of them would be a dump.
- **One view for all of them**: genes, `hg38-tadsEncode-bigBed-summary`,
  `hg38-tadsEncode-bigBed-share` and `hg38-wgEncodeReg4MarkCtcf`. Leave the Hi-C
  maps out: Colin found two of them together overwhelming. The summary is in
  `config-staging.json` only, so launch that (`ucscV5ConfigPath`).
- **A blog post, `2026-12-28-tad-tracks.md`, already has two such views and
  names six more genes.** The list is for a reader who does not find the post.
- **Where it goes is open.** Colin likes quiet pages and approves what a page
  shows before it lands, so bring a render and one proposed place.

## Candidates

Samples with the boundary on each side, hg38, on the files UCSC had on
2026-12-28. Picked for a gene a reader may know, from the largest differences
within 25 kb of a coding gene:

| Boundary        | Gene        | Differs            | Samples | Against |
| --------------- | ----------- | ------------------ | ------- | ------- |
| chr6:106085000  | _PRDM1_     | more in blood      | 24/25   | 9/68    |
| chr2:136120000  | _CXCR4_     | more in blood      | 21/25   | 5/68    |
| chr3:46270000   | _CCR3_      | more in blood      | 21/25   | 5/68    |
| chr2:66425000   | _MEIS1_     | less in blood      | 2/25    | 59/68   |
| chr11:101140000 | _PGR_       | more in heart      | 9/9     | 1/84    |
| chr16:54280000  | _IRX3_      | more in heart      | 9/9     | 7/84    |
| chr18:3070000   | _MYOM1_     | more in heart      | 9/9     | 12/84   |
| chr8:105310000  | _ZFPM2_     | more in heart      | 9/9     | 12/84   |
| chr7:50300000   | _IKZF1_     | more in T/NK cells | 11/11   | 0/9     |
| chr3:18445000   | _SATB1_     | more in T/NK cells | 10/11   | 2/9     |
| chr11:60480000  | _MS4A1_     | more in B cells    | 9/9     | 1/11    |
| chr17:16905000  | _TNFRSF13B_ | more in B cells    | 9/9     | 4/11    |

- **The first eight show on the GM12878 and heart maps**, by those two samples'
  own calls. The last four are T and NK cells against B cells, for the CD8 T
  cell map beside GM12878, a B cell line.
- **Left out, since the maps contradict them**: _PLEK_, where the heart map's
  own calls have the boundary; _EYA4_ ("less in blood"), where GM12878 is one of
  the 3 blood samples with it; and _LGI1_ ("more in colon"), with no colon map.
- **To rank them again**: the rows of `tadsEncode-bigBed.summary.bed.gz` whose
  `kind` is `differs` or `subgroups`; `name` holds the counts.
- **The nearest gene is a label, not a cause.** Check each on the Hi-C map
  before it goes on the list: about 20 of the organ ones and 27 of the cell type
  ones would turn up by chance, and colon and lung, with 7 and 8 samples, are
  the likeliest to.
- **Only ENCODE's set.** In the 3D Genome Browser's, trachea and nerve differ at
  the most boundaries, and 10 of 10 and 6 of 7 of their samples are one study's.
