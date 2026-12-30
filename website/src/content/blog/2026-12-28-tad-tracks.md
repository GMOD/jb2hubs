---
title: TAD and Hi-C tracks for hg38, and how to read them
date: '2026-12-28'
description: >-
  hg38 now has three ENCODE Hi-C contact maps and a summary of the domains
  called in 117 samples, with the boundaries that differ by tissue or blood cell
  type labelled. This tutorial reads them at MEIS1 and IKZF1.
image: /blog-img/2026-12-28-tad-tracks/ikzf1-samples.png
# Every view this post links to names tracks hg38's published config does not
# have: hg38-tadsEncode-bigBed and its -summary, -share and -domains displays,
# and hg38-encodeHic-heartLV. The config has only the per-experiment
# hg38-tadsEncode_ENCSR* tracks and no Hi-C at all, so the links are dead and
# the built-link check fails on them. The release of 30 December was built
# without this post for that reason. Take this flag off once those tracks are
# published, and the post builds again unchanged.
draft: true
---

A topologically associating domain (TAD) is a stretch of DNA that touches itself
more often than it touches the DNA beside it. Where one domain ends and the next
begins is a boundary, and a boundary can keep an enhancer on one side from
reaching a gene on the other.

ENCODE measured these contacts in 117 human samples with Hi-C and called the
domains in each. hg38 has seven tracks of them under **Regulation**: three
contact maps, and four tracks that compare the calls across samples.

## Find a boundary on a contact map

The contact maps are redder where two places on the genome touch more often. To
find the two places for any point, follow the diagonals up from it to the top
edge. A domain is a red triangle hanging from that edge, and a boundary is the
pale notch between two triangles.

![Hi-C map of heart around MEIS1 on hg38, under the boundary summary](/blog-img/2026-12-28-tad-tracks/meis1-heart.webp)

[Open this view](https://jbrowse.org/code/jb2/main/#config=https%3A%2F%2Fjbrowse.org%2Fucsc%2Fhg38%2Fconfig-staging.json&assembly=hg38&loc=chr2%3A65%2C900%2C000-67%2C100%2C000&tracks=hg38-ncbiRefSeqSelect,hg38-tadsEncode-bigBed-summary,hg38-encodeHic-heartLV)

In heart, _MEIS1_ is in a small triangle with a pale notch on each side.

The **boundary summary** above the map has a bar for each boundary, as high as
the percent of samples with the boundary:

- **Dark blue**: at least 80% of samples have it.
- **Orange**: one tissue's percent is at least 60 points above or below that of
  all other samples together. The label names the tissue.
- **Teal**: T/NK cells and B cells, two groups of blood samples, are at least 60
  points apart. The label names the higher one.
- **Pale**: some samples have it, with no such difference.

The two _MEIS1_ boundaries are labelled "less in blood". Hover the first one to
see the counts: 2 of 25 blood samples have it, against 59 of the 68 others.

## Compare T cells and B cells

Blood is the largest group, so **boundaries, % of samples** also has a row for
its T and NK cells and a row for its B cells. The colors are those of the
summary: orange in the row of a tissue that differs from all other samples, and
teal in the T/NK and B cell rows where those two differ. Every other bar is
pale.

![The boundary summary around IKZF1 on hg38, above the percent of each tissue's samples that have each boundary](/blog-img/2026-12-28-tad-tracks/ikzf1-percents.png)

[Open this view](https://jbrowse.org/code/jb2/main/#config=https%3A%2F%2Fjbrowse.org%2Fucsc%2Fhg38%2Fconfig-staging.json&assembly=hg38&loc=chr7%3A49%2C900%2C000-50%2C800%2C000&tracks=hg38-ncbiRefSeqSelect,hg38-tadsEncode-bigBed-summary,hg38-tadsEncode-bigBed-share)

_IKZF1_ encodes Ikaros, a transcription factor that lymphocytes need to develop.
At the start of the gene, all 11 T and NK samples have a boundary and none of
the 9 B samples do.

The boundaries on either side, near 50.2 and 50.4 Mb, are labelled "more in
blood", and the T and B rows are both high there.

To compare the contacts themselves, turn on the B cell and T cell contact maps.
In the T cell map, most of _IKZF1_ is in a dark triangle that the B cell map
lacks.

## See every sample

**Shared domains** draws an arc over each domain that at least 20% of the
samples share, from blue for under 30% to red for 60% or more. An arc here joins
the two ends of a domain. Unlike the arc of a loop, it does not mean that the
two ends touch.

**Boundaries** has a row for each sample and a tick at each of its boundaries. A
boundary that many samples share makes a vertical stripe.

![Shared domains as arcs, and a row of boundary ticks for each of 117 samples, around IKZF1 on hg38](/blog-img/2026-12-28-tad-tracks/ikzf1-samples.png)

[Open this view](https://jbrowse.org/code/jb2/main/#config=https%3A%2F%2Fjbrowse.org%2Fucsc%2Fhg38%2Fconfig-staging.json&assembly=hg38&loc=chr7%3A49%2C300%2C000-51%2C500%2C000&tracks=hg38-ncbiRefSeqSelect,hg38-tadsEncode-bigBed-domains,hg38-tadsEncode-bigBed)

T and NK cells are the top rows of the Blood band, so the boundary at _IKZF1_ is
a short stripe there that stops where the B cells begin.

## More places to look

| Gene    | Region                        | Boundary           |
| ------- | ----------------------------- | ------------------ |
| _PRDM1_ | chr6:105,000,000-107,000,000  | more in blood      |
| _CXCR4_ | chr2:135,000,000-137,000,000  | more in blood      |
| _PGR_   | chr11:100,000,000-102,000,000 | more in heart      |
| _ZFPM2_ | chr8:104,000,000-107,000,000  | more in heart      |
| _SATB1_ | chr3:17,500,000-19,500,000    | more in T/NK cells |
| _MS4A1_ | chr11:59,500,000-61,500,000   | more in B cells    |

## Limitations

- **A nearby gene is a label.** These tracks show where a boundary differs. They
  do not show that the boundary changes the gene's expression.
- **24 of the 117 samples are left out of the percents**, because they have too
  few calls to compare or their calls were lifted over from hg19. Their rows are
  in the "Few calls" band, where a gap does not mean a missing boundary.
- **About 3 in 10 samples were called on a coarser grid.** Their domains start
  and end on multiples of 10 kb, and few are small, so compare two single
  samples with care.
- **A map is one sample.** The three maps show the difference that the summary
  names at _MEIS1_ and _IKZF1_, and at other places they may not.
- **The contact maps and the percents open in JBrowse 4.3.0.** The summary, arcs
  and sample rows need JBrowse 5.
