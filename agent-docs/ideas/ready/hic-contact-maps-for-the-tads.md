---
name: hic-contact-maps-for-the-tads
description:
  hg38 has ten TAD tracks and no Hi-C map; add two of ENCODE's, blood and heart,
  whose triangles show the boundaries the summary calls "more in blood" and
  "less in blood". Tried once in JBrowse, 4 s and 3.5 MB each.
---

# Two Hi-C contact maps under hg38's TAD tracks

A TAD is a triangle on a contact map, and hg38 offers only the calls made from
such maps. Colin asked of the TAD tracks "what is important here?" (2026-12-28),
and the map answers it by eye. He said to file this as an idea; he has not
approved the look.

## The files

The same experiments our ENCODE TAD tracks call domains from, each the
experiment's default `.hic` (contacts thresholded by mapping quality), in
ENCODE's public bucket. We would host nothing.

- **Blood**, GM12878, ENCSR916MFV, 52 GB:
  `https://encode-public.s3.amazonaws.com/2022/05/16/588daa8a-6319-46f7-939b-da2ae91b8d4f/ENCFF318GOM.hic`
- **Heart**, left ventricle, ENCSR324EJR, 79 GB:
  `https://encode-public.s3.amazonaws.com/2022/04/11/460f13ae-bfd1-4dba-9a90-a38107e19444/ENCFF004YZQ.hic`

## What was tried, 2026-12-28

JBrowse `main` (5.0.0-rc.2), a `HicTrack` with a `HicAdapter` and a
`LinearHicDisplay` 260 px high, default colors, one load each at
chr2:65,500,000-69,500,000:

- **Load**: 3.7 s and 3.2 MB for blood, 3.7 s and 3.5 MB for heart, 12 requests
  each; both beside the genes and the summary, 7.1 s and 6.7 MB. The bucket
  answers ranges, and allows any origin.
- **_MEIS1_**: heart has a triangle edge at both boundaries the summary calls
  "less in blood", and blood runs on through them.
- **_PLEK_**, 68.36 Mb: blood has a split at the boundary called "more in
  blood", and heart has one triangle there.

## What to do

- Add both to `ucsc2jbrowse/ucscExtensions/hg38.json`, named so they sort with
  the TAD tracks. Two maps, not one per sample.
- Show Colin a render first. Settle the height, and pin
  `encoding.color.scale.domainMax` on both or neither: unset, each map scales to
  its own counts, so the two reds do not compare.
- Check that v4.3.0 opens them (`pnpm check-config-compat --local`); only `main`
  was tried. Time a whole chromosome too, since only 4 Mb was.
- Check what `scripts/checkTrackUrls.mjs` does with an `encode-public` url.
