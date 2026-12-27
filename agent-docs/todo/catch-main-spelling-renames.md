---
name: catch-main-spelling-renames
description:
  check-config-compat fails when JBrowse main logs that it dropped a setting.
  The pangenome launch check does not yet, and one duplicate setting is left.
metadata:
  category: ready
  area: scripts
  first_move:
    "Add watchDroppedSpellings to checkPangenomeLaunches.mjs's page, for --host
    main."
  order: 1
---

# Catch JBrowse main's renames in the launch check too

JBrowse `main` loads a config or session without a key it does not read, and
says so in one console line. `scripts/droppedSpellings.mjs` reads those lines,
and `check-config-compat` fails on them for `main` since 2026-12-27; hg38 and
the GenArk hub it boots had none. It sees the tracks it opens, one of each
shape.

- **The launch check:** call `watchDroppedSpellings(page)` in
  `checkPangenomeLaunches.mjs` where `--host` is `main`, and push each line to
  `problems`. Branch `main-spellings` (2026-11-08) has the three lines; the rest
  of that branch is done or superseded.
- **The shape to keep:** `pangenomeDataset.ts` states intent, and
  `graphVcfTrack` (`pangenomeLinks.ts`) is the only writer of JBrowse spellings.
- **A duplicate to fold in:** the bovine row settings are in both
  `pangenomeDataset.ts` and `bovine-arsucd12.json`.
