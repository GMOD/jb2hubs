---
name: pangenome-load-time-gate
description:
  check-pangenome-load-times times every pangenome locus in a browser and is run
  at the end of each deploy, but on no schedule, on HPRC only and with guessed
  budgets. A heavy window's draw spends seconds cutting and folding.
metadata:
  category: ready
  area: website
  first_move:
    'Time the check in a workflow_dispatch run of the config canary, then add it
    there with budgets from that run.'
  order: 2
---

# The load-time check runs after a deploy only

`pnpm check-pangenome-load-times <site>` opens every locus of a dataset, on the
example list or off it, with an empty cache, and fails one that is slow to show
anything, slow to settle, or that makes a visitor wait for a note saying a thing
is not shown. Its header states the rules and its budgets.

It was written on 17 December 2026 after the owner found AMY1 reading its walks
for many seconds before printing "Changes here are not listed.". No check timed
a page, and `check-pangenome-graphs` opens only listed examples.

On the live site that day, from ada: the 12 listed HPRC examples pass, AMY1
fails (its note comes at 17 s) and LPA fails (nothing for 14 s, then only the
note). Both are fixed on main: a locus with lanes of its own is answered with no
walk read, and a window whose rows are withheld says so as soon as its walks are
read (1.5 s at LPA), while its graph is still being tried. A visitor who types
"LPA" gets the gene's 153 kb window, which opens in JBrowse only and never read
its walks; the wait was at the locus's own 130 kb window.

`pnpm check-launch-times` times the JBrowse launches themselves: a dog locus,
HPRC's CFHR and hg38's default session, on 4 cores with 80 ms added to a round
trip, against budgets half again the medians of 21 December 2026 (ada: every
track drawn in 2.3 s, the graph in 3.2 s, and 1.9 s). It runs after a deploy
beside the page check and takes about a minute. A JBrowse or plugin release
reaches these launches with no deploy here, so a slow one shows at the next.

On 23 December 2026 the dog launch's reopen stood at 2.1 to 2.2 s on ada against
its 2 s, so releases ended red with the site fine. Two training jobs begun after
the budgets were set held two of ada's cores. On lambda, idle and slower, seven
runs all took 2.2 to 2.3 s. Nothing one can take out was found: a reopen asks
the network for 9 of 141 files, waits on four round trips in turn (JBrowse's
page, the config, the plugin, the chromosome sizes) and spends 0.5 to 0.8 s in
JBrowse's start-up code, spread over many files. Time it on an idle ada before
changing the budget.

Left, in order:

- Every deploy now ends with it (`postsync` in `website/package.json`, after
  `deploy.sh` has waited for the CloudFront invalidation), on the HPRC page. A
  red run leaves the new release served: read it, then fix forward or
  `pnpm rollback`. By hand it exits 1; inside `run.sh` it only warns
  (`scripts/loadTimesAfterDeploy.sh`), telling slow loci from a crash before any
  tally, and run.sh writes that outcome into its RUN SUMMARY line and the body
  of its "Updates" commit. Nothing alerts on a red outcome there yet.
- The scheduled run is not wired. The config canary runs on GitHub's runners,
  where no locus has been timed; a budget guessed there would open false issues.
  Time a `workflow_dispatch` run first, then add a section to
  `config-canary.yml`.
- Budgets are first guesses (10 s to first content, 30 s to settle, 3 s for a
  note), measured on ada, which is faster than a visitor's laptop. Set them from
  a throttled run.
- The other datasets (dog, mouse, bovine, tomato, arabidopsis) have not been
  run.
- The wait after the rows is the drawing's own work, not reading. On ada (17
  December, `~/work/oneread-1217/`: `check.ts`, `cut.ts`, `prof.mjs`) a draw
  takes 4.9 s at LPA and MHC class II and 4.4 s at AMY1 (refused as too tangled,
  after a second try with the placed haplotypes alone). CPU profiles put it in
  gfa-tabix's cut (`walkRows`), bandage-core's `graphFromTables` and thread
  fold, and graph-fold; the stress layout takes under 0.1 s. Speeding those up
  is library work, under their release gates.
- Not worth doing, measured: one fetch shared by the two workers saves about 0.1
  s. Starting the graph's cut beside the rows read saves 0.1 to 0.8 s at the
  listed loci and nothing at MHC class II, KIR, CYP2D6 or FLNA, whose rows read
  widens the window. Its guess would hold: every HPRC locus asks for the
  header's 462 haplotypes less CHM13, and each figure is byte for byte the same
  with them sorted.
- Nothing here judges the picture. A naive-reader look at every locus's
  screenshot (`--out` writes them) before a deploy is the closest check.
