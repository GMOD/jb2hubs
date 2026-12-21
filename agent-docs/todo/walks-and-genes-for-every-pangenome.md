---
name: walks-and-genes-for-every-pangenome
description:
  Give every /pangenomes species what HPRC has: a Minigraph-Cactus graph, a
  format 8 walk file, the walk-cut Bandage drawing, and named gene models on
  every haplotype, so each page can show the genes a reference misses. Fly is
  the proving build.
metadata:
  category: ready
  area: pangenomes
  first_move:
    "Fly is live on its Minigraph-Cactus graph (2026-12-14): start the gene
    half's LiftOn run on one fly member (Genes, below)."
  order: 0
---

# Walks and genes for every pangenome

Colin's end goal, from the hazelnut demo (2026-11-18): every species gets gene
models on every haplotype lane, lanes and a walk-threaded graph in one view, and
sites found by scanning for genes inside bubbles. He wants it built toward that
end state with no interim version shipped first; the section is low-traffic
(2026-11-22).

## State on ada, as of 2026-11-23

- **Fly's build finished** (`cactus-pangenome` exited 0 after 9 h 6 min on
  2026-11-22): `/mnt/sdb/cdiesh/mc/fly-dm6-mc/`, with `time.1`, `cactus.1.log`,
  the graph and raw VCF in `out/`, the per-genome clipped fractions in
  `out/fly-dm6-mc.stats/`, and the walk file, its index, the bubbles and a track
  config in `walks/` (`build.log`, `build2.log`). It was run as
  `/mnt/sdb/cdiesh/build_mc.sh fly-dm6-mc dm6 /mnt/sdb/cdiesh/flyPangenome/build/graph "chr2L … chrM" 90 20`;
  nothing wrote the `finished` marker.
- **The image and smoke test** are in `/mnt/sdb/cdiesh/cactus-v4/`, the
  evolverPrimates run under `smoke/`; its walk file read `revisited:i:0`.
- **Cow's one-chromosome pilot:** a gfa-to-tabix study built chr29 on 2026-11-22
  from the 2023 paper's 12 assemblies with the Minigraph-Cactus 4.0.0 binary
  release (`--reference HER`, renamed bosTau9 afterwards), 1.4 CPU-hours, 4.1 GB
  at most. Its walk file reads `revisited:i:0`; the clipped graph keeps 98.9% of
  the input (bison 94.8%, its first 2.27 Mb gone). On ada:
  `~/work/walks8-gates/agents/cowmc/` and
  `/mnt/sdb/cdiesh/bovinePangenome/mc-trial/` (with a 4.1 GB job store that can
  go). From the walk file all twelve rebuilt windows draw the reference as one
  line; at `chr29:5,570,001-5,580,000` the node-and-link index draws it as a
  closed ring, not looked into. The Zenodo cactus GFAs extracted in
  `/mnt/sdb/cdiesh/bovinePangenome/Zenodo/cactus/` are unused.
- **Fly's rebuild is live** (2026-12-14): `fly-dm6-mc3`, with the HiFi chr3 and
  BDSC_662 chr4 splits (Panel rulings), cactus run from ada's scratch
  `build_mc.sh` in `/mnt/sdb/cdiesh/mc/fly-dm6-mc3/` (7 h 54 min on 20 cores).
  jbrowse-components `scripts/build_fly_pangenome_cactus.sh` pins its 30 inputs,
  which `build_fly_pangenome.sh` (FETCH_ONLY=1) reproduces byte for byte, and
  wrote every file after cactus, finding the finished run's exports in `out/`.
  Its walks' carriers match the `minigraph --call` callset's at every known
  allele and at Cyp6g1. The first two builds (`fly-dm6-mc`, `fly-dm6-mc2`) are
  superseded.

## The scientific message (draft, for Colin)

A reference genome is one individual. Across these eight species, structural
variants between individuals add, remove and duplicate whole genes, including
genes behind traits people already know. Per-haplotype gene models on a
pangenome graph show each one directly, with the haplotypes that carry it.

- **Each page leads with known alleles that test it:** a page earns a claim only
  where the lanes reproduce published biology.
  - rice PSTOL1, present in Kasalath and absent from Nipponbare
  - fly Cyp6g1's Accord insertion
  - Arabidopsis FLC alleles and RPP NLR presence and absence
  - dog RSPO2 and the FGF4 retrogenes
  - cattle POLLED
  - mouse Nnt in C57BL/6J
  - human AMY1 copy number

  The pages' `knownAlleles` carry the citations.

