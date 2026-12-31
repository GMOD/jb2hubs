---
title: TAD and Hi-C tracks for hg38, and how to read them
date: '2026-12-28'
description: >-
  hg38 now has three ENCODE Hi-C contact maps and a summary of the domains
  called in 117 samples, with the boundaries that differ by tissue or blood cell
  type labelled. This tutorial reads them at MEIS1 and IKZF1.
image: /blog-img/2026-12-28-tad-tracks/ikzf1-samples.png
---

A topologically associating domain (TAD) is a stretch of DNA whose parts touch
each other more often than they touch the DNA outside it. Where one domain ends
and the next begins is a boundary, and a boundary can keep an enhancer on one
side from reaching a gene on the other.

ENCODE measured these contacts in 117 human samples with Hi-C and called the
domains in each. hg38 has seven tracks of them under **Regulation**: three
contact maps, and four tracks that compare the calls across samples.

## Find a boundary on a contact map

The contact maps are redder where two places on the genome touch more often. To
find the two places for any point, follow the diagonals up from it to the top
edge. A domain is a red triangle hanging from that edge, and a boundary is the
pale notch between two triangles.

![Hi-C map of heart around MEIS1 on hg38, under the boundary summary and the heart sample's domain](/blog-img/2026-12-28-tad-tracks/meis1-heart.webp)

[Open this view](https://jbrowse.org/code/jb2/main/#config=https%3A%2F%2Fjbrowse.org%2Fucsc%2Fhg38%2Fconfig-staging.json&session=spec-%7B%22sessionTracks%22%3A%5B%7B%22type%22%3A%22FeatureTrack%22%2C%22trackId%22%3A%22heart-domains%22%2C%22name%22%3A%22Domains%20called%20in%20this%20heart%20sample%22%2C%22assemblyNames%22%3A%5B%22hg38%22%5D%2C%22adapter%22%3A%7B%22type%22%3A%22FromConfigAdapter%22%2C%22features%22%3A%5B%7B%22uniqueId%22%3A%22d0%22%2C%22refName%22%3A%22chr2%22%2C%22start%22%3A66425000%2C%22end%22%3A66575000%2C%22name%22%3A%22%22%7D%5D%7D%2C%22displays%22%3A%5B%7B%22type%22%3A%22LinearBasicDisplay%22%2C%22displayId%22%3A%22heart-domains-LinearBasicDisplay%22%2C%22height%22%3A80%2C%22encoding%22%3A%7B%22color%22%3A%7B%22value%22%3A%22%23555%22%7D%7D%7D%5D%7D%5D%2C%22views%22%3A%5B%7B%22type%22%3A%22LinearGenomeView%22%2C%22assembly%22%3A%22hg38%22%2C%22loc%22%3A%22chr2%3A65%2C900%2C000-67%2C100%2C000%22%2C%22tracks%22%3A%5B%22hg38-ncbiRefSeqSelect%22%2C%22hg38-tadsEncode-bigBed-summary%22%2C%7B%22trackId%22%3A%22heart-domains%22%2C%22type%22%3A%22LinearBasicDisplay%22%2C%22height%22%3A80%7D%2C%7B%22trackId%22%3A%22hg38-encodeHic-heartLV%22%2C%22type%22%3A%22LinearHicDisplay%22%2C%22height%22%3A300%7D%5D%7D%5D%7D)

In heart, _MEIS1_ is in a small triangle with a pale notch on each side. The
gray box is the domain called in this heart sample, the base of the triangle.

The **boundary summary** above the map has a bar for each boundary, as high as
the percent of samples with the boundary:

- **Dark blue**: at least 80% of samples have it.
- **Orange**: one tissue's percent is at least 60 points above or below that of
  all other samples together. The label names the tissue.
- **Teal**: T/NK cells and B cells, two groups of blood samples, are at least 60
  points apart. The label names the higher one.
- **Pale**: some samples have it, with no such difference.

Percents are of 93 samples. The other 24 have too few calls to compare or were
lifted over from hg19.

The two _MEIS1_ boundaries are labelled "less in blood", meaning blood cells.
Hover the first one to see the counts: 2 of 25 blood cell samples have it,
against 59 of the 68 from other sources, such as heart.

## Compare T cells and B cells

**Boundaries, % of samples** has a row for each tissue, plus rows for the T/NK
and B cells within blood. Its colors match the summary's.

![The boundary summary around IKZF1 on hg38, above the percent of each tissue's samples that have each boundary](/blog-img/2026-12-28-tad-tracks/ikzf1-percents.png)

[Open this view](https://jbrowse.org/code/jb2/main/#config=https%3A%2F%2Fjbrowse.org%2Fucsc%2Fhg38%2Fconfig-staging.json&assembly=hg38&loc=chr7%3A49%2C900%2C000-50%2C800%2C000&tracks=hg38-ncbiRefSeqSelect,hg38-tadsEncode-bigBed-summary,hg38-tadsEncode-bigBed-share)

_IKZF1_ encodes Ikaros, a transcription factor that lymphocytes need to develop.
At the start of the gene, all 11 T and NK samples have a boundary and none of
the 9 B samples do.

The boundaries on either side, near 50.2 and 50.4 Mb, are labelled "more in
blood". Those two set blood apart from other tissues, but T and B cells share
them.

To compare the contacts themselves, look at the B cell and T cell contact maps.
In the T cell map, most of _IKZF1_ is in a dark triangle that the B cell map
lacks.

[Open the two maps](https://jbrowse.org/code/jb2/main/#config=https%3A%2F%2Fjbrowse.org%2Fucsc%2Fhg38%2Fconfig-staging.json&assembly=hg38&loc=chr7%3A49%2C900%2C000-50%2C800%2C000&tracks=hg38-ncbiRefSeqSelect,hg38-tadsEncode-bigBed-summary,hg38-encodeHic-GM12878,hg38-encodeHic-CD8T)

## See every sample

**Shared domains** draws an arc over each domain that at least 20% of the
samples share. Unlike the arc of a loop, it does not mean that the two ends
touch.

**Boundaries** has a row for each sample and a tick at each of its boundaries. A
boundary that many samples share makes a vertical stripe. In the "Few calls"
rows, a gap does not mean that a boundary is missing.

![Shared domains as arcs, and a row of boundary ticks for each of 117 samples, around IKZF1 on hg38](/blog-img/2026-12-28-tad-tracks/ikzf1-samples.png)

[Open this view](https://jbrowse.org/code/jb2/main/#config=https%3A%2F%2Fjbrowse.org%2Fucsc%2Fhg38%2Fconfig-staging.json&assembly=hg38&loc=chr7%3A49%2C300%2C000-51%2C500%2C000&tracks=hg38-ncbiRefSeqSelect,hg38-tadsEncode-bigBed-domains,hg38-tadsEncode-bigBed)

The stripe at the start of _IKZF1_ covers only the top of the Blood band, which
is where the T and NK samples are.

## More places to look

| Gene    | Region                                                                                                                                                                                                                                                                                      | Boundary           |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| _PRDM1_ | [chr6:105,000,000-107,000,000](https://jbrowse.org/code/jb2/main/#config=https%3A%2F%2Fjbrowse.org%2Fucsc%2Fhg38%2Fconfig-staging.json&assembly=hg38&loc=chr6%3A105%2C000%2C000-107%2C000%2C000&tracks=hg38-ncbiRefSeqSelect,hg38-tadsEncode-bigBed-summary,hg38-tadsEncode-bigBed-share)   | more in blood      |
| _CXCR4_ | [chr2:135,000,000-137,000,000](https://jbrowse.org/code/jb2/main/#config=https%3A%2F%2Fjbrowse.org%2Fucsc%2Fhg38%2Fconfig-staging.json&assembly=hg38&loc=chr2%3A135%2C000%2C000-137%2C000%2C000&tracks=hg38-ncbiRefSeqSelect,hg38-tadsEncode-bigBed-summary,hg38-tadsEncode-bigBed-share)   | more in blood      |
| _PGR_   | [chr11:100,000,000-102,000,000](https://jbrowse.org/code/jb2/main/#config=https%3A%2F%2Fjbrowse.org%2Fucsc%2Fhg38%2Fconfig-staging.json&assembly=hg38&loc=chr11%3A100%2C000%2C000-102%2C000%2C000&tracks=hg38-ncbiRefSeqSelect,hg38-tadsEncode-bigBed-summary,hg38-tadsEncode-bigBed-share) | more in heart      |
| _ZFPM2_ | [chr8:104,000,000-107,000,000](https://jbrowse.org/code/jb2/main/#config=https%3A%2F%2Fjbrowse.org%2Fucsc%2Fhg38%2Fconfig-staging.json&assembly=hg38&loc=chr8%3A104%2C000%2C000-107%2C000%2C000&tracks=hg38-ncbiRefSeqSelect,hg38-tadsEncode-bigBed-summary,hg38-tadsEncode-bigBed-share)   | more in heart      |
| _SATB1_ | [chr3:17,500,000-19,500,000](https://jbrowse.org/code/jb2/main/#config=https%3A%2F%2Fjbrowse.org%2Fucsc%2Fhg38%2Fconfig-staging.json&assembly=hg38&loc=chr3%3A17%2C500%2C000-19%2C500%2C000&tracks=hg38-ncbiRefSeqSelect,hg38-tadsEncode-bigBed-summary,hg38-tadsEncode-bigBed-share)       | more in T/NK cells |
| _MS4A1_ | [chr11:59,500,000-61,500,000](https://jbrowse.org/code/jb2/main/#config=https%3A%2F%2Fjbrowse.org%2Fucsc%2Fhg38%2Fconfig-staging.json&assembly=hg38&loc=chr11%3A59%2C500%2C000-61%2C500%2C000&tracks=hg38-ncbiRefSeqSelect,hg38-tadsEncode-bigBed-summary,hg38-tadsEncode-bigBed-share)     | more in B cells    |

## Limitations

- These tracks do not show that a boundary changes a nearby gene's expression.
- About 3 in 10 samples were called on a 10 kb grid, so small differences
  between two samples may not be real.
- Each contact map is a single sample and may not match the summary elsewhere.
