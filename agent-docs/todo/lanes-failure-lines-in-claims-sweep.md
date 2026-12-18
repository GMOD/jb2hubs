---
name: lanes-failure-lines-in-claims-sweep
description:
  The lanes fold's three failure lines are in none of the claims sweep's
  templates, so a wording change there goes unchecked.
metadata:
  category: ready
  area: website
  first_move:
    'Check whether the claims sweep in gfa-to-tabix can reach a failed lanes
    fold before adding its lines to templates.tsv.'
  order: 6
---

# The lanes fold's failure lines and the claims sweep

A failed lanes fold (`pangenomeLanesFrame.ts`) shows one line in place of the
frame and drops the fold's captions, which describe bands and genes it did not
draw: "The site's data has no lanes for this window." where the config, read
with `cache: 'no-cache'`, has no lanes track of the name asked for, and "The
lanes did not draw: …" or "The lanes did not draw in N s." otherwise.

Left: the claims sweep's `templates.tsv` in gfa-to-tabix lists none of the three
lines. Check whether the sweep can reach a failed fold before adding them.
