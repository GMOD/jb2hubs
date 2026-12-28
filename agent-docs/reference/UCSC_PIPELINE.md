---
name: ucsc-pipeline
description:
  'How ucsc2jbrowse decides what to rebuild, builds every config in one pass,
  picks minimal-config tracks and detects NCBI-derived assemblies, with the
  incidents behind each gate.'
---

# The UCSC pipeline

## make.sh reprocesses every UCSC assembly when the converter changes

`ucsc2jbrowse/make.sh` stamps two hashes per built assembly and reprocesses the
assembly when either differs:

- `.trackdb_hash` hashes `trackDb.txt.gz`, the data.
- `.pipeline_hash` is `source_tree_hash` over the converter code.

make.sh wrote only `.trackdb_hash` until 2026-08-06. `getTrackModifications`
runs inside `addMetadata.ts`, which make.sh invokes only for assemblies the gate
marked changed. After `24cbca057b6` exempted hg19's CRG/Duke mappability bigWigs
from the `wgEncode` drop rule, the next `./run.sh` logged
`No UCSC assemblies have changed`, regenerated nothing and shipped the same
configs. That log line reads like success, so the bug cost a day. No downstream
gate could have caught it: `check-plugin-urls`, `check-sidecar-urls` and
`check-config-compat` validate the config that exists, and none of them builds
the one the current code would produce.

When changing the gate, keep two properties:

- **`PIPELINE_SOURCES` in make.sh is broad on purpose**: every
  `ucsc2jbrowse/*.sh`, `src/`, `ucscExtensions/`, `ucscRenames/`, `lib/` and
  `hubtools/src`. Over-invalidating costs one reprocess, which is cheap on a
  warm tree because `needs_rebuild` gates the per-file derivations and only the
  configs are re-derived. Reprocessing hg19 alone, the worst assembly, took
  2m40s for the whole `make.sh` run on 2026-08-06; hg19's Phase 2 took 67s and
  the text-index passes 10s and 23s. Under-invalidating, by contrast, ships
  wrong configs indefinitely. Add new inputs to the list without reasoning about
  whether they matter.
- **make.sh writes `.pipeline_hash` in every mode**, including `--reprocess-all`
  and `--skip-download`, which do not write `.trackdb_hash`. The code that built
  the configs in those modes is the code in the tree; without the stamp, the
  next incremental run would reprocess all 238 again.

`source_tree_hash` is defined in `lib/common.sh` and tested by
`lib/common.test.sh`. It keys on paths relative to the repo root, so the hash
stays the same in a different checkout location. It excludes `*.test.*`, since a
test cannot change what a build emits. It errors on a path that does not exist,
so a rename fails the run instead of dropping a tree from the hash.

### `DERIVATION_HASH` re-derives track files when the converter changes

`needs_rebuild` stamps the source table, so it cannot see a change to the code
that converts the table. When `encodeGffAttribute` started escaping control
characters, dm6's and droPer1's `ncbiRefSeq.gff.gz` still held raw carriage
returns after a full reprocess, because their golden-path tables had not
changed; both had to be cleared by hand. `DERIVATION_HASH` in
`ucsc2jbrowse/make.sh` closes that gap: when it differs from
`$UCSC_BUILT_DIR/.derivation_hash`, make.sh exports `REDERIVE=1` and
`needs_rebuild` rebuilds regardless of the table.

Two properties keep `DERIVATION_HASH` correct, and breaking either raises no
error:

- **`DERIVATION_SOURCES` must stay a subset of `PIPELINE_SOURCES`.** A change to
  the derivation code then also moves `PIPELINE_HASH`, which marks every
  assembly changed and so runs the derivation scripts over every file. Without
  that containment, `REDERIVE` could fire on a run that visits only some
  assemblies, and the stamp written at the end would claim the rest were
  re-derived too. For this reason `ucsc2jbrowse/src/genePredToGff.ts` is in both
  lists.
- **An absent stamp bootstraps instead of re-deriving.** Nothing records which
  code produced the files already on disk, and assuming the worst would spend
  hours re-deriving every bed/gff/rmsk file on an unrelated run. Recording the
  current hash makes every later change detectable. The bootstrap leaves one
  blind spot, for outputs built before 2026-08-06; the alternative was a
  permanent one.

**Advance `.derivation_hash` by hand only with an argument that covers the whole
corpus**, never on a spot check; without such an argument, take the
re-derivation (about an hour of CPU). The one sound case so far was
criGriChoV1's bed2gff fix on 2026-08-26 (`1e38bbbeb16ba674` →
`9a0a9f50214e5de1`). A wrapped record makes tabix reject the whole file, so any
output the fix would change had no index. Once criGriChoV1 was rebuilt, every
one of the 5,793 derived `.bed.gz`/`.gff.gz` files had an index, and bed2gff
feeds only the gene tracks, so re-deriving would have spent hours reproducing
byte-identical output.

`agent-docs/reference/GENARK_PIPELINE.md` explains why genark2jbrowse has no
such gate.

### `--explain` reports what a run would do

Every UCSC gate above is a pure predicate over local stamps, so
`ucsc2jbrowse/make.sh --explain` runs the gates, prints each verdict with its
reason, and exits without fetching, writing or building anything, like
`make -n`. Without it the gates could be read only by running them: the hg19
mappability regression cost a day partly because there was no way to ask before
a run.

Two properties make the report trustworthy, and both are easy to break:

- **It calls the code the run calls.** `detect_changed_assemblies` and
  `would_rsync` in `ucsc2jbrowse/make.sh` were extracted so the report and the
  build share one implementation; `explain_stamp` (`lib/common.sh`) only renders
  a comparison the caller has already turned into `REDERIVE` or `MODE`. A second
  copy would model the run, and the model would be wrong, with no error, exactly
  when the two had diverged.
- **It states its limits.** The report is exact on the code half and current as
  of the last rsync on the data half, because a real run syncs first, and the
  report says so. It also lists the phases that run regardless (Phase 3 onward),
  so a clean report reads as "nothing is rebuilt", not "nothing happens".
  genark's `--explain` has nothing to predict and says so.

The report groups assemblies by reason instead of printing one line per
assembly: a converter change marks all ~240 stale for the same reason, and one
line each would bury the two that got new data.

## Derivation skips tables the drop rules discard

Until 2026-10-20 `ucsc2jbrowse` derived, stored and uploaded 1,803 files (12.56
GB, mostly hg16–hg19) that no config names, because each belongs to a table a
rule in `getTrackModifications.ts` drops:

| rule                               | files |
| ---------------------------------- | ----- |
| trackId starts `encode`/`wgEncode` | 1,349 |
| `specializedParents`               | 237   |
| parent starts `pgSnp`              | 209   |
| `specializedTrackIds`              | 8     |

`src/keptTables.ts` runs each `tracks.json` key through the extension merge,
`withTrackDbMetadata` (shared with `addMetadata`) and the drop rules, and prints
the keys that survive. `derivable_keys` in `common.sh` filters the bed, gene and
rmsk derive loops by it, after `is_skipped_track`, which still covers `snp*`.
The gate removed exactly those 1,803 from the 5,788 files the loops visited, and
a scratch config build matched main's byte for byte. The files, their `.csi` and
`.hash` were deleted on 2026-10-20 after two gated runs left them untouched.

**Do not gate on whether a config names the file.** On 2026-08-27, 8 "orphans"
were `<db>.gff.gz`, the NCBI RefSeq GFF3, absent from configs because
`deriveNcbiAccessions.ts` emitted zero rows with no error. A gate keyed on
config membership would have deleted the evidence. The gate reads the drop
rules, never the config.

## `buildConfigs.ts` builds every UCSC config from scratch on every run

`ucsc2jbrowse/src/buildConfigs.ts` rebuilds `config.json`, `minimal.json` and
`config-staging.json` in memory for every assembly the genome list names. It
reads the files the earlier phases leave beside each config (`tracks.json`, the
derived `*.bed.gz`/`*.gff.gz`, `gff/<db>.gff.gz`, the GENCODE files,
`liftOver/*.pif.gz`) and fetches `hub.txt` for the 17 hub-backed entries through
the text cache (`TRACK_URL_CHECKS.md`). It writes each file only when its text
changed, in the format `pnpm format` produces. The walk takes under two minutes
for 238 assemblies, most of it spent on hg38's 32 MB `tracks.json`.

