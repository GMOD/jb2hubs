---
name: protein-browser-plan
description:
  'What /protein-browser could show next beyond one structure: PDB entries side
  by side, one colour scale across map, 3D and legend, two-gene complexes, and
  Foldseek neighbours.'
---

# Protein browser: what could come next

The settled background is `agent-docs/reference/PROTEIN_BROWSER.md`, the two
verdicts these items rest on are
`agent-docs/architecture-decision-records/0005-protein-view-facets-and-molstar.md`.
Isoforms in one view, the first step, landed on 2026-11-11 ("Superposition" in
the reference). What the plugin can color a residue by is in
`~/src/jbrowse-plugin-protein3d/docs/per-residue-values.md`.

**Goal.** The page's distinctive feature is that each residue maps to a codon,
so the test for every item below is whether it uses that mapping: what an edit
does to the protein, what differs between isoforms, which chain of a complex is
which gene.

**Rules for every item**

- Nothing per-gene is hand-written. A chip names a gene, a focus and at most an
  edit; every sentence is computed.
- No new control on the default page. New facts go in the "More about residue N"
  fold or on a tooltip; new state goes in the url.
- The arithmetic runs on the launched transcript (`launched` in
  `ProteinLaunchCard.tsx`), never `structure.transcript`: a Pfam seed pins the
  translation its query row was cut from.

## Entries side by side (page small, waits on a small plugin change)

Overlay cannot show several PDB entries of one protein with different ligands or
conformations (BRAF 1UWH against an active-state entry). Tile ProteinViews
through the workspace tree, which already nests branches: same `feature`, same
`connectedViewId`, same `encoding`, `showAlignment` and `showProteinTracks` off
per cell, two cells beside the genome column at 1400 px. Each cell draws the
same legend; hide the key when `showAlignment` is off, or ask the plugin to.
Genome and MSA hovers already reach every tiled view; structure → other
ProteinView does not, as of protein3d 5.7.0. Plugin change:
`connectedHoverTranscriptPos` (`src/ProteinView/connectedHover.ts`) reads the
genome view's hover and MsaViews' `connectedHoverHighlights` by
`connectedViewId`; add ProteinViews' `hoverGenomeHighlights` as a second source,
about 20 lines and a test.

## One colour scale across map, 3D and legend (page only)

The map colours domains by InterPro accession, the structure by chain or pLDDT,
the MSA by identity: three scales for one protein. This waited on the plugin
until its `lookup` step took values from the session (protein3d 5.7.0 validates
it in `schema/ProteinView.schema.json`). The page can write InterPro's domains
in the map's palette:

- `transform`: a `lookup` whose `from.values` names each residue's domain, with
  `default` naming the rest
- `encoding.color`: that column, a `scale` with the domains' names as `domain`
  and the map's colours as `range`, and the `legend` title

Positions count on the launched translation, so the canonical's domains go
through `toTranslation` first. A superposed canonical (PAX6) is the view's
second structure, whose rows name `structure: 1`. The MSA's features and any
genome track are `lookup` sources too. The MSA's conservation is not one: the
plugin lists it as an idea
(`agent-docs/ideas/collections/one-encoding-every-view.md`).

## Two-gene complexes (plugin medium to large)

HBB and HBA1 both linked on 2HBS, TP53 and MDM2 on 1YCR, each chain hovering to
its own gene, both genes as one collapsed-exon genome view. A structure holds
one `feature` and maps one entity to it. A hover on the partner's chain names
its gene and accession, and a click offers to go to the gene, but the chain maps
to no codon (the plugin's `agent-docs/todo/hover-partner-chain.md`). A colour or
a mark reaches the partner by site (`B:11`). Loading the entry twice with
different features fails: a pointer picks one Mol\* model, the second copy never
receives a hover. Plugin feature: a per-transcript sub-model inside Structure
(feature, sequence, mapper, alignment, selection, variant effects). Build only
as the paper's demo; the single-transcript complex already works.

## Two species, each on its own genome (waits on a plugin release)

The overlay maps every species to the query's transcript, so a mouse residue
lights the human codon. Each model on its own gene, with a genome view each,
lights both: booted by hand on 2026-12-31 for TP53 on hg38 and mm39 through the
merge API, R248 and R245 marked on both genomes. It waits for protein3d to pair
residues of two transcripts by alignment ("Superposition" in the reference).

## Foldseek neighbours

p2s_mapper has the Foldseek client and the plugin's launch dialog uses it, and
the page does not expose it. Structure-based neighbours would be another
alignment source where sequence orthology fails (the PANTHER-only taxa), but
Foldseek runs as an async job and would need a button, if offered at all.

## Order

The colour scale first, since it needs only the page. Ask the plugin for the
side-by-side hover, then build that; complexes only for the paper.