- **The genes-in-bubbles scan then finds what nobody asked about.** It reports
  only what passes the same checks as the known alleles.
- **Absent is not the same as unassembled.** A gene shows as lost only where the
  graph has a deletion there. Where the locus falls in an assembly gap, it shows
  as missing.

## A reviewable pangenome annotation

The gene half aims at annotation a person can review, not only lanes of genes.

- **Curating gene by gene doesn't scale.** Pipelines now annotate a genome
  without a curator, and genomes come in sets of 30 to 400. What still needs a
  person is each call across haplotypes: lost or a failed projection, transposon
  or real gene, duplication or assembly artifact.
- **The status table is the review surface.** Every reference gene gets a status
  per haplotype, with the graph beside it showing why. The pipeline produces
  this anyway. A reviewer accepts or overrides the uncertain calls, starting
  with the known-allele loci.
- **No editing application before the data.** Build the data and the view first,
  then watch what a review needs. That is probably a status override and a note
  per gene per haplotype, far less than a full annotation editor. Colin's view
  (2026-11-22) is that the Apollo project is stuck on software engineering; this
  direction aims to avoid that.

## Open: where this lives

The product is data and a method:

- uniform Minigraph-Cactus graphs, walk files, and per-haplotype gene calls with
  statuses for eight species
- the checks that show they are right

That data is citable as a data paper or preprint, whatever pages display it.
genomes.jbrowse.org's job is every assembly one click away. A pangenome
annotation effort may need its own home and release pace. None of the builds
depend on the answer: the files sit under `jbrowse.org/demos/` and any page can
read them. Hold new /pangenomes page work, beyond what is needed to look at
results, until the deliverable and its audience are decided.

## Why rebuild every graph

- **The minigraph graphs record no paths.** Seven species were built with
  `minigraph -cxggs`, which records no per-assembly path, so
  `gfa-to-tabix --walks` has nothing to read.
- **Cow's published Cactus graph is unusable.** Leonard et al.'s Zenodo
  `cactus/*.gfa` is Progressive Cactus v2.3.0 with ancestral genomes. Its
  reference path revisits 181,357 nodes on chr29 alone, so a walk file built
  from it would place haplotypes by guesswork.
- **Minigraph-Cactus keeps the reference acyclic** unless `--collapse` is
  passed. HPRC's format 8 file reads `revisited:i:0`.
- **The node-and-link drawing is not the target.** A prototype drew from
  `.graph.bed.gz` with graph-walks' `rgfaCut`, and its 77 cuts matched their
  source rGFAs exactly. But it lacks haplotype highlights and depth widths, so
  it stays a measurement, not a page.

## Graph build

`build_mc.sh` (scratch copy on ada at `/mnt/sdb/cdiesh/build_mc.sh`; it moves to
jbrowse-components `scripts/` once fly passes) does one species per run:

- **Image:** cactus v4.0.0 by digest (`sha256:fb66c681…`), run through
  apptainer. Before each multi-day species, switch to a newer release if one is
  out: fixes to telomere anchors and to determinism are merged but unreleased.
- **Names:** the reference takes no suffix and comes out `dm6#0#chrX`, as HPRC's
  `GRCh38#0`. Members are named `<sample>.1` in the seqfile so they come out
  `#1`. Dog's paired assemblies become one diploid sample (`.1` and `.2`).
  Arabidopsis's dotted names (`Col-0.6909`) need an explicit haplotype, or
  cactus reads the dot as one.
- **Command:**
  - `--gfa clip full --vcf --validate --maxMemory`, under a systemd scope cap
  - no `--hal`, which isn't an option (the HAL is written as `<out>.full.hal`)
  - no `--collapse`
- **Toil's logging thread can quit after the last job** and fail a run whose
  work is done, as the smoke test did. The script resumes with `--restart` and
  never deletes the job store.
