---
name: pangenome-page-trim-leftovers
description:
  The /pangenomes/<id> trim and folded graph are deployed (2026-11-25); left are
  two JBrowse tutorial figures of the old page, a check that passes with no
  network, and code tidy-ups the review found.
metadata:
  category: ready
  area: pangenomes
  first_move:
    'Reshoot genomes_hprc_loci and hprc_gstt1_lanes in jbrowse-components and
    reread the HPRC tutorials against the live page.'
  order: 10
---

# Leftovers of the /pangenomes trim

Why the page is shaped as it is: `agent-docs/reference/PANGENOME_PAGES.md`. The
thread's record is
`git show f6988c9b7cb8:agent-docs/handoffs/pangenome-page-trim.md`.

- **jbrowse-components tutorials:** the figure `pangenome/genomes_hprc_loci` is
  a screenshot of the production HPRC page, and `hprc_gstt1_lanes.png` comes
  from GSTT1's Haplotypes launch, whose window moved. Reshoot both and reread
  `pangenome_hprc.md`, `pangenome_hprc_repeats.md` and
  `pangenome_hprc_haplotypes.md` against the live page; the branch that rewrote
  them (`pangenome-page-trim-docs`) is gone.
- **`scripts/checkPangenomeAssets.mjs` counts any fetch error as transient,** so
  a run with no network passes and prints "every url resolves".
- **Code the review found:** `regionLaunches` takes six arguments, the dataset
  table repeats each UCSC reference's urls, and the tag vocabulary
  (`changeName`, `STATE_TAGS`) is reached only from tests.
- **Taken out by the trim, not put back:** the "panel chosen for diversity, not
  a population sample" caveat, and the carriers table, the keyboard's way to a
  change's carrier count.
- **On ada:** the worktree `~/src/jb2hubs-pangenome-trim`, its branch and the
  ref `pangenome-trim-sync`, with `/tmp/pt-*`, can go once looked at.
