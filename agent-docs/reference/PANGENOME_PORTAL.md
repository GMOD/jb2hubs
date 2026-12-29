---
name: pangenome-portal
description:
  The data side of /pangenomes — how the human, mouse, cattle, Arabidopsis, fly
  and rice graphs are built and published by one approach, which routes each
  graph can serve, and the measurements behind the haplotype forms. Read before
  touching a pangenome dataset, config or sidecar.
---

# Six pangenomes, one approach

The page side (launches, the box, the lane rules) is in
`agent-docs/reference/PANGENOME_PAGES.md`. ADR
`agent-docs/architecture-decision-records/0006-pangenome-configs-stay-in-this-repo.md`
records why the configs are kept in this repo. Open work is in
`agent-docs/ideas/collections/pangenome-followups.md`.

How each hosted graph file was built (source, builder, command, size, sha256) is
in `website/pangenome-config/hosted-files.tsv`, one row per file. Build facts
below that disagree with it are stale.

**A graph file is out of date when a gfa-to-tabix release after the one in its
row changed the output of its kind**, as gfa-to-tabix's
[output-changes.tsv](https://github.com/GMOD/gfa-to-tabix/blob/main/docs/output-changes.tsv)
says. `pnpm check-hosted-files` holds every file that a config, a tutorial, a
page or a script reads to that, here and in jbrowse-components, and holds what
reads it to the versions that table names. `hosted-files.yml` runs it daily and
opens an issue, and `upload.sh` refuses a config that would start to read such a
file.

- **To bring a file up to date**, rebuild it from its row, or with
  gfa-to-tabix's `scripts/build-hosted-graphs.sh` where that has the graph.
  Other bytes get a new name, a row and a line in their folder's README. The
  same bytes need only the new version in their row
- **To let one fail for now**, add a line to `hosted-files-exceptions.tsv`: the
  file's url, or that of the config that reads it, what may fail, such as the
  release whose change it lacks, and the reason. The check fails on a line that
  nothing needs any more, so it goes in the commit that switches a config to the
  rebuilt file

`known-variants.yml` holds the live graphs every six hours to the variants we
know, in gfa-to-tabix's
[known-variants.tsv](https://github.com/GMOD/gfa-to-tabix/blob/main/scripts/check-deletions/known-variants.tsv):
the true deletions and inversions are drawn, and none of the false ones we once
drew. It opens an issue. Add a row there for every variant found drawn wrong.

The configs read no file from hgdownload: `copyUcscFiles.sh` beside them copies
the UCSC reference 2bits, sidecars and bigBeds they name to
`jbrowse.org/demos/ucsc/`, under UCSC's own paths (dog's 2bit was already at
`demos/dog10k/`). On 2026-12-23 hgdownload refused ada and a pangenome release
waited on it. ADR 0003 still keeps every other assembly's 2bit at UCSC.

## Three routes off one graph

A graph reaches a reader through three routes, which differ in what they can
show:

| route                   | artifact                                            | what it can show                                                              |
| ----------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------- |
| BED projections         | `graph`, `bubbles`, `alleles`, the `fold10000` tier | browse by locus, hover sync, the coarse tier above 150 kb                     |
| reference-projected VCF | `vg deconstruct` / vcfwave / `mgutils merge`        | the multi-sample matrix and the structural forms                              |
| query-time walks        | walk files (`gfa-to-tabix --walks`)                 | the above **plus the haplotypes through each node and each haplotype's path** |

rGFA and a P/W-line GFA differ only in how they encode coordinates: rGFA states
`SN`/`SO`/`SR` per segment, and a path GFA states the same thing in path order.
One normalized BED pair therefore serves both, and `GfaTabixAdapter`
reconstructs a synthetic rGFA from it. jbrowse-components'
`agent-docs/reference/PANGENOME_GRAPHS.md` is the authority for the graph half.

**Every adapter in this stack is defined in the graphgenomeviewer plugin**:
`GfaTabixAdapter`, `MinigraphBubbleAdapter` and `GfaWalksSyntenyAdapter`, none
in core. The plugin boots only on jbrowse-web `main`, so every launch targets
`JBROWSE_BASE` (`main`), and pointing that at a release turns every graph launch
into an error page. Run `pnpm check-pangenome-launches --host latest` before
pointing it at a release (`website/CLAUDE.md`).

## The file set every graph publishes

Each of the six graphs publishes the same files under the same suffixes,
range-served:

```
<prefix>.graph.bed.gz            <prefix>.bubbles.bed.gz
<prefix>.fold10000.graph.bed.gz
```

- The `.graph.bed.gz` files are gfa-to-tabix's format 2, nodes and links in one
  file, which the configs read with `"format": 2`. HPRC's graph track reads the
  base-level graph's walk file instead, and past its `coarse` handover the
  `.fold10000` tier, which is folded from `sv.gfa`, so zooming out past about 1
  Mb on a 1000 px view swaps the base-level graph for the SV-resolution one
- The format 1 `.segs.bed.gz` and `.links.bed.gz` pairs moved to
  `s3://jbrowse.org/archive/demos/` on 2026-10-30, in the Deep Archive storage
  class. Each dataset's README in jbrowse-components' `demos/` lists them

| dataset     | prefix                                              |
| ----------- | --------------------------------------------------- |
| human       | `demos/hprc/hprc-v2.1-mc-grch38`                    |
| mouse       | `demos/mouse_pangenome/mouse-mm39-minigraph`        |
| bovine      | `demos/bovine_pangenome/bovine-arsucd12-minigraph`  |
| arabidopsis | `demos/arabidopsis_pangenome/arabidopsis-tair10-mc` |
| fly         | `demos/fly_pangenome/fly-dm6-mc3`                   |
| rice        | `demos/rice_pangenome/rice-agis1-mc`                |

Each graph's build script in jbrowse-components (`build_mouse_pangenome.sh` and
the like) builds its projections. The `.fold10000` tier is each graph with
variants under 10 kb folded into the reference, the same fold the plugin runs on
what it draws, so the picture stays the same across the handover at 1000 bp per
pixel (18f37b8). The `.tier10000` files, one node per bubble, came from the
retired `build_bubble_tier.sh`. Mouse, bovine and Arabidopsis's moved to the
archive with the format 1 pairs. Human's stays hosted, because a
jbrowse-components figure draws it.

