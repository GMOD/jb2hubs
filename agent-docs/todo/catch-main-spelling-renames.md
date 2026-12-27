---
name: catch-main-spelling-renames
description:
  check-config-compat and the pangenome launch check fail when JBrowse main logs
  that it dropped a setting. One duplicate setting is left.
metadata:
  category: ready
  area: scripts
  first_move:
    'Let one of pangenomeDataset.ts and bovine-arsucd12.json hold the bovine row
    settings.'
  order: 1
---

# Catch JBrowse main's renames

JBrowse `main` loads a config or session without a key it does not read, and
says so in one console line. `scripts/droppedSpellings.mjs` reads those lines,
and `check-config-compat` and `checkPangenomeLaunches.mjs` fail on them for
`main` since 2026-12-27. The first sees the tracks it opens, one of each shape;
the second every launch but AMY1's two.

- **The shape to keep:** `pangenomeDataset.ts` states intent, and
  `graphVcfTrack` (`pangenomeLinks.ts`) is the only writer of JBrowse spellings.
- **A duplicate to fold in:** the bovine row settings are in both
  `pangenomeDataset.ts` and `bovine-arsucd12.json`.
