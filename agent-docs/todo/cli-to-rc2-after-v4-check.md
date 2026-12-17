---
name: cli-to-rc2-after-v4-check
description:
  The root @jbrowse/cli stays at 5.0.0-rc.1 while the lanes page runs on rc.2.
  Moving it re-indexes every hub for identical indexes, and its text-index entry
  has not been loaded in JBrowse v4.3.0. Bump it as its own change after one
  re-indexed hub is opened and searched in v4.3.0.
metadata:
  category: ready
  area: deps
  first_move:
    'Bump the CLI on a branch, re-index one hub, open it in v4.3.0 and search a
    gene name.'
  order: 4
---

# Move @jbrowse/cli to 5.0.0-rc.2 on its own

The lanes page pins every @jbrowse 5.0.0 package it bundles to rc.2. The root
`@jbrowse/cli` stays at rc.1. Overrides in `pnpm-workspace.yaml` hold its
add-track-core, cigar-utils, launch-args and text-indexing-core at rc.1, so its
lockfile subtree matches the one from before the page's bump.

Why it waits:

- `textIndexerVersion()` (`hubtools/src/textIndexStamp.ts`) returns the
  text-indexing-core version the CLI resolves. Moving to rc.2 makes every
  recorded stamp stale, so the next sync re-indexes every hub. The
  text-indexing-core source is the same in rc.1 and rc.2 apart from its version
  and a test, so the new indexes would be identical.
- The rc.2 CLI writes the adapter entry as `uri` plus `textSearchAdapterId`
  instead of `ixLocation`/`ixxLocation`. `v4ReadableTrixAdapters` leaves that
  entry as it is, so every re-indexed hub config would carry it, and no one has
  loaded such a config in v4.3.0.
- The website rollback restores the HPRC config and the website release, not the
  hub configs.

To do: on a branch, bump the CLI and drop the rc.1 overrides and their
`minimumReleaseAgeExclude` entries. Re-index one hub, open it in JBrowse v4.3.0
and search a gene name. Land it only if the search works.