## The conventions they share

| dimension              | rule                                                                                                 |
| ---------------------- | ---------------------------------------------------------------------------------------------------- |
| bucket prefix          | `demos/<species>_pangenome/`; human keeps `demos/hprc/`                                              |
| basename               | `<dataset>-<ref>-<method>`, versioned iff upstream is                                                |
| rGFA                   | published beside the BEDs, since it makes them reproducible                                          |
| assembly block         | TwoBit plus the reference's mirrored sidecars, `chr` refnames (Arabidopsis uses the GenArk assembly) |
| tier trackId           | `<p>_minigraph_tier`                                                                                 |
| config source of truth | `website/pangenome-config/<name>.json`, published by `upload.sh`                                     |
| build script           | committed in jbrowse-components `scripts/` (`build_mouse_pangenome.sh`, `build_bovine_pangenome.sh`) |

**The human assembly block uses `chr` refnames because the graph does.** The
earlier sequence, `hg38.prefix.fa.gz`, had bare-numeric refnames, while all 195
of the graph's GRCh38 stable names are `chr`-prefixed, so `assemblyNameToPanSN`
composed `GRCh38#0#1` against a file holding only `GRCh38#0#chr1`.

**The `hg38` and `hs1` trackIds still say v2.0 on purpose.** Published links and
saved sessions name them, and a renamed trackId raises no error: the track never
opens. Names and descriptions moved to v2.1, because an id makes no claim about
the version.

## Bumping a dataset version

`pnpm check-pangenome-assets` resolves every adapter url in
`website/pangenome-config/*.json`, asserts each config is served at the url the
site links byte-for-byte as committed, and reports a newer published upstream
version as STALE. `run.sh` runs it in `gate_pangenome_configs` (with
`--allow-unpublished`, since the run publishes next, so a config or data file in
the tree and not in the bucket is reported, not failed) before `upload.sh`, on
the staging path too. A config here falls out of date when upstream pushes,
which no push-triggered CI in this repo can see, so this check is the only one
that reports it.

- **Probe the new version's urls instead of substituting strings.** HPRC v2.1 is
  one directory deeper than v2.0, under `/v2.1/<basename>/`.
- **Bump the config and the page's download tables together.**
- **`check-pangenome-launches --local` answers each config url with the working
  tree file**, so a bump is tested before `upload.sh` runs.

## Carriage: which graphs record the haplotypes through each node

A graph that records haplotype paths can list, for each node, which haplotypes
walk through it. That list tells "this allele exists somewhere in the panel"
apart from "these 7 of 19 strains have it". The plugin renders the list as
`carriedBy`; `pggb_gfa_to_bed.py` writes it into the BED as `SM:Z:`, and the GFA
parser reads it into `GraphNode.samples`.

rGFA's `SR` rank is a different thing. It records the construction generation at
which minigraph added a segment, so it can say "first seen in the Nth assembly
processed" and nothing about which other assemblies have the segment. The bovine
README writes "never carriage" about its `firstSeenIn` column for that reason.

