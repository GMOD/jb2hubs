---
name: lanes-failure-plain-reload
description:
  A lanes fold whose config is behind the page now shows a plain reload line,
  but the caption above it still describes bands that are not drawn, and the
  line is not in the claims sweep's templates.
metadata:
  category: ready
  area: website
  first_move:
    'Hide the fold\'s about paragraphs in PangenomeLanesFold.tsx once the frame
    has failed.'
  order: 5
---

# What is left of the plain reload line

`pangenomeLanesFrame.ts` shows "The lanes need a newer copy of the page data.
Reload the page." when the lanes page reports a config with no lanes track of
the name the page asks for. Its tests hold the line and that the raw error
arriving after it does not replace it. The case has not been opened in a
browser since the change; the old-config shots are on ada under
`amy1-copies/shots/g8-oldcfg/`.

Left:

- The fold's caption paragraphs and its "genes drawn" line stay above and below
  a failed frame, describing bands that are not drawn.
- The claims sweep's `templates.tsv` in gfa-to-tabix lists neither this line
  nor the two "The lanes did not draw" lines. Check whether the sweep can reach
  a failed fold before adding them.
