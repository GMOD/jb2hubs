---
name: retire-the-merged-ucsc-config
description:
  Stop building https://jbrowse.org/ucsc/all.json, the 19.1 MB union of every
  UCSC config. The site never reads it, the merge API answers the same need in
  0.2 MB, and what is left to decide is what its url answers afterwards.
---

# Retire the merged UCSC config

Colin, 2026-12-25, wants to move toward getting rid of `all.json`
(`ucsc2jbrowse/src/mergeAll.ts`). This is the published
`jbrowse.org/ucsc/all.json`, not the GenArk listing of the same name in
`processedHubJson/`, which every GenArk build reads.

## What replaces it

| need                          | use                                  | on the wire |
| ----------------------------- | ------------------------------------ | ----------- |
| two genomes with an alignment | one's own config, `tracks` naming it | 0.2 MB      |
| three or more (hg38 mm39 rn7) | the merge API or `@jbrowse/capture`  | 0.2 MB      |
| every UCSC genome at once     | nothing; no use of it is known       | 19.1 MB     |

The merge API (`aws/config-merger`) reads the per-genome configs, never
`all.json`, and is what the site's own launches use.

## Who still reads it

- `scripts/checkConfigCompat.mjs` boots it on one host, most of that script's
  time.
- jbrowse-components' `scripts/agent-evals/tasks.ts` opens it for its synteny
  and ortholog tasks. Its agent docs stopped naming it on 2026-12-25.
- Links people outside made. Nobody has counted them; CloudFront's logs would,
  if they are kept.

## Steps

1. Move the agent evals to hg38's config, and to the merge API for three
   genomes.
2. Count a month of requests for the url.
3. Stop building it: `mergeAll.ts`, its line in `ucsc2jbrowse/make.sh`, and its
   `CONFIGS` entry in `checkConfigCompat.mjs`.
4. Decide what the url answers.

The call is step 4. Configs live at permanent urls, so deleting it breaks any
saved link. Leaving the last copy in place keeps those links, but its tracks go
stale as UCSC moves files, and no check would notice. Recommended: leave the
last copy, then delete it if step 2 finds nobody.
