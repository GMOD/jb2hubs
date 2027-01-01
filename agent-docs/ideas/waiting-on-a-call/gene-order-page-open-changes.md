---
name: gene-order-page-open-changes
description:
  What the 2026-11-21 review of /conserved-gene-order left open after its picks
  shipped - a self-widening window, rows oriented against their neighbours, and
  smaller fixes. Each changes what the page shows, so each waits on Colin's pick
  from renders.
---

# /conserved-gene-order: changes the review left open

The review's picks D (the assembler reads every neighbour NCBI finds), A (layout
fixes), B (reference row first, genes in reference columns) and C (one caption
line) are on main (`bcc6b378f04e`, `944888844cba`), and the order-kept count is
gone (`238ac0080933`). The review page is
https://claude.ai/artifact/QzXzHeYZsoCxKj4BYJ1SgD; its verified bug list and
measurements are in
`git show f6988c9b7cb8:agent-docs/handoffs/conserved-gene-order-review.md`.

## Waiting on a pick

- **A window that widens by itself,** replacing the "Search window" control.
- **Rows oriented against their neighbours,** not the reference, so two rows
  with one arrangement do not draw as mirror images. `isInverted` ignores
  strand: 223 NF1 species draw mirrored. Picking the orientation with fewer
  signed breakpoints takes NF1's crossings over all species from 356 to 33 and
  TP53's from 402 to 718.

## Smaller, no pick needed

- 138 tab stops in TP53's figure (769 in NF1's at 80 species and 20 neighbors).
- Tooltips name sequences by RefSeq accession; the "pygmy chimpanzee" label.
- Cached answers carry no build date.
- Neighbours are taken by midpoint distance, not per side (TP53 7 left, 3
  right).
- The code cleanups in section 6 of the review page.