Before 2026-09-01, ~14 read-modify-write passes across three `make.sh` phases
assembled the config, and most of them ran only for "changed" assemblies, which
is how a converter fix could ship to none of them (the hg19 mappability incident
above). The `.pipeline_hash` gate now decides only which assemblies get their
track files re-derived; every config is rebuilt on every run.

The order of `STEPS` is the order the old passes ran, because that order is
every published config's key order; the top of the file lists the adjacencies
that matter. **Add a step by putting it in `STEPS`, and say whether its position
matters.** A step takes a `FinalizeContext` (`src/utils/finalizeStep.ts`),
mutates `ctx.config` in place and returns counters for the run summary; it never
reads or writes `config.json`.

`--out-root <dir>` writes the three files to `<dir>` and touches nothing else,
so diffing a scratch build is cheap. In that mode the builder reads
`fileAccessCache/` and `.mitoCodes.json` without writing them and probes
hgdownload for no file, only UCSC's bucket: the url check answers from the cache
whatever its age, and keeps a url the cache lacks.

`./run.sh --configs-only` ships a builder change in minutes: both `make.sh`
rebuild every config from the files on disk and derive and stamp nothing, and
`run.sh` then gates, uploads, commits and deploys as usual. On 2026-10-28 a
build hand-rolled from `buildConfigs.ts` skipped the url checks and shipped 53
tracks whose files 404. The upload gate now fails a config naming a url that
`fileAccessCache/` records as gone (`checkTrackUrls.mjs --offline`).

The one-pass builder changed three behaviours on purpose:

- **Text indexing runs after the config is written** (`textIndex.sh`, over the
  assemblies `textIndexPlan` reports as missing an index or holding one older
  than its sources). `jbrowse text-index` reads the NCBI GFF track's indexing
  policy from its `textSearching` slot, and the old order indexed a fresh config
  before enhance had added the policy. The index is named after the config's
  assembly, which for a GenArk-backed alias is the accession; a check for
  `trix/<db>.ix` instead re-indexed rn8 on every run.
- **An assembly without NCBI's annotation is indexed by the gene sets it has**
  (`GENE_SETS` in `ensureTextSearchAdapters.ts`): refGene, ensGene, ncbiGene,
  flyBaseGene, xenoRefGene, added in that order until one names 10,000 genes.
  137 of the 239 had no gene search before this (2026-12-27), mm9 and hg18 among
  them, and 133 of those have such a set. refGene alone would not do: it is
  curated RefSeq, with 26,183 genes in mm9 and one in bisBis1, and 43 of the 68
  genomes that have it are under 10,000. Indexing every set would give mm9's
  Xkr4 several hits, where a search with one goes straight there. xenoRefGene is
  only as good as its alignments: droSim1's eve is a few fragments of at most
  171 bp, none of them at the gene.
