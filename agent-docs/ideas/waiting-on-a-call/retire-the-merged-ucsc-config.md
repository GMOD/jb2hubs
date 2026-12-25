---
name: retire-the-merged-ucsc-config
description:
  Stop building https://jbrowse.org/ucsc/all.json, the 19.1 MB union of every
  UCSC config. One link on the UCSC genomes page opens it, and the merge API
  answers the same need for named genomes in 0.2 MB.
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
| every UCSC genome at once     | nothing                              | 19.1 MB     |

The merge API (`aws/config-merger`) reads the per-genome configs, never
`all.json`, and is what the site's synteny launches use.

## Who still reads it

- **The UCSC genomes page**, whose "Click here" opens every species in one
  JBrowse (`ucscAllConfigPath`, `website/src/components/UCSCTable.tsx`), and its
  staging twin `all-staging.json`.
- `scripts/checkConfigCompat.mjs` boots it on one host, most of that script's
  time.
- jbrowse-components' `scripts/agent-evals/tasks.ts` opens it for its synteny
  and ortholog tasks. Its agent docs stopped naming it on 2026-12-25.
- Links people outside made. CloudFront logs to `jbrowse-org-access-logs`.

## Steps

1. Take the link off the UCSC genomes page.
2. Move the agent evals to hg38's config, and to the merge API for three
   genomes.
3. Stop building both files: `mergeAll.ts` and its test, its line in
   `ucsc2jbrowse/make.sh`, and its `CONFIGS` entry in `checkConfigCompat.mjs`.
4. Delete both from the built tree and the bucket (Colin, 2026-12-25: delete it
   when we stop).
