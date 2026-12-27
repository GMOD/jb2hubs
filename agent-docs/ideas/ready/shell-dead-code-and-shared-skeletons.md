---
name: shell-dead-code-and-shared-skeletons
description:
  The liftOver loop and the upload tail exist once per pipeline; fold each into
  one helper.
---

# Shell skeletons both pipelines repeat

- The liftOver list/process/stamp loop.
- The upload-then-invalidate tail of the two `uploadAll.sh`.

The derivation scripts and the two `textIndex.sh` were folded on 2026-12-27
(`ucsc2jbrowse/deriveTables.sh`, `lib/textIndex.sh`).

`pangenome-build/` is dead code of the same kind; retiring it is filed in
`agent-docs/ideas/collections/pangenome-followups.md`.