- **One Ensembl track is indexed too, by its ids alone** (`indexEnsemblIds`):
  GENCODE's comprehensive set on hg38, hg19 and mm39, else ensGene. Pasting
  ENSG00000012048 found nothing in hg38 before (issue #70). The ids alone,
  because GENCODE's BRCA1 beside RefSeq's would open a list where one hit goes
  straight there. In 600 kb of hg38 around BRCA1 that adds an entry for each of
  the 65 genes and 529 transcripts and nothing else. sacCer3 is left out, whose
  Ensembl ids are the locus tags NCBI's annotation is found by.
- **A genome does not open on a partial refGene** (`refGeneIsPartial`, the same
  test). 17 genomes opened with nothing on their gene track, as refGene has one
  gene of bisBis1's and few of gorGor4's (2026-12-27). NCBI's GFF goes before
  refGene and the predictions where there is no ncbiRefSeq: wuhCor1 opened
  AUGUSTUS.
- **The NCBI GFF and GENCODE files are hard links** into the built dir, matched
  by inode, instead of `jbrowse add-track --load copy` copies remade on every
  reprocess.
- **Staging is a second enhance in memory** (`stagingEnhanceOptions` in
  hubtools), instead of a copy plus a re-run with env set.

On 2026-09-01 a scratch build of all 238, diffed against the committed
`configs/`, gave 230 byte-identical configs, 4 differing only in top-level key
order, and 4 differing in content that had changed upstream or was stale in git.

## Track descriptions are sidecar pages

A golden-path track whose trackDb `html` column is non-blank carries
`metadata.ucsc.html`, a lone anchor to
`https://jbrowse.org/ucsc/<db>/descriptions/<track>.html`, and the build writes
that page beside the config (`src/trackDescriptions.ts`, the last step in
`buildConfigs.ts`). A combined track links its composite's page. The prose was
inlined in `metadata.ucsc.html` until 2026-11-11, when it was 13.6 MB of the 239
configs' 29.7 MB and 1.6 MB of their `minimal.json`s' 4.2 MB.

- **The anchor is the shape a hub's own description link has** (hs1, rn8 and
  every GenArk hub, from hubtools' `createHtmlLink`). JBrowse `main` fetches a
  lone anchor under `metadata.ucsc.html` into the About dialog's Description
  card (`packages/product-core/src/ui/descriptionHtml.ts`); v4.3.0 shows the
  link in its Metadata card.
- **The href is absolute, though a config names its data relatively.** `main`
  reads the anchor as a page only when its href is http(s), so a relative one
  shows no card. `config-staging.json`, `minimal.json`, `all.json` and the merge
  API's output all name the one production page, which is what the relative rule
  is for; a copy of the tree served from another origin still fetches its
  descriptions from jbrowse.org.
- **A page's links are absolute UCSC urls.** trackDb prose is written to render
  inside `https://genome.ucsc.edu/cgi-bin/hgTrackUi`; each `href` and `src` is
  resolved against that when the page is written, and an in-page `#anchor` is
  left alone.
- **One file per track, named by the trackDb name**, so an edit to UCSC's prose
  changes one page and no config. The step removes a page no track links any
  more, and `uploadAll.sh`'s sync then deletes it from the bucket.
- **The trackDb `html` setting (the prose's source file name) is dropped**, or
  it would sit where JBrowse looks for a description.
- **A track with no trackDb prose gets no link**: a subtrack whose page is its
  parent's, and a track we add under an id trackDb does not have. An extension
  track whose id is `<db>-<trackDb name>` takes that entry's page like any
  other.
- **A page runs nothing.** It is served as html from jbrowse.org, the hosted
  app's origin, so its head carries a `Content-Security-Policy` meta
  (`default-src 'none'`, images and inline styles allowed). Prose with a
  `<script>`, `<iframe>`, `<form>`, `on*=` attribute or `javascript:` url is not
  written at all: its tracks lose their link, the build warns, and the run
  summary counts it as `refused`. None of the 239 assemblies had any on
  2026-11-11.
- **`uploadAll.sh` copies `*/descriptions/*.html` before the sync** that carries
  the configs.
- **`checkTrackUrls.mjs` checks each linked page on disk** with the relative
  refs, so `run.sh`'s offline gate fails a config linking a page the built tree
  lacks, or one under another db. It reads the link through
  `src/descriptionLink.ts`, the module that writes it, and exits 2 when a whole
  built tree links no page. No check fetches a page or probes the links inside
  one.
- **A link to hgTrackUi instead was set aside**: `genome.ucsc.edu` answers a
  fetch with a Cloudflare bot challenge and no CORS header, so `main` could not
  fill the card from it.

## A composite's subgroups are top-level metadata

A track keeps its trackDb stanza under `metadata.ucsc`, and a composite
subtrack's `subGroups view=Signal cell=K562` also lands at the top of
`metadata`, read against the composite's `subGroupN cell Cell_Line K562=K562`
definitions: `{ "Views": "Signal", "Cell Line": "K562" }`. JBrowse's track table
turns those keys into columns and filters, which is where a composite's grouping
lives; the category tree gains no level for it (Colin, 2026-11-16).

- **hubtools' `subGroupMetadata` is the reading jbrowse-components' UCSC track
  hub connection does** (`ucscTrackHub.ts`, since d6d2409c3d): the title is the
  key and the tag's label the value, UCSC underscores read as spaces, a tag with
  no label as written, a subgroup with no definition dropped. Keep the two in
  step, so a hub opened through the connection and the same hub from these
  configs get the same columns.
- **Golden-path tracks** (`withTrackDbMetadata`) and **hub tracks**
  (`createTrackConfiguration`: hs1, the other hub-backed UCSC assemblies and
  every GenArk hub) read the track's settings merged with its ancestors',
  nearest winning, since the definitions sit on the composite and a view stanza
  may sit between.
- **A scratch build of all 239 UCSC configs on 2026-11-16** changed 59 besides
  hg38, each only by these keys: hs1's 190 T2T ENCODE tracks gained Cell Line,
  Antibody and View, hg19 139 tracks, mm10 325.

## What belongs in `configs-minimal/`

`minimal.json` is a small second config published beside every UCSC
`config.json` and listed in the genome list as `jbrowseMinimalConfig`
(`src/transformGenomeList.ts`). `@cmdcolin/jbrowse-plugin-hubs` fetches it to
resolve a genome a synteny track references, so the mate panel opens with it and
every cross-assembly launch waits on it. Keeping it small is a matter of track
selection.

`createMinimalConfig.ts` keeps a track by two rules:

- **`MINIMAL_TRACK_PATTERNS`**, matched against a whole `trackId` segment:
  anchored at the start or just after a dash, never as a bare substring.
  Substring matching put every ENCODE regulation track in (`wgEncode` contains
  `gencode`, 82% of hg38's bytes) and pulled `veGAPseudogene` and `cGAPSage` in
  under `gap`. `allGaps` needs its own entry because it does not start with
  `gap`; `dbSnp155ClinVar` correctly does not match `clinvar`.
- **The tracks the config's `defaultSession` opens.** The exception is derived
  from the session, so the two cannot disagree. `generateDefaultSessions.ts`
  picks the best gene track an assembly has by the rule GenArk hubs share
  (`defaultGeneTrackId` in `hubtools/src/defaultGeneTrack.ts`), and the patterns
  do not know `refGene`, `ensGene`, `augustusGene` or `xenoRefGene`. Before this
  rule, 134 of the 238 assemblies opened a track their minimal config had
  dropped and booted to an empty view: hg18/mm9 named `refGene`, danRer4
  `ensGene`, the invertebrates `augustusGene` or `xenoRefGene`.
  `generateDefaultSessions` therefore precedes `minimalConfig` at the end of
  `src/buildConfigs.ts`, and the code there says why.

`enhLutNer1`'s minimal config is empty because the assembly has no annotation to
include.

## A stray config: the append-only mirror and the plugin dedup

Until 2026-08-05 a stray copy of `ucscRenames/hg38.json` sat in
`configs/renames.json`, processed as a config with `assemblies: [{}]` and four
frozen plugin urls. Two things let it stay:

- **`configs/` was an append-only mirror.** `make.sh` copied
  `$UCSC_BUILT_DIR/<db>/config.json` to `configs/<db>.json` and never pruned, so
  a db that disappeared upstream left a config behind forever, still read by
  `mergeAll`, `checkPluginUrls` and `checkConfigCompat`. Two checks now close
  that, split by what each can prove:

  `prune_stray_configs` (`ucsc2jbrowse/common.sh`, called from make.sh's copy
  step for both directories) deletes a file only when the genome list lacks it
  and it has no `assemblies[0].name`. `checkPluginUrls.mjs` keys on the same
  field, and a swept-up rename map matches the test exactly. The test needs no
  judgement, so the function deletes without asking.

  `pnpm check-orphan-configs` (`scripts/checkOrphanConfigs.mjs`, first in
  run.sh's `gate_configs`) fails the upload on the rest: a real, named config
  for a db UCSC no longer lists. **Retiring one stays manual**, because
  published links and desktop installs keep naming these permanent urls, which
  makes retiring one a decision.

  The orphan check walks the built tree as well as the two mirrors.
  `uploadAll.sh` syncs `$UCSC_BUILT_DIR`, not `configs/`, so a `<db>/` directory
  there is served at `/ucsc/<db>/` whether or not a mirror of it survives, and
  every other gate in this repo reads the mirror. Retiring a db therefore means
  deleting its built directory too; `hgFixed` showed this
  (`agent-docs/reference/TRACK_URL_CHECKS.md`).

  `prune_stray_configs` and `check-orphan-configs` refuse to act on an empty
  input: a genome list under 100 names, a missing or empty config directory, or
  no list at all reports "could not run", never "no orphans". Otherwise one
  truncated fetch would report the whole corpus as stray, and make.sh would
  delete it. run.sh reports the check's exit 2 separately from its exit 1 for
  the same reason.

  The two walks over `$UCSC_BUILT_DIR`, make.sh's copy step and
  `src/buildConfigs.ts`, iterate the genome list's keys instead of the
  directories on disk, so a stray `renames` cannot become a config.

- **`mergeAll` deduped plugins on whole-object identity**, so one plugin under
  two urls made two entries, and `all.json` asked PluginLoader to install each
  of the four plugins three times. `mergePlugins` in `src/mergeAll.ts` now
  dedupes by name, preferring the canonical `latest/` path. The merged plugin
  list is the one part of `all.json` that is a union instead of a copy of one
  assembly's, so `all.json` is a `CONFIGS` entry in `checkConfigCompat.mjs` and
  gets booted. It boots on the floor and `latest` only (the file is 26MB, and
  the merged plugin list is config content, identical on every host), read from
  `$UCSC_BUILT_DIR` under `--local` so the pre-upload gate reads the file it is
  about to publish. On 2026-08-27 it held 10,968 tracks and 4 plugins and booted
  clean on both.

## Gene tracks come from UCSC's genePred tables, enriched from NCBI's GFF

`src/genePredToGff.ts` turns every genePred table (ncbiRefSeq*, refGene,
xenoRefGene, ensGene, ...) into GFF3. It replaced a chain through BED12 and a
vendored bed2gff on 2026-10-28. BED12 has no slot for exonFrames, tags or
`transl_except`, which is why RefSeq All never marked RefSeq Select.

- **The tracks stay on UCSC's release.** We considered serving NCBI's GFF under
  the `ncbiRefSeq*` trackIds and declined for three reasons:
  - `/pangenomes` reads `ncbiRefSeq.gff.gz` by url and expects gene ID = symbol
    and chr-style names.
  - Curated, Predicted and Select don't split cleanly from NCBI's attributes.
  - The releases drift: rn7 has 17,711 NM_ in UCSC and 20,574 in the GFF.
- **NCBI's attributes go only onto an exact match.** A transcript takes NCBI's
  type, `tag`, `exception` and `transl_except` only when its accession.version,
  span and exons all equal NCBI's. The writer copies the values still
  percent-encoded. Matches measured on 2026-10-28:

  | db       | matched / UCSC transcripts |
  | -------- | -------------------------- |
  | hg38     | 197,631 / 197,654          |
  | mm39     | 136,218 / 136,261          |
  | hg19     | 99,494 / 99,517            |
  | rn7      | 90,668 / 99,139            |
  | danRer11 | 18,469 / 65,219            |

- **A gene row takes NCBI's short gene `description`**, from the NCBI gene that
  a matched transcript's `Parent` names, so a symbol at two loci takes each
  locus's own text. JBrowse reads `description` before `product`, so a gene of
  several transcripts draws a line under it as a gene of one does; before,
  TRIM5's 19 transcripts left it blank. hg38 RefSeq All: 48,515 of 48,531 gene
  rows (2026-11-27); OAZ1-3 (a ribosomal frameshift NCBI draws differently) and
  the chrM genes match no transcript and keep none.
- **JBrowse acts on two of those attributes.** It ranks isoforms by `tag` (MANE
  Select first, `isoformRank.ts`), and translates selenoproteins with Sec
  through `transl_except`. hg38 RefSeq All gained 19,318 MANE Select and 91
  RefSeq Select tags, and 1,712 CDS rows with `transl_except`. NCBI tags only
  the primary-assembly copy, so the alt and fix contigs' copies stay untagged.
- **Phase comes from `exonFrames`.** bed2gff counted bases from cdsStart, which
  is wrong at a frameshift. PEG10's second CDS segment, past its ribosomal
  slippage site, has phase 2, not 0.
- **The CDS runs to cdsEnd**, stop codon included, as in NCBI's GFF3. The writer
  emits no start_codon or stop_codon rows.
- **One gene row per locus** (`geneLoci`). Before 2026-12-27 a gene had one row
  per chromosome, over every place its name has there. xenoRefGene aligns each
  foreign mRNA wherever it fits, so 23% of droSim1's rows ran over 1 Mb, and
  JBrowse widens a read to every gene touching the window: to draw 50 kb it read
  a median of 19.5 Mb of droSim1, 15.1 of cb3 and 9.5 of petMar3, now 1.6, 1.1
  and 0.05 (300 windows on each one's six longest sequences). 68,123 of
  droSim1's rows also lay under a gene on the other strand, and 129,637 repeated
  an ID.
  - Overlapping transcripts on one strand are one locus. So are ones up to 200
    kb apart, unless a transcript is in both: isoforms of one gene lie up to 197
    kb apart in hg19's Ensembl genes, and there no transcript is placed twice.
  - A later copy's ID ends `.copy2`, for the gene and for a transcript already
    on that chromosome. Name, gene_id and transcript_id stay as they were. The
    first copy keeps the bare ID, which `/pangenomes` takes for the symbol.
  - Curated sets hardly move: no row of hg19 ensGene, one gene of hg38
    ncbiRefSeq (LINC02197, on a fix contig), 2% of mm9 refGene's genes.
- **A gene set UCSC names by id takes its symbols from UCSC's own table**
  (`symbol_table` in `deriveTables.sh`): `ensemblToGeneName` for ensGene,
  `kgXref` for knownGene, `flyBase2004Xref` for flyBaseGene, `sgdToName` for
  sgdGene and yeast's ensGene, `orfToGene` for sangerGene. mm9's Xkr4 read
  ENSMUSG00000051951 and uc007aeu.1-gene. The symbol is the gene's Name; its ID
  and gene_id stay the source's. 104 of the 127 genomes with ensGene have the
  table. It names every gene of mm9, hg18 and hg19, 47 to 100% of the other 23
  measured but hetGla1 (8%), and no gene has two symbols.
- **The NCBI GFF download runs before gene derivation.** A db whose GFF was just
  fetched re-derives its gene tracks even when its trackDb has not moved. The
  rebuild stamp hashes the table, the Link table, the symbol table and the GFF.
- **An enriched track says so.** The writer records the NCBI annotation and the
  match count as `#!ncbi-*` header lines, and `src/ncbiEnrichmentNote.ts` turns
  them into a "differs from UCSC" description suffix and
  `metadata.differsFromUcsc`.

hg38 ncbiRefSeq converts in 17 s with a 1.7 GB peak. criGriChoV1 xenoRefGene
(7.8M rows) converts in 9 s.

## `deriveNcbiAccessions.ts` decides which UCSC assemblies are NCBI-derived

A `<db>-ncbiRefSeqGff` track is the full-resolution NCBI RefSeq GFF3 (gene →
mRNA → CDS/exon with the real attributes), beside UCSC's genePred-derived
`ncbiRefSeq` bigBeds. `downloadNcbiGff.sh` builds it, and until 2026-08-26 it
read a hand-written list of 11 dbs.

A hand-written list falls out of date, because make.sh fetches the UCSC genome
list live on every run: a new assembly arrives with no repo change, and so with
no GFF. rn8 (GRCr8) showed it. rn8 is a GenArk-backed alias whose `nibPath`
spells out `GCF_036323735.1`, its refNames are that assembly's RefSeq accessions
(`NC_086019.1`), and its GenArk twin at
`/hubs/genark/GCF/036/323/735/GCF_036323735.1/config.json` has had a `-ncbiGff`
track since it was built. rn8 was easy to detect, and the list lacked it only
because no step prompted anyone to edit the list.

`src/deriveNcbiAccessions.ts` derives the answer from three sources, strongest
first, measured over the 238 assemblies in the live list on 2026-08-26:

- **`nibPath`**: a GenArk-backed alias names its RefSeq accession
  (`hub:/gbdb/genark/GCF/036/323/735/GCF_036323735.1`). 16 dbs. The accession is
  the assembly the hub was built from, not an equivalent one, and all 16 have
  RefSeq-accession refNames.
- **`description`**: a native hub that spells the accession in prose. 1 db,
  `mpxvRivers`.
- **`hgFixed.asmEquivalent`**: UCSC's equivalence table, already on disk
  (make.sh rsyncs only `asmEquivalent.txt.gz` from
  `goldenPath/hgFixed/database`). 58 dbs, including the old golden-path
  assemblies that predate GenArk.

The union is 75 dbs with 1.35GB of GFF in all, and `datasets summary` lists an
NCBI annotation for every one; 42 are `suppressed`, which is normal for a
superseded assembly and does not stop the download.

**Only a GCF counts.** 55 entries name a `GCA_` in `sourceName` (hg38's is
`GRCh38 … (GCA_000001405.15)`). That accession is the GenBank submission, whose
seqids (`CM000663.2`) differ from the ones a RefSeq GFF uses, so reading it
would attach an annotation whose seqids resolve to nothing.

### `ncbiRefSeqAccessions.tsv` overrides the derivation, and four of its rows are required

`ncbiRefSeqAccessions.tsv` wins over anything derived, and `-` as the accession
turns a db off. **hg38, hg19, mm39 and hs1 have no `ucsc`↔`refseq` row in
`asmEquivalent`**, and the only accession their genome-list entry names is the
GCA, so deleting the file would drop the GFF from those four. `asmEquivalent`
recovers the other seven rows (ce11, danRer11, dm6, mm10, rn6, rn7, sacCer3);
they stay so that a curated pick beats a derived one if the two ever disagree,
and today they agree on every one.

### `import.meta.main` is false for a `.ts` entry point, which dropped every GFF track

`lib/common.sh` exports `NODE_OPTIONS=--experimental-strip-types`, so every
`node src/*.ts` here runs type-stripped, and under stripping `import.meta.main`
is `false` on node 24.2.0 (it is `true` for a `.mjs` entry point). The CLI block
at the foot of `deriveNcbiAccessions.ts` was guarded on it, so the block never
ran: the script wrote nothing and exited 0.

`downloadNcbiGff.sh` then read an empty accession list, logged
`0 assemblies detected as NCBI-derived.` (which reads like a count, not a
failure) and added no `-ncbiRefSeqGff` track to any of the 238. On 2026-08-27
the corpus held zero such tracks, while 11 assemblies still held the GFF a
pre-refactor run had downloaded, referenced by nothing. `set -euo pipefail`
never caught the bug because the script exited 0.

Two rules came out of the bug:

- Use `process.argv[1] === fileURLToPath(import.meta.url)`, which `mergeAll.ts`
  and `gencodeTracks.ts` already use and which is verified to work under
  stripping.
- **A derivation over hundreds of inputs that yields zero refuses.** The
  emptiness gate in `downloadNcbiGff.sh` exits 1 instead of proceeding, as
  `prune_stray_configs` and `check-orphan-configs` do: an answer of "none" from
  238 inputs means the run broke.

### Two gates keep a GFF whose seqids resolve to nothing out of the config

A track that loads and draws nothing looks like "this assembly has no NCBI
annotation", which is worse than no track. Both gates read local files and send
no request.

- **Addressability, before the download** (`hasRefSeqAliases`). The GFF's
  `NC_`/`NW_` seqids reach refNames only through the assembly's chromAlias, and
  `database/chromAlias.txt.gz` states whether UCSC has the RefSeq names: it
  holds `(alias, chrom, source)` triples whose source column reads `refseq`,
  `ensembl` or `genbank,ensembl`. cavPor3 has a refseq row; **oryCun2, musFur1
  and loxAfr3 do not**, and the gate drops them although they are in
  `asmEquivalent`. The gate drops `aptMan1` for a different reason: its refNames
  are RefSeq accessions under UCSC's dot-to-`v` mangling (`NW_013995860v1`), and
  it publishes no alias table to map them back. Hub assemblies skip this gate,
  since they have no rsync'd `database/` dir and need none.
- **Overlap, after the download** (`seqidsResolve` in
  `src/addNcbiRefSeqGffTrack.ts`). The gate compares `tabix -l` against the
  assembly's refNames and aliases, which settles the case a partial
  `asmEquivalent` match leaves open: galGal6 matches 455 of 464 sequences, rn6
  and oryCun2 fewer. Zero overlap skips the add-track; the GFF stays cached, so
  the next run re-checks it without a download.

When a gate cannot answer, it proceeds instead of answering no. A hub assembly
on a cold tree has nothing mirrored beside its config yet, and refusing there
would withhold the track from every GenArk-backed alias on its first build,
which is the case the detection was written for. The gate logs that it cannot
check and proceeds.

`<db>-ncbiRefSeqGff` matches `ncbirefseq` in `MINIMAL_TRACK_PATTERNS`, so a
newly detected assembly's GFF goes into its `minimal.json` too, as it already
did for the 11.

## multiWig composites, table-backed big files, and ENCODE

`ucsc2jbrowse/src/mergeMultiWigTracks.ts` converts a UCSC `container multiWig`
composite to one `MultiQuantitativeTrack` whose `MultiWiggleAdapter` has one
subadapter per subtrack, instead of N tracks.

A `type big*` track with no `bigDataUrl` keeps its file path in the golden-path
table its `table` setting names, and `src/resolveTableBigFile.ts` reads it from
the rsynced `database/` dir (`buildConfigs.ts` passes `addBigDataTracks` the
`dbDir` for this). Without that lookup the legacy ENCODE regulation composites
never convert, which on hg19 means no regulation signal tracks, since ENCODE 4
is hg38-only. The aggregate track has `metadata.multiWigContainer`, which
exempts it from the too-many-tracks drop rules in `getTrackModifications.ts`: it
is one track, and for the ENCODE ones its trackId would otherwise match the
`wgEncode*` rule.

ENCODE's individual-experiment composites (12,729 subtracks on hg38) stay
dropped. `agent-docs/reference/ENCODE_TRACKS.md` records why, what was measured,
and what would have to come first (UCSC's faceted metadata TSVs) to load them as
connections.

## hg38's ALFA track range-reads NCBI's ALFA VCF

The `ALFA populations` step (`hubtools/src/alfaPopulations.ts`) adds one
`LinearMarkDisplay` scatter to hg38. It range-reads NCBI's ALFA VCF
(`latest_release/freq.vcf.gz`, 18 GB, with a 2.8 MB tabix index), fans each site
out into one point per population with `flatten` over `samples`, and plots
`AC/AN`.

- **The VCF beat NCBI's 12 per-population bigBeds** (2026-10-21, hosted `main`,
  chr17:43,044,000–43,060,000). An 8 kb pan cost 1 request and 112 KB against 12
  and 775 KB; the first window, 3.2 MB (mostly the index) against 4.4 MB. A
  bigBed record holds a frequency string and no allele count; the VCF's AN lets
  the track drop a population counted from fewer than `ALFA_MIN_AN` alleles.
- **The VCF's columns are BioSample accessions.** Each record's title names its
  population (`esummary.fcgi?db=biosample`), and the 12 matched the bigBeds'
  frequencies at rs8176310 to 4 decimals.
- **`latest_release/` changes in place** on a new release, and NCBI archives the
  old one under `archive/release_N/` months later. NCBI wrote release 5's index
  17 minutes after its VCF, so a regeneration can briefly serve a mismatched
  pair.

## Some tracks open as a plot of one column

- **`hubtools/src/columnDisplays.ts`** puts a display first on gnomAD v4.1
  genomes and exomes (points at `AF` on a log axis, colored by `annot`) and on
  the GWAS Catalog (a Manhattan plot of `-log10(pValue)`, ruled at 5e-8). The
  derived `LinearBasicDisplay` stays second.
- **Two hg38 groups are one track with a row per file**: `hg38-longReadVariants`
  (17 cohorts) and `hg38-dbVar_common` (13), in `ucscExtensions/hg38.json`, each
  a `MultiWiggleAdapter` over the bigBeds drawn by
  `LinearMultiRowFeatureDisplay` with `rows.field: source`. A row loses the
  source track's mouseover, labels and filters. Their originals, and MEI's four
  (34 in all), are `DELETE`d in `ucscRenames/hg38.json` and stay deleted (Colin,
  2026-11-09, aiming at the newest v5 beta): v5 drops a track a saved session
  names but the config lacks, with a warning, while v4.3.0's code falls back to
  the default session (traced, not booted). The later combined tracks keep their
  originals instead.
- **Booted on main on 2026-10-26 and left as they were:** GTEx eQTLs by tissue
  drew every row in the default blue, ignoring their itemRgb, and the four MEI
  tracks merged the same way drew no features at all.
- **All of them use main's spellings**, which v5.0.0-beta.20 is the first
  release to read in full; `checkConfigCompat.mjs` boots them on it.

## Combined composites are one file, rebuilt from trackDb each run

`ucsc2jbrowse/combinedTracks/<db>.json` names a composite or supertrack and a
subtrack type (hg38: `uniprot`, `fiberSeqCompendium`, `unusualcons`,
`problematicSuper`, `mappability`); every bigBed below it of that type is a
source, whatever composites sit between. `createCombinedTracks.sh` (Phase 3,
every run) reads that composite's subtracks from the current trackDb, rsyncs
their /gbdb/ files into `<downloads>/<db>/gbdb/`, and dumps them through
`@gmod/bbi` into `<built>/<db>/combined/<composite>-<type>.bed.gz`: a `#` header
naming the union of the subtracks' autoSql columns, then every row with a
`source` column holding the subtrack's shortLabel less the words all of them
share. `addCombinedTracks` (`src/combinedTracks.ts`) adds one track per file,
its `mouseOver` with each source's own label read back as `${source}` and its
links from the composite. A sample UCSC adds or drops joins or leaves the file
and the row order (trackDb priority) on the next run; a composite gone from
trackDb, or down to one source, adds no track. The original subtrack tracks
stay, except under a faceted composite (below): in v4.3.0's code a session
naming a deleted trackId fails to resolve and falls back to the default session
(traced, not booted), where main drops the track with a warning.

- **A family's url and trackId are permanent once published**:
  `jbrowse.org/ucsc/<db>/combined/<composite>-<type>.bed.gz` and
  `<db>-<composite>-<type>`, built from the spec entry's two fields alone and
  rewritten in place when a source changes. Renaming either field moves both,
  and nothing deletes a combined file, so the old url keeps serving its last
  build; change a family by adding an entry, not editing one.
- **One file beats N bigBeds per view** (2026-11-09, measured with `@gmod/bbi`
  and `@gmod/tabix` request counters, identical feature counts both ways).
  Opening the 41 Fiber-seq peak files over BRCA1 cost 264 requests and 983 KB,
  against 2 and 710 KB for the combined file, most of it the 566 KB index read
  once; a pan cost 41 requests against 0–1. UniProt's 15 cost 107 requests and
  522 KB against 3 and 242 KB. hgdownload answers over HTTP/1.1 at ~180 ms a
  round trip from a laptop, so a browser's 6 connections put the Fiber-seq open
  near 8 s and UniProt's near 3 s.
- **Sizes**: Fiber-seq peaks 320 MB of bigBed → 194 MB + 566 KB index (9.25 M
  rows); UniProt 49 MB → 36 MB + 78 KB (1.0 M rows, two autoSql schemas:
  Mutations has its own columns, blank in the others' rows). A full combine of
  both takes ~37 s on ada; an unchanged run, under 1 s.
- **The combined file's stamp covers its source list, every source file and the
  combining code**, so a relabelled subtrack or a code change rebuilds it
  without touching `DERIVATION_SOURCES`, which would re-derive every UCSC track
  file.
- **`facet` caps at 40 sections** (`MAX_GROUPS`) and folds the rest into one;
  Fiber-seq's 41 samples open on `LinearMultiRowFeatureDisplay` instead, which
  production's `config.json` strips, so production opens its 41 in the grouped
  display with one overflow section.
- **The grouped display's `maxFeatureScreenDensity` is the source count**: at
  the default of 1 feature/px, main refused the combined UniProt track over
  TP53's 26 kb and Fiber-seq over 200 kb, densities each original track stays
  under.
- **Mappability is `combine: adapters`**: a `MultiWiggleAdapter` over the 12
  upstream Umap/Bismap bigBeds, no derived file. They total 2.9 GB of bigBed
  (each k24 Bismap file is 1.25 GB), unchanged since 2017, so a combined file
  would cost several GB and a sort of hundreds of millions of rows to save a
  fan-out at views zoomed in to a few kb, the only zoom these draw at. Each
  subadapter passes the same url check as a single-file track, since one 404
  child fails the whole adapter.
- **Rows keep trackDb's `color`** (`rows.colors`), which for mappability marks
  the k-mer length. Sources under different composites of a supertrack stay
  together, in the composites' priority order.
- **Sizes of the other two files**: Unusually Conserved 16 MB from 12 bigBeds
  (one header of 100+ columns, since hConDels carries its whole table);
  Problematic Regions 146 MB from 9, most of it GIAB's all-difficult regions and
  their complement (4.8 M rows each).

### A faceted composite is offered only as its families' tracks

A faceted composite is one whose `dataTypes` setting lists the kinds of data
each of its samples has; hg38's Fiber-seq Compendium
(`acc|"Percent accessible" peaks|"FIRE peaks" hap|"Haplotype accessibility" ...`)
is the only one in any UCSC trackDb as of 2026-11-16. Its 41 samples times six
data types were 246 tracks; Colin decided (2026-11-16) to offer it only as
multi-row tracks, with no per-sample track at all, so hg38 lists six.

- **A `bigWig` family** (`{ "composite", "type": "bigWig", "display": "rows" }`)
  is a `MultiQuantitativeTrack` over the upstream bigWigs, a
  `MultiWiggleAdapter` with no derived file, and over a faceted composite it
  makes one track per data type, `<db>-<composite>-<data type>`. A member is the
  composite's subtrack named `<composite>_<sample>_<data type>`.
- **A sample's leaf bigWig is a row** (`rows: { field: 'source' }`), named by
  its shortLabel less the words every sample's shares. **A sample's multiWig
  container is a row** (`rows: { field: 'group' }`): each subtrack keeps its
  shortLabel and UCSC color and carries the sample as `group`, so the haplotypes
  or significance thresholds overlay in the sample's row, in the container's
  subtrack order (trackDb priority, which puts the strictest CpG-difference
  threshold, red, last). No JBrowse release reads `rows.field: 'group'` yet;
  main's `jbrowse validate` reports it.
- **The family's `height` is each track's display height**, 500 px for the
  Fiber-seq tracks, about 12 px and a label per row of 41. A tall multi-row
  track states its height; it is never derived from the row count (Colin).
- **A color every source shares is left out**: each sample's accessibility and
  CpG bigWig says `color 0,0,0`.
- **The scale and summary are the member's** `viewLimits` and
  `windowingFunction`, through hubtools' `getUcscWiggleDisplay`, as for a single
  bigWig: 0-100 with `maxScore` for accessibility, `score` for CpG, -100-100 for
  the CpG difference.
- **A track is named by its data type's label** ("Fiber-seq Compendium - Percent
  accessible"), its description by the words every sample's longLabel shares.
  The bigBed family over the same composite keeps its trackId and url
  (`fiberSeqCompendium-bigNarrowPeak`) and is renamed "FIRE peaks".
- **Hosts, measured 2026-11-16 at BRCA1**: v4.3.0 opens all six and draws every
  source of a signal track in one overlaid plot, since it reads no `rows`.
  v5.0.0-beta.21 refuses the three grouped tracks ("has an invalid
  configuration", a snackbar), and `check-config-compat` fails on them there;
  v5.0.0-beta.22 is the first release that opens them (2026-11-17).
- **The per-sample tracks a family track covers leave the config**, with their
  multiWig containers (`replacedTrackIds`), and only once that track is built,
  so a missing combined file leaves the originals in place.

### A signal set is offered only as its rows

A `bigWig` family over any composite, faceted or not, is one
`MultiQuantitativeTrack` named for the composite, and the subtracks it covers
leave the config. Colin decided this on 2026-11-19, after the hosted hg19 list
read as dozens of one-sample signal tracks: PolyA-Seq was 18 tracks, two of each
named alike, and mm10's ENCODE time course was 312. A v4.3.0 session that names
a removed subtrack falls back to the default session; a bigBed family still
keeps its originals, for that reason.

- **Which sets** is a hand-written list per assembly, as for Fiber-seq. A set
  belongs when its subtracks are one measurement in one unit over samples or
  conditions (tissues, donors, k-mer lengths, antibodies). A composite that
  mixes units stays as tracks: hg19's UCSF Brain Methyl holds raw coverage
  beside CpG scores, and its Constraint scores are four different scores.
- **A subtrack that names a table, not a `bigDataUrl`**, is a source through the
  url the config's own track for it reads (`uriOf`), which the big-file step has
  resolved and probed. Every 2012-era set is of this kind (PolyA-Seq, deCODE,
  the brain histone and mappability composites).
- **Rows are in the composite's `sortOrder`**, each subgroup in the order its
  `subGroupN` line lists its values, then trackDb priority, then table name read
  numerically. A time course reads in time order, k-mer lengths 24 to 100.
- **A row is named by its shortLabel less the words every row shares** at either
  end, unless that leaves a row with no letter in it ("CRG Align 36" stays
  whole). Rows that still read alike take the subgroup values that tell them
  apart: PolyA-Seq's two "Brain" tracks are "Brain Forward" and "Brain Reverse".
  A view stanza between the composite and its subtracks is neither a member nor
  a container.
- **`splitBy` makes a track per value of one subgroup**, for a set with too many
  subtracks for one track: mm10's time course is 17 tracks, one a tissue, of 4
  to 32 rows. The values and their order are the composite's; a subtrack without
  the subgroup stays a track.
- **Scratch build, 2026-11-19**: 11 assemblies, 632 subtracks out and 42 tracks
  in (hg19 56 to 5, mm10 312 to 17, wuhCor1 171 to 8), no other change to any
  config.

### Domain calls are drawn by their edges

UCSC's TAD sets are one track per sample: 464 from the 3D Genome Browser and 117
from ENCODE on hg38, 30 and 16 on mm10 and mm39. They took hg38 from 573 tracks
to 1179 in the run of 2026-12-23, which is why `checkTrackGrowth.mjs` now stops
such a run. Colin decided on 2026-12-27 to offer them only combined, with the
originals gone (`replace: true`), and Schmitt 2016's 21 boundary tracks on hg38
and hg19 the same way. hg38 comes out at 580 tracks.

A family with `edges` (`src/combinedEdges.ts`) makes two tracks, and up to four:

- **`<db>-<key>-share`**: the percent of each organ's samples with each
  boundary, a row per organ. One tabix-indexed bedGraph, a value column per row,
  so it needs no bigWig tool. Edges a 25 kb bin or less apart are one boundary
  (`mergeEdges`), and it gets one bar of 20 kb. Until 2026-12-28 every 25 kb bin
  had a value and counted its neighbours' edges, so blood's boundaries at 68.29,
  68.36 and 68.45 Mb of chr2 were one block, and Colin could not find the one
  that other organs lack. Organs under 5 samples share the row "Other". The
  percent is of the samples with calls on that chromosome: 271 of the 3D Genome
  Browser's 464 have any on chrY, and ENCODE lacks some samples on 23 of 24
  chromosomes. An organ with fewer than 5 there, and not most of its samples,
  gets a blank.
- **A row's bar has the summary's color where the summary names it**, in
  JBrowse 5. A bedGraph cannot mark one value, so the percent is written again
  in a column `Blood (25) differs`, which the mark display draws over the row
  and the plain display hides. Only a family with a summary has them: the 3D
  Genome Browser's 10 trachea samples are one study's, and would be orange at
  492 boundaries. Every other bar is the summary's pale: Colin asked what the
  purple of blood's T/NK and B cell rows meant, and it meant only that they were
  subgroups.
- **Orange is an organ against all other samples, teal T/NK cells against B
  cells**, in both tracks and with the same words in both keys. One orange for
  the two needed a key that said "differs", which Colin found vague, or two
  orange lines, which he found odd. No one sentence is true of both: at 361 of
  the 550 boundaries where T/NK and B cells are 60 points apart, T/NK cells are
  within 60 of all other samples. Text a reader sees says tissue, since blood is
  no organ; `Organ` is the name of UCSC's column.
- **`<db>-<key>`**: a tick at each boundary, a row per sample, banded by organ
  with the names beside the rows (Colin's idea). `rows.groups` reads the organ
  back from the row's name, `Blood: K562`.
- **`<db>-<key>-summary`**, where the spec has `summary`
  (`src/sharedBoundaries.ts`): a bar per boundary, dark where 80% or more of the
  samples have it, orange and labelled "more in blood" or "less in blood" where
  one organ is 60 points or more from the rest, and teal where only its
  subgroups are that far apart. hg38's ENCODE set has 1,826 dark, 575 orange,
  542 teal and 9,032 pale, in 118 KB. Colin chose on 2026-12-28 to have it
  beside the percents by organ, not in their place: the counts and the reading
  of them are both wanted.
- **`<db>-<key>-domains`**, where the spec has `domains`
  (`src/sharedDomains.ts`): an arc over each domain that at least `minPercent`
  of the samples with calls on the chromosome share, and at least 2. Calls with
  both ends within a 25 kb bin of the commonest pair are one domain. hg38's
  ENCODE set comes to 7,121 arcs in 128 KB, at 20%.
- **An arc's color is one of five rainbow steps**, blue under 30% to red at 60%
  or more. Colin could hardly see the shades of the one-blue ramp it had, chose
  a rainbow on 2026-12-28 over three blues, three hues, and the percent as the
  arc's height, and the steps over a smooth one.
- **`subgroups` split an organ's row**: ENCODE's blood has a row for its 11 T
  and NK samples and one for its 9 B samples, teal where the two are 60 points
  apart. That is 550 boundaries, about 27 with the labels shuffled, and 542 of
  them showed nothing before, since blood's row is between the two. At _IKZF1_
  all 11 T and NK samples have a boundary that no B sample has. The T and NK
  samples are from about five donors. Lung and colon hold too few samples to
  split, and "Other" has at most 4 of any one organ.
- **`leaveOut` drops the calls lifted from hg19**, 5 on hg38. They have a fifth
  of the boundaries that 90% of the others do, and three passed `minCalls`.
- **The samples no track counts have a band of their own**, "Few calls", at the
  bottom of the ticks. Among the others, their blanks read as boundaries they
  lack.
- **`rowOrder` sorts the ticks' rows, and nothing clusters them.** Colin asked
  for clustering on 2026-12-28. Samples do group by organ: with assay, depth and
  grid held, the nearest is of the same organ 81% of the time, 34% by chance.
  But clustering inside each organ put the samples whose domains sit on a 10 kb
  grid on one side and those on a 5 kb grid on the other, in heart, lung, colon
  and blood vessel, and that is a setting of the caller which ENCODE's table
  does not give. About 3 in 10 counted samples are on the 10 kb one, by their
  coordinates. Clustering that ignores organs breaks them into 33 pieces or
  more.
- **Three of ENCODE's contact maps sit beside the calls**
  (`ucscExtensions/hg38.json`), read from ENCODE's own bucket: GM12878, CD8 T
  cells and heart left ventricle, so that each of blood's subgroups and one
  other organ has a map to compare. The CD8 one was picked over the deeper
  activated CD4 one, which has a blank bin at _IKZF1_'s boundary. A track of one
  map over another (`observed/control`) was mostly speckle, and a log scale hid
  the triangles. By the samples' own calls, GM12878 and heart show the named
  difference at 313 of 552 boundaries, so no description says that the maps show
  it everywhere: at _PLEK_ and _EYA4_ they do not.
- **No track of the difference between two of the maps' boundary strength.** One
  was tried, scored in 5 kb bins from the contacts inside and across each place.
  On chr3 and chr11 it colored 14 of the 62 boundaries that differ between T and
  B cells the right way, and 373 of the 714 that ENCODE called in both samples.
  The percent rows already show the difference, from 93 samples.
- **A row of percents has room over a full bar**, or two rows at 100% read as
  one tall one. Its axis is off, since it would say 115 in every row.
- **`minCalls` keeps ENCODE's shallow samples out of every count.** Its 117 hg38
  samples have 4 to 10,276 domains each, by how deeply each was sequenced. Of
  the boundaries that 90% of the 53 deepest have, samples with under 3,000 have
  26% or fewer at the median and those with 3,000 to 5,000 have 80%, so breast
  read as 46% and brain as 52%. The 21 under 3,000 keep their rows of ticks,
  which are the only copy the site has of their calls. File sizes say the 3D
  Genome Browser's and the mouse samples are even, within about twofold.
- **The organs differ for real, in few places.** Measured on the 96 samples
  counted before `leaveOut`, when 552 boundaries were orange for an organ and
  not 575: with the organs shuffled among samples of like depth, about 20 would
  turn up. Of heart's 277 gains, 237 stand against tissue samples of the same
  assay alone. Blood gains one at _CXCR4_ and lacks two at _MEIS1_. An organ
  needs 7 samples to be named: blood vessel, with 5, had 246, and 64 when
  shuffled.
- **20% loses the 1.9 Mb _SOX9_ domain**, which 8% of ENCODE's samples have. Its
  caller finds small domains, 190 kb at the median. Mouse, with 16 samples,
  stays at 5%.
- **Only ENCODE has the arcs, since only its domains leave gaps and nest.** On
  hg38's chr1, 99.7% of the 3D Genome Browser's domains touch the next and none
  overlap, so each is the space between two ticks. Of ENCODE's, 71% have a gap
  after them and 26% lie inside another, so its ticks do not say which start
  goes with which end. mm10 and mm39 are the same.
- **An arc here is not a loop**, whose two ends touch: a domain is a stretch in
  contact mostly with itself. The track's description says so.
- **The arcs keep the link mark's default shape.** `interpolate: 'nested'` never
  crosses two arcs, but v5.0.0-beta.22 refuses the track over it.
- **A sample's domains are not drawn as bars**: the 3D Genome Browser's abut, so
  its row would be a solid one.
- **Each sample has one feature across every chromosome it has calls on.**
  JBrowse draws no row for a sample with nothing drawn in view, so at _SOX9_ the
  87 of 93 blood samples without the boundary lost their rows, which hid the
  difference. A `filter` on the mark drops the rows too.
- **That feature is the pale band behind every second organ**, and transparent
  on the others. Colin picked it on 2026-12-27 from four renders. A strip alone,
  in UCSC's 16 organ colors, left the edges between organs hard to see. Ticks
  colored by organ show the edges, but break up the stripe of a boundary most
  samples share, which is what the track is for. The names say which organ is
  which, so the strip takes two shades in turn, as do the rows of the plain
  display of percents, which touch.
- **The ticks and arcs tracks are in `config-staging.json` only**
  (`metadata.needsJBrowse5`, read by `withoutV5Only`): v4.3.0 has no row
  display, and the plain one caps at 40 sections. v4.3.0 opens the share track
  behind "Force load", its organs overlaid; the setting that lifts that is one
  main calls legacy.
- **The organs come from the composite's `metaDataUrl` table**, joined on
  `primaryKey`, the end of the subtrack's name. `<key>.groups.json` is written
  with the two files, so the config never names a row they lack.
- **Sizes**: 11.3 MB and 1.5 MB for the 464 samples, 12 s each to write.

UCSC's own "TAD boundary stability" (`tadsMcArthur`, 37 maps) stays: it has no
organs, but its calls were made to be compared, which UCSC says the 3D Genome
Browser's were not.

### A layered ENCODE track opens as rows where `ucscMixins` says so

A `container multiWig` with `aggregate transparentOverlay` opens with its
subtracks overlaid, as UCSC draws it. `ucscMixins/<db>.json` gives the hg38 and
hg19 layered histone, DNase, ATAC, CTCF and transcription tracks a display with
`rows: { field: 'source' }` instead, a row per organ or cell line as the
Fiber-seq tracks have, and a stated height for the ones with dozens of rows
(Colin, 2026-11-19). The trackId is unchanged. The strand pairs (PRO-cap, CAGE)
and the 95- and 102-subtrack signal tracks stay overlaid.

## The track selector's groups run in UCSC's order, genes first

A config's tracks are written in the order its track selector should list them
(`tracksInTreeOrder`, hubtools), and `hierarchical.sort` is off for both names
and categories. JBrowse's own category sort is alphabetical, which opened every
list on Comparative Genomics; Colin asked for genes first (2026-11-19), and
pointed at the order the hubs already carry.

- **A group ranks by its priority in the assembly's own `grp` table**
  (`<db>/database/grp.txt.gz`, on 217 of the 221 golden-path assemblies), so
  mm39's Variation follows Comparative Genomics as UCSC lists it. A config with
  no table (a GenArk hub, an assembly UCSC serves as a hub) takes hg38's and
  hg19's priorities.
- **Genes and Gene Predictions leads whatever its priority**, since UCSC puts
  Mapping and Sequencing ahead of it. Pairwise alignments, which is ours, comes
  last, after any group the table lacks.
- **Within a group**, its own tracks by name, numbers by value, then each
  subcategory. Tracks with no category stay first, as they came.
- **JBrowse cannot do this with its own flags**: `sort.trackNames` alone sorts
  the whole list by name, and the groups then appear in the order their first
  track does. Every host back to v4.3.0 draws tracks in config order with both
  flags off.
- **The UCSC builder orders twice**, in `enhance` and again before it writes,
  over the tracks the later steps add. Scratch build, 2026-11-19: all 239
  configs keep the same tracks, and the text-index plan is unchanged.

## The UCSC genome list's timestamp rebuilt the website every run

`api.genome.ucsc.edu/list/ucscGenomes` stamps every response with the time of
the request:

```
"downloadTime": "2026:09:10T00:00:14Z", "downloadTimeStamp": 1788998414,
"dataTime": "2026-08-18T15:38:37",      "dataTimeStamp": 1787092717,
```

`dataTime` is the data clock and stays the same between fetches; `downloadTime`
changes, so make.sh's `curl > list.json.raw` writes different bytes on every run
whether or not UCSC changed anything. Two fetches two seconds apart differed at
byte 39.

The sync copied that file to the bucket, and the rclone changed-object count
gates both the `/ucsc/*` CloudFront invalidation and run.sh's decision to
rebuild the website. So every run invalidated, rebuilt astro, shipped the 5.4GB
tree and invalidated `/*`, and the branch that logs "No genark/ucsc/website
changes detected; skipping website build, deploy, and CloudFront invalidation"
never fired. The last 12 run logs all showed `list.json.raw: Copied` and
`ucsc=1` in the RUN SUMMARY. On 2026-09-09 the timestamp alone caused a 5.4GB
deploy.

The sync now excludes `list.json.raw`, as it excludes `.pipeline_hash` and
`tracks.json`: the file is build state, nothing reads it from the bucket, and
`src/transformGenomeList.ts` turns it into the published `list.json` without the
timestamps. The stale copy stays in the bucket, since rclone leaves excluded
objects alone on both sides.

**Anything synced whose bytes depend on the clock turns a change-gated deploy
into an unconditional one**, and no error reports it, because the pipeline acts
on whatever the sync reports as changed.

## Each derivation phase prints its own progress

`PARALLEL_OPTS` drops `--bar` when stdout is not a terminal, so each derivation
phase prints its own progress; without it, a running phase and a hung one look
the same in the log. A re-derivation on 2026-09-07 took 37m56s for BED tracks,
8m14s for RepeatMasker and 9m40s for gene tracks.

**Drop `xxhsum`'s stderr at every call site.** `xxhsum` 0.8.1 writes a 72-byte
carriage-return progress line to stderr per invocation and has no flag to stop
it (`-q` applies to benchmark and check mode). Run per derived file, those lines
joined into one 297,917-character line that hid the `log` lines after it from
`grep '^\[2026'`. `detect_changed_assemblies`, `needs_rebuild`,
`save_rebuild_stamp`, `source_tree_hash` and the trackDb stamp all drop it. A
failed hash still reads as "changed" and rebuilds, which is the safe direction,
and `save_rebuild_stamp`'s pipefail still fails the job.

`run_for_assemblies` and `run_for_assemblies_lenient` share one body with a
`--joblog`, and print one line per phase naming the assemblies that took most of
its time. Both were checked against real `parallel` in all four combinations of
strict/lenient × success/failure. `ucsc2jbrowse/common.test.sh` pins that the
lenient runner survives, names the failing assembly and reports timing, and that
the strict one still aborts under `set -e`.

## UCSC hubs and GenArk aliases (two-flavor configs)

make.sh fetches the UCSC genome list live from
`api.genome.ucsc.edu/list/ucscGenomes` on every run, so new UCSC assemblies can
appear, and break the pipeline, without any repo change.

Hub-backed entries (`nibPath` starts with `hub:`) come in two forms, and
`buildConfigs.ts` (`hubUrl`) derives the `hub.txt` URL from `nibPath`, not from
the assembly name:

- native UCSC assembly hub (e.g. `hs1`, `mpxvRivers`): `hub:/gbdb/<db>/hubs` →
  `/gbdb/<db>/hubs/public/hub.txt`
- **GenArk-backed alias** (e.g. `rn8` = GRCr8): `hub:/gbdb/genark/<GC[AF] path>`
  → `/hubs/<GC[AF] path>/hub.txt` (served from `/hubs/`, not `/gbdb/genark/`)

A GenArk-backed alias has no golden-path `liftOver/` directory; UCSC publishes
its chains only in the GenArk hub. `addChainTracks` (`src/createChainTracks.ts`)
therefore names the PIFs the GenArk twin's committed config already lists, by
absolute `jbrowse.org/hubs/genark/…` url, instead of building a second copy. The
UCSC build then reads `hubs/`, so genark `make.sh` has to run first, and run.sh
runs it first.

A UCSC assembly and a GenArk assembly can be the same biological genome, and
both get a full config on purpose. `buildUcscMapping` (`mapAccessionsToUcsc` in
`website/src/utils/ucscMapping.ts`) maps an NCBI accession to a UCSC db name,
and the accession page prefers the UCSC config (`/ucsc/<db>/config.json`) when
one exists, falling back to the GenArk config. The mapping takes an accession
(or its paired one) that the entry's `sourceName` or description names; failing
that, an entry of the same taxon whose description spells the same assembly
name, with a `.pN` patch suffix dropped (`GRCh38.p14` → hg38, `GRCg6a` →
galGal6). A shared accession base is never enough: GRC keeps one base across
major versions, and the old base fallback sent GRCm38's `GCF_000001635.26` to
mm39. When unsure the mapping returns nothing, which launches the GenArk config
instead of the wrong genome. Do **not** "dedup" GenArk aliases by pointing them
at the GenArk config: that would make them inconsistent with hg38/mm39/etc., and
the accession page relies on `/ucsc/<db>/config.json` existing.