- **Order:**
  - fly done (`fly-dm6-mc3`, live since 2026-12-14, built by jbrowse-components
    `scripts/build_fly_pangenome_cactus.sh`)
  - dog done (`dog-canfam4-mc`, live since 2026-12-13, built by
    jbrowse-components `scripts/build_dog_pangenome_cactus.sh`)
  - rice done (`rice-agis1-mc`, live since 2026-12-14): cactus ran from ada's
    scratch `build_mc.sh`, and jbrowse-components
    `scripts/build_rice_pangenome_cactus.sh` pins its inputs and wrote every
    file after cactus, finding the finished run's exports in `out/`
  - Arabidopsis done (`arabidopsis-tair10-mc`, built 2026-12-14, live since
    2026-12-18): cactus ran from ada's scratch `build_mc.sh`, and
    jbrowse-components `scripts/build_arabidopsis_pangenome_cactus.sh` pins its
    inputs and wrote every file after cactus, finding the finished run's exports
    in `out/`. Its gates pass: no WARNING, 3.0% clipped at most (IP-Ven-0), the
    reference paths TAIR10's lengths, `revisited:i:0` with 26 of 26 accessions,
    and the walks' carriers at RPM1, RPS5 and FLC's alleles the minigraph
    callset's
  - mouse next, after a chr1 pilot that measures peak memory against 125 GB
  - tomato (seven wild species) and cow (yak, bison, gaur) last, each after a
    one-chromosome pilot that measures the clipped fraction per genome and
    decides which members belong

## Panel rulings (2026-12-13)

- **Fly's HiFi chr3 is split, not dropped.** A4_HiFi, SAM_HiFi and GUM_HiFi
  carry chromosome 3 as one 64–66 Mb `chr3` where dm6 has `chr3L` and `chr3R`,
  so cactus could not assign it and clipped it. Each is cut at the centromere
  between its last 3L-aligned and first 3R-aligned block.
- **A molecule that spans two reference chromosomes is split where its alignment
  switches chromosome**, whether the join is biology or a mis-join, so cactus
  places all of it: BDSC_662's chr4 (an inverted chr2L duplicate inside it) and
  Arabidopsis 85-3's Chr3/Chr5 reciprocal translocation. Pieces are named by
  origin (`chr2L_in_chr4`, `Chr5_in_Chr3`), and
  `<assembly>.<molecule>.split.tsv` in each panel's `mc/` inputs records the
  cuts.
- **Rice's Changxianggeng 1813 carries Nipponbare's chromosome numbers in the
  cactus inputs**: its GenBank numbers name different chromosomes (its 1 is
  Nipponbare's 10). The minigraph build keeps NCBI's names.
- **Dog's next build drops GreatDane_Zoey and Alfie's second haplotype.** Zoey
  (`GCA_005444595.1`) has a contig N50 of 4.7 Mb, below the panel's 11 Mb floor.
  Alfie's `GCA_062019781.1` is an alternate pseudohaplotype, not a phased
  haplotype, so Alfie is haploid (`Alfie#1`), never `0|0` with it.
- **Dog's next build adds the gray wolf Clu-1** (`GCA_034620435.1`, Texas A&M,
  contig N50 44.6 Mb, 48x), a third wolf beside Wolf_GW and MexicanWolf. It
  waits for Panagram's dogs, so the panel is rebuilt once
  (`pangenome-non-ncbi-assemblies.md`). Checked against NCBI on 2026-12-21:
  every other chromosome-level canid over the floor is in the panel or ruled
  out. What the panel lacks is breeds: a dachshund, corgi or basset for the FGF4
  retrogenes, a toy breed for SMAD2, and any Shar-Pei, ridgeback or merle dog.
- **The Michigan Husky (Dite) and Chow Chow (Magic) pairs stay out:** their
  contig N50s are 4.1–9.6 Mb, under the same floor.
- **Tomato stays on Micro-Tom SLM_r2.1** (`GCF_036512215.1`). It is the one
  tomato NCBI annotates, and the gene projection needs a reference annotation;
  Heinz 1706 SL4.0 (`GCA_000188115.5`) has none on NCBI.

## Gates

A gate refuses to publish on any of these:

- `--validate` fails, or `<out>.WARNING` names more than the ceiling allows
- a genome's clipped or unassigned fraction is above the ceiling
  (`<out>.stats/clipped-by-genome.tsv`)
- the reference path length differs from the chrom sizes
- the walk header shows `revisited` other than 0, or a haplotype count that
  differs from the seqfile's or is zero
- carriers read from the walks disagree with the existing `minigraph --call`
  callsets at the pages' known alleles

`walks-truth.py rebuild` checks the conversion and graph-walks `release-check`
checks the reader. Renders go to Colin before anything lands.

### The clipped-fraction ceiling: 20% of a genome's input

Ruled 2026-12-14 from fly's `fly-dm6-mc3` stats, and asserted in
`build_fly_pangenome_cactus.sh`. Cactus's WARNING fires on a genome that loses
far more than the panel's median (4.1% in fly), which in fly is heterochromatin
dm6 lacks, not a failed alignment:

