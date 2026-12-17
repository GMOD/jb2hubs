---
name: lanes-failure-plain-reload
description:
  When the lanes fold cannot draw because the page and its config are out of
  step, it shows "The lanes did not draw:" followed by the raw error, which
  names a config URL and internal track ids. Say plainly that the view needs a
  newer copy of the page data and ask the visitor to reload.
metadata:
  category: ready
  area: website
  first_move:
    'Tell the config-mismatch throw in lanesConfig apart from other failures in
    pangenomeLanesFrame.ts and give it its own plain line.'
  order: 5
---

# A plain line when the lanes fold cannot draw for a stale config

`website/src/pangenome/pangenomeLanesFrame.ts` shows any lanes failure as
`The lanes did not draw: ${event.message}`. When a page that has AMY1's lanes
reads a config without its ribbon track, which happens when a browser has cached
the old `hprc-grch38/config.json`, the line reads:

> The lanes did not draw: https://jbrowse.org/pangenome/hprc-grch38/config.json
> has no MultiWaySyntenyDisplay on a track hprc_amy1_ribbons

It fails visibly, and only AMY1 is affected. The 12 other examples drew normally
in the same test (ada `amy1-copies/shots/g8-oldcfg/`). But the line names a URL
and internal ids, and the caption above it still describes bands that are not
drawn.

The fix: recognise this case and show a plain line that says this view needs a
newer copy of the page data and asks the visitor to reload, with a test beside
the existing ones in `pangenomeLanesFrame.test.ts`. The new string goes into the
claims sweep's `templates.tsv` in gfa-to-tabix. It was left out of the AMY1
launch because, after the launch's 24-hour wait between publishing the config
and deploying the page, almost no visitor should see it.
