# Pangenome pages

Read `agent-docs/reference/PANGENOME_PAGES.md` before adding to a page: the loci
table and the embedded jbrowse-web were taken out on purpose. The data side is
`PANGENOME_PORTAL.md` beside it.

- **Run `pnpm --filter website2 generate-lanes-page` before `astro dev`** when
  `predev` is skipped: the lanes fold frames `public/pangenome-lanes/`, which is
  built, not committed, and 404s until then.
- **Import the GPL `@jbrowse/bandage-core` only from
  `pangenomeGraphLayout.worker.ts`**, which only `PangenomeGraph.tsx` starts,
  and keep it out of `hubtools`.
- **Cite a paper that states each known allele's claim**, and read its span and
  carriers off the walks, or the sidecar for a graph without them.
- **List every new page string in the claims sweep's `templates.tsv`**
  (GMOD/gfa-to-tabix, `docs/walks-container/checks/claims-sweep/`) before a
  deploy. The deploy's claims gate runs that repo's `origin/main` and fails on
  an unlisted string, or on a check that counts by class, so a page can pass
  here and block `run.sh`.
- **Carry a visible change to the pangenome tutorials** in jbrowse-components
  (`website/docs/tutorials/pangenome_*.md`).
