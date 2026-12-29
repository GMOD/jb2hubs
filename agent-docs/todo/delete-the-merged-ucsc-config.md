---
name: delete-the-merged-ucsc-config
description:
  Nothing builds or links to /ucsc/all.json and all-staging.json since
  2026-12-29. Once the site without the link is live, delete both from the built
  tree and the bucket.
---

# Delete the merged UCSC config

Colin, 2026-12-25: delete `all.json` when we stop building it. We stopped on
2026-12-29. Both files are still at `https://jbrowse.org/ucsc/`, 19 MB each, as
they were on 25 December, so they fall behind the per-genome configs.

1. Deploy the website, so that the UCSC genomes page no longer links to them.
2. Delete `all.json` and `all-staging.json` from the built tree. Left there, a
   sync can put them back.
3. Delete both from the bucket. Links that others made then fail. The logs of
   four days in December had 6 to 8 requests a day, nearly all by scripts.

This is not `processedHubJson/all.json`, which every GenArk build reads.