- **The flagged genomes lose 12.0% to 15.2%**: SAM_HiFi 12.0%, A4_HiFi 13.3%,
  GUM_HiFi 13.8%, CantonS_Yunnan 15.2%. Before the chr3 splits the HiFi genomes
  lost 32–53%.
- **The clipped stretches are pericentric, telomeric or chr4.** Each was placed
  on dm6 by its flanking alignments (minimap2 `-x asm5`, primary, mapq 5 or
  more, 5 kb or more), against dm6's cytobands: the arm's last polytene division
  (20, 40, 41, 80, 81) and the unbanded stretch past it are pericentric, the 250
  kb at the tip telomeric. A4_HiFi 96.5% of its clipped bases, GUM_HiFi 92.4%,
  SAM_HiFi 99.1%, CantonS_Yunnan 99.4% with its chrY; BDSC_1282, a median ONT
  genome at 4.5%, 89%. A4_HiFi's largest is 10.8 Mb past dm6's chrX end, where
  its chrX is 34.3 Mb against dm6's 23.5 Mb.
- **Nearly all of it is tandem repeat**: 96–99% of the HiFi genomes' pericentric
  clipped bases sit in stretches whose distinct 16-mers are under half their
  length.
- **The euchromatic remainder is small and explained**: 0.15–1.6 Mb a genome.
  A4_HiFi's and GUM_HiFi's hold a ~600 kb tandem array at 2L 21.3–21.5 Mb that
  dm6 lacks, and GUM_HiFi's two unique stretches (457 kb and 482 kb) sit at 2L
  2.2–2.7 Mb and 12.7–13.2 Mb, In(2L)t's breakpoints.
- **CantonS_Yunnan's chrY (6.3 Mb) is unassigned**, though chrY is in
  `--refContigs`: its 293 alignment blocks to dm6's Y are each under cactus's
  `minGAFBlockLength` (the longest 208 kb against 250 kb), so the PAF filter
  dropped them all. It is the panel's one Y.

## Genes

A survey picked the tools, then a review checked them against the pages'
featured loci (2026-11-22). The review found that importing Ensembl and 1001G+
lanes and filtering novel genes by "doesn't align to the reference" give wrong
answers at Mx1, Nnt, RPP5 and the fly TE alleles. The method below is the
reviewed one.

- **One projection for every panel:** LiftOn 1.0.14 from the reference
  annotation onto every member, mouse and Arabidopsis included, run on the same
  `.pansn.fa` files as the graph. Flags:
  `-copies -sc 0.95 -polish --no-adaptive-rescue-floor --no-rescue-second-locus`,
  so thresholds are the same for every haplotype. Cache `liftoff.gff3` and
  `miniprot.gff3` for reruns.
- **Status comes from LiftOn plus the walks**, since LiftOn alone doesn't give a
  reason for an unmapped gene:
  - **intact**
  - **altered:** LiftOn's `mutation` field
  - **deleted:** the walk crosses both flanks and skips the CDS
  - **not assembled:** no walk over the flanks
  - **unresolved**

  This table is the review surface.

- **Genes the reference lacks:**
  - Take them from published sets first: 1001G+ pan-genes, PanOryza's
    non-reference pan-genes for rice, and the RefSeq genes of the annotated dogs
    and cattle.
  - Add Tiberius 2.0.9, with unmasked models (`insecta`, `angiosperms`,
    `mammalia_nosofttmasking_v2`), labelled as predicted.
  - Filter at gene level: drop models overlapping a lifted CDS and drop TE
    protein hits; a match to a reference protein counts as an extra copy of that
    gene; require non-TE homology.
  - Cluster the union once, then align it to every haplotype with miniprot, as
    pangene does, so presence comes from alignment.