Whether a graph can give the per-node list depends on whether it records
haplotype paths:

- **human: yes.** The minigraph-cactus graph has 464 haplotype walks, which
  `gfa-to-tabix --walks --gaps` indexes on GRCh38 as
  `demos/hprc/hprc-v2.1-mc-grch38.gapmarks.GRCh38.walks.gz` (walk format 8, by
  gfa-to-tabix 6.8.0). `gapmarks` in a file's name says that it marks the gaps
  in the assemblies: a haplotype's line stops at a run of N, and the pages give
  the haplotype no call across one. `inside` says that in a bubble file the
  bubbles inside stand for one that only haplotypes with such a gap make. A file
  with other rows gets a new name, so deployed pages go on reading the file they
  were built on, and `hprc-v2.1-mc-grch38-f8.GRCh38.walks.gz`, which marks no
  gap, stays hosted. The untagged `hprc-v2.1-mc-grch38.GRCh38.walks.gz` is the
  same bytes as that one, for the jbrowse-components tutorials that name it.
- **bovine: yes, in the callset only.** The Zenodo source GFA has 12 P lines per
  chromosome (`Zenodo/minigraph/10.gfa`: 1 H, 15,349 S, 21,854 L, 12 P), on disk
  under `/mnt/sdb/cdiesh/bovinePangenome/Zenodo/minigraph/`. The BEDs went
  through the reconstructed rGFA and `gfatools gfa2bed`, which drops `SM:Z:`, so
  their `firstSeenIn`/`discoveryRank` is P-line order. `vg deconstruct` over the
  same GFAs gives the callset its per-breed genotypes.
- **mouse: no, because the graph has no paths.** A line-type census of the 3.3
  GB `mouse-mm39-minigraph.rgfa` finds `H`, `S` and `L` lines only, with zero P
  or W lines. `minigraph -cxggs` emits no haplotype paths, so `firstSeenIn` is
  construction order. `~/mousePangenome/createMousePangenome.sh`
  (cactus-pangenome over the same 19 assemblies, which emits paths) never ran:
  its `cactus.log` is 148 bytes from 2026-03-21.
- **Arabidopsis: yes.** Its Minigraph-Cactus graph's walk file
  (`arabidopsis-tair10-mc.gapmarks.TAIR10.walks.gz`) holds all 26 accessions.
  The minigraph graph beside it has no paths, for mouse's reason.
- **fly: yes**, since its Minigraph-Cactus rebuild (2026-12-14): 29 haplotype
  walks, which `gfa-to-tabix --walks` indexes on dm6 as
  `demos/fly_pangenome/fly-dm6-mc3.gapmarks.dm6.walks.gz`.
- **rice: no**, for mouse's reason, and its sidecar recovers carriage by mapping
  each assembly back onto the graph (below).

## SV resolution is the target, not base level

The six graphs serve the graph route at the same resolution, SV level, from a
minigraph rGFA. The HPRC tutorial reads `sv.gfa` (`*.sv.gfa.gz`, 842 MB) and
deliberately skips the base-level `*.gfa.gz` (63 GB): "the `sv.gfa` is the graph
route; the VCF is the variant route." The sizes agree. The projections take
about 9.6 bytes a segment (bovine 425,796 segments → 4.07 MB; mouse 1,321,274 →
12.3 MB), so human's 6.69 MB `segs.bed.gz` holds on the order of 700,000
segments, where a base-level 464-haplotype graph has several hundred times that.
`SV_FILTER` in `pangenomeLinks.ts` (`alleleLength(feature)>=50`) shows only the
structural tier anyway.

A base-level bovine graph would come from `Zenodo/cactus` or `Zenodo/pggb` (29
files each, 26.1 GB and 23.7 GB, never extracted). It would make cattle more
detailed than the HPRC reference implementation, on a route that implementation
declined.

## Which routes each graph serves

|             | graph route                  | variant route                                   | walk route                                       |
| ----------- | ---------------------------- | ----------------------------------------------- | ------------------------------------------------ |
| human       | the base-level walk file     | HPRC `wave`, split and filtered here            | the walk file                                    |
| bovine      | Leonard et al. minigraph     | `vg deconstruct`, run here                      | a minigraph walk file, from the graphs' P lines  |
| mouse       | built here                   | `minigraph --call`, run here, unpublished       | a minigraph walk file, each assembly mapped back |
| arabidopsis | Minigraph-Cactus, built here | the graph's `wave` VCF, split and filtered here | the walk file                                    |
| fly         | Minigraph-Cactus, built here | the graph's `wave` VCF, split and filtered here | the walk file                                    |
| rice        | Minigraph-Cactus, built here | the graph's `wave` VCF, split and filtered here | the walk file                                    |
| dog         | Minigraph-Cactus, built here | the graph's `wave` VCF, split and filtered here | the walk file                                    |

