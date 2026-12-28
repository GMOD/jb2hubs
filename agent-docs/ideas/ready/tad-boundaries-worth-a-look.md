---
name: tad-boundaries-worth-a-look
description:
  ENCODE's TADs have 552 boundaries that differ by organ, and a reader meets one
  only by scrolling onto it; list the 20 clearest by gene, each opening a view
  with the summary, the percents, CTCF and a Hi-C map.
---

# A short list of the TAD boundaries that differ by organ

hg38's ENCODE summary track paints 552 boundaries orange, "more in heart" or
"less in blood" (`ucsc2jbrowse/src/sharedBoundaries.ts`). Nothing says where
they are. 368 are within 25 kb of a coding gene, so a gene can name them.

## What to build

- **About 20 links**, picked by hand from the ranking below, each a gene, a line
  of what differs, and a launch. A list of all 552 would be a dump.
- **One view for all of them**: genes, `hg38-tadsEncode-bigBed-summary`,
  `hg38-tadsEncode-bigBed-share`, `hg38-wgEncodeReg4MarkCtcf`, and the two maps
  of [the Hi-C idea](hic-contact-maps-for-the-tads.md), which comes first. The
  summary is in `config-staging.json` only, so launch that (`ucscV5ConfigPath`).
- **Where it goes is open.** Colin likes quiet pages and approves what a page
  shows before it lands, so bring a render and one proposed place.

## Candidates

Samples of the organ with the boundary, then of the others, hg38, on the files
UCSC had on 2026-12-28. Picked for a gene a reader may know, from the largest
differences within 25 kb of a coding gene; _PLEK_ is a smaller one:

| Boundary        | Gene    | Differs       | Organ | Others |
| --------------- | ------- | ------------- | ----- | ------ |
| chr6:106085000  | _PRDM1_ | more in blood | 24/25 | 9/71   |
| chr2:136120000  | _CXCR4_ | more in blood | 21/25 | 5/71   |
| chr3:46270000   | _CCR3_  | more in blood | 21/25 | 5/71   |
| chr2:68360000   | _PLEK_  | more in blood | 23/25 | 16/71  |
| chr2:66425000   | _MEIS1_ | less in blood | 2/25  | 60/71  |
| chr6:133555000  | _EYA4_  | less in blood | 3/25  | 64/71  |
| chr11:101130000 | _PGR_   | more in heart | 9/9   | 2/87   |
| chr16:54280000  | _IRX3_  | more in heart | 9/9   | 8/87   |
| chr18:3070000   | _MYOM1_ | more in heart | 9/9   | 12/87  |
| chr8:105310000  | _ZFPM2_ | more in heart | 9/9   | 12/87  |
| chr10:93815000  | _LGI1_  | more in colon | 7/7   | 24/89  |

- **To rank them again**: the rows of `tadsEncode-bigBed.summary.bed.gz` whose
  `kind` is `organ`; `name` holds the counts.
- **The nearest gene is a label, not a cause.** Check each on the Hi-C map
  before it goes on the list: about 20 of the 552 would turn up by chance, and
  colon and lung, with 7 and 8 samples, are the likeliest to.
- **Only ENCODE's set.** In the 3D Genome Browser's, trachea and nerve differ at
  the most boundaries, and 10 of 10 and 6 of 7 of their samples are one study's.