- **A reference with the derived allele** (C57BL/6J's Nnt, mouse Mx1, CHKov1)
  needs its own rule, written and tested before the run. Projection alone shows
  these genes the wrong way round.
- **Stable IDs:** the reference gene ID for projected genes, position rank for
  copies, and a committed registry of representative proteins for novel genes,
  so IDs survive a graph rebuild.
- **Ensembl, 1001G+ and the partial RefSeq sets are truth sets, not lanes.**
  Mixing pipelines in one panel turns pipeline differences into false losses:
  2,497 AGI-named genes have no 1001G+ model even in Col-0.
- **Validation:**
  - before any run, the per-locus pass/fail table for the featured known alleles
    (in the review's report)
  - null lifts: GRCm39 onto the B6J T2T assembly, TAIR10 onto Col-0 6909
  - every "deleted" call matched to a graph deletion, and every frameshift to a
    VCF indel
  - a ceiling on the TE share of the novel set
  - OMArk per proteome

  BUSCO and compleasm pass all the failures the review found, so they're
  context, not gates.

- **Frameshift calls may follow sequencing technology:** 12 of 29 fly members
  are ONT-only, so "altered" needs that context before anyone reads it as
  biology.
- **Cost and order:**
  - LiftOn about 6 days at 24 threads; Tiberius about 180 GPU-hours, roughly 3
    days on the two A6000s for the mammals
  - first, a Tiberius container test (`--nv` under ada's apptainer is untested)
    and one LiftOn run on a fly member
  - then fly as the full pilot, gated on its rows of the table; then Arabidopsis
    and mouse, then the rest
  - status waits for each panel's graph; LiftOn and Tiberius don't
- **Not CAT:** its de novo genes are unnamed, its other modes need RNA-seq or
  IsoSeq, and its last release was 2020.

## The known-allele gate

Each featured locus's expected gene lane, from the review. A panel's genes ship
only when its rows pass. The last column is what the survey's first method would
have shown.

| page        | locus                            | expected in a gene lane                    | first method would show                                                             |
| ----------- | -------------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------- |
| mouse       | Nnt                              | 21-exon gene in every strain but B6J       | fails: 17 exons, 835 aa everywhere                                                  |
| mouse       | Mx1                              | full gene in CAST, WSB, PWK, JF1, NZO, CBA | fails: unnamed in four, truncated in CBA                                            |
| mouse       | Pde6b rd1                        | nonsense codon in FVB, C3H, CBA            | no status from an import                                                            |
| mouse       | dilute, nonagouti, rd1 provirus  | gene unchanged, insertion in an intron     | correct, if provirus ORFs are filtered                                              |
| Arabidopsis | RPP5 cluster                     | RPP4, SNC1, RPP5 and their copies          | fails: no models in Col-0                                                           |
| Arabidopsis | RPP1 cluster                     | paralogs, varying in number                | partly: several unnamed                                                             |
| Arabidopsis | RPM1, RPS5                       | no gene in the listed accessions           | likely correct; test it                                                             |
| Arabidopsis | FLC, MAM1/MAM3                   | gene present                               | correct                                                                             |
| fly         | Cyp28d1                          | 2 or 3 copies in A2, B1, B4                | fails without `-copies -sc 0.95`                                                    |
| fly         | Strn-Mlck c¹, plexus px¹         | disrupted in BDSC_156                      | untested; DM412 pol likely drawn as a novel gene                                    |
| fly         | garnet, forked, raspberry, white | gene unchanged                             | TE ORFs likely drawn as novel genes                                                 |
| fly         | CHKov1                           | intact in the 7 strains without the Doc    | likely reversed                                                                     |
| fly         | Cyp6g1, Bari-Jheh                | no gene-level claim                        | correct                                                                             |
| rice        | sd1-d, dep1                      | disrupted in the listed lines              | should work; test it                                                                |
| rice        | GL7                              | 2 copies in FNA, 3 in SL177, 4 in SL039    | fails without `-copies`                                                             |
| rice        | PSTOL1                           | one kinase gene in Kasalath and SL190      | found if Tiberius calls it; unnamed from Swiss-Prot; surrounded by TE ORFs          |
| rice        | qSW5                             | no gene-level claim                        | correct                                                                             |
| tomato      | CSR-D                            | disrupted in Heinz, M82, TS-60, TS-9, VF36 | should work; test it                                                                |
| tomato      | ENO promoter                     | no gene-level claim                        | correct                                                                             |
| dog         | RSPO2                            | 3' UTR 167 bp longer                       | correct                                                                             |
| dog         | FGF4 retrogenes                  | extra intronless FGF4                      | uncertain: LiftOn's rescue filters processed pseudogenes; the walks hold 3 carriers |
| cattle      | POLLED, KIT, ASIP                | no gene-level claim                        | correct                                                                             |
| cattle      | BoLA, CATHL, DEFB                | copy number varies                         | noisy; needs the copy rule                                                          |

## Site work, after the data

- `walksUrl` per dataset, so forms, the graph and the lanes read walks.
- Haploid members' sidecar and callset rows say `KSA2` where the walks say
  `KSA2#1`. Known alleles and the matrix must match on the same name.
- Per-haplotype gene tracks in each lane config, and the gene step on the
  Bandage drawing.