Fly publishes its `minigraph --call` VCF in the Files table but wires no
`graphVcf`: its merge2vcf records carry lengths only in INFO/ALEN, which the
matrix's length filter does not read.

The minigraph walk files come from jbrowse-components' build scripts, which
write them for its tutorials. The mouse, cattle and tomato configs' graph tracks
read them, and HPRC's reads its base-level walk file, so a graph launch draws
each assembly's path; those datasets carry no `walksUrl`, so the page's own
graph waits for the Minigraph-Cactus rebuilds, which dog has had since
2026-12-13, rice and fly since 2026-12-14 and Arabidopsis since 2026-12-15
(`agent-docs/todo/walks-and-genes-for-every-pangenome.md`). Until each lands it
stays on `ON_MINIGRAPH` (`website/src/pangenome/pangenomePipeline.ts`), a list
that only shrinks; CI holds every other dataset to the walk dataset's shape
(`PANGENOME_PAGES.md`, "One pipeline, held before it ships").

**The bovine callset** came from `vg convert -g <chr>.gfa -p` and
`vg deconstruct -p HER -a` per chromosome. On `25.gfa` (43.9 MB) the two took
1.6 s and 0.42 s and gave 2,593 records with `AF` and a GT column per assembly
(`ANG BIS BRA BSW GAU HIG NEL OBV PIE SIM YAK`); the whole corpus extrapolates
to about two minutes. `deconstruct` names CHROM after the path it was given, so
rename the P line to the PanSN form first (the mapping `gfa_paths_to_rgfa.py`
applies), and one rule then names both files' sequences. Its genotypes are
haploid, so `graphVcf.phased` is unset there.

**The map's sidecar needs a per-haplotype callset**, and every dataset without a
walk file has one. The mouse and rice graphs record no paths, so their callset
comes from mapping each assembly back onto the graph with
`minigraph -cxasm --call`, as jbrowse-components'
`scripts/build_minigraph_paths.sh` runs it.

- **Arabidopsis's minigraph callset is the walk file's cross-check.**
  `/mnt/sdb/cdiesh/arabidopsisSvStates/arabidopsis-tair10-minigraph.vcf.gz`
  holds the 26 accessions mapped back onto the minigraph graph with
  `minigraph --call`, merged with `mgutils.js merge` and
  `mgutils-es6.js merge2vcf -r0`; it is not published. Its carriers agree with
  the walk file's at RPM1, RPS5 and FLC's alleles, and both keep TAIR10's
  structure at RPP5 and RPP1 in Col-0.6909 alone.
- **`merge2vcf` writes a header that bcftools cannot sort**: `END` and `AN` go
  undeclared, so htslib reads `END` as a string. The build declares both in the
  `##` lines it hands the merge, which `merge2vcf` passes through.
- **Mouse has one** (`buildMouseSvStates.sh`, published 2026-10-21). It calls
  each strain's chromosome against that chromosome's graph in
  `/mnt/sdb/cdiesh/mousePangenome/graph/`, 379 small jobs in place of 19
  whole-genome ones, into `/mnt/sdb/cdiesh/mouseSvStates/`; the VCF is not
  published.

## The walk route

The walk lanes track (`hprc_v2_1_walk_lanes`, `GfaWalksSyntenyAdapter`) has read
the walk file since 9b7c06e, at 5 requests a window where a gbz-base track took
23 to 57, and the focused row's graph has cut it since 2026-10-19. The config's
gbz-base track went the same day. gfa-to-tabix's `docs/gbz-comparison.md`
compares the two formats on HPRC v2.1.

## Which haplotypes a window opens on

`structuralForms` (`pangenomeSvStates.ts`) groups a window's haplotypes by their
states in the walks, or in the sidecar for a graph without a walk file, and
`structuralPanel` (`pangenomePanels.ts`) keeps one per form, commonest first:
every form where there are at most `COMPLETE_PANEL_SIZE` (10), and the commonest
`PANEL_SIZE` (8) otherwise.

**The view's height sets those numbers; load time does not**, measured
2026-09-17 on ada. Warm AMY1 launches settle in about 5.0 s at 8 and 9 lanes,
5.2 s at 12 and 5.2 to 5.5 s at 16. Each lane adds about 53 px. Eight lanes and
the reference end 760 px down a 1440×900 window, and ten end at 865 px, inside a
1080p window.

