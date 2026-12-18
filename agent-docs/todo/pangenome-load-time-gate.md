---
name: pangenome-load-time-gate
description:
  check-pangenome-load-times times every pangenome locus in a browser and is
  run at the end of each deploy, but on no schedule, on HPRC only and with
  guessed budgets. The graph's cut starts only once the rows are read.
metadata:
  category: ready
  area: website
  first_move:
    'Time the check in a workflow_dispatch run of the config canary, then add
    it there with budgets from that run.'
  order: 2
---

# The load-time check runs after a deploy only

`pnpm check-pangenome-load-times <site>` opens every locus of a dataset, on the
example list or off it, with an empty cache, and fails one that is slow to show
anything, slow to settle, or that makes a visitor wait for a note saying a
thing is not shown. Its header states the rules and its budgets.

It was written on 17 December 2026 after the owner found AMY1 reading its walks
for many seconds before printing "Changes here are not listed.". No check timed
a page, and `check-pangenome-graphs` opens only listed examples.

On the live site that day, from ada: the 12 listed HPRC examples pass, AMY1
fails (its note comes at 17 s) and LPA fails (nothing for 14 s, then only the
note). Both are fixed on main: a locus with lanes of its own is answered with
no walk read, and a window whose rows are withheld says so as soon as its walks
are read (1.5 s at LPA), while its graph is still being tried. A visitor who
types "LPA" gets the gene's 153 kb window, which opens in JBrowse only and
never read its walks; the wait was at the locus's own 130 kb window.

Left, in order:

- Every deploy now ends with it (`postsync` in `website/package.json`, after
  `deploy.sh` has waited for the CloudFront invalidation), on the HPRC page.
  A red run leaves the new release served: read it, then fix forward or
  `pnpm rollback`. By hand it exits 1; inside `run.sh` it only warns
  (`scripts/loadTimesAfterDeploy.sh`), so nothing reads that warning yet.
- The scheduled run is not wired. The config canary runs on GitHub's runners,
  where no locus has been timed; a budget guessed there would open false
  issues. Time a `workflow_dispatch` run first, then add a section to
  `config-canary.yml`.
- Budgets are first guesses (10 s to first content, 30 s to settle, 3 s for a
  note), measured on ada, which is faster than a visitor's laptop. Set them
  from a throttled run.
- The other datasets (dog, mouse, bovine, tomato, arabidopsis) have not been
  run.
- The graph waits for the rows: `PangenomeRegionBox.tsx` builds the graph's
  request from the rows read, so its cut starts only when that read ends. On
  ada (17 December, `~/work/oneread-1217/time.ts`) the rows read and the cut
  took 2.5 s then 1.1 s at KIR, 2.2 s then 1.3 s at MHC class II and 0.8 s
  then 0.9 s at AMY1. Starting the cut beside the rows read, of the haplotypes
  the request will name, would take up to the shorter of the two off the
  wait. The two workers each fetching the window (0.2 to 0.5 MB, one index
  each) is not the wait: one shared file saved about 0.1 s.
- Nothing here judges the picture. A naive-reader look at every locus's
  screenshot (`--out` writes them) before a deploy is the closest check.
