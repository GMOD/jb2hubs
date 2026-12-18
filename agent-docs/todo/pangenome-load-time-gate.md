---
name: pangenome-load-time-gate
description:
  check-pangenome-load-times times every pangenome locus in a browser and is
  not yet part of any deploy or scheduled run. LPA fails it on the live site,
  and the page still reads each window's walks twice.
metadata:
  category: ready
  area: website
  first_move:
    'Give LPA the answer it ends with before any walk read, then add the check
    to the deploy and to the config canary.'
  order: 2
---

# The load-time check is not yet a gate

`pnpm check-pangenome-load-times <site>` opens every locus of a dataset, on the
example list or off it, with an empty cache, and fails one that is slow to show
anything, slow to settle, or that makes a visitor wait for a note saying a
thing is not shown. Its header states the rules and its budgets.

It was written on 17 December 2026 after the owner found AMY1 reading its walks
for many seconds before printing "Changes here are not listed.". No check timed
a page, and `check-pangenome-graphs` opens only listed examples.

On the live site that day, from ada: the 12 listed HPRC examples pass, AMY1
fails (its note comes at 17 s) and LPA fails (nothing for 14 s, then only the
note). AMY1 is fixed on main: a locus with lanes of its own is answered with no
walk read.

Left, in order:

- LPA: the page should know before reading that its changes are not listed.
  A flag on the locus is enough only with a check that reads the walk file and
  fails where rows or a graph would show; `check-pangenome-graphs` opens listed
  examples only, so it does not hold AMY1's or LPA's case today.
- Wire the check in: after the deploy against the new release, and on the
  schedule the config canary runs on. It needs a served site, so it cannot run
  before the build.
- Budgets are first guesses (10 s to first content, 30 s to settle, 3 s for a
  note), measured on ada, which is faster than a visitor's laptop. Set them
  from a throttled run.
- The other datasets (dog, mouse, bovine, tomato, arabidopsis) have not been
  run.
- The rows read and the graph drawing each read the window's walks, in two
  workers (`pangenomeWalkForms.worker.ts`, `pangenomeGraphLayout.worker.ts`).
  One read shared between them would cut the wait on every heavy window; KIR
  and MHC class II take 8 s and 7 s to show anything.
- Nothing here judges the picture. A naive-reader look at every locus's
  screenshot (`--out` writes them) before a deploy is the closest check.