**The commonest forms, not the most different ones.** A rule taking each time
the form farthest from those taken spread the rows wider at LPA (+23 to +134 kb
against +46 to +90) and chose the same rows at KIR and CYP2D6 (2026-12-25). LPA
is withheld, and rows picked for difference hold fewer haplotypes, so windows
shown today would fall under the nine-in-ten rule. Three reviews also turned it
down for `@gmod/gfa-tabix` and ggbandage: sorting `bandage-haplotypes --table`
by length and taking evenly spaced versions reaches the same ends.

**Any member of a form can stand for it**, since every member draws the same
structure, so the panel picks the alphabetically first whose lane would draw
gene models. Every HPRC haplotype has an annotation since HG002 gained Liftoff's
(2026-10-30), so HPRC declares no `haplotypesWithoutGenes`; the field stays for
a dataset whose lanes lack some.

**A haplotype counts as not placed only when it has no call at any row of the
window.** One missing at some rows and called at others forms a form of its own,
"not aligned at N sites".

## Per-haplotype gene models

HPRC's release 2 CAT annotation has to be rehosted: each file on S3 is plain
gzip in gene order, so no index can be built over it where it is. Rehosted as
CAT publishes it, one haplotype is 129 MB bgzipped, 59 GB for all 462, and
nearly all of that is not gene models. CAT keeps ~5 transcripts per gene and
repeats a ~30-field attribute block on every exon and CDS row, 3.3 million of
them. Measured on HG00097#1 on 2026-09-17, the same transcripts as BED12 are 14
MB, one transcript per gene 3.4 MB, and one per protein-coding gene 1.5 MB;
bigBed came out larger than bgzipped BED at every size. A lane draws one model
per gene, so `buildHprcGenes.sh` publishes the 3.4 MB form for every haplotype,
~1.6 GB in all. Projecting hg38's genes through each lane's alignment would need
no hosting, but it is viewer work and would miss the genes a haplotype has that
the reference lacks.

The lanes drew wrong genes at the portal's GSTM1 example until 2026-10-16,
because the reduction kept CAT's choices. It now applies rules of its own
(`website/src/pangenome/build/pangenomeGeneModels.ts`), reading GENCODE v48, the
release CAT projected (all 378,248 source transcripts in HG00097#1 match v48 at
their version):

- **The model is the Ensembl canonical transcript's projection.** CAT carries no
  canonical tag, and the old rule, the longest coding sequence, picked
  GSTM2-204, which liftoff stretched to 23 kb.
- **A gene with no symbol is dropped**: 38,928 of HG00097#1's 82,851 genes,
  mostly lncRNA named by an ENSG id. A lane keeps ~44,000 genes, ~2 MB.
