---
name: hic-and-vcf-tracks-are-skipped
description:
  The UCSC converter drops every trackDb track of type hic, vcfTabix or
  vcfPhasedTrio without a word; hg38 lacks 4 Hi-C maps and 65 VCF tracks, hg19 7
  Hi-C maps. Decide which are worth having, then let those types through.
---

# UCSC's Hi-C and VCF tracks are skipped

`parseBigFileTracks` (`ucsc2jbrowse/src/mergeBigFileTracks.ts`) keeps the types
that start with `big` or `bam`. Nothing in the history, the docs or the removed
and blocked lists says the others were left out on purpose, and GenArk's
converter handles both. The drop is silent, so the page of unavailable tracks
does not list them. Found on 2026-12-28.

## Hi-C

- **hg38**, composite `hicAndMicroC`: H1-hESC and HFFc6, each by Micro-C and in
  situ Hi-C, 11 to 22 GB, in UCSC's bucket. The H1 one draws in `main` and
  v4.3.0.
- **hg19**, composite `rao2014Hic`: seven cell lines. GM12878's header alone
  read about 29 MB, so time these before offering them.
- **The change** is `hic` in the filter and a branch of its own for `HicTrack`
  and `HicAdapter`. With the filter alone, all 11 come out as bigWig tracks, and
  no gate sees it: the compat gate blocks UCSC's data and the url check asks
  only whether the file is there. `addBigDataTracks` has no unit test; write
  one.
- The TADs have three of ENCODE's maps instead (`ucscExtensions/hg38.json`),
  since H1 and HFFc6 are not among the samples counted.

## VCF

- hg38 has 65: 33 of `varFreqs`, 7 each of `highReproVcfs` and `tgpTrios`, and
  smaller sets. 57 name a file, and 14 of those are in `/_` directories, where
  the two tried were 404.
- That many would trip `checkTrackGrowth.mjs`, and Colin prefers a few curated
  tracks, so choose before converting. gnomAD and dbSNP are already there as
  bigBed.
