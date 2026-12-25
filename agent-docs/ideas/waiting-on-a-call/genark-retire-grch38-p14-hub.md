---
name: genark-retire-grch38-p14-hub
description:
  The GRCh38.p14 GenArk hub (GCF_000001405.40) is gone from hgdownload, and its
  config opens from the December 2024 copy in UCSC's bucket. Retire it, re-point
  it, or leave it.
---

# Retire or re-point the GRCh38.p14 GenArk hub

UCSC's `assemblyList.json` still lists `GCF_000001405.40`, but hgdownload no
longer has its directory. On both hgdownload hosts hub.txt, the 2bit,
`chrom.sizes` and every bigBed return 404 (hub.txt still did on 2026-10-14), and
the API answers "genome not found". UCSC's Amazon bucket still has the hub's
files, dated December 2024, so the config opens again since the move there
(2026-12-25). `downloadHubs.ts` lists the hub in its gone-upstream report on
every run.

These still name it:

- its permanent url,
  `/hubs/genark/GCF/000/001/405/GCF_000001405.40/config.json`;
- `processedHubJson`, which Desktop reads;
- other hubs' synteny tracks, as their liftOver target.

The accession page launches `/ucsc/hg38` instead, and the synteny drilldown
already routes around the hub. The call is whether to retire the config (links
and Desktop installs name its permanent url), re-point it, or leave it to open
for as long as UCSC keeps the copy. We wrote the pipeline to make none of these
calls itself.