- **Two coding genes stacked on the same coding exons**, whose source
  transcripts lie apart on GRCh38, keep the gene the graph places there. The
  converter cuts `hprc-v2.1-mc-grch38.gapmarks.GRCh38.walks.gz` over each
  stacked gene's GRCh38 span and keeps the gene whose span the haplotype's walk
  crosses at the model. A haplotype has 6 to 13 such stacks, mostly IG segments,
  OR4F, GAGE, POTE and HLA-DRB.
  - The converter and `generatePangenomeLocusGenes.ts` read every abridged walk
    in full (`expand`). Unexpanded, the HLA-DRB locus cut split 519 walks at
    their summary rows and ran their windows past where they rejoin GRCh38
  - CAT labels such a projection `ortholog`, with no paralog or poor-alignment
    class, and its alignment goodness (the GFF3 score column) reads 100 or 1,000
    wherever CAT did not align the projection itself, so no threshold on it
    picks the right gene at both known stacks.
  - In HG00097#1, which lacks GSTM1, CAT put GSTM1 on GSTM2's exons at 93.4%
    beside GSTM2 at 100, and GSTM2 has to stay.
  - On 113 haplotypes' DRB1, CAT put DRB5 at 100 beside DRB1 at 91.6-92.7%, and
    DRB1 has to stay. The graph puts GRCh38's DRB1 onto the real DRB1 in all
    113, so all 462 DRB1 copies read DRB1, where 349 did before. The truth for
    that count is the best-aligned of GENCODE's 13 DRB transcripts across
    GRCh38's eight MHC haplotypes.
  - In the 2026-10-17 rebuild the rule renamed 1,427 stacked models outside DRB
    and GSTM, and no locus lost its model. The graph's name matched the contig's
    chromosome in all 327 renames that moved a gene between chromosomes on a
    placed contig (215 of them OR4F5 to OR4F17 on chr19), and matched the IGK
    cluster the copy sits in, judged by distance from IGKC, in 463 of 465.
  - Where the graph places both or neither, or holds no walk of the haplotype
    (HG00272's two), both models stay, named as CAT names them.
- **A gene GRCh38's primary assembly lacks gets a model from a row in
  `pangenomeLocusGenes.ts`.** CAT projects only GENCODE's primary annotation, so
  GSTT1 and LILRA3, which GENCODE annotates on alt contigs, had no model on any
  haplotype.
  - `generatePangenomeLocusGenes.ts` cuts the walk file over a GRCh38 window
    over the stretch that holds the gene, reads each haplotype's stretch of the
    walk from its HPRC assembly, and splices the alt-contig transcript onto it
    with minimap2. The model replaces any CAT model of the family it overlaps.
  - GSTT1 gets a model in 213 of the 460 annotated haplotypes in the graph and
    LILRA3 in 359, the same haplotypes whose walk holds the 54 kb insertion at
    chr22:24,001,842 and the 6.7 kb one at chr19:54,297,005, at a median 99.90%
    and 99.94% identity over the transcript.
  - HLA-DRB3 and HLA-DRB4 are alt-only too. The `hla-drb` row takes the walk
    across the stretch between DRB9 and DRB1, where a DR haplotype keeps its
    second expressed DRB gene, and names each copy by the best-aligned of
    GENCODE's 13 coding DRB transcripts: 188 DRB3, 127 DRB4 and 75 DRB5, one in
    each of 390 of 462 haplotypes, none named DRB1. Before it a DRB3 copy read
    DRB5 (189 of 189) and a DRB4 copy DRB5 (97 of 126) or DRB1 (29).
  - Checked against 1000 Genomes' HLA types, whose DRB1 groups imply the second
    gene (DR51 DRB5, DR52 DRB3, DR53 DRB4, DR1 and DR8 none): 102 of the 103
    typed samples carry exactly the copies their two DRB1 types imply. HG03139
    (DRB1\*08:04, \*15:03) has no DRB5 model, which its \*15:03 implies.
  - The KIR locus lists every KIR gene as a candidate, since the best-aligned
    one names each copy: 4,445 models in 462 haplotypes, 265 of them the A
    haplotype in full (2026-12-25). `checkHprcKirNames.py` holds them to
    IPD-KIR's alleles before they are published: 4,439 agree, and the other six
    align at 96.1 to 98.7% and look like hybrids of two genes. HG00272 has no
    walk, so two of its names stay wrong. CAT had called one KIR2DS3 KIR2DL1 on
    51 of 98 haplotypes and KIR2DS4 on 30, and KIR3DS1 KIR3DL1. minimap2's `-G`
    is 10 kb there: at its default a KIR2DS5 took its first exon from the gene
    29 kb before it, and KIR2DS3 named the copy.
  - DDT and DDTL overlap at their ends, on opposite strands, so hits and CAT's
    models are compared a strand at a time (2026-12-28). With both strands
    together DDT hid DDTL. The eight loci listed before give the same 9,719
    models either way.
- **A gene that CAT v1.3 leaves out or cuts short is added from GRCh38's model,
  with a score of 1** (`pangenomeMissedGenes.ts`, 2026-12-28). A haplotype's
  walk crosses about 68 coding genes that its file lacks, CDK12 on 400 of 462
  haplotypes, and the lanes drew most of them as a gap. Of 119 on three
  haplotypes, HPRC's CAT v1.1 had 71. Of others CAT has only a piece, a short
  transcript where it lost the canonical one: NF1 was three exons with 41 coding
  bases on 398 haplotypes, and DMD a quarter of itself on 137.
  - A gene is looked for where the file has no coding model of its name with 98%
    of GRCh38's coding bases, which is what test 3 asks for.
  - A gene is added where five tests hold: the alignment limits of the loci
    above, no coding bases in a gene drawn there, a whole coding sequence, fewer
    differences from this gene than from any other place on GRCh38, and a gene
    of the same name there in HPRC's Liftoff annotation of the assembly.
  - Test 4 counts differences against every transcript and against every
    chromosome. An alignment to a chromosome drops SMIM11's first coding exon,
    which has 12 coding bases, and runs from SLC35E2B on into SLC35E2A. Against
    transcripts alone ZNF705D passes with the bases of the pseudogene ZNF705CP,
    because GENCODE annotates only part of that pseudogene.
  - minimap2 aligns sequence that a haplotype has more of inside an exon as an
    intron. `windowHit` keeps it in the exon where GRCh38's transcript has no
    intron near. ARMCX4 has one coding exon, and the 242 haplotypes whose files
    lack it have about 410 bases of a repeat there that GRCh38 lacks.
  - It adds 39,831 rows of 1,532 genes to 460 files, 92 to the median file.
    NA18747#2 gets 1,168, because CAT v1.3 annotates nothing on two of its
    contigs.
  - 24,577 of the rows took the place of 24,749 pieces: those in the same
    stretch of the haplotype's walk across the gene, not only those that the
    whole gene overlaps. 4,709 lay beside it. NF1's was of a transcript that
    starts 1.2 kb past the end of the canonical one, and RBFOX1's lay 420 kb
    away.
  - minimap2's longest intron is 200 kb unless it is told otherwise. DMD,
    RBFOX1, XKR6, SMYD3 and RANBP17 have longer ones and aligned in halves. For
    such a gene it is the length of the window, since a haplotype's intron can
    be longer than GRCh38's.
  - A lone exon of 100 coding bases that CAT names HLA-DRB5, on 69 haplotypes
    that have HLA-DRB4 in its place, is left out, because their walk crosses the
    gene 19 kb away. The same rule for every piece would take out real genes.
    5,650 more pieces of 328 genes lie off their gene's walk, among them MUC20's
    on 191 haplotypes and NBPF8's on 100. Others are not the gene they are named
    for: TIMM8A on 115 haplotypes without a chrX is the pseudogene TIMM8AP1, and
    MT-ND3 on 221 is mitochondrial sequence in a chromosome.
  - FGFR1's ninth intron starts with GA, and minimap2 skips four bases to start
    it at a GT. The exon before it ended four bases late, and test 3 refused the
    gene on 214 haplotypes. `windowHit` counts what an alignment skips beside an
    intron as intron, which gave 213 of them FGFR1 and changed none of the
    models of the loci above.
  - Of the 90 genes still missing most often, three haplotypes each were looked
    at. Most are drawn there under a twin's name (CT47A, OR4F16, DEFB107B), are
    lost in part or whole (KRTAP9-6, BTNL3), or are segments of antibody genes.
    MUC19, missing on 400 haplotypes, aligns without a whole reading frame, and
    nobody has looked into why.
  - What is still wrong was counted on 2026-12-29 by code apart from the
    build's, for every coding gene on every haplotype. The files' README has the
    count, and `known-issues.tsv` beside it each case. Some causes are known.
    RNF215 stays a piece on 276 haplotypes because minimap2 skips four of its
    exons, on GRCh38 itself too. TTC34 does on 345: on 299 the walk crosses it
    in two stretches, about 300 kb apart. MSH5 does on 69, as near to
    MSH5-SAPCD1 as to itself. GPX1, SELENON and SELENOH read a stop codon as
    selenocysteine and UFSP1 starts with CTG, so they fail test 3 on every
    haplotype. HG00272 has no walk, and keeps its pieces.
  - A Liftoff file is 1.4 GB of GFF3 without an index. Its genes are sorted, so
    `pangenomeLiftoffAt.ts` finds a place by halving the file with range
    requests.
  - A rebuild from the published files drops the rows with a score of 1 and
    looks for the genes again. The pieces that gave way are not in those files,
    so rules that add fewer genes would leave gaps there, and need a full build.
    Its work dir keeps the pieces, in `annotated/`. The page and the config use
    no score.

Checked on 2026-10-16 by mapping each GRCh38 gene to the haplotype with minimap2
and comparing with the models: GSTM1 (HG00128#1, HG01243#1 present; HG00097#1,
HG00099#1 null), UGT2B17 (5 of 9 haplotypes deleted, each with no model), the
CFHR3–CFHR1 deletion in HG00253#2, and AMY1 copy number (2 to 5 copies, one
model each in 5 of 6 haplotypes). HG01346#1's second GSTM1 is a "GSTM2" novel
isoform with no model, and one of HG00253#2's three AMY1 copies is two AMY1A
fragments.

### HG002 reads JHU's Liftoff annotation

CAT does not annotate HG002, whose release 2 assembly is the T2T Q100 hg002v1.1
(HG002#1 is `hg002v1.1.pat`, HG002#2 `hg002v1.1.mat_MT` in
`assemblies_release2_v1.0.index.csv`), and JHU's Liftoff v0.6
(`human-pangenomics/T2T/HG002/assemblies/annotation/JHULiftoff/v0.6/`, see
https://github.com/marbl/HG002) annotates exactly that assembly: RefSeq v110
lifted from T2T-CHM13, plus copies miniprot finds from MANE proteins.
`liftoffGeneModelReader` applies CAT's rules where the data allows:

- **MANE Select stands for the gene**, else the longest CDS, then spliced
  length. Liftoff tags 18,381 of haplotype 1's transcripts `MANE Select`.
- **The file is in transcript order**, so a gene's second transcript can follow
  the next gene's row. The reader holds every transcript until the end, about
  1.1 GB of node heap and 10 s a haplotype.
- **Unnamed means `LOC…`, `XLOC_…`, `TCONS_…` or no `gene_name`**: 17,052 genes
  on haplotype 1. RefSeq's `gene_biotype=other` rows are clusters spanning their
  members (PCDHA@, UGT1A, TRB, IGL) and are dropped too.
- **A gene row without transcripts draws as one non-coding block over the
  gene**, as CAT's projections of GENCODE's pseudogene transcripts do: 12,724 of
  haplotype 1's kept genes, 12,472 of them pseudogenes and the rest V and J
  segment pseudogenes, rRNA, C regions and KLRC2's two rows. That keeps a lane
  at ~41,000 genes, near CAT's ~44,000.
- **A transcript that runs past its gene row is passed over**, for the next
  candidate or else the gene row's block. On haplotype 1 KLRC2 has two tandem
  gene rows, and miniprot's transcript `hg002_chr12_paternal_349.2` spans both
  with 12 exons; it was the only such transcript in either file.
- **No paralog step.** Liftoff places each gene once per locus. The 91
  (haplotype 1) and 92 (haplotype 2) pairs of same-strand coding genes that
  share over half of each one's CDS are readthroughs (CENPS/CENPS-CORT) and
  PCDHA members, which share exons on the reference too, and one SPDYE13/SPDYE14
  pair on haplotype 2. The CAT step also needs GENCODE's GRCh38 spans, which
  RefSeq accessions do not key.
- **The locus step still runs.** Liftoff has GSTT1 (haplotype 2) and LILRA3 from
  miniprot, coding exons only, and the locus models replace them with
  UTR-bearing ones. RefSeq has no HLA-DRB3/4/5 outside GRCh38's alt contigs, so
  only the locus step finds HG002#1's DRB4, on whose 3' exons Liftoff placed a
  2.2 kb HLA-DRB6.

Every haplotype has an assembly, because a lane can be any haplotype. The
assemblies' `chrom.sizes` come from the `.fai` HPRC publishes beside each
bgzipped FASTA, whose contigs are PanSN-prefixed (`HG00126#1#CM090108.1`) where
the graph and the annotation name them bare. The FASTA therefore cannot serve as
an assembly's sequence without an alias file per haplotype.

## Nothing reaches the bucket without a committed script and a README

This rule is an invariant. The mouse and bovine data were served from 2026-09-02
while the only record of how they were made was shell scripts on one build box
under `/mnt/sdb`, outside git, until jbrowse-components d89f7c3025 committed the
builders.

For any step that processes raw data:

- **The build script is committed before the data is uploaded**, in
  jbrowse-components `scripts/` beside `build_rgfa_tabix.sh`. HOSTING.md's "Demo
  assets drift from their build scripts" section is the standing warning.
- **A `README.txt` ships beside the data in the bucket**, with the source and
  its checksums, what was modified and why, the tool versions, the exact
  commands, the audits run and their results, and the caveats a reader would
  otherwise misread. `demos/{mouse,bovine}_pangenome/README.txt` are the model:
  the bovine one's "Rank above 0 is a CONVENTION, not a measurement" paragraph
  states something the data cannot show, and leaving it out would be wrong.
- **The run's log is kept** beside the outputs (`cactus.log`, `build.log`,
  `rgfa_build.err`, `upload.log`), so wall times and failures are recoverable.
- **An audit that could fail without an error is asserted in the build script.**
  The mouse build exits non-zero on an unexpected `SN` tag or a duplicate
  segment id, and the bovine build checked its reconstructed coordinates by
  summing the HER path against bosTau9's chromosome lengths, 29 for 29.

## Coverage facts

These are properties of the data that no convention changes. The tutorials
record them, and the pages have no caveat prose; the closed Method fold
(2026-12-13) names only a sample a build left out, and links the README.

- **Mouse has no chrY.** No strain assembly in the panel has a Y sequence, so
  chrY is a bare reference thread (one segment, zero links). chrX has 18 of 19
  strains: C57BL_6J_T2T's chromAlias names 238 sequences and none is an X or a
  Y. The tier index holds 20 sequences, chr1–chr19 and chrX.
- **Bovine is 29 autosomes only**; the Zenodo sets cover no sex chromosome.
- **Bovine rank is a convention.** Ranks 1..11 are P-line order, so
  `discoveryRank` and `firstSeenIn` are weaker than the usual minigraph caveat.
- **22 of bovine's 153,719 bubbles** sit at `gfatools`' clamp of 2147483647,
  which means "more paths than I can count", not a measurement.
- **A gene track is per dataset** (`geneTrackId`): bosTau9 publishes no
  `ncbiRefSeqSelect`.
- **CloudFront matches an invalidation wildcard only as the last character**,
  which is why `upload.sh` invalidates `/pangenome/*`.
