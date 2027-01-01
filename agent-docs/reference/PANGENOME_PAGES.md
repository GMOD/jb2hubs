---
name: pangenome-pages
description:
  'How the /pangenomes pages, the graph config in the bucket, the lane-width
  rule and the haplotype panels work, and what was removed from them.'
---

# The pangenome pages

The traps an agent has to be told are in `website/src/pangenome/CLAUDE.md`, and
the rules with their reasons are below. The data side (routes, how many
haplotypes have each segment, the sidecar's measurements) is in
`agent-docs/reference/PANGENOME_PORTAL.md`, and open work is in
`agent-docs/ideas/collections/pangenome-followups.md`.

## The pangenome graph config is ours, and it is stored in the bucket

`website/pangenome-config/hprc-grch38.json` is the config every HPRC graph
launch opens (`graphBrowser.configUrl` in
`website/src/pangenome/pangenomeDataset.ts`), and its five siblings serve the
other graphs. `upload.sh` beside them publishes each to
`s3://jbrowse.org/pangenome/<name>/config.json` with an `upload_if_changed`
stamp. jbrowse-web fetches `?config=` from the visitor's browser, and only the
bucket sends CORS headers; genomes.jbrowse.org sends none. **Run
`website/pangenome-config/upload.sh` before deploying a change that touches
one**, because a launch naming a config the bucket lacks fails to fetch. It
refuses, sending nothing, where a live file is neither this checkout's nor its
stamp's: another checkout uploaded it, so pull main first. `--check` only
compares. The compare and the upload are seconds apart, not atomic. The data
stays under `jbrowse.org/demos/`, built in jbrowse-components. ADR
`agent-docs/architecture-decision-records/0006-pangenome-configs-stay-in-this-repo.md`
records why the configs are kept in this repo.

The plugin url is the plugin store's `latest/` entry point
(`jbrowse.org/plugins/jbrowse-plugin-graphgenomeviewer/latest/…esm.js`), where
jbrowse-plugin-list rehosts the release its `GraphGenomeView` entry pins. The
plugin links an unreleased `@jbrowse/render-core`, so a pinned release stops
booting as `main` moves, and keeping it booting means bumping that pin. The
plugin shows an error page on every released host (`createSvgIcon`, measured
2026-08-26 on `latest` = v4.3.0). Every launch on the site targets `main`, where
the plugin boots, so `JBROWSE_BASE` cannot point at a release the plugin fails
on.

Each config sets `configuration.rpc.workerCount` to 2. Every RPC worker
evaluates jbrowse-web's worker bundle and the graph plugin before it answers a
read, and the default pool boots one a track, up to five. Replayed on 4 cores
with 80 ms round trips (2026-12-21, medians of 3, plugin files cached), two
workers against the default finished the dog FGF4 launch in 2.6 s against 3.0 s
and a 300 kb dog window in 2.7 s against 3.1 s. At LPA and AMY1 the genes drew
no later and the graph no later. The plugin's cache lifetimes are
jbrowse-plugin-list's ADR 0011: a release can reach a browser ten minutes late.

`pnpm check-pangenome-launches` boots every launch of every dataset on `main`,
including one whole chromosome each (the shortest), and reads back which tier
the graph track cut. A whole chromosome has to be `fine`, the haplotypes' paths
from the events file: `coarse` means that file was not read. A staging deploy
runs it for every walk dataset when the pangenome inputs change ("One pipeline,
held before it ships", below); run it by hand with `--dataset` to narrow it. The
JBrowse docs' pangenome tutorials (`website/docs/tutorials/pangenome_hprc.md`
and its `pangenome_*` siblings in jbrowse-components) describe these pages, so a
visible change here is owed there.

### One graph, one route, and almost no prose

`/pangenomes/<id>` (`hprc`, `mouse`, `bovine`, `arabidopsis`, `fly`, `rice`,
`tomato`, `dog`) is a page per graph, rendered by
`website/src/pages/pangenomes/[dataset].astro` from the dataset. `/pangenomes`
lists them and has nothing else. A graph's page is its heading with one link to
its tutorial, the **Gene or region** box with the dataset's loci in an
**Examples** select beside it (`PangenomeRegionBox.tsx`,
`pangenomeExamples.ts`), the file table, folded, and the Method fold, closed. A
bare visit opens the first example, so the page starts with an answer, and the
first example is the dataset's clearest map: CFH / CFHR, Myo5a, ASIP and RPM1,
each a few rows with the reference's structure common, and each one a known
allele's window, which the index names the dataset by (`leadAllele`). Cattle led
with POLLED and Arabidopsis with FLC until 2026-12-14: the graph folded POLLED's
202 bp away ("1 site under 300 bp folded"), and FLC has no allele card. Until
2026-11-12 HPRC opened on MHC class II (seven near-identical "19 kb shorter +3x
more" rows and 67% "other forms"), mouse on Nlrp1 (no haplotype on GRCm39's
structure), cattle on KIT (two allele cards over eight "fewer KIT repeats" rows)
and Arabidopsis on RPP5 (69% "other forms", every row 4%); Colin did not want
the noisiest first. The page has no whole-chromosome links: their coarse-tier
plots read as meaningless (2026-10-12).

- **One link, no lede (2026-11-11):** Colin found the panel sentence and the
  line of five links (HPRC, release files, sample assemblies, the projections
  README) removable "without much loss of generality or understanding", and
  asked for one link to the tutorial, which links the rest.
- **Method only in a closed fold (2026-12-13):** Colin allowed methodology back
  only as a compact `.ui-fold`, closed by default, with nothing of it always
  visible; the lede stays gone. `methodLines` (`pangenomeMethod.ts`) derives
  each line: the dataset's `build` record (tool, version, who built it, a
  reference accession only where the README gives one, a sample the build left
  out, the README link), the forms source, the panel's counts, the 1% row rule
  and what the lanes draw of a gene. It states no threshold the page states
  already. The counts are generated from the walk or sidecar header
  (`build/generatePangenomeHaplotypeCounts.ts`), and
  `pnpm check-pangenome-assets` fails where they drift or a README is not 200.
- **The examples are a select, not a row of links (2026-11-11):** HPRC's wrapped
  to three lines above the answer, and the select names the example on screen.
- **The box never remounts (2026-11-21):** the form was keyed on the question,
  so Enter replaced the input and dropped the keyboard to the page body. Its
  text is the question asked until the reader edits it, and a draft belongs to
  the question it was typed over (`RegionForm`), so an example picked beside the
  box replaces what was typed with nothing to clear.

The box is the page's only client JavaScript. Its design is the site's table
rules, the shared query row (`GeneCombobox`, `.ui-form` and `.ui-select` from
`ui.css`, the controls /gene and /protein-browser use, so the box suggests a
gene symbol as it is typed), and `pangenome.css`: the page head, the lane map
(`.ui-lanes`, `.ui-track`, `.ui-mark`) and `.ui-fold`, the one disclosure style
every fold on the page wears. Prose under the headings is two sizes, the
answer's sentences at `--text-md` and everything secondary at `--text-sm`; the
map's row names and key are `--text-xs` and its ticks and gene names
`--text-2xs`. Colin called the page before this "a bad mishmash of weird text
sizes", its two folds different colors and sizes (2026-11-11). The 2026-09-16
review found the page before that a wall of prose and buttons.

The box replaced a loci table (b9b1299) of 22 rows of five launches on HPRC (136
links, 2,629 px) that read as a list of hard regions. A reader names a gene or a
region, or clicks an example, and the answer is that one window: what it opens
as (`regionLaunches` in `pangenomeLinks.ts`, each launch with a line saying what
it draws) and, where the dataset publishes a structural-state sidecar, which
forms the haplotypes have there. The HPRC page is 974 px before a question. The
table had three things the box lacks: the variation class column, the gene hub
link, and launches that work without JavaScript.

**The answer is a map, and JBrowse is one button.** `PangenomeMap.tsx` draws the
window in the /protein-browser's shape:

- **On screen:** a ruler, the window's genes, then the reference's structure and
  one row per group of structural forms. No row states a count or a share of
  haplotypes. Under it, a key names each kind of mark the window draws, and only
  those.
- **One button:** "Open in JBrowse" opens the first launch, and the others are
  plain links beside it, each with what it draws as its tooltip. Clicking a row
  focuses it: the button then names and opens that row's haplotype as a lane,
  and clicking the row again clears it.
- **Why:** the 2026-11-21 review opened all 59 examples and found the page
  repeating itself. Colin asked for the page trimmed "to the bare minimum" and
  left the picks to the review:
  - **No headline sentence.** "68% of haplotypes here have GRCh38's structure"
    sat 60 px above a row reading "GRCh38's structure 68%". `headline`
    (`pangenomeProse.ts`) still words the live region.
  - **No share bars, and no sizes inside the blocks.** At 1–7% a 32 px bar was
    one or two pixels of fill, and HLA-DRB1 printed "2.7 kb" nine times. A
    block's tooltip states its size, and a cited allele's its size in words too.
  - **No sentences under the key.** A row's tooltip says what it gathers.
  - **No "More about this window" fold.** Its first launch was the button's own
    url, on a wide window its only content, and its table repeated the tooltips.
    What only it said, the unaligned count, is a row of the map.
  - **No graph caption.** The drawing's own legend names the highlighted
    haplotype and what thickness means; the caption's words are the alt text.
  - **Coordinates in the subtitle only where the box does not show them.**
- **The row with no change is first, and drawn only where a haplotype is in it**
  (2026-12-27): "No change of 1 kb or more" and "Same length as GRCm39 (within
  50 bp)" stood at the top of every map, with nobody in it at 10 of 121 human
  windows, and at mouse's Nlrp1, Nnt and Ly49 and cattle's KIT, BoLA class I and
  BoLA-DQ. While rows had shares it said 0%; without them it read as if some had
  the reference's length. Nothing takes its place. Sorted by share it was first
  in 33 of 57 example maps, lower in 16. The gene page leads with its reference
  row the same way.
- **Forms that differ only by changes under a tenth of their largest share a
  row** (`rowKey`, `MAJOR_SHARE`), drawn as the marks all of them carry. Cattle
  KIT drew eight rows, seven named "fewer KIT repeats", and mouse Agouti five
  named "no a insertion +9 more" to "+15 more": 29 of 57 example maps had rows
  sharing their largest change, 18 two rows of one name. A cited allele always
  tells rows apart, whatever its size, so KIT's long and intermediate alleles
  keep theirs, and is one change however it is sized: GSTT1's gene is a 54 kb
  insertion on 190 haplotypes and 55 kb on 20. Two rows left with one name take
  their second change into it ("fewer KIT repeats, KIT long (ancestral)"). The
  launches still take the unmerged forms (`lanes`, `laneHaplotypes`).
- **"N with no call here" and "N not read whole here" were rows, without a
  share, until jb2hubs e4b0b7d4**; no row counts haplotypes now. The second
  counted haplotypes with no call in the window and a change reaching past its
  edge; "past this window" names only the placed haplotypes of the row below, so
  the two counts never share words. They were one row, "N not aligned here",
  which at AMY1A's gene window counted 382 haplotypes whose walks are aligned
  but whose 94 kb copy-number changes run past both its edges.
- **The rows leave some placed haplotypes out, and no row names or counts them**
  (since jb2hubs e4b0b7d4; they count toward the row test,
  `pangenomeComplex.ts`): those gfa-tabix puts in the reference's form with a
  change of the floor or more it states nothing of, inside the window or running
  past its edge, or with no call at a part of it under the floor. Until then a
  row named and counted them (`leftOutRowName`). At chr7:73,076,774-73,126,774
  read over 50 kb they are 414 of 450, which the row "with a change past this
  window" counted as 414 with a change past the window where 37 carry a 28 kb
  insertion wholly inside it, and the reference row as 98%. Its first name, "not
  compared here", read at 92% as if the page could say nothing of the window.
  `pnpm sync` runs gfa-to-tabix's claims gate on the page first
  (`scripts/claimsGate.sh`).
- **A part under the floor is judged against the placed haplotypes' walks**,
  read whole or not, and against the rows' own members (`referenceLeftOut`): a
  haplotype is set apart where its walk leaves out a stretch that most of either
  walk. One of the floor or more is in the haplotype's own list, "A row states
  no count or share" below. Judged against the rows' members alone, a window
  where nearly every haplotype has a change past its edge read wrongly: at
  chr5:46,411,820-46,511,820, 449 of 459 are not read whole and the other 10
  walk only its first 24 kb, so those 10 were their own majority and the page
  read "10 of the 459 haplotypes the graph calls here have no change of 1 kb or
  more" of haplotypes with no call over three quarters of the window.
- **Where every called haplotype is set apart, the reading sentence is their
  reasons alone** (`readingSentence`): "Of the 459 haplotypes the graph calls
  here, 10 have no call at part of this window and 449 are not read whole here."
  With "0 of the 459 … have no change of 1 kb or more" before it, the page read
  as if every haplotype had a change.
- **A change running past the window's edge is read whole**
  (`getWholeFormsForRange`): the read widens to its far ends, up to
  `MAX_DETAIL_WINDOW_BP`, or `MAX_READ_BP` for a window over that, and the map
  is of the window read, with a line naming the window asked. Read alone, such a
  change makes no mark, and its haplotype has no call under it. At AMY1A the
  read widens to 124 kb and gives the rows of the 150 kb AMY1 window, each
  matching the raw VCF's 176 kb record there. FLNA / EMD's card counts 190 of
  462 inverted (41%) beside a row at 55%, because 116 haplotypes have no call
  there. A window with no map counts them apart too (`readingSentence`):
  chr9:40.25 Mb read "The graph's 462 haplotypes share GRCh38's structure here"
  where the graph aligns 22.
- **The key says "Click a row to pick its haplotype"** where the dataset has a
  walk file: the click lights the row in the graph where one is drawn and names
  its haplotype on the button either way. "Click a row to draw its graph" sat
  over 38 of 89 rows that drew none.
- **A gene's name beside it takes room on its row** (`geneReach`): a named gene
  too narrow for its name has it set after it, and the next gene goes to another
  row. HBA2's name drew over HBA1's, and CATHL1's, RPP5's and RPP1's over a
  neighbour. A gene the question does not name is light grey with dark text;
  white on mid-grey was 2.8:1.
- **Before the map,** until 2026-10-14, an iframe of jbrowse-web drew the chosen
  launch in the page. Colin found it overwhelming and asked for a simplified
  glyph "sort of like how protein browser is", with JBrowse only on request.
  Three reviews of the first glyph found it drew losses the data does not
  support, which the rules below fix.

**HPRC's, dog's, rice's, Arabidopsis's and fly's maps read the graph's walks.**
`pangenomeWalkForms.ts` runs @gmod/gfa-tabix's `WalkFile.getFormsForRange` and
`structuralForms` over the walk file the focused row's graph already cuts, and
converts the forms to the sidecar's shape, so the panel, headline and map read
either. The other graphs have no walk file and keep the sidecar.

- **@gmod/gfa-tabix 10 is @jbrowse/graph-walks 9 renamed** (2026-11-26), so the
  notes below that name graph-walks versions are about the same library. A
  contig the walk file lacks throws `MissingSequenceError` from 10 on;
  `readWalkForms` answers it as `formsCut` did, every haplotype uncovered.
- **Why:** walks give exact lengths. gfa-tabix's gate (its
  `docs/structural-forms.md`) sized every member at the forms check's loci,
  where the sidecar sized 5,528 of 6,931, and per site 50 bp–1 kb changes agree
  with the assemblies 78.8% against the sidecar's 69.9% at the examples. At HBA
  the walks give four forms (416 reference, 30 −α3.7, 6 triplication, 7 +10 kb),
  where the sidecar gave 17 forms of small insertions. They hold deletions the
  sidecar drops (the 1000 Genomes check below).
- **Rows of changes of 1 kb or more come from the haplotypes' paths** (from
  2026-12-29, `eventsUrl`), so in windows of 25 kb and up. `formsOfPaths` passes
  gfa-tabix 14.9's `lines: { floorBp }`, and no walk is read. In Chrome on a
  quiet laptop HLA-DRB1's rows took 2.0 s, and 11.4 from the walk file; KIR's
  0.8 and 4.5
  - **The walk file is read instead** where the window shown is under 25 kb, and
    where the paths can't be read (the worker logs a warning). A page of 25 kb
    or more that has no rows reads the paths alone, as one with rows does
  - **Also where the paths leave too many haplotypes unknown to list anything,**
    though that read mostly ends with the same words. Stopping at the paths
    there was tried on 2026-12-29 and dropped: in 3 of 287 such windows, one of
    Arabidopsis (Chr1:21,002,898-21,034,558) and two of rice, the walk file's
    read goes on over a large insertion just past the edge and has rows. Hardly
    any of the 287 were human. It also did nothing for HLA-DRB5, the slowest
    page (14 to 33 s, then "Changes here are not listed."), whose read widens
    from 33 kb to 91
  - **One after the other** (`readForms`), each file in a worker of its own. On
    2026-12-29 staging read both at once: BRCA1, a page without rows, came 1.5 s
    sooner, but HLA-DRB1's rows came 0.7 s later in 7 of 8 pairs on a busy
    laptop, for 5 s more of its processor and a read then dropped. BRCA1 reads
    the paths alone now
  - **A window under 25 kb that grows past it** is read from the paths too: a
    change runs past its edge, and at 25 kb the rows go down to 1 kb only. HLA-A
    is asked at 23 kb and shown at 96, HBA2 and HLA-C grow as well. The walk
    file's read says how far the window grows before its slow part
    (`widenedBp`), and the page asks for the paths then, beside it. The first to
    have the page gives it and the other is dropped, mostly the paths by some
    seconds. Until 2026-12-29 it waited for the paths' end though the walk
    file's page was ready, and a stalled request held HLA-C's rows from 6 s to
    28 in a test. A gene that stays small costs no more bytes than before,
    unless that read goes back to the window asked
  - **Then the page can be wider than the walk file's.** The walk file's read
    goes back to the window asked where a change there is too wide for any read,
    or small changes take it past 150 kb, and only its end tells. The paths have
    been asked by then and go on. APOBR shows 55 kb, "no change of 1 kb or more"
    and "unknown", where the walk file's page is of its 24 kb. It is the only
    one of 3,114 genes asked at under 25 kb whose page differs so. Of 32,559
    random windows 29 went back, and about 1 in 6 of those compared had another
    page. A rule that kept the paths' rows only where one of their changes
    touches the window asked would mend 5 of the 6 found, and make 6 of 24 other
    genes wait for the walk file, so it was left out
  - **Small windows that grow say nothing false:** of 187 beside large changes,
    in human, Arabidopsis, rice and fly, 168 are the same and 10 differ in width
    alone (2026-12-29). Six of the other 9 quote another haplotype's length at
    KIR3DL1, 75 bp apart, two are at PRAMEF1, and at rice's chr11:25,043,863 the
    page lists 9 rows where the walk file's withholds them, each true
  - **Two genes found apart from those differ more.** RNASE2's page is 3.2 kb
    narrower and lacks a row of 6. TAF11L7's is 135 kb for 69 and lists five
    rows where the walk file's page says "Changes here are not listed.", and 425
    of its 430 haplotypes are in rows of "unknown" alone
  - **It is the same page** in 22 of 22 windows of the other species and 55 of
    60 human ones, and at 60 random human windows every haplotype read alike. Of
    the five, two windows are 1 kb narrower, KIR's quotes another haplotype's
    length for its row (75 bp apart), HG03942#1 at the beta-defensins has no
    change where the walk file gives a gap of its other pass, and at chr7:73.08
    Mb 347 skip 28 kb whole where they skipped it "starting before this window"
  - **The last is by design:** a change too wide for any read stops the walk
    file's read from widening for the others, and the paths' read goes on. In
    dense places, such as Arabidopsis's Chr2:3.61 Mb, a window can come out four
    times as wide
  - **The claims gate holds these rows to the walk file**, which it reads by
    itself
- **A worker reads them** (`pangenomeWalkForms.worker.ts`, one for each file),
  since the read is CPU-bound and an `AbortSignal` stops it only between awaits.
  In node, for `check-pangenome-launches`, the read runs in place.
- **Abridged walks expand all or nothing, under 8 M steps** (`partial: false`).
  Measured 2026-10-21 in Node on a laptop: MHC class II 11.0 M steps (13–22 s of
  CPU), LPA 6.3 M (6–9 s), KIR 6.0 M (8 s), AMY1 4.0 M (3.6 s); the other
  examples have none and read in 0.3–2 s. Expanding part of a window is worse
  than none: at 4 M steps MHC kept 191 haplotypes net-only.
- **A window the walks cannot answer gets no forms, not the sidecar's**
  (2026-12-11). A window past the budget (`WalkFormsTooLarge`) says how far to
  narrow (`fitsBp` of gfa-tabix's `RegionTooLargeError`, carried back through
  the worker), or, where the departure records are what is over
  (`DepartureReadError`, `zoomHelps` false), that narrowing will not help. A
  read goes on for up to 2 min (`WALK_FORMS_DEADLINE_MS`), which only one that
  is stuck should meet: it then says it had not finished and suggests JBrowse. A
  walk file or worker that fails says "This window could not be read here. Open
  it in JBrowse."; the live region reads the note too, and the launches stay.
  JBrowse is named only where the page itself gave up: its graph track refuses
  the same oversized windows. Until then the page answered such a window from
  the sidecar, whose rows were false at times: at HBA its card read "−α3.7: 15
  of the 460" where the sidecar's own record has 30 carriers and the walks 30
  of 459. `regionAnswer` tests all their names (`WALKS_UNREAD`): testing only
  the unreachable-file three rejected the whole answer, launches included, for a
  worker that did not load (2026-11-21).
- **A read in progress shows its stage and its time** (2026-12-11). The worker
  posts `WalkFormsProgress` (the window's own read, which holds nearly all the
  time; each edge read where a change runs past the window, counted done of
  total; the placing) through the shared worker client, and `ReadingStatus`
  shows a spinner, the stage and the seconds so far; a window that reads no
  walks shows no seconds. From 10 s on (`SLOW_READ_S`) it says that such a
  window can take a minute and has a Stop button, which ends the worker and
  answers without the rows, the launches in place and a button to read it after
  all. Until 2026-12-28 the page gave up at 18 s by the clock, and "Keep
  reading" began again from nothing: on a laptop with other work on every core
  HLA-DRB1's rows take 20 to 45 s, so it never drew there. gfa-tabix 14.1's
  `onProgress` names the phase inside the window's read, and the stage line
  follows it: finding where the window's changes end (the departure records),
  reading, decoding, then tracing each haplotype, with "over the 110 kb their
  changes span" where the read has widened past the window. On the class II
  tutorial window (2026-12-11, laptop Node) the records take 0.3 s, the fetch
  0.07 s, decoding 6 s and tracing 2.5 s. A byte count was weighed and left: the
  read runs in rounds, each learning its own total only when it starts, so a bar
  would restart every round and sit full through the decode that holds most of
  the time; the phases carry no total for the same reason. MHC class II passes
  the budget and says so in about 3 s, the plain cut that counts its steps. The
  box's own deadline is 30 s past the read's, for the gene lookup before it.
- **The HLA example is HLA-DQB1, chr6:32,655,001-32,670,000** (2026-12-11). The
  tutorial's class II window, HLA-DRB5 through HLA-DRB1, reads its walks in 9 s
  of laptop wall time and every window over HLA-DRB1 or HLA-DQA1 in 7 s or more,
  since the read runs on to where their changes end; four times that passes the
  18 s that the page then waited. DQB1's reads in 3.6 s, 4.5 s for the whole
  answer in Chrome. Chrome's CPU throttle cannot slow the read: DevTools refuses
  `Emulation.setCPUThrottlingRate` on a worker, so a 4x run of the page timed
  8.4 s, unthrottled where it counts.
- **20 of 19,369 gene windows pass the budget** (2026-10-21), each saying so in
  0.2–3.2 s. HLA-DRB1 was among them and is not now: on 2026-12-11 it read its
  walks in 8.2 s, widened from its 31 kb gene to the 114 kb its changes span. A
  walk-file `dp` tag would remove the budget but does not pay for its rebuild on
  its own: `agent-docs/ideas/waiting-on-a-number/hprc-walk-dp-tag.md`.
- **graph-walks 6 refuses a read past its budgets too** (`WALK_BUDGETS`: 8 MB of
  the window's tiles, 2 MB of its departure records), which graph-walks 4's
  `formsCut` read without limit. `WalkFormsTooLarge` covers those refusals.
  Measured 2026-11-05 in Node over the format 6 MC chr22 file of gfa-to-tabix
  3.0.0's release check: the cyp2d6, cyp2d6-5 and gstt1 windows and three 150 kb
  windows, two over chr22's densest stretch (18.40–18.70 Mb) and one at
  22.00–22.15 Mb, all read their walks, in 0.3–3.2 s. The genome-wide file was
  not built yet.
- **The walks' `other` form gets no lane.** graph-walks 5 puts a haplotype no
  common form fits in a form keyed `*` that states nothing, rather than in the
  nearest form. The page marks it `other` and counts its haplotypes in the
  "other forms" row and in neither the lanes nor the reference's share. On that
  chr22 file it held 2 haplotypes at cyp2d6 and at gstt1, and 3 at 22.00–22.15
  Mb.
- **A sidecar mark's change is its state at its site.** A form's `~` is a change
  too rare to stand alone that agrees with no common state, and reads "another
  change". Walk rows have neither: each change is the haplotype's own.
- **The page says what a haplotype's path does, and never "deletion" or
  "insertion"** (Colin, 2026-12-27): "skips 18.4 kb", "adds 22 kb", "12 kb
  replaced by 2.01 kb", "240 kb shorter", "37.6 kb inversion" (`plainName`,
  `sidedName`), and its key says "skips" and "adds". Nor does it say "no call",
  which is variant calling's word: what a haplotype has where it has none is
  "unknown". The graph doesn't show whether what a path skips is gone from the
  genome. The rule holds for every dataset, with a list of moved copies or
  without. "Deletion" and "insertion" are left to an outside source: they stand
  in the names of alleles that a cited paper describes, and could stand on a
  call from an outside caller's VCF.
- **A row is called "Group 3", by its place in the map, in the map and in the
  gene rows alike** (Colin, 2026-12-31, `groupName`), with the cited alleles its
  haplotypes make after it, "Group 2 · CYP2D6*5" (`PanelRow.cited`). Its
  changes, "79 bp replaced by ~230 bp, and 2 more changes", were tiring to read
  down and drew the eye from the picture. They are its hover and what a screen
  reader says. JBrowse has no hover of ours, so a row there reads "Group 3 ·
  HG00099#1". What follows of a row's name is of its hover.
- **Off the human page a row is called by its animals or lines**, in place of
  "Group 3": "Cairn terrier", "Basenji, Beagle and 11 more"
  (`pangenomeMemberNames.ts`; Colin, 2027-01-01). On dog the breed is the story.
  The first two are named, each once though several haplotypes have the name.
  The map, the gene rows, their hovers and JBrowse's rows all say it. A human
  row can stand for hundreds of people, so it keeps its group. A dataset gives
  its names as `memberNames`, a list or the spelling its files use, and the
  claims gate works each row's name out again from the walk file (`row-group`,
  `animals.mjs` in gfa-to-tabix).
- **A row is its largest change plus a count of the others.** A cited allele
  names its lane ahead of any larger change (2026-11-15): rice qSW5's 950 bp
  allele sat in a lane named by a change of 370 bp, so the map named two of the
  story's three alleles.
- **The headline's share is a sentence**, not "GRCh38's structure: 53%.",
  because under a known allele's card it stands alone (2026-11-12). Until
  2026-12-11 it also counted forms whose only change was a "realigned" stretch
  (a sidecar deletion paired with an insertion of its size); walks make no such
  mark, and the sidecar cannot tell one, so the shift kind is gone.
- **A tandem duplication is a mark of its own** (`duplication`), drawn over the
  copied stretch in orange `#ff7f00`, a copy's colour on the pages that count
  them. AMY1's extra gene copies read "dup 94.1kb".

Where the map reads the sidecar, it draws only what the sidecar supports:

- **One change split over a snarl's records is one change**
  (`mergeSplitEvents`). vcfwave anchors C4's extra 26 kb module at a dozen
  bases, and each anchor's carriers were a form of their own. Only records
  within the change's own size (1 kb at least) of each other merge: CFHR has a
  +330 bp at one base on 112 haplotypes and at another 21 kb away on 2, and one
  span over both drew the first as net (1,311 such cases genome-wide). Merging
  splits a multi-state record into one row per size, so `sites` counts the
  records.
- **A change that every assembly has is in every row** (2026-12-27). A site said
  something only where a second state reached `minCarriers`, so all 18 mouse
  assemblies, each 6.6 kb shorter than GRCm39 at chr1:7,260,450, had no map
  there, and in a wider window read "Same length as GRCm39 (within 50 bp)". The
  tables hold 514 such sites in mouse, 147 in tomato and 1,325 in cattle. Such a
  change tells no two rows apart (`changesOfAll`): the tenth that `rowKey` holds
  a row's other changes to isn't a tenth of it, and it takes no place in a row's
  name, so tomato's "660 bp longer, 190 bp longer +3 more" reads "15 kb shorter,
  660 bp longer, 190 bp longer +3 more".
- **A sidecar names an insertion, or a net change, and nothing else**
  (`changeKind`, 2026-12-11). A sidecar holds a record's REF length exactly, a
  state's size change to two figures, and each haplotype's state, not the
  sequence. "Skips" has 0 bp of the haplotype's own and "adds" 0 bp of the
  reference, and anything else is "A replaced by B"; the sidecar knows neither
  what a loss keeps nor B. So a gain at a REF of 0 bp is an insertion, "adds 3.4
  kb", and every other state is net: "15 kb shorter" at mouse nonagouti's site,
  and "17 kb longer" where the map named cattle KIT's repeats "20.6 kb replaced
  by 37.6 kb". A merged row is an insertion only where every record under it is.
  The map draws a net change as a pale band over its site, keyed "shorter here"
  or "longer here". A band or a skip that would draw under 4 px wide, at the
  track's measured width, is a tick with a dark edge instead (`drawsAsTick`),
  the edge 3:1 or more against the track. As a band, a gain at a 1 bp site was 3
  px at 30% opacity, too faint to see. Until then a state was an insertion at a
  REF under 50 bp, a deletion where it left under 50 bp, and otherwise a
  replacement, and a deletion and an insertion of one size nearby were a
  "realigned" shift (`pairShifts`): names the sidecar cannot back.
- **Net changes placed and sized alike share a row as replacements did**: one
  direction, each side within a tenth or 50 bp. Rice PSTOL1's gains of 66–73 kb
  are one row, "66–73 kb longer".
- **The callset headline counts states within 50 bp of the reference's length**:
  "33% of haplotypes here are the same length as GRCm39 (within 50 bp)", and the
  reference row reads "Same length as GRCm39 (within 50 bp)". State 0 is a size
  within 50 bp of the reference's, with the sequence not compared, so it is not
  the reference's structure, and a reader asked "shorter than what?" of a row
  that did not name the reference. The headline counts the haplotypes whose form
  has neither a size change nor a no call at any site (`sameLength`), an
  inversion allowed, and with none says "No haplotype here is known to be the
  same length as GRCm39 (within 50 bp)": "Every haplotype has a size change" was
  false of a form with only a no call. A window with no map says the same
  (`readingSentence`): "The callset's 47 haplotypes here are the same length as
  AGIS-1.0 (within 50 bp)".
- **A change over a site far wider than itself is diffuse** (`diffuse`): more
  than twice its size and 10 kb, and never alike with another, since copy
  numbers a repeat apart chain. SMN's 1.6 Mb site has routes 240 kb shorter,
  while SMN1 itself is lost on 1–2% of haplotypes.
- **The map draws a net change over its whole site, then clamps it**, since the
  sidecar records how much a form loses or gains but not which bases. The map
  puts an edge bar on a mark that runs past the window.
- **A site a form has no call at is grey** over that site alone, keyed "unknown"
  (Colin, 2026-12-27, in place of a dashed line). Grey reads neither as the
  reference nor as missing, as an empty gap would.
- **A form told apart only by changes under 1% has no lane**
  (`structuralPanel`), so the map and the launches agree; its haplotypes are in
  the "other forms" row. At SMN that is the commonest form, 97 of 366.
- **No share is a population frequency**: HPRC is a panel chosen for diversity.
- **Colours are those of JBrowse's synteny views** (Colin, 2026-12-31), as they
  look on white at its ribbons' opacity of 0.3. What a haplotype adds, or has
  more of, is the insertion's yellow, `#ffffb2`, with a dark edge in the map,
  since it is 1:1 on white. What it skips, or has less of, is the purple of a
  deletion in an alignment coloured by strand, `#e3bcfb`: skips were a solid
  red, which stood out over everything else. An inversion is `#d0dffa`. The key
  has one entry a colour, with what it means among the marks drawn: "skips, or
  shorter here". "Unknown" is a pale grey, `#d5dade`. JBrowse's variant tracks
  keep their `svType` preset, purple and orange: the matrix in the map's colours
  disagreed with the two callsets under it.
- **A window with no panel draws no map**: no sidecar, past `MAX_READ_BP`, or
  nothing informative ("A page without rows" below).

**The map's changes match the assemblies outside complex loci, for 1 kb changes
and 50 bp ones alike** (measured 2026-10-21 with
`website/pangenome-config/checkForms/`). For each window the check runs the
page's own `structuralForms` (`printForms.ts`) and compares every form member's
claimed net change across the window with the change in that member's assembly,
which the graph never saw:

- **HPRC** (`bamTruth.py`) projects the window's edges through HPRC's winnowmap
  alignment of each haplotype assembly to GRCh38_no_alt. 406 of 462 haplotypes
  have one; HG002, HG005 and the other release 1 and NA18xxx samples do not.
- **Arabidopsis and mouse** (`flankTruth.py`) map the 2 kb of reference outside
  each edge onto each assembly with minimap2 and measures the contig between the
  two hits, so nothing inside the window has to align.
- **An edge counts only where it aligns to one position in the assembly**;
  otherwise the check moves it out 5 to 100 kb and sums the sidecar over the
  wider span. Measured through one record, FCGR's 82 kb tandem duplication read
  as no change.
- **`scoreForms.py` counts a claim within 10% or 500 bp as agreeing.** That
  tolerance swallows every change under 500 bp, so the table splits members by
  the larger of claim and assembly change, and scores 50 bp–1 kb within 50 bp.

| Windows                       | ≥ 1 kb, within 10% | 50 bp–1 kb, within 50 bp | Any, 10% or 500 bp |
| ----------------------------- | ------------------ | ------------------------ | ------------------ |
| HPRC, 19 examples             | 2,113 of 2,120     | 302 of 785               | 5,521 of 5,528     |
| HPRC, 40 random 50 kb         | 325 of 325         | 2,045 of 2,663           | 12,860 of 12,860   |
| Arabidopsis, 6 examples       | 83 of 84           | 11 of 40                 | 132 of 133         |
| Arabidopsis, 298 random 50 kb | 3,735 of 4,121     | 1,092 of 2,185           | 6,921 of 7,201     |
| Mouse, 7 examples             | 50 of 58           | 18 of 24                 | 95 of 103          |
| Mouse, 200 random 50 kb       | 781 of 878         | 545 of 1,142             | 3,293 of 3,380     |

- **The claim has to span what the truth measured.** The truth tools widen a
  window to every row its rows reach, so a 415 kb restored parent at chr19:21.88
  Mb put a 9.5 kb insertion 220 kb outside the window into the measured span.
  Summing the claim over the window's own rows read as 0 of 192 there, and as an
  unexplained 2.8 kb deletion at GSTT1; `scoreForms.py` now adds each member's
  sizes at the rows beyond the window.
- **The 50 bp–1 kb column does not judge the map.** Most of its misses are a
  window the map calls unchanged where the assembly differs by 50 bp–1 kb, and a
  50 kb window gathers that much from indels under 50 bp, which the sidecar
  leaves out by design. The per-site check below judges them.
- **Indels under 50 bp hide no kilobase change.** Summed per haplotype over
  every 10–49 bp record in each 50 kb tile genome-wide, none reaches 1 kb; the
  largest is 600 bp.
- **Only members whose window edges anchor uniquely are scored**: 68 of 462
  haplotypes at AMY1, 82 at LPA, 141 at MHC.
- **Complex loci hold up where they can be scored**: MHC 141/141, C4 403/403,
  LPA 82/82, FCGR 331/331, CYP2D6 405/405, AMY1 68/68, GSTT1 316/316, KIR
  322/324, Arabidopsis RPP5 19/19 and RPP1 10/10. HPRC's 7 remaining misses are
  at CFHR, MNS, PGA and KIR.
- **Mouse's misses are at H2-D and Ly49.** H2-D is 14 of 17: two wild-derived
  strains' large insertions are short by a third. Ly49, the NK receptor cluster,
  is 3 of 8 scored, and its flanks align to paralogs (one strain read +698 kb),
  so the check cannot judge it. Every strain, C57BL/6J's T2T assembly included,
  reads ~1 kb longer than mm39 at chr1:153.7 Mb, which points at mm39 itself.
- **Arabidopsis misses sit in repeats**: 98.5% of members agree where the
  window's own edges anchor, and 75% where the flanks had to move 50 kb, mostly
  in pericentromeres.
- **Loosely claimed members are scored apart.** The claims of members of a form
  with an unsized site match 91% (HPRC) and 44% (Arabidopsis), and those of rare
  carriers, whose state `structuralForms` folds into the majority, 67–76%.
- **The walks' `other` form claims nothing and is not scored.**
  `printWalkForms.ts` writes it with `other: true` and `scoreForms.py` counts
  its members as "no claim: other form". Scored as rare carriers they claimed no
  change: on the format 6 MC chr22 file the cyp2d6 and gstt1 rare line read 3 of
  5 at the auto floor and 19 of 27 at 50 bp, and 2 of 2 without them.
- **The check measures sizes only.** Minigraph and SyRI placed the same
  Arabidopsis insertion up to 1 kb apart in a repeat, and the sidecar records no
  deletion's bases, so where the map draws a mark is its own estimate.

**Per site the map agrees with the assemblies within 50 bp or 10% in ordinary
regions.** `printSites.ts` pads each informative site by 500 bp, grows the span
over any site its edge cuts, and writes what each form claims there; the truth
tools measure those spans, and `scoreSites.py` scores two claims per member: the
form's, which a reader sees, and the member's own sidecar states.

| Sites                 | ≥ 1 kb         | 50 bp–1 kb       |
| --------------------- | -------------- | ---------------- |
| HPRC, random windows  | 128 of 128     | 6,402 of 6,918   |
| HPRC, 19 examples     | 4,279 of 4,647 | 5,091 of 7,302   |
| Arabidopsis, random   | 5,401 of 5,802 | 10,648 of 12,229 |
| Arabidopsis, examples | 146 of 163     | 167 of 199       |
| Mouse, random         | 1,013 of 1,146 | 4,442 of 4,930   |
| Mouse, examples       | 117 of 160     | 281 of 321       |

- **Folding haplotypes into forms costs at most 3 points**: at every site the
  form's claim agrees nearly as often as the member's own sidecar state, so the
  map's errors are the callset's, not the grouping's.
- **Most misses are the callset's**: a 50 bp–1 kb change in the assembly the
  sidecar records as none (HPRC examples 1,030, Arabidopsis random 907), or two
  sizes more than 50 bp apart.
- **Complex loci are measurable only in part per site.** At HPRC's examples
  40,769 member-sites have no unique edges at all, and 56,659 more anchor only
  after widening, where the member's own sum agrees 18%; sites under a restored
  parent that holds them agree 39%, since the parent's change may lie anywhere.

To rerun on the build box, with the sidecar downloaded:

```sh
cd website/pangenome-config/checkForms
node printForms.ts hprc.sv-states.v3.tsv.gz hprc.windows.tsv > hprc.forms.jsonl
python3 bamTruth.py hprc.forms.jsonl @haplotypes.txt \
  'https://s3-us-west-2.amazonaws.com/human-pangenomics/working/HPRC/{sample}/assemblies/release2/alignments/winnowmap/GRCh38_no_alt/{sample}.GRCh38_no_alt.hap{hap}.sorted.bam' \
  bai hprc.truth.tsv 8
python3 scoreForms.py hprc.forms.jsonl hprc.sv-states.v3.tsv.gz hprc.truth.tsv
node printSites.ts hprc.sv-states.v3.tsv.gz hprc.windows.tsv > hprc.sites.jsonl
python3 bamTruth.py hprc.sites.jsonl @haplotypes.txt '<the same url>' bai \
  hprc.sites.truth.tsv 8
python3 scoreSites.py hprc.sites.jsonl hprc.sv-states.v3.tsv.gz hprc.sites.truth.tsv
```

The walks' forms against the same truth, with no sidecar:

```sh
node printWalkForms.ts hprc.windows.tsv --truth hprc.truth.tsv > hprc.walk-forms.jsonl
python3 scoreForms.py hprc.walk-forms.jsonl - hprc.truth.tsv --complete-claims
```

`bamTruth.py` reads about 3 MB of each BAM per window from S3, about an hour for
462 haplotypes and 59 windows at 8 at a time. Arabidopsis's `flankTruth.py`
takes a minute against `~/1001g/graph/<name>.pansn.fa`.

**The examples' shares match published population frequencies.**
`checkForms/popFreq.py` counts the HPRC haplotypes carrying each well-studied
allele by 1000 Genomes superpopulation, from the sidecar the page reads
(measured 2026-10-21). HPRC has 58 European haplotypes, so a European share has
a 95% interval about ±12 points wide.

| Allele                     | HPRC AFR / AMR / EAS / EUR / SAS | Published                                                | Source                             |
| -------------------------- | -------------------------------- | -------------------------------------------------------- | ---------------------------------- |
| UGT2B17 120 kb deletion    | .27 / .42 / .84 / .31 / .65      | .24 / .34 / .83 / .37 / .60                              | Sudmant 2015, 1000 Genomes phase 3 |
| GSTM1 18 kb deletion       | .55 / .66 / .72 / .83 / .67      | .50 / .69 / .75 / .72 / .57                              | Sudmant 2015                       |
| GSTT1 absent               | .52 / .57 / .64 / .45 / .50      | .55 / .48 / .67 / .40 / .43                              | Sudmant 2015                       |
| CFHR3–CFHR1 85 kb deletion | .59 / .15 / .02 / .14 / .44      | Nigeria .55, Mexico .02, China .06, UK .18, Pakistan .15 | Holmes 2013 PLoS One               |
| RHD 70 kb deletion         | .12 / .22 / .05 / .43 / .24      | YRI .19, JPT .05, CHB .09, CEU .43                       | Perry 2012 Hum Genet               |
| HP Hp1 (1.7 kb deletion)   | .61 / .53 / .24 / .31 / .19      | Ghana .51, Mexico .51, Japan .27, Europe .41             | Soejima 2020 Sci Rep               |
| HBA −α3.7 (3,805 bp)       | .16 / .02 / .01 / .00 / .06      | .17 / .03 / .02 / .01 / .06                              | gnomAD-SV v4, its 5.5 kb record    |
| CYP2D6\*5 deletion         | .05 / .05 / .06 / .02 / .03      | .06 / .03 / .05 / .03 / .04                              | CPIC frequency table, 2024         |
| FLNA–EMD inversion         | .96 / .44 / .26 / .16 / .51      | .98 / – / .27 / .18 / GIH .48                            | Giner-Delgado 2019 Nat Commun      |
| C4: 1 / 2 / 3 genes, EUR   | .16 / .79 / .05                  | .17 / .69 / .14                                          | Blanchong 2000 J Exp Med           |

- **Each allele ranks the populations as the sources do**: UGT2B17's deletion is
  on 84% of East Asian haplotypes, and the CFHR3–CFHR1 deletion on 2%.
- **Three shares fall outside HPRC's 95% interval around the published value**:
  HP Hp1 in Africans (.61 against Ghana's .51), CFHR3–CFHR1 in South Asians (.44
  against gnomAD-SV's .32) and GSTT2B's 37 kb deletion in Africans (.33 against
  Zhao 2009's YRI .47 by PCR). Each compares a 1000 Genomes superpopulation with
  one country or another cohort.
- **GRCh38's HP is the Hp2 allele**, so Hp1 is the deletion (UniProt P00738, and
  the MANE transcript's repeated exons 3–4).
- **The extra CYP2D6-like copy is on 38% of East Asian haplotypes and 3%
  elsewhere**, as \*36+\*10 is, but no source tabulates that tandem: CPIC folds
  it into \*10, which is 43% in East Asians.
- **C4 needs a sum per haplotype.** The sidecar splits a module swap over a 33
  kb deletion row and a 26 kb insertion row, so the deletion row alone reads 45%
  European one-gene haplotypes against a published 17%.

**The sidecar's deletion genotypes agree with 1000 Genomes' short-read calls for
the same people.** `checkForms/kgConcordance.py` matches each PASS deletion of 1
kb or more in the 1KGP high-coverage SV callset (Byrska-Bishop 2022,
`1KGP_3202.gatksv_svtools_novelins.freeze_V3.wAF.vcf.gz`) to a sidecar row
overlapping it by half with a deletion state within 20% of its length, and
compares the 222 samples both sets hold (measured 2026-10-21):

| 1KGP deletions             | Matched        | Genotypes agree |
| -------------------------- | -------------- | --------------- |
| 1–10 kb, breakpoints       | 8,569 of 9,405 | 98.8% of 1.86 M |
| 10–100 kb, breakpoints     | 1,054 of 1,200 | 99.7% of 228 k  |
| ≥ 100 kb, breakpoints      | 75 of 104      | 99.8% of 16 k   |
| Any size, read depth alone | 334 of 1,221   | 97% of 67 k     |

- **84.9% of non-reference genotypes agree.** The commonest disagreements are a
  1KGP heterozygote the sidecar calls absent (8,988) or homozygous (6,587).
- **Where the two disagree, the sample's assemblies match the sidecar 3 times
  in 4.** `bamTruth.py` measured 300 random disagreements in each sample's two
  assemblies and could score 182: the sidecar was right in 133, 1KGP in 40,
  neither in 9. In 300 agreeing carriers, the control, the measurement matched
  256 of 257.
- **The sidecar is right in every zygosity dispute**: 74 of 74 where 1KGP calls
  a heterozygote the sidecar calls homozygous, 27 of 27 the other way.
- **The sidecar's misses are not the graph's.** Where 1KGP sees a carrier the
  sidecar calls absent, 1KGP was right in 37 of 55, and the assemblies hold the
  deletion in 46. At the 14 of those 46 checked, the walk file (graph-walks'
  `formsCut`) has a departure of about the deletion's length in every haplotype
  whose assembly has it, so the graph holds the deletion and the sidecar's
  derivation from the callset loses it. 15 of the 46 are at rows where the
  deletion state has fewer than 5 carriers.
- **A read-depth-only call names its breakpoints by bin**, so most fail the 50%
  overlap; many sit in segmental duplications such as PRAMEF at chr1:12.8 Mb.
- **A deletion at a restored parent's row is matched there**: RHD's 70 kb
  deletion is one.
- **To rerun:** stream the callset's deletions for `both.samples` (the HPRC
  samples in it) with
  `bcftools view -r <chrom> -S both.samples --force-samples -i 'INFO/SVTYPE="DEL" && INFO/SVLEN<=-1000 && FILTER="PASS"'`,
  one chromosome per job, with `pipefail` set: a remote read that fails partway
  still writes the rows before it. Then `kgDisputes.py` samples the pairs,
  `kgAdjudicate.py` measures them on ada with `bamTruth.py`'s url template (10
  minutes at 16 jobs), and `kgVerdicts.py` scores them.

**The page headlines these alleles.** At UGT2B17, CFHR, RHD, HP, GSTT1, FLNA,
CYP2D6 and HBA, the allele's card or the first lane names the allele above at
the share above, from walk forms. The live region says the reference's share and
the share the rows leave out; the page shows neither since 2026-11-21, when the
reference's row took its place at the top of every map. Until 2026-12-07 the
live region also named the largest common change with a share counted over every
haplotype whose sides came within 50 bp of it, and said "5 bp replaced by 87 bp,
in 100%" at chr8:40,885,235 where 45 of 462 carry it; it names no change until a
count matches the rows'. On the sidecar, HBA drew no lane for −α3.7 (17 forms of
50–580 bp insertions took the panel) and AMY1 read "GRCh38's structure: none";
walk forms gave HBA its four forms and AMY1 its 42% at GRCh38's length.

## One pipeline, held before it ships

The pages were built and switched to walks one dataset at a time, and the checks
that hold a page to the rules below ran by hand, so the datasets drifted apart.
Since 2026-12-18 three gates keep them on one pipeline:

- **CI holds each dataset to the walk dataset's shape**
  (`pangenomePipeline.test.ts`, in `pnpm --recursive run test`): a walk file and
  no sidecar, a Minigraph-Cactus build, a `graphVcf` that a `build*SvCallset.sh`
  sourcing `mcSvCallset.sh` publishes, a lane track and a graph track that read
  the page's walk file, an aliased assembly for every compared haplotype the
  lanes map, the page's list of moved copies and its file of the haplotypes'
  paths on both of those tracks, every graph file under `filePrefix` with no
  rGFA in the file table, a tutorial, known alleles and examples.
  `pnpm check-pangenome-assets` holds the haplotype rule exactly, against the
  walk header CI cannot read. Mouse, cattle and tomato are on `ON_MINIGRAPH`
  (`pangenomePipeline.ts`) until their rebuilds
  (`agent-docs/todo/walks-and-genes-for-every-pangenome.md`). The list only
  shrinks: the test names the only ids it may hold, and a listed dataset that
  gains a `walksUrl` fails until it is removed. A walk dataset owes no piece:
  dog's tutorial is the Dog10K SVs one.
- **The claims gate sweeps every walk dataset.** `scripts/claimsGate.sh` refuses
  a deploy while gfa-to-tabix's `main` has no `gate-windows-<id>.jsonl` (HPRC's
  is `gate-windows.jsonl`) for a dataset whose page reads walks, since `gate.sh`
  sweeps only the datasets it has windows for.
- **Production waits on the browser checks at staging.** A staging deploy
  (`postsync:staging`) runs `check-pangenome-launches` on staging for every
  dataset, mouse, cattle and tomato included, and `check-pangenome-graphs` and
  `check-pangenome-changes` for every walk dataset, whenever the pangenome
  inputs changed, and on a clean pass writes their hash and the datasets checked
  to `scripts/.pangenome-checks-passed`. A production deploy (`predeploy` and
  `presync`) refuses while that stamp is not the inputs' hash. The inputs are
  what `scripts/pangenomeInputs.mjs` lists: every source file in the import
  closure of the two `/pangenomes` pages, the lanes app and the check scripts
  (esbuild's metafile, so `Layout.astro`, `pangenome.css`, the launch host in
  `config/jbrowse.ts` and hubtools' `lanePitch.ts` count),
  `website/src/pangenome/**` and `website/pangenome-config/**` less tests, docs
  and upload stamps, the build configs, and `pnpm-lock.yaml`'s version and
  integrity for every package the website, the lanes app and hubtools install
  (`scripts/pangenomeGate.sh hash`). A deploy that changes none pays one hash.
  `run.sh` deploys staging first where the inputs changed and commits the stamp
  with the upload stamps; `SKIP_PANGENOME_GATE=1` lets production through
  unchecked, saying so. The pangenome configs and sidecars are in the bucket
  both sites share, so staging checks the bucket's bytes, and it neither checks
  nor stamps while any config or sidecar differs from its upload stamp
  (`upload_if_changed`): a `pnpm deploy:staging` that skipped `upload.sh` would
  stamp configs the checks never read. The gate holds the page's code, not a
  config already uploaded, which reaches production before the checks run.

## A graph page and a walk-rows page

Decided 2026-11-27 by a Fable decider over the reworked lighting; built
2026-11-28. Rows stay groups of haplotypes read from the walks, each lit on
every route its haplotypes take (`splitByRows`), and the row is the graph's only
key, its only count and its only size: the graph states no haplotype count and
no length (bandage-core's `keyCounts: false` drops the lane counts, depth and
links from its key, `nodeLengths: false` and `loopLengths: false` every length
but a placeholder's, and node shares stay off), since the fold groups lengths
its own way and HBA drew "3.8-4.3 kb" beside a row named −α3.7.
`pnpm check-pangenome-graphs` holds every example to these rules, and the window
of every `unlisted` locus to the rules of its case below.
`pnpm check-pangenome-changes` holds the drawing the worker paints, at every
example, HPRC's fixed cases and 300 seeded 40 kb windows, to each change of 1 kb
or more the walk file's departures give, each walk's departure records and runs
where its haplotype has no call, and each branch, thread end and thread count
drawn to them. The drawing must place the reference over the whole window, and
the margin it draws about the window is judged with it; a walk is drawn along
the reference where it departs only where a piece of it lies there; a thread
ends only where each walk on it makes a change of 1 kb or more, leaves the
drawing or ends its contig; and no thread lit for the reference's row, "No
change of 1 kb or more", makes such a change. A gap in a haplotype's assembly is
no change: its thread stops at each side of one, with no arrow tip, and none
crosses it. The drawing still joins a thread across contig the graph left out
and across N in the reference, where the rows give no call: bandage-core stops
one at a gap in the assembly alone. The problems it found with the packages
installed on 2026-12-19 are a baseline, listed by window in
`scripts/pangenomeUndrawnChanges.json`, and it fails only on a problem the list
does not hold. The walk files that mark the gaps, read from 2026-12-25, took 35
of the 194 off the list. The list also states each window the page refuses or
draws with the rows' haplotypes alone, and how many haplotypes depart across the
whole window; a state it does not state, or more haplotypes across, fails too. A
listed problem no longer found, and any other gain, is printed and does not
fail; `--out` writes the list as found, to take a gain into the baseline. The
list froze rather than waiting to empty: drawing the graph at the windows that
showed only a heading waited on it while it grew with every review.

### A graph page

A window is a graph page where all three hold, else a walk-rows page:

- its whole window draws as one folded graph, the only window the worker cuts
  (no per-row cut, no narrower fallback);
- under a tenth of the haplotypes aligned in the window are in no row it shows;
- a row besides the reference's lights a node or link of the fold the reference
  row does not, or has an inversion that row does not. The fold keeps an
  inverted thread on the reference's own nodes, so FLNA's row lit none of its
  own (2027-01-01).

The page applies two tests apart (`pangenomeComplex.ts`). Rows: where a tenth or
more of the compared haplotypes aligned in the window (no GRCh38 or CHM13) would
be in no row shown, it shows no rows, names or counts. Graph: beside rows the
graph is drawn wherever the worker folds the window (its own limit is 100 folded
nodes), so KIR's 43 nodes draw beside its nine rows; where the worker refuses
it, "The graph is not drawn here." takes the graph's place and the rows are no
buttons. The rows show as soon as the window is read, whatever the drawing is
doing; they become buttons, with "Click a row to light it in the graph", only
once a graph is shown, and beside a drawing that fails unrefused they stay, no
buttons, under the graph frame's error ("The graph gave no answer in 60 s." for
a timeout, else "The graph failed to draw."). Where rows are withheld, a graph
that folds to over 25 nodes (`READABLE_NODES`), offers no haplotype a choice (no
node end with two links, no link back to its own node), or whose drawing holds
fewer than nine tenths of the compared haplotypes aligned there, is not drawn;
where the haplotypes asked for already fall short, it is not asked for. A graph
without rows is drawn from the haplotypes read whole there with no row lit,
opening on the first of them by name, under "Changes here are not listed. The
graph shows the paths haplotypes take here."; with no graph the note is "Changes
here are not listed." alone. A page that withholds no rows and has none says
"Nothing to plot here." for a graph of one line ("A page without rows" below). A
window without rows has no Multiway synteny link. No note points to another
view. A window with no compared haplotype aligned, as on a sequence the walk
file lacks, is not judged by the row test.

A window with no launch (`graphCollapsed`: SRGAP2, DEFB, and a window over SMN
that is not its example) draws no graph. Where it has rows, "The graph is not
drawn here." stands under them. Where it has none, it says "Nothing draws
legibly at this window." in the button's place (`nothingShown`). One with no
compared haplotype aligned has none to open on.

What its map and graph say:

- **A row states no count or share**; its lane's heading says how many
  haplotypes are in it. Read off walks, a row is exactly the placed haplotypes
  whose own changes in the window read alike (`writtenForms`, `writtenRows`):
  each joined run with a side at the floor is one change written from its summed
  sides, sizes to two figures ("adds 54 kb", "2.6 kb replaced by 2.6 kb"), at
  its place (overlapping changes of any haplotype merged), and changes written
  alike at one place are one only where their starts and their ends lie within
  500 bp (`SAME_CHANGE_BP`, truvari bench's default refdist), so breakpoint
  jitter between assemblies makes no new row (chr7:73.05 Mb's 28 kb deletion,
  whose start moves by up to 190 bp in a segmental duplication, is one row of
  213), while CYP2D6's 14 kb insertion 8.1 kb right of the common one, at one
  place through a deletion spanning both, is another, as are deletions of two
  overlapping tandem copies; every row is drawn where there are at most
  `COMPLETE_PANEL_SIZE` (10) besides the reference's; one past an edge of the
  window adds ", starting before this window" or ", ending after this window";
  "unknown" is a stretch the haplotype has no call over. The row's name is its
  largest change and how many more it has, or both where it has two, a cited
  allele named where each member's own change is the allele at its own place and
  size. It is never a longer list: until 2026-12-28 rows that would share a name
  named every change, nine lines each at HLA-DRB1. Now each keeps its largest
  change and adds the fewest others that none of those rows has all of ("4 kb
  replaced by 23 kb, adds 1.2 kb, and 13 more changes"). Rows of the same
  changes say where each change and each stretch without a call lies ("adds 82
  kb at 161.61 Mb"), to one figure more than the ruler's where that still
  repeats, and else to the bp. "Unknown at" stands once for all of a row's
  places ("unknown at 103.62, 103.68 and 103.72 Mb"). A mark's hover gives its
  members' own sizes to three figures, one where all agree, else least to most
  ("2.6–2.61 kb replaced by 2.61 kb"). The rest are in no row, and no row counts
  them. A sidecar reading keeps the older merging (`panelRows`).
- **A row is grey over every stretch its haplotypes have no call over, and over
  nothing else** (`noCallsIn`, `noCallsAt`, 2026-12-27), whether or not another
  haplotype has a change there.
  - Such a stretch has a side at the floor, and lies across a gap (below) or
    where the walk doesn't cover the reference: no path of the haplotype reaches
    it, or two do. Two haplotypes' stretches are alike where they start and end
    within the floor of each other, and the grey runs over all of both
  - At a place that others change and gfa-tabix's `calledOver` gives this
    haplotype no call over, what keeps it from one is grey whatever its size
    (`noCallsAt`): a gap that touches the place, a stretch of it that the walk
    doesn't cover, the point where two of its contigs meet, and all of the place
    that it walks twice. A place is all that the changes overlapping there span.
    At KIR that is 112 kb, and 37 haplotypes have no call over 15 kb of it and
    are read over the other 98
  - A piece that only the list of moved copies takes for no change counts from
    the floor on, as a change does. The list takes in each base that differs
    inside its stretch: at chr19:39.89 Mb 126 of 309 haplotypes alike have one
    more of them
  - No row lists a change that such a stretch overlaps, so the grey takes in all
    of it (`uncalledOver`)
  - A row with changes is named by them, and its grey says the rest. Haplotypes
    with no change have a row named by where they have no call. At NPHP1 the
    graph lacks over 60 kb of 331 of the 457 haplotypes aligned, and they read
    "unknown at 110.10 Mb"
  - Until then the page made its places from changes alone. At
    chrX:52,115,748-52,121,771 the row of 122 haplotypes was plain over 8 kb
    that the list of moved copies names all of them for, as if they had it in
    place
- **A haplotype has no call where what it has is not known** (2026-12-25). A row
  says that reference is skipped, shorter or replaced only where one unbroken
  stretch of the haplotype's own assembly, with no gap in it, shows it. Three
  things leave it unknown, and gfa-tabix marks a departure over any of them
  `gap: true` (its `docs/structural-forms.md`): a run of N in the assembly,
  contig the graph left out (`missingBp`), and a run of N in the reference
  (`pangenomeReferenceGaps.ts`, whose list
  `build/generatePangenomeReferenceGaps.ts` writes from the list of N each walk
  file was built with). Such a departure is no change, joins none beside it and
  widens no window.
  - Minigraph-Cactus leaves out a stretch of 10 kb or more that it aligned
    nowhere, and it can be the reference's own sequence. At
    chr2:88,807,032-88,817,606 the graph lacks some 10.5 kb of 423 haplotypes,
    and their rows read "10 kb replaced by 10 kb" and "11 kb replaced by 11 kb".
    HG00128#2's 10,571 bp there match GRCh38 at all but 5 bases
  - GRCh38's gaps are 50 kb wherever nobody measured them. At chr2:97.44-97.49
    Mb 459 haplotypes read "50 kb replaced by 1 kb"
  - A haplotype with a gap of the floor or more in the window is not in the row
    "No change of 50 bp or more", since it may have one there, and in a window
    with no row at all it counts as in none (`hasNoCall`)
  - A jump under 50 bp from where a walk stops at any of these is no call too.
    The graph may hold 1 to 4 bp between contig it left out and the next jump:
    it has 1 bp of fly's GUM_HiFi between 457 kb it lacks and 4.6 kb at
    chr2L:2.22 Mb that the haplotype has in those
- **A copy the graph moved is no loss** (`pangenomeMovedCopies.ts`). The graph
  can have a haplotype skip a stretch of the reference that its own contig has a
  little further on, or in the same place turned round, and give it the stretch
  there as sequence of its own. The walks then read as a loss and a gain. All
  462 haplotypes have 22 kb of chr11:1,894,044 turned round 24 kb further on,
  and their rows read "22 kb replaced by 1 bp, 79 bp replaced by 24 kb".
  - The walks don't tell such a haplotype from one that lacks the stretch. A
    list made from the contigs does: it names those that have it near by. It is
    hosted beside the walk file
    ([its format](https://github.com/GMOD/gfa-to-tabix/blob/main/docs/moved-copies.md)),
    `pangenome-config/movedCopies/` makes it, and `@gmod/gfa-tabix` reads it
  - A haplotype that the list names has no call where it skips the stretch and
    where its copy stands. One that it doesn't name keeps its loss: 215 lack an
    SVA at chr6:33,058,945 and have another of that family 1.7 kb further on
  - In a window typed over AMY1 56 haplotypes keep the loss of the 94 kb with
    AMY1A and AMY1B: all 52 that have one AMY1 copy by blastn of their
    assemblies (`pangenome-config/amy1/snapshot.tsv`), and 4 of the 20 that have
    two
  - Where the list can't be read, or was made for another graph, the page says
    that the window could not be read. Without the list any loss may be false
  - A dataset names its list as `movedCopiesUrl`, and the graph track and the
    lanes track of its JBrowse config name the same one as `movedCopies`. Human
    has one. Dog, fly and Arabidopsis go by the stretches built into
    `pangenomeMovedCopies.generated.ts` until theirs is hosted, and rice by
    none. That file and what reads it go with the last of them
  - The page's own graph reads no list. It says that haplotypes skip a stretch,
    and not that they lost it
- **"Skips" and "adds" have 0 bp on the other side**; anything else is "A
  replaced by B" (GSTT1's 37,159 bp that leave 6 bp read "37.2 kb replaced by 6
  bp"), and no row merges across that line.
- **A row is a button only where its haplotypes are in the drawing** (the
  worker's `held`).
- **The reference row lights nothing off GRCh38's route.** HP's reference row
  lights two threads, 242 and 3: the three haplotypes' assemblies run against
  GRCh38 there, so the fold keeps their walk, over the same nodes and links, a
  thread of its own.

### A page without rows

A row takes five haplotypes whose whole lists of changes in the window read
alike (`minCarriersFor`, 1% of the panel), so most typed genes have no rows: 28
of 40 well-known human genes on 2026-12-28. Such a page shows no map. What it
shows is up to its graph, folded from the haplotypes read whole there:

- **One straight line, as at APOE, HTT and BRCA1:** no graph and no layout
  buttons. The page says "Nothing to plot here." and then the caption the graph
  would have, "Changes under 1 kb are left out."
- **A branch, loop or arch, as at HBB, ESR1 and GBA1:** the graph, at any node
  count, with no row lit. It shows changes that no row holds.

Where too many haplotypes are in no row, as at NTAN1 and LPA, the page says
"Changes here are not listed." and has a graph only where that reads alone
(above).

**Nothing to plot, nothing plotted (2026-12-30).** Colin: "i dont think we need
to plot or suggest apoe as an example if there is nothing significant to plot.
that is a general rule, we are making showcases."

- **The drawing itself says that it is a line** (`straightLine`, by the worker's
  `branches`), so the page folds the graph before it has the words. On 184 pages
  without rows, 137 human, 25 dog and 22 fly, it agreed with the lines of the
  picture on every one. The test that the pages had on 29 December, read off the
  walks' departures, was wrong on 8 of them (AKT1, CDRT15, KIF21A and SLAIN1
  among them), so it did not come back
- **The words are about the drawing alone.** The first sentence was "no change
  of 1 kb or more is shared by five or more haplotypes", and it is false at
  GBA1: five haplotypes add 21 kb at chr1:155,216,091, two of them have a second
  change, and so no five lists are alike and there is no row. Its size was no
  constant either: the rows' floor is 50 bp at APOE, and 10 kb in a window of
  300 kb or more, as at ESR1

**A page reads windows of up to 500 kb** (`MAX_READ_BP`), which hold 98.6% of
human coding genes with 10 kb on either side. JBrowse still opens one over
`MAX_DETAIL_WINDOW_BP` on the coarse tier, without the callset.

**No bars of how many haplotypes differ (2026-12-29).** From 03:42 that day
until the release after this was written the live pages had a bar chart in place
of rows, "the strip": one bar per base, as tall as the share of haplotypes that
differ from the reference there, with fourteen well-known small alleles named on
it (APOE ε4, sickle cell, HTT's CAG repeat) and a card for each. Colin took it
off every dataset. Don't build it again:

- the pages are for locus graphs with haplotype walks and each haplotype's own
  genes
- the bars plot how frequent small variants are, which is variant calling, a
  different tool's job
- they brought back the haplotype counts that he took off the pages on 14
  December
- each problem with them needed another rule and another check: which loci to
  leave out, what counts as a change, whose paths to trust

### Where the graph lines up the wrong gene copy

C4 and FCGR are `wrongCopy` loci: a window touching one shows no rows, graph,
card or JBrowse launch, only `WRONG_COPY`. C4's own example and the names of
FCGR and its genes are the exceptions: they show lanes read from the assemblies
(below), not the walks. The graph itself puts some haplotypes' copy of a gene on
GRCh38's other copy, or at GSTM1 deletes the gene and inserts it again 20 bp on,
and HPRC's VCF, made from it, agrees with it, so the claims gate, the change
gate and the graph check all passed. Aligning HPRC release 2 assemblies to
GRCh38 showed it (2026-12-22):

- **C4:** all three aligned of the 95 in "adds 33 kb, skips 33 kb" run along
  GRCh38 for 150 kb (HG00235#2, NA20799#1, HG04187#2). Both aligned of the 13 in
  "skips 33 kb, 6.3 kb replaced by 33 kb" lack only 6.4 kb (HG03050#2,
  HG03471#2).
- **FCGR:** all four aligned of the 36 in "skips 81 kb" keep FCGR2A and FCGR3A,
  which the graph skips, and lack the copy with FCGR3B.
- **GSTM1:** all three aligned of the 82 in "18 kb replaced by 18 kb" have the
  gene.

GSTM1 is a `wrongGraph` locus (2026-12-28). The hosted list of moved copies
names the 84 haplotypes that the graph has skip the gene and add it 20 bp on, so
they are unknown on the page, and what it reads off the other walks is right: by
31-base words of the gene's own, the 305 haplotypes that skip it lack it, and
the 156 others counted have it. Its page says `WRONG_COPY` and has the lanes of
a haplotype with the gene and one without it, headed "Genes on 2 haplotypes".
The graph and the callset read no list, so the page draws no graph and opens no
JBrowse. Its rows are withheld for the haplotypes unknown there, and it does not
say so beside `WRONG_COPY`.

A wider window touching any of the three is withheld in the same way, up to 2 Mb
(`MAX_FULL_GRAPH_BP`), since JBrowse draws the full graph to about there and the
coarse tier past it. The claims and change gates read these windows through
`withWrongCopies`, or its like, so they still test the reader there. A check
against the walk file or the VCF cannot clear a locus of this: only the
haplotype's own assembly can.

### Haplotypes left out as misread

At seven more examples the graph makes the same mistake for some haplotypes and
draws the rest right. Those are a locus's `misread`: no row, no thread in the
page's graph, no matrix row in the launch. The launch's own graph still folds
them. The Method fold counts them. Found by aligning every row's members'
assemblies to the reference (2026-12-22), not a sample of them:

- **CFHR:** 11 of the 138 drawn with the CFHR3–CFHR1 deletion have CFHR3, and a
  121.9 kb deletion takes CFHR1 and CFHR4. HG02273#2 and HG04204#1 are left out
  too, and the row holds 125 (2026-12-28). The graph draws their assemblies
  right, and the assemblies are wrong: NucFlag calls a misjoin there, none of
  their HiFi reads crosses the join, and by their short reads both people have
  two copies of CFHR3 and CFHR1. They are the locus's `misjoined`, which the
  Method fold counts apart.
- **HP:** the 8 of "16 kb replaced by 64 kb" lose nothing and have four copies
  of HPR.
- **PGA:** 5 of the 111 of "skips 19 kb" lack PGA5, not PGA4.
- **Fly Cyp28d1 and Cyp6g1, rice GL7, dog AMY2B:** a tandem copy written as a
  replacement, so a gene the strain has is drawn lost. Great Dane's row at AMY2B
  was 19 kb of assembly gap, and it left the list on 2026-12-25, when the walk
  file began to mark gaps, which the page reads as no call.
- **KIR (unlisted):** 13 haplotypes.

At C4 and FCGR too many are wrong to leave out: at C4 124 of 462.

A test that needs no assembly, run on these same loci, flagged 279 of 292 false
haplotypes and 19 of 6,284 true ones: a haplotype whose inserted sequence covers
at least half of a stretch it is drawn without, at 97% identity, or whose kept
sequence matches a stretch drawn lost by 300 fewer edits than the place it is
drawn at. It cannot tell C4A from C4B, which differ by some 18 bases in 20 kb.
Not yet a check.

BoLA-DQ and mouse Ly49 are `unlisted` for another fault, the page's own: a row
that joins strains drops a change they do not share to the base (`panelRows`).

### Off the example list

LPA, KIR, HLA / MHC and GYPA / GYPB fail a graph page's rule (LPA puts a quarter
or more in no row, and HLA, KIR and GYPA / GYPB were cut too large to fold whole
until they folded from runs on 2026-12-06), so they are `unlisted` for now. FLNA
/ EMD and FCGR were too, until Colin put them on the menu (2027-01-01): FLNA
over a window of 65 kb that its inversion fills, and FCGR with the lanes of its
own that stand for it. AMY1, whose graph is a knot of 98 routes, is on the menu
by the same rule as FCGR. A walk-rows page of a fixed panel was built for them
on 2026-11-28 and dropped the same day; since 2026-12-11 every window with a map
opens its walk lanes in a fold of their own (see "The haplotype lanes fold"
below), and a row click still only lights the graph. A typed window over one of
these loci still gets a map, but at LPA, and, where it folds, a graph.

**An example has to show something significant (2026-12-30)**, by the rule in "A
page without rows": cattle's BoLA class I and CATHL, mouse's H2-D, Nlrp1 and Mx1
and tomato's ENO are `unlisted`. Each still opens by name or window, but the
gene lookup comes before an unlisted example, so Mx1 and ENO open their gene's
own window, Nlrp1 that of Nlrp1a and H2-D that of H2-D1.

Cattle's POLLED is `unlisted` (Colin, 2027-01-01). JBrowse draws its 202 bp
change as a loop, but the page's graph leaves out changes under 1 kb, so the
page was one tick. Fly's forked and raspberry are too: forked's cited insertion
is one tick among ten rows, and no row of raspberry's names its own.

Dog's RSPO2 is `unlisted` too: its furnishings insertion is 156–165 bp in the
walks, so the fold merges it into canFam4 and no row lights a node of its own.
`pnpm check-pangenome-graphs <url> --dataset dog` checks the dog page. Dog's
EEF2 retrocopy is `unlisted` (2026-12-23): no paper found reports it, so its
page has no card and nothing to say. SMAD2's two deletions lie 1.3 kb apart and
join into one change with a side on both sequences, which no `drawn` allele can
name.

Rice's sd1 and DEP1 are `unlisted` for the same reason: sd1-d (383 bp) and dep1
(625 bp) fold into AGIS-1.0. qSW5 is `unlisted` because its rows' members do not
make exactly the rows' changes. Rice lists GL7, PSTOL1 and SUB1A, each with
lanes of its own.

An example that draws nothing is `unlisted` (2026-12-22), and
`check-pangenome-graphs` fails a listed one without rows and a graph, or lanes
that stand for it. Arabidopsis's RPP5, RPP1, S-locus and MAM leave a tenth or
more of the accessions in no row, so their pages list no changes, and they fold
to 193, 172, 48 and 32 nodes, over `READABLE_NODES`. Its knob, at 1.28 Mb, and
cattle's DEFB are too wide to read, so a typed window over one opens in JBrowse
only. Arabidopsis lists RPM1, HPA1 and RPS5, whose window is 25 kb, so its rows
count changes from 1 kb. Fly's plexus drew nothing over the whole gene. Over
chr2R:22,550,000-22,565,000, where px¹'s changes are, it draws rows, and they
are false, so it is `wrongCopy`: px¹ has 1.5 kb of its first exon twice, and the
graph runs 15 of the other 28 strains through the second copy, "~940 bp replaced
by ~940 bp". Aligned, they differ from dm6 there at 9 to 15 bases of 937.
`check-pangenome-graphs` failed that row, since a walk that leaves the reference
for as many bp as it skips changes nothing the row can name.

### The haplotype lanes fold

Decided 2026-12-11, reversing the 2026-11-28 note that no page draws walk rows
or opens the walk lanes. Under the graph, a fold titled "One haplotype of each
row" draws the lanes JBrowse's `MultiWaySyntenyDisplay` draws over
`hprc_v2_1_walk_lanes`: the reference and one haplotype per row, up to
`MAX_LANES` (10), past which the rarest rows have none (`syntenyLanes`). The
lanes are in the order of the map's rows under them. The header's "Multiway
synteny ↗" opens the same lanes in jbrowse-web, with the gene and annotation
rows, and the picked row's lane first, or else that of the commonest row with a
cited allele (`topLane`).

- **The fold starts open** (`startsOpen`): on fly, Arabidopsis, rice and dog
  everywhere (Colin, 2027-01-01), and on the human page in a window with a
  coding gene (2026-12-28). Shut, almost nobody saw the lanes. Those four
  datasets' haplotypes have no genes of their own in their configs
  (`haplotypeGenesUrl`, which a test holds to the configs), so the genes over
  their lanes are the reference's, and theirs were shut until then: at fly's
  Cyp28d1 a strain that has the gene twice reads as a bare line. The lanes that
  a locus names for itself have genes, and start open on every page.
- **A lane is headed by its group, "Group 3", and its hover says the rest**: the
  row's changes, how many haplotypes are in it and the one drawn, "Group 3:
  −α3.7 · 29 haplotypes · HG00642#2" (`laneAbout`, sent after the address's
  `#`), then the display's own, the row's scale. It read "1 of 29" until
  2026-12-28, which reads as a frequency. A row of one haplotype gives no
  number. The reference's heading is "Reference: hg38 (GRCh38)". The display
  writes the contig and its coordinates after each name, and the lanes page
  prints the names alone (`bareNamesCss`, as for SMN). The claims gate holds
  each heading and hover to the walk file (`row-lane`).
- **Under the lanes stands the map's own key** (2026-12-31), of the kinds of
  change the frame says it drew. What they draw of each gene is the Method
  fold's "Lanes" line (`laneGenes.drawn`). They do not show the display's own
  key, and read from it which colours are on screen (`looksDrawn`).
- **Each lane is read against the reference** (`laneRibbons: reference` in the
  five configs; Colin, 2026-12-30). Joined to the lane above, as they were, a
  blank was measured against another haplotype while the row's name and the map
  say how it differs from the reference. A locus's own lanes still join each row
  to the one above: they set gene copies side by side.
- **What a lane skips is purple and what it adds is yellow, and JBrowse paints
  them** (5.0.0-rc.5). A blank read the same for both. The graph plugin states
  each in the lane's own alignment, and the display paints only what is stated:
  nothing across 10 N of the reference or more, as near to a gap in the lane's
  assembly as the gap has N, at a listed moved copy, or where another record of
  the lane has the stretch. Where a haplotype has bases of its own in the place
  of what it skips, only the difference in length has a colour, and the rest is
  blank: the graph does not say whether those bases are other sequence.
  SIGLEC14's third group has 16,412 in the place of 16,409, 99.8% alike. The
  map's orange for a copied stretch is yellow on the lane. Before rc.5 the page
  drew these itself from a list in the address. `check-pangenome-graphs` holds
  what is painted (`paintedIndels`) to the map's changes, to the base, and fails
  on paint where the map says "unknown".
- **What a lane skips comes to a point** (Colin, 2026-12-31,
  `referenceRows.ts`). The display opens a hole in a lane where it skips 10 kb
  or more, so that what follows stays under its own place. A skip was then a
  block from 10 kb and a triangle below. The point says that the lane's two
  sides meet there; the word is still "skips", since the graph can't tell
  whether the haplotype lacks the sequence. A stretch that is unknown for a gap
  in the lane's own assembly keeps its hole (the display's opening has a `to`
  there; dog chr18:26,095,001-26,130,000), since its two sides were never seen
  to meet. One that is unknown for the list of moved copies does not: the
  haplotype walks on past it. A locus's own lanes keep the holes.
- **Each row says what it is compared with**: the display's own badge, "vs
  hg38", after the row's name (Colin, 2026-12-31). The key alone said it, and at
  TPSAB1, where three rows one under the other are inverted and draw the gene
  the same way round, it was unclear whether each was compared with the
  reference or with the row above. The rows and their key call GRCh38 hg38
  (`rowsLabel`), and the reference's own row gives both names.
- **The rows look as the display's own do** (Colin, 2026-12-31): no outline on a
  band, and a stretch that nothing is aligned over is blank. That was a grey
  shape, "unknown", which at TPSAB1 was most of two rows. The key says "no
  alignment shown" where a row shows a blank 6 px wide or more (`longestBlank`).
  That is also what a haplotype adds or skips past the map's window, and a part
  of a row that aligns and that the display leaves out for standing far from the
  rest (rice chr12:15,863,001-15,892,500, Kasalath). A row takes 48 px: from 42
  the display draws the genes on the two strands apart, and at 48 a band is 23
  px high. The reference's line above each row has no ticks (`axis.show`), since
  they had no number and ran into the genes' names.
- **A lane is as far off the reference at one end as at the other**
  (`pxBalanced` in `laneInView.ts`), then slid until it is in view. The display
  lines a lane up at one end, and the triangle leaned to the other.
- **A band between a lane and the reference is JBrowse's salmon, and its blue
  where the lane is turned round** (Colin, 2026-12-31), the display's own
  colours, so that the blue stands out. The bands were grey from 2026-12-28,
  when pale red above meant "shorter sequence here"; that is purple now, and the
  key says "aligns to hg38" beside the salmon. A track with band colours of its
  own keeps them, as C4's, PGA's, SMN's and AMY1's do.
- **No lane is drawn in part.** A reader takes a gene that is off the page for
  one that the haplotype lacks. The display does that in four ways:
  - It lines each lane up with the one above, which can push an end past the
    page's edge. PRSS2 was half off it on the haplotypes that add 20 kb beside
    it. The lanes page slides such a lane back until all of it is in view
    (`laneInView.ts`), before it says that it is ready.
  - It scales a lane in steps, 1, 1.5, 2 and 3 times the reference's, and lets
    one run a tenth past the page. At TPSAB1 a haplotype that matches 42 kb was
    drawn at a scale that holds 39, without most of TPSB2. The page gives each
    lane the scale that its match just fits in, and never one larger than the
    reference's (`scaleToFit`, 2026-12-31). Then it freezes the lanes
    (`placeLanes`), or a zoom would scale each anew and part it from the
    reference.
  - It takes two stretches of a contig that lie a window apart for two places,
    and draws one. The 13 haplotypes that add 65 kb at HP, in a window of 50 kb,
    were drawn without HP. So the lanes open as wide as the most that a row adds
    at one place (`lanesRegion`), in the fold and in JBrowse.
  - It leaves out an end of a lane that stands past a gap of a quarter of the
    window and holds under a twentieth of what the lane matches
    (`alignmentBlocks.js`, `CLUSTER_GAP` and `STRAY_SHARE`). SIGLEC14 was
    missing from the lane that adds 16 kb beside it, and TPSAB1 from that of 308
    haplotypes. So the lanes open a tenth of the window wider on each side than
    the rows (`LANES_FLANK`), which makes an end a twelfth. Of 168 lanes on 32
    pages, 6 left out an end before and none does (2026-12-28).
- **A lane ends where its match does** (`laneEnds` in `LanesPage.tsx`). A
  haplotype that skips some of the window has room at its lane's ends, and the
  display fills it with the next genes, which the other lanes don't show: MIF
  stood on three of GSTT1's lanes and not on the reference's, as if they had
  gained it. What a lane draws past its match is covered.
- **The fold stays shut where the window has no coding gene** (`codes`), since a
  lane draws no other: HLA-H's, typed, were bare lines.
- **A row that is unknown up to the window's first or last base has no lane**
  (`lanedRows`, 2026-12-27), in the fold or in JBrowse. At NPHP1 the lane of
  HG00097#1 ended after 15 of 130 kb, and at DEFB that of HG00097#2 was its
  other copy, 4 Mb away, with SPAG11B and DEFB103B under hg38's SPAG11A and
  DEFB103A. Where no row is left there is no fold and no link, and picking such
  a row leaves the lanes as they are. A row unknown only inside the window keeps
  its lane: its walk has both edges. A stretch without a call is drawn over all
  that are alike to it, so a row drawn unknown from the edge may start up to the
  floor inside it. Its mark's `own`, what its own haplotypes have no call over,
  decides (2026-12-28).
- **The lanes are a page of their own, framed.** `website/pangenome-lanes/` is a
  separate Vite build of `@jbrowse/react-linear-genome-view2`,
  `@jbrowse/display-ui`'s `TrackStack`,
  `@jbrowse/plugin-linear-comparative-view` and
  `@jbrowse/plugin-comparative-adapters` (the AMY1 ribbons' `SyntenyTrack` and
  `PAFAdapter`) at 5.0.0-rc.5, pinned exactly, written to
  `website/public/pangenome-lanes/` by website's `generate`. The site's pages
  stay free of `@jbrowse` components (`website/CLAUDE.md`); the frame is the
  same origin, so neither side needs CORS. Its eager bundle is ~510 KB gzipped,
  and on 2026-12-11 it drew CFHR, C4, HLA-DQB1 and KIR 1.9–2.2 s after the fold
  opened, cache off.
- **It reads the published config** (`HPRC_GRAPH_BROWSER.configUrl`, only under
  `https://jbrowse.org/pangenome/`), keeps the reference, the lanes' assemblies
  and their single-assembly tracks, and loads the graph plugin from the config's
  `esmUrl` (only under `https://jbrowse.org/plugins/`). The window, lanes,
  labels and pick come in the query (`lanesQuery.ts`).
- **It posts to its parent, at its own origin**: `ready` with its height once
  the display's `displayPhase` is `ready`, its walk records and lane data are in
  (`svgReady`) and that has held for 300 ms; `height` when it changes; `error`
  from its error boundary or a failed display. The fold (`PangenomeLanesFold`)
  reads only its own frame's messages from its own origin, shows "Reading the
  lanes…" until `ready`, and at 60 s (`DRAWING_DEADLINE_MS`) or on `error` puts
  the header link and a plain note in its place.
- **An open fold loads its frame once it is within 400 px of the screen and the
  graph above it has settled.** The frame is JBrowse, and runs on the page's own
  thread.
- **Picking a row does not reload the frame**: `LanesFrame` keeps the url it had
  when it loaded (`srcWhenOpened`), so a pick made later does not reach a loaded
  frame. Closing and reopening the fold does, and the header link follows every
  pick.
- **Every lane draws one coding canonical model per gene**: the reference lane
  GENCODE v48's (`hg38_gencode_canonical`), a haplotype lane its CAT genes
  (HG002's, JHU's Liftoff of RefSeq). `HPRC_GRAPH_BROWSER.laneGenes` is the one
  place both the Method line and the config's `laneGeneTracks` come from;
  `generatePangenomeHaplotypes.ts` declares the track it names (see "The
  reference lane draws GENCODE by CAT's rules").

**A locus may name lanes of its own (`PangenomeLocus.lanes`,
`pangenomeLocusLanes.ts`), and AMY1, C4, SMN and dog AMY2B do, among others.**
At AMY1 its walks pair gene copies by graph node, wrongly, and its graph is a
knot, so its lanes stand for it (`alone`): its example shows `hprc_amy1_ribbons`
and no graph, and "Open in JBrowse" opens the same rows: GRCh38 and the ribbon
build's rows (`pangenomeAmy1Rows.ts`, generated from that build's `rows.tsv` by
`generatePangenomeAmy1Page.ts`, which also writes the config's tracks and the
files to host), each fixed to its stretch by `rows.spans` over a window as wide
as the longest row. The 13 haplotypes are `rows.kept` and `rows.sort`; GRCh38 is
the view's own row, named only in `rows.spans`, under the page's assembly name
(`hg38`). The lanes page keeps every rows setting the page sends
(`lanesConfig.ts`), and refuses a span naming neither a lane nor the reference.
"AMY1" typed opens the example before the gene lookup (`featuredExample`), since
NCBI files it as a synonym of AMY1A, and so does each gene that its rows draw
(`names`): AMY2B's own window has nothing to plot, as its extra copies lie past
the window's end. A window typed over AMY1 shows these lanes too, over the
window's own rows (`ownLanesIn`), in place of the walk lanes that would be wrong
there (`walkLanesWrong`). It sets `rowHeight` to 50 rather than the display's 34
(`lanePitch`), so a reader can follow a band between rows: the lanes page reads
it from its query's `rowheight`, the launch from the locus. The display shares
the height as (H − 17)/(rows − ½), so the rows sit about 50.6 px apart, not
exactly 50. `pnpm check-pangenome-launches --loci amy1` holds the lanes page to
the committed data (`pangenomeAmy1Expected.ts`): the rows in rows.tsv's order,
every span, each row's genes, the ribbons on each adjacent pair, no notice, and
the served BEDs (rebuilt and compared byte for byte) and PAF (its lines against
the snapshot; its sha256 against
`pangenome-config/amy1/amy1-ribbons.paf.sha256`, which the ribbon build writes
and fails on, as it does the snapshot, so the CIGARs the snapshot leaves out are
held too). It reads the hosted urls unless `--site` and `--bucket` name a local
stand-in. `--loci amy1-multiway` opens the "Open in JBrowse" link AMY1's page
offers, read off the page, on hosted main: the reference lane's header must read
250Kbp, every row be drawn at the reference's scale (its px against its span),
and no row show a change label. Without `rows.spans` in the link the header
reads 449Kbp and no row has a span, and it fails. The config canary runs it
every 6 h, and fails where AMY1's live page has no lanes fold.

**Dog AMY2B has lanes of its own too, and a drawing of its graph
(`LocusLanes.figure`).** Its walk rows read "~800 bp replaced by 71 kb", which
does not say how many copies a dog has, and four haplotypes' gene was drawn
lost. With a figure the example reads no walks, "Open in JBrowse" opens the
lanes, and the page does not say its changes are not listed; the figure stands
over the lanes, its key as page text, so it reads on a phone.

- **The lanes** come from `pangenome-config/buildDogAmy2bLanes.py`, which
  downloads the six stretches and writes the PAF, a gene and a repeat BED for
  each assembly, the config's tracks and `pangenomeAmy2bRows.ts`. It stops on a
  copy that is not whole, copies apart, a gap or a missing exon. The BEDs are
  one per assembly because five of the six name the sequence `chr6`: in one file
  the Beagle's copies would draw on Alfie's row. The band from a row's last copy
  to each further copy of the row below is a way to draw it, since the copies
  match each other about equally.
- **Counts are the assembly's.** A second count by 31-mers in sequence
  downloaded afresh gave the same 1, 1, 2, 3, 4 and 6 (2026-12-22). The fourth
  copy in Labrador_ROS1 has three small insertions in its exons, so no text
  calls every copy a working gene. Bernese_BD, Cairn_CA611, Labrador_UMich,
  MixedBreed_N25-0066 and GreatDane_Zoey have gaps here, so they are not drawn.
- **The loop** (`dog-canfam4/amy2b-loop.svg`) is bandage-core's figure CLI on
  `pangenome-config/amy2b/loop.gfa.gz` with `loop.figure.json`, its labels added
  by hand. `amy2b/cutLoop.py` cut that graph from a pggb graph of 20 haplotypes
  and stops unless each goes round as often as it has copies; pggb on the three
  alone did not merge the copies and drew them falsely. Its grey, green and
  violet stay apart for colorblind readers, and none is the rows' orange, which
  there means a copy in any animal.
- **On a phone every row fits the page.** Names print on the gene rows only from
  `lanes.inlineFrom` px of width; below it the lanes page sets the display's
  `labels.lanes.placement` to `above` and its own stylesheet prints the name
  without the contig and coordinates the display adds there. A turned phone
  moves them. `check-pangenome-graphs` warns where such a page is wider than 390
  px; a phone is a nice-to-have, so that never fails a deploy.
- The lanes page hides the chip `reversed vs …, drawn opposite` where names
  print on the gene row, since it covered the wolf's gene.

**C4 has a loop and lanes of the same kind**
(`pangenome-config/buildHprcC4Lanes.py`; what it shares with the dog's is
`copyLanes.py`): GRCh38 and four haplotypes with 2, 1, 2, 3 and 3 copies.

- **Copies** are found by the start and end of the 32.7 kb repeat in each
  assembly's sequence, downloaded afresh, and each is C4A or C4B by exon 26
  (PCPVLD or LSPVIH). GRCh38's come out C4A then C4B, as RefSeq has them. An
  agent told no answer counted and named them again with exact k-mers and its
  own aligner, and agreed on every copy, name and insertion (2026-12-22).
- **NA18879#1 is left out**: its one copy is C4A by exon 26 and reads as C4B
  near residue 1207.
- **The loop** (`hprc-grch38/c4-loop.svg`) is cut by `c4/cutLoop.py` from a pggb
  graph of GRCh38 and 23 haplotypes, whose paths spell their assemblies exactly
  and pass the repeat once a copy in all 24. HPRC's own graph does not: its
  walks delete a copy and put it back.
- **The genes have no strand in their BEDs**, so each draws as one block with
  its name nearer to it.
- pggb folds GSTM1 with GSTM2, HP with HPR and AMY1 with AMY2, by a report not
  rechecked, so a loop there would count too many. Count from the sequence
  first.

**GL7 has a loop and lanes of the same kind**
(`pangenome-config/buildRiceGl7Lanes.py`): AGIS-1.0, FNA, SL177 and SL039 with
1, 2, 3 and 4 copies.

**PGA has a loop and lanes of the same kind**
(`pangenome-config/buildHprcPgaLanes.py`, `pga/cutLoop.py`): GRCh38 and four
people with 1, 2, 4 and 6 copies. The last copy of a row is 4.9 kb short, so its
key counts passes of the gene, which the loop marks, and not trips round. All
462 haplotypes were counted by the PGA5 protein on their own sequence
(2026-12-23): 9, 111, 119, 172, 33, 16 and 2 have 1 to 7, every copy whole. The
members of each of the walks' ten rows all have the number their row's changes
add up to.

- **NA19043#2 stands for six copies**, where HG02602#1 did until 2026-12-25.
  HG02602's HiFi reads thin from 25 deep to 2 over its copies and NucFlag calls
  an error there. NA19043's place uniquely over every base. No error is called
  on the other three rows.
- **The loop is simplified** (`pga/cutLoop.py`): between two places every pass
  goes through, routes that differ by under 1 kb are drawn as the commonest.
  1,609 pieces become 1,050, and every line passes the whole gene once a copy.
  Unfolded, the layout turned slivers back on themselves as small curls. It is
  drawn with bandage-core 37's figure CLI, as the other loops were.

- **The repeat starts at GL7's stop codon**, so each copy has the whole coding
  sequence and only the leftmost has GL7's own 3' end. The lanes draw the coding
  exons, and the builder stops on a copy that does not read as one protein of
  940 amino acids. The bars start with the gene, so only their ends are cut
  short to keep neighbors apart.
- **The loop** (`rice-agis1/gl7-loop.svg`) is cut by `cutLoop.py` from pggb
  (`-s 2000 -l 10000 -p 98`) on 25 varieties. pggb's defaults send SL039 round
  three times and once along a detour. FMMM at quality 2 crosses the loop over
  itself, so the figure states quality 4.

**SMN has lanes and no loop** (`pangenome-config/buildHprcSmnLanes.py`): GRCh38
and one haplotype of each common arrangement of SMN1 and SMN2. Its graph is a
bare thread, so its lanes stand for it alone (`LocusLanes.alone`), and it is on
the example list. `lanesAlone` is that rule for a figure or this.

- **Genes are counted and named from the sequence** (`smn/countHaplotypes.py`):
  GRCh38's SMN1 laid along each haplotype's region, and exon 7's base for the
  name, C for SMN1 and T for SMN2. CAT's annotation cannot be used for either.
  It leaves out 7 whole genes in 7 of the 438 haplotypes, and calls 59 genes
  SMN2 that are SMN1. The first count, on main for a day, took its genes from
  CAT and had those 7 wrong (2026-12-25).
- **`smn/haplotypes.tsv` lists every exon 7 beside the genes**, searched for
  apart from them, and a test holds the two to each other and the page's numbers
  to the table. A second session searched the 438 regions with its own script
  and found the same 812 exon 7s.
- **A region with a gap is not counted**, since a gap can hide a gene: 27 of the
  438 have one, which leaves 411. 26 more haplotypes have the region split over
  sequences, or could not be read whole.
- **The gene without exon 7 is a known deletion.** All seven lose the same 6,310
  bp, exons 7 and 8, with 16 to 33 HiFi reads straight across the join in each.
- **Each row was picked by rule**: no gap, no error called by Flagger or
  NucFlag, reads placed uniquely over 97% or more of it, and its set of genes'
  commonest directions; of the four or five best of each set, the ones whose
  bands cross least. Three of the first four, picked by eye, failed it: one had
  a third of its row checked and a misjoin called over the gene without exon 7.
  No error called means nothing where reads cannot be placed, so the strip draws
  both.
- **Of the 409 counted that HPRC checked, 394 have no error called over an SMN
  gene**, and in 204 of those reads also place uniquely over every SMN gene
  whole.
- **GRCh38's layout is rare**: SMN2 then SMN1, both forward, is 18 of the 275
  with one of each. In 178 SMN2 is reversed.
- **The heading names the 2.2 Mb that the lanes draw** (`LocusLanes.headed`).
  The locus's window is 60 kb around SMN1, and SMN2 lies outside it.
- **A segmental duplication strip was tried and dropped**: one bar over most of
  every row.

**FCGR has lanes and no loop** (`pangenome-config/buildHprcFcgrLanes.py`):
GRCh38 and three haplotypes, one with no FCGR3B, one with two and one with no
FCGR3A. The locus stays `wrongCopy` and `unlisted`: "FCGR" typed opens the rows,
which stand for it alone (`LocusLanes.alone`), as one of its genes typed does,
and its window shows nothing. `check-pangenome-graphs` opens it both ways, and
fails where the name draws no rows, other genes than the page lists, or a row
joined to nothing. `check-pangenome-launches` opens its JBrowse link and its
lanes page.

- **Every row is joined to GRCh38, which is second from the top**
  (`LocusLanes.above`). The bands of other loci join neighbors, and a reader
  compared a row with the wrong one. The display does this for a track whose
  `rows.field` is `refName`. It then names each row by its contig, so the page
  writes its span under `{HG01123#2}CM089095.1`: under the genome's name alone
  every haplotype draws twice. A row that is not next to GRCh38 gets a black
  line for it, which the display draws and the page's text explains.
- **The row with no FCGR3A is the one over GRCh38**, since its FCGR3B is where
  GRCh38 has FCGR3A, and only the bands say which it is. The row with two FCGR3B
  is at the foot, where its genes line up with GRCh38's and the extra ones
  follow.
- **A label is made from the row's genes and GRCh38's**, and a test makes it
  again from `haplotypes.tsv`. It says what the one copy of chromosome 1 has.
- **The bands are minimap2's.** A row is laid along GRCh38 whole and cut at 500
  bp. The 82 kb that HG03834#1 has more of are laid along it by themselves,
  which draws the second band to FCGR2C, HSPA7 and FCGR3B. Where a band starts
  or ends between two genes is one of many places that match about as well.
- **A fused gene is named by its two ends, head first**: FCGR2A/FCGR2C. The page
  is too narrow to print that beside HSPA7, so the rows print FCGR2A/2C. A hover
  gives the whole name and says that it is a fusion, by a transcript in the gene
  file, which is GFF3 for that.
- **A gene is one block.** Exons were tried: they can be seen at this scale, but
  the two colors, which are the point, grow faint. FCGR2C is drawn to its stop
  codon, 1.4 kb short of RefSeq's, as the count has it.
- **The heading names the stretch GRCh38's row draws** (`LocusLanes.headed`).
  The locus's own window ends inside it, before FCGR2B.

The count is in `pangenome-config/fcgr/`. `countHaplotypes.py` writes
`haplotypes.tsv`, `checkReads.py` `reads.tsv`, `comparePublished.py`
`counts.json` and `pickRows.py` `rows.tsv`; `fcgr.test.py` holds them to each
other.

- **FCGR3A or FCGR3B is told by four amino acids, never by exon 3**, which tells
  FCGR3B's alleles apart: 15 FCGR3B genes have FCGR3A's bases there. NA18940#1
  has a gene with some of each, which is named "FCGR3, mixed" and not counted.
- **Length does not say which gene is missing.** HG01071#1 is full length with
  two FCGR3A and no FCGR3B, HG03710#1 full length with two FCGR3B and no FCGR3A.
- **A person's count hides pairs of changes.** HG03834 has no FCGR3B on one
  haplotype and two on the other, so two in all.
- **Two haplotypes are split over sequences.** Both have an error called there:
  the second sequence is a copy Flagger calls a duplicate (HG02273#1), and
  NucFlag calls a misjoin where HG005#2 looks a copy short.
- **All 41 losses are backed by reads**: in each, 4 to 22 ONT reads run whole
  across the place of the missing gene, and all HiFi reads but one have the
  assembly's bases at the four sites.
- **The shares are HPRC's, not a population's.** 19 of its 70 African people
  have fewer than two FCGR3B; 9 of those 19 are among its 17 Gambians. West
  Africans were published at 27 of 93 and 12 of 65, all Africans of one study at
  11% (`published.tsv`). No published count of Gambians was found.

**RPM1, HPA1, PSTOL1 and SUB1A show who has a gene** (`buildPresenceLanes.py`):
two routes from a graph, over rows labelled has, no or broken.

- **Genes are read from each genome's own sequence.** miniprot aligns the
  protein to it, and a frameshift, an early stop or extra DNA in the gene draws
  it red and names it broken. AMY2B's rows use the same reader: Labrador_ROS1's
  fourth copy has three frameshifts. GL7's and C4's copies all read whole.
  AUGUSTUS, run without the reference gene, agrees on most of the same exons
  (GL7 4 of 5, C4 39 of 41), adds others, and misses PSTOL1 (2026-12-23).
- **Search every genome before saying who has a gene.** PSTOL1 was thought to be
  Kasalath's alone; it is in 17 of 48, whole in 12. RPM1 is missing from 2 of 26
  lines, and RPS5 from the 13 its card names.
- **The routes** are cut by `cutRoutes.py` from pggb graphs, which stops unless
  the gene is wholly off the other genome's route. It writes the genes' exons as
  `genes.bed`, read by miniprot from the genome drawn. `labelRoutes.py` draws
  the page's figure with larger names. The spec's `genes.encoding.color`
  outlines the gene in blue and its neighbors in grey, as the rows color them.
  `figure.genes` puts both in the key, and a test holds it to the drawing. Look
  at a figure in a browser: Inkscape, which ImageMagick's `convert` calls,
  leaves out colored outlines (bandage-core 39.1.0).
- RPM1's and HPA1's rows read `<locus>/windows.fa.gz`, since GenBank lacks those
  assemblies.
- **HPA1** (2026-12-23): the chromosome 5 copy is missing from 5 of 26 lines,
  and Taz-0 keeps a piece. All six have a whole copy on chromosome 1, which is
  broken in 12 others: a stop at residue 304 in nine and at 353 in ET-86.4, a
  frameshift in HSm and IP-Pva-1. No line lacks both. Angit-1, Rabacal-1, Taz-0,
  TRA-01 and Tnz-1 have one more on chromosome 4, whole but for Taz-0's first
  ten residues. TAIR10's chromosome 1 copy reads whole and is silenced (Blevins
  2017), so whole is not working. Elh-2's 6,404 bp deletion also takes the first
  exon of AT5G10340; Qar-8a's is another deletion. The rows start inside
  AT5G10310, which they do not draw. The graph is pggb
  `-s 3000 -l 9000 -k 79 -p 90` on all 27: without `-k 79` a 200 bp inverted
  repeat beside the gene folds onto itself and twists the loop.
- **SUB1A** (2026-12-23): in 12 of 48, whole in all, 60 kb past SUB1B on the
  side away from SUB1C. Residue 186 tells the forms apart: serine in CW09,
  Kasalath, SL022 and SL190, as in flood-tolerant FR13A, and proline in the
  other eight. The page says nothing of how a plant does in a flood. pggb
  `-s 3000 -l 9000 -p 92` on four.
- A row with no gene at all draws as a thick grey line, unless it is the
  reference's.

**An AMY1 ribbon is an alignment between two rows, not a claim that one copy is
another** (`pangenomeAmy1Ribbons.ts`). White means no alignment of 2 kb at 95%
was found there. The rule: minimap2's pieces (cut at 1 kb indels, kept at 2 kb
and 95%) plus a search of each stretch they leave uncovered, plus a search of
each gap of the main chain at `-p 0.1`, repeated on the smaller gaps a new piece
leaves until every gap of the chain has been searched; then the best
same-direction chain by alignment score over all of them, then, longest first,
whatever newly covers either row. The gap search is there because at `-p 0.5`
minimap2 drops an overlapping match scoring under half the best one, so a long
opposite-direction match hid a shorter same-direction one in the same place:
rib4 drew four adjacent pairs with large blue bands over sequence that aligns
forward in place at 99.9% (Fable's review, 2026-12-17). The strict rule it
replaced (row-unique 31-mers, a copy rule, a competing-forward test and a list
of ribbons blanked by name) answered "is this copy that copy", which the page no
longer claims, and its blanks hid real alignment: 2,806 of rib3's 3,084 kb of
white aligns at 95% or more. The build fails a ribbon whose CIGAR is not 95%
over 2 kb on the bases, a white stretch of 2 kb that a search on its own
matches, and a gap of the written chain where blastn, run afresh on the two
rows' bases, finds a same-direction alignment that would raise the chain's
score. That check covers all 91 pairs, since a reader can drag any row next to
any other, the 13 adjacent ones reported apart. Four pieces on non-adjacent
pairs, each 2,161 bp at 95.24% that would raise the chain's asm5 score by 11,
are allowed by name (`pangenome-config/amy1/chain-gap-pieces-not-drawn.tsv`):
minimap2 keeps only the exact last 1,356 bp of each, under the 2 kb minimum. The
gate "forward in place under blue" aligns the two full rows of every pair with a
blue ribbon afresh with blastn, keeps the forward hits of 2 kb at 95%, takes the
highest-scoring chain of them colinear on both rows (overlaps subtracted), and
fails a blue ribbon where that chain joins 40% or more of its upper stretch and
of its lower stretch to each other (the smaller share). Nothing is exempt by
name. An inverted middle splits a forward in-place match into arms, so the
largest single forward hit (the gate's first form, with a list of 24 ribbons
exempt by name) missed every rib4 fault, at 31-34%. rib5's highest over its 248
blue ribbons is 33.4%. rib4 fails on seven ribbons: the four adjacent pairs rib5
repaired (62-68%), and HG02922#2 -> HG00329#1 (68%), HG00438#1 -> NA18943#2
(48%) and NA19036#2 -> NA18960#1 (48%), which rib5 also redrew (Fable's review,
`fable-23`, 2026-12-17). A 50% threshold would miss the last two. 40% sits in a
gap of this data (33.4% true, 48% faulty), not a proven boundary: the run prints
every blue ribbon at 25% or more and whether the table below holds it, and after
any data change one at 25% or more that it does not hold needs a person to look
at it. rib5 has 11 there, all in the table; rib4 has 20, 9 not.

The 24 blue ribbons on rib5 with forward hits under them were reviewed by hand
and are all true, kind A: the lower stretch is an extra unit (no pink on the
pair touches it), and the upper stretch is already paired by pink elsewhere on
the lower row (99-100% of it; 78% in 20 and 82% in 23). Blue is one unbroken
opposite alignment at 99.84-99.94%. Their middles are not one size: ribbon 5 has
40 kb and 19 kb with no forward match, and ribbon 6 has 16 kb and 19 kb. A unit
is AMY1−, AMYP1±, AMY1+, U1-U3 count the lower row's units from the left, and "X
pairs with Uk" names the upper stretch's pink partner.

| #   | Ribbon (upper - lower)                                                   | Verdict                                                                                                                                                                                                                                                                                      |
| --- | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | GRCh38 103654606-103748744 - NA18960#1 104645536-104739667               | A. The blue covers a 94 kb insertion; pink resumes on both sides of it.                                                                                                                                                                                                                      |
| 2   | GRCh38 103684092-103750244 - HG01969#1 103927539-103993679               | A. The P+ unit pairs with U3 (99.93%); blue is on extra U2, P−.                                                                                                                                                                                                                              |
| 3   | GRCh38 103684092-103760871 - HG00329#1 11975577-12052355                 | A. P+ pairs with U1 and U3; blue is on U2, P−.                                                                                                                                                                                                                                               |
| 4   | GRCh38 103690321-103760871 - NA19036#2 102136309-102206850               | A. P+ pairs with U1 (99.87%); blue is on U2, P−.                                                                                                                                                                                                                                             |
| 5   | HG00097#1 104100651-104173273 - NA19036#2 102063896-102136522            | A. P− pairs with U2; blue is on U1, P+. Only 18% matches forward.                                                                                                                                                                                                                            |
| 6   | HG00097#1 104108182-104190410 - HG00329#1 11883132-11965356              | A. P− pairs with U2 (99.93%); blue is on U1, P+.                                                                                                                                                                                                                                             |
| 7   | HG00097#1 104123854-104194986 - HG01969#1 104011039-104082168            | A. P− pairs with U1 and U2; blue is on U3, P+.                                                                                                                                                                                                                                               |
| 8   | HG00097#1 104126025-104194986 - HG00329#1 12072616-12141590              | A. P− pairs with U2; blue is on U3, P+.                                                                                                                                                                                                                                                      |
| 9   | HG00438#1 103706512-103776849 - HG00329#1 12072616-12142958              | A. P− pairs with U2 (99.92%); blue is on U3, P+.                                                                                                                                                                                                                                             |
| 10  | HG00438#1 103708566-103776849 - HG01969#1 104011039-104079314            | A. P− pairs with U2 (99.88%); blue is on U3, P+.                                                                                                                                                                                                                                             |
| 11  | HG00544#2 103965462-104059598 - NA18960#1 104644037-104738168            | A. Same 94 kb insertion as 1.                                                                                                                                                                                                                                                                |
| 12  | HG00544#2 103993450-104070080 - HG01969#1 103917056-103993679            | A. P+ pairs with U3 (99.95%); blue is on U2, P−.                                                                                                                                                                                                                                             |
| 13  | HG00544#2 103993450-104070226 - HG00329#1 11975577-12052355              | A. P+ pairs with U1 and U3; blue is on U2, P−.                                                                                                                                                                                                                                               |
| 14  | HG00544#2 103999523-104070080 - HG01969#1 103822928-103893478            | A, the closest call. U1 sits at the same offset and its arms match forward, but its middle is reversed. U3 matches forward over 100% at 99.94%.                                                                                                                                              |
| 15  | HG00544#2 103999678-104070226 - NA19036#2 102136309-102206850            | A. P+ pairs with U1 (99.87%); blue is on U2, P−.                                                                                                                                                                                                                                             |
| 16  | HG01786#2 104134405-104200977 - NA18960#1 104689192-104755779            | A. The AMY1+/AMY1− junction pairs with the first such junction (99.87%); blue is on the extra second one.                                                                                                                                                                                    |
| 17  | HG01786#2 104179988-104251822 - HG00329#1 11883477-11955323              | A. P− pairs with U2 (99.90%); blue is on U1, P+.                                                                                                                                                                                                                                             |
| 18  | HG01786#2 104185623-104256744 - HG01969#1 104011039-104082169            | A. P− pairs with U1 and U2; blue is on U3, P+.                                                                                                                                                                                                                                               |
| 19  | HG01786#2 104187796-104256744 - HG00329#1 12072616-12141589              | A. P− pairs with U2; blue is on U3, P+.                                                                                                                                                                                                                                                      |
| 20  | HG02922#2 104097372-104183907 - HG00329#1 12061433-12147971              | A. Upper U1 and U2 pair with lower U1 and U2; blue is on extra U3. Pink covers 78% of the upper stretch; U1's reversed middle is the rest.                                                                                                                                                   |
| 21  | NA18943#2 103866474-103953471 - HG00329#1 11965359-12052355              | A. Both P+ units pair with U1 and U3; blue is on U2, P−.                                                                                                                                                                                                                                     |
| 22  | NA18960#1 104632265-104710182 - HG00329#1 11877413-11955323              | A. P−, P+ pair with U2, U3 (99.88%); blue is on U1, P+.                                                                                                                                                                                                                                      |
| 23  | NA18960#1 104710028-104803166 - HG01969#1 103916910-104010050            | A. P−, P+ pair with U1, U3; blue is on U2, P−. Pink covers 82% of the upper stretch.                                                                                                                                                                                                         |
| 24  | HG02922#2 104097373-104173733 - HG01969#1 104010026-104086390 (adjacent) | A. HG01969#1 has an extra 94 kb unit the upper row lacks; blue reads AMY1−, AMYP1+, AMY1+ below and AMY1−, AMYP1−, AMY1+ above, one opposite alignment of 76,370 bp at 99.90%. The upper stretch's pink partner is HG01969#1 103,833-103,909 kb, the unit before the extra one (fable-rib5). |

Planted flips are gated on a named list
(`pangenome-config/amy1/flips-not-drawn.tsv`) of those not drawn opposite at
their size, each with its reason, not on a count. The bands are not a way to
tell copies apart, and the caption says to count copies from the genes, that
blue does not prove an inversion and that its absence does not rule one out.

Known limits, as launched on 17 December. Ties between near-equal chains are
settled by which row is upper: with the rows swapped, 44 of 91 pairs draw
differently, 5 of them adjacent (HG02145#1 to HG00438#1 and HG00438#1 to
NA19036#2 visibly), and one adjacent pair moves under a 0.1% length jitter. At
400 px wide the row labels crowd (C4's are cut short, AMY1's run over their
rows). A BED that fails to load shows "Failed to load" on its row without naming
the file. The lanes page reads the config with `cache: 'no-cache'`, since the
hosted config.json has no Cache-Control and a browser's own guess at freshness
kept a copy from before AMY1 through a reload; a config so read without the
lanes track says "The site's data has no lanes for this window." in the fold.

A hand-rolled SVG of the same lanes (each walk's steps joined into blocks on the
reference, the haplotype's genes carried through them) was built on the
`multiway-lanes` branch and declined: it reimplemented in ~1,000 lines what the
display already draws, and every change to the display's lanes, genes or ribbons
would have had to be copied into it.

**The window is drawn as Bandage does, folded, before any click**
(`PangenomeGraph.tsx`). The page opens with the graph of the whole window, every
difference under 1 kb merged into the reference (`foldThreads`, bandage-core
14.6.0 over `@jbrowse/graph-fold`): the haplotypes that then take one route are
one thread, as wide as their count, and each kept node carries its length. The
lit thread is the focused row's haplotype's, else the opening row's
(`graphRow`): the commonest row that carries a cited allele, else the commonest
with a change the graph can place. Clicking a row relights the same drawing.

- **Why folded:** the 2026-11-25 audit clicked all 84 rows of HPRC's 18 examples
  on the unfolded per-row cut. Of 68 rows with a change, 10 drew an arch a
  reader could interpret, 17 a bare ring, 5 a tangle and 2 a flat line; 15 timed
  out at 30 s and 19 were refused as wider than 40 kb, among them the
  CFHR3–CFHR1, RHD and UGT2B17 deletions and FLNA / EMD's inversion. Folded,
  CFH's window is 12 nodes where it was 7,416, FCGR's 21 where it was 17,405,
  and those four alleles draw as an arc or a run of chevrons. Colin preferred
  simplifying the published graph in the viewer to drawing an SV-only rGFA.
- **The graph names the genes the question names** (`graphGenes`), outlined on
  the reference they lie on by bandage-core's gene pins, from the list the map
  draws: CFHR3 and CFHR1 sit under the deletion's arc, FLNA and EMD on the
  inverted stretch. Colin picked the named genes over all of them (2026-11-25).
  A gene on an insertion's loop is named from the gene files of five of the
  haplotypes that take it (`pangenomeHaplotypeGenes.ts`, human alone), where all
  five have it, and not on a loop fewer than five take. It is the name alone,
  with no count. At C4, FCGR and GSTM1, where the graph takes one copy for
  another, the page draws no graph to name.
- **Up to four rows are lit, each as wide as its share** (`litRows`,
  `countLaneWidth: 'share'`, bandage-core 14.7.0): the reference's row in blue,
  the row a visit opens on in orange, then the next two commonest. A click
  lights the reference's row and the clicked row alone, which is how a fifth row
  is seen. A node or loop some haplotypes leave out carries its share
  (`nodeShares`), and the reference stretch a deletion skips carries how many
  still walk it: CFH reads a wide blue line, a thin orange arc and "70%" under
  it. The 70% is every haplotype that keeps that stretch, the insertion's and
  other forms' carriers among them, where the map's 68% is the reference's row
  alone (314 of 462); the denominators differ by too little to matter. From the
  bandage-core release after 14.8.0 the arc itself reads 30%, the map's deletion
  row (`nodeShares` on a skip, placed after every length on a ration of its own,
  so no stretch's share is crowded out).
  - **Why:** with only the opening row lit at the log of its count, CFH's arc on
    137 haplotypes drew 12.8 px. Colin said it "puts a crazy amount of emphasis
    on that arc" and left it "unclear what proportion simply follow reference"
    (2026-11-25); the 314 on the reference would have drawn 14.5 px, no
    different. With two lit he found the rest "super dim grey", so every row up
    to the library's four colours is lit; he left the count to the page.
  - What stays unlit is drawn at twice bandage-core's opacity (`liftFade` 0.6,
    bandage-core 14.8.0), so C4's and PGA's rows past the fourth are a visible
    grey at this node width.
  - **A lit row's inversion** is drawn by lifting its line off the others over
    the stretch it reads backwards, at that stretch's own length, with small
    arrows for the way each lit line runs (bandage-core's
    `threads.reversed: step`). This is under stress, the page's default layout.
    FMMM bends an inverted stretch into a loop or squashes it, and marks
    nothing; the table names the inversion either way. A contig that lies the
    other way round is turned first (`turnedContigs`), so it isn't drawn as one
    long inversion.
  - **The map marks each lit row with its thread's colour**, a 10 px square
    before the row's name, from what the worker lifted, not from the row's
    place. A click's relit drawing moves the squares when it arrives. The square
    stands beside a name: in a mock-up without names, under the Genes lane, it
    was read as a gene's colour (2026-12-28).
- **Why the cited allele's row opens:** CFH / CFHR, the first page a visit sees,
  opened on a 164 bp → 2.29 kb change 1% carry under a card about the deletion
  30% carry, and CYP2D6 on an unnamed insertion with *5 one row down.
- **A window too large or too tangled draws nothing** and, after a click, says
  so; until 2026-11-28 it gave way to the lit row's own change.
- **A window the cut refuses folds from runs.** Where the walk cut's limits
  refuse a window (`readWindow`), the worker reads the window's runs with
  gfa-tabix's `getRunsForRange` and folds them with bandage-core's
  `foldThreadRuns`. HLA class II's window (read on to
  chr6:32,485,358-32,600,000) folds to 66 nodes, KIR's to 43 and GYPA / GYPB's
  to 13, the nodes, links, threads, node lengths and thread counts their cuts
  fold to with every limit off, and each draws in 1-3 s in headless Chrome. A
  window folded from runs lists no abridged haplotypes, since its runs are read
  whole. The 12 listed examples draw byte for byte as before (measured
  2026-12-06).
- **`tangle` refuses a graph of over 100 nodes or 70 threads.** The threads were
  added 2027-01-01: bandage-core 45 joins loops of like lengths, which took AMY1
  to 45-69 nodes, under the limit, and the page drew its 103 threads as a knot
  with exon boxes across it. Nodes no longer tell the two apart, as HLA class II
  has 82 and reads. Windows that read have up to 38 threads (LPA), and NBPF
  has 275. The node limit was 60 from 2026-11-25, set between FCGR's 21, the
  largest that read then, and AMY1's 158, with nothing measured between.
  Measured 2026-12-06: the 12 listed examples fold to 3-18 nodes, KIR to 43 and
  HLA class II to 66, which read; AMY1 to 130 in 158 threads, 122-143 at any
  threshold from 1 to 50 kb, which draws a tangle in half a second. Past the
  limit the figure says how many nodes the window folds to and points to the
  map. A window inside AMY1 reads on to the whole change, so zooming in draws
  the same 130 nodes and the page does not suggest it.
- **The page kept readings graph-walks 9 gave up** (9.2.0 since 2026-11-25, for
  its `placeholderLimit`), in `pangenomeWalkForms.ts` and `pangenomePanels.ts`:
  - A walk shift (`pairWalkShifts`), the map's "realigned" rows, went in
    bf9b9968: a row reads as what its walks skip and add.
  - **Sidecar changes placed and sized alike share a row** (`alikeKeys`): one
    kind, sizes within 10%, no further apart than 10% of their size, each
    joining the commonest and never another joiner. PGA's 18.7 kb insertion sits
    at two points a few hundred bp apart before PGA5 and drew three rows of one
    name; merged it is 37% and "other forms" falls from 5% to 2%.
- **`PLACEHOLDER_LIMIT` (500,000) bounds what `nodeLimit` does not count.**
  HLA's per-row cuts draw with 363,766 placeholders, which the fold merges; its
  whole 90 kb window holds 1,189,936.
- **14.7.0 folds a not-loaded stretch as the loaded allele of its site**, so
  HLA's per-row drawings keep their widths (swept 2026-11-25: the same 10 of 84
  rows refuse as on 14.6.0, none new). Re-sweep HLA on any later bump.

- **The graph is folded from the haplotypes' paths** (`eventsUrl`, the
  `.paths.events.gz` beside the walk file, which the JBrowse tracks name too).
  The file holds each path without its changes under 1 kb, which the graph
  leaves out at any width, so no walk is rebuilt step by step.
  `pangenomeWalkCut.ts` reads them with gfa-tabix's `getLineRunsForRange`
  (`pathsOfWindow`) and the worker folds them with `foldThreadRuns`, given
  `ownRuns`: without those no gene on a loop is named.
  - **It is the same graph.** On 2026-12-29, over 27 windows of human, fly, dog
    and Arabidopsis, and by a reviewer over 140 of human, fly and rice, every
    thread held the same haplotypes and every change had the same place and
    size. The first and last nodes end 1 kb past the window, where the cut's go
    on to the end of a node, up to 452 bp further
  - **CPU time in Node on a busy laptop**, all but the rows: HLA-DRB1's 114 kb
    15.5 s from the walk file and 5.2 from the paths, GSTT1 8.1 and 0.4, CFHR
    6.8 and 1.2, HBA 3.8 and 0.4, a 5 kb window 0.9 and 0.2
  - **Where the paths can't be read or folded,** the worker logs a warning and
    reads the walk file as below. The page doesn't say so, so
    `check-pangenome-changes` fails where no window is drawn from the paths, and
    `check-pangenome-assets` where a dataset's file can't be
  - No walk is abridged in the paths, so a window drawn from them lists none
  - **A piece of the reference is as thick as the threads over it.** The cut
    counted the haplotypes that step on it, and the paths can't say which skip a
    piece in a change under 1 kb, so such a piece is drawn a little thicker than
    before: fly chr2R:4,249,229 has 476 bp that 7 of 27 have
  - **The first window on a sequence fetches its paths whole,** 1 MB on average
    and 1.5 MB on human chr1. A small window saves under a second of computing,
    so on a slow connection it can come later than from the walk file
- **The cut reads the walk file** (`walksUrl`, `gfa-to-tabix --walks`), the file
  the lanes fold's track reads. `pangenomeWalkCut.ts` cuts it with gfa-tabix's
  `WalkFile.getGraphForRange` with `contained: true` (walk format 8), and
  bandage-core's `loadGraph` builds the graph from its tables. Only HPRC, dog,
  rice, Arabidopsis and fly publish a walk file, so only they draw a graph.
- **An abridged walk loads on demand** (gfa-to-tabix ADR 0004). In a satellite
  chunk the walk file keeps only a summary row for the costliest paths, which
  the cut draws as two steps where the walk leaves and rejoins GRCh38. The
  worker reads the focused haplotype's walk in full, and lists the rest under
  the figure as blocks such as `HG00133#1: 12 k steps, 170 kb off reference`
  that read theirs on a click. LPA's KIV-2 window abridges 291 of 465 walks;
  expanding one adds ~700 nodes and its cut and layout take 5–9 s in Node
  (measured 2026-10-21 on ada).
- **The tables never become GFA text.** Writing them as GFA and parsing it back
  drew the same SVG, byte for byte, and cost a third of a second at HLA's 7 k
  nodes (19 MB of text) and 2 s at LPA (measured 2026-10-20 on ada).
- **A node limit bounds the cut.** `NODE_LIMIT` (30,000) stops a cut the page
  could not lay out, and gfa-tabix's byte budget stops the read. `WALK_BUDGETS`'
  4 M step budget refused LPA's KIV-2 window (4.6 M steps). Past either limit
  the figure reads "This stretch of the graph is too large to draw."
- **Unfolded, the whole window is a barcode:** measured 2026-10-14, a window
  holds 1,300–11,000 nodes, and drawn at 900×140 it is a comb of SNP bubbles.
- **The figure has 400 px of height room** for an arc or a loop; bandage-core
  shrinks the frame to a flat cut's drawing but never below 160 px.
- **The cut keeps each walk within the window.** A contained cut splits a walk
  where it steps onto the reference outside the window ± 1 kb and draws the rest
  as a gap. AMY1's 4 kb window holds 182 nodes (9,928 uncontained; the gbz-base
  cut the page used before 2026-10-19 held 1,845, because it keeps 1 kb of each
  other copy a haplotype jumps into). KIR's windows hold 4,772–14,448. An
  insertion that leaves the window and comes back stays whole, so GSTT1's 54 kb
  insertion and LPA's 78 kb one draw as loops (2,314 and 22,357 nodes).
- **Timing:** measured 2026-10-19 from node on ada over every example's
  focused-row windows (42), a cold cut takes 0.1–1.4 s, 2.2 s at LPA, and the
  layout takes under 1.4 s except at KIR (3.2 s) and LPA (6.1 s).
- **Where HLA's first click goes**, measured 2026-10-20 from a browser on ada
  against production (2.3–3.6 s to drawn): the walk file's index, header and
  rows load one after another (0.6, 0.2 and 0.8 s), the cut takes about 1 s and
  the layout under 0.7 s. The cut reads two whole 64 kb chunks of 438 haplotypes
  for an 18 kb window, inside gfa-tabix. Its per-chunk node-limit check
  (`surelyKept`) costs 7–20% of the cut, and the page keeps it, because it stops
  an oversized cut early.
- **The layout runs in a worker** (`pangenomeGraphLayout.worker.ts`), from the
  cut to the SVG's data url. Handing bandage-core a worker-backed `LayoutEngine`
  would leave most of LPA's work on the main thread: loading its graph takes 0.7
  s, the steps around the engine 0.2 s, and the graph and layout it would post
  back clone to hundreds of MB.
- **The worker keeps its cuts per window**, so another row's highlight redraws
  in about 0.13 s. `pangenomeGraphLayout.ts` terminates it when the 60 s
  deadline passes or a row of another window is clicked while it is busy.
- **Main-thread blocking**, measured 2026-10-19 in a dev-server page on ada
  during a `run.sh`, from click to drawn. Before, the page cut without
  `contained` and laid out on the main thread; after, the worker lays out the
  contained cut.

  | Example | Drawn before | Longest task before | Drawn after | Longest task after |
  | ------- | ------------ | ------------------- | ----------- | ------------------ |
  | C4      | 0.4 s        | 284 ms              | 0.5 s       | none               |
  | GSTM1   | 1.0 s        | 844 ms              | 1.1 s       | none               |
  | AMY1    | 4.3 s        | 3,629 ms            | 0.3 s       | none               |
  | KIR     | 3.2 s        | 1,448 ms            | 2.7 s       | none               |
  | LPA     | 5.8 s        | 5,465 ms            | 6.1 s       | 84 ms              |
  | GSTT1   | 1.2 s        | 547 ms              | 0.9 s       | none               |

- **Stress by default, FMMM a click away** (Colin, 2026-12-11: "people like fmmm
  even if its not linearized"). A row of chips over the graph switches between
  them and `?layout=` keeps the pick. Stress keeps the reference straight; FMMM
  is 434 KB of wasm the worker already carries and settles the fold freely. Both
  place the folded cut once per window.
- **No tube map on the page** (an Opus review, 2026-12-11). bandage-core's tube
  map drew the CFHR3–CFHR1 deletion as a grey bar stacked under the reference,
  with no gene outlines, one colour for every lit row, and a log-scaled stroke
  for the haplotype count, which Colin ruled out on 2026-11-25. Offer it again
  with each lit row's tube in its row's colour, gene outlines and labels, the
  deletion route drawn apart, a linear capped width or a share number, and a
  render Colin approves first.
- **The licence:** bandage-core is GPL-3.0-or-later. `PangenomeGraph.tsx` and
  its layout worker are the only modules that load it: the worker imports it,
  and `PangenomeGraph.tsx` starts the worker on the first click. Each carries an
  SPDX header, and the root `LICENSE` says the deployed site is distributed
  under GPL terms while each file keeps its own licence. The page named the
  library and the source in a footnote until Colin found it unneeded
  (2026-11-11).
- **The walk file sends `Access-Control-Allow-Origin: *`** (checked 2026-10-19).

**The matrix is ordered to match the map.** On HPRC, `regionAnswer` hands the
launches every placed haplotype grouped by row, in the order of the map's rows
(`inRowOrder` in `pangenomeAnswer.ts`), and the matrix takes it as `rows.sort`,
so each row of the map is one block of the matrix, in the same place. A phased
row is `<sample> HP<n>` from 1, and sidecar `#1` is `HP1`: at CFHR the sidecar's
138-member deletion form and the VCF's 138 carriers of the 84,685 bp deletion
are the same set in `wave` and `pgbi`, and the other mapping matches nothing
(checked 2026-10-09).

**A haplotype the sidecar calls nowhere in the window draws no row**
(`rows.kept`, set only when there is such a haplotype). On chrX that is each
male's first haplotype. `wave.vcf.gz` writes it as a no call (`.|1`), while
`pgbi.vcf.gz` wrote a male's one X as both alleles (116 samples, no heterozygous
call among 133,632 at FLNA), so his X drew twice there. Those haplotypes have no
lane either, and the page's sentence counts them.

**The matrix reads the release's normalized callset, `wave.vcf.gz`, one allele
per record.** `website/pangenome-config/buildHprcSvCallset.sh` splits it
(`bcftools norm -m -any`), keeps the alleles that change the length by 50 bp or
more or that vcfwave flags as an inversion, drops CHM13, writes vcfwave's `INV`
flag as `SVTYPE=INV`, and publishes the result beside the sidecar. The script
changes nothing else in a record. vcfwave realigns each bubble allele to the
reference, so a deletion spans the bases it removes and an insertion sits at one
base. The display draws an insertion at that base, colors cells by its `svType`
preset, and draws a variant lane of marks above the rows, with labels off
because a record's ID is its graph path. `pgbi.vcf.gz`, PanGenie's input, holds
whole bubble alleles instead, so a 6 kb REF against a 40 kb ALT draws an
insertion as a block over reference the haplotype keeps. Measured on wave
(2026-10-09):

- **HP's 1.7 kb deletion is there**, in 190 haplotypes, with no top-level
  filter.
- **vcfwave leaves an allele past its realignment length whole.** CFHR's 85 kb
  region has, besides the deletion, a same-length 84,685 bp REF to ALT record in
  129 haplotypes, which draws as a full-width bar.
- **One event can be several ALT alleles**, split by flanking sequence: GSTM1's
  18 kb deletion is alleles of AC 150 and 241 in one record. Under the default
  colors, by allele index, they interleave inside one block; `svType` paints
  both red.
- **`svType` classes a record, not a haplotype's allele**, and the release
  merges every allele starting at a position into one record. C4's 33 kb module
  record held the deletion and the insertion, so all 130 haplotypes with either
  drew "Other / mixed". After the split, each record is one allele, and each
  haplotype's class is that of the allele it has. The FLNA inversion has a class
  only through `SVTYPE=INV`, because the preset reads SVTYPE and ignores
  vcfwave's flag.
- **"(no value)" is the display's name for a record without a class**, not a VCF
  value. Format v1 kept any allele whose REF or ALT reached 50 bp, and 190,441
  of its 1,650,445 records changed the length by less than 50 bp (48,095 not at
  all). Format v2 keeps a length change of 50 bp or more, or an inversion, so
  every record is a deletion, an insertion or an inversion.
- **A window's records are 1.9 to 16 MB** (MHC class II the largest), under the
  20 MB `fetchSizeLimit`. `wave` has a CHM13 column, which sorts below the
  panel.

**HPRC, rice and dog launches band the matrix by sample group (2026-12-21).**
`graphVcf.rowGroups` names a column of the sample table and a hue per group; the
launch writes it as the display's `facet` and a `rows.annotations` colour
column. The window's row order holds inside each band, so a band shows how much
of its group carries a change: at CFHR the 85 kb deletion fills over half of AFR
and a line of EAS, as the frequency table above has it. Colour without bands was
tried: 462 rows in 150 px read as speckle, and `rows.color` beside dog's row
names is a 3 px sliver.

- **No row of the page states a count or a group.** The bands are the launch's.
  The page's counts are in the headings of the lanes.
- **HPRC reads `demos/hprc/hprc_samples.tsv`** (jbrowse-components
  `scripts/build_hprc_samples.sh`). HG002, HG005, HG06807 and NA21309 have no
  superpopulation there and draw uncoloured under the last band. HG00272 is in
  the graph and in neither the callset nor the table. UGT2B17's and RHD's
  deletions are not in the callset, so no band shows them.
- **Rice's and dog's tables are ours**, `pangenome-config/<name>/samples.tsv`. A
  table lists every sample of the callset, since JBrowse draws no row for one it
  lacks; `pangenomeLinks.test.ts` holds it to the haplotypes' chrom.sizes. Rice
  groups come from the genome-wide assignments of the assemblies' own papers and
  records, dog's `canid`, `breed` and `population` from each animal's BioSample.
- **Dog's breed traits (size, legs, coat, ears) were left out**: they come from
  a breed's standard, not the sequenced animal. Two wolves and two dingoes say
  who carries a change, not how common it is.
- **Fly, arabidopsis, mouse and tomato have no groups here**: fly's origins are
  1 to 5 strains a continent with 13 blank, arabidopsis's admixture groups are
  mostly 2 or 3 accessions, and mouse and tomato publish no callset.

Cattle keeps its breed rows. Its callset is `vg deconstruct` run here over the
published minigraph graphs, with whole bubble alleles like `pgbi`, and nobody
has normalized it.

Naming 462 rows puts a launch at ~12 KB, and CloudFront answers 414 past about 8
KB, so `specUrl` moves a long url's params into the hash, which jbrowse-web
`main` reads the same way.

On 2026-10-09 these examples read cleanly on the split callset: GSTM1 (its 18 kb
deletion on 68% of haplotypes, one red block), HP (the 1.7 kb deletion), C4A /
C4B (the 6.4 kb deletion at C4B and the 33 kb module deletion as red blocks, the
module's insertion alleles their own rows), CFH / CFHR (the 138 who delete in
red) and FLNA (the inversion, one block). MHC is too dense to read in the
matrix, and KIR draws an almost empty matrix.

- **A curated locus is one window of at most `MAX_DETAIL_WINDOW_BP`**, and a
  test holds every HPRC window to the limit. Two non-human examples are wider on
  purpose, cattle `defb` and Arabidopsis `knob`, and `pangenomeExamples.test.ts`
  lists them by id.
- **`regionAnswer` (`pangenomeAnswer.ts`) computes the whole answer**: the
  window, its title, the forms and the launches. The box renders it and
  `check-pangenome-launches` calls it, so the check boots what the page offers.
- **A haplotype with no call at any site in the window is in no form and gets no
  lane**, on any chromosome, and the answer's sentence counts them ("116
  haplotypes are not aligned at any of them and have no lane").
  `structuralForms` returns them as `unplaced`. On chrX they are the 116 male
  haplotypes without one; at defb they are 390 and at nphp1 5.
- **A lane is labelled with its form** (`describeForm`): its two largest changes
  and a count of the rest, "skips 85 kb, adds 300 bp +3 more", because a list of
  sizes is unreadable.
- **No launch excuses an empty lane**: `check-pangenome-launches` fails a lane
  that draws nothing. SMN, whose 190 to 250 kb deletions span its 60 kb window,
  is `unlisted` and gets no launch.
- **An example is its locus's window as a locstring**, and the box recognises
  the text to title the answer and to drop the graph launch for a
  `graphCollapsed` locus.
- **Every dataset has the box.** Without a sidecar the box resolves the window
  against `graphBrowser.chromosomes` and offers the launches alone. Gene symbols
  go through mygene.info, whose coordinates matched the first four references on
  2026-10-08 (cattle checked on BTNL2, RHOBTB2 and DEFB4A against bosTau9) and
  dm6 on 2026-11-13 (Cyp6g1, w, px and CHKov1 against dm6's
  `ncbiRefSeq.gff.gz`).
- **A name is a sequence only as the file writes it** (`typedRefName`): `6`,
  `X`, `chr4` for `Chr4`. In any other case a gene is looked up first, since
  fly's `y` and `m` are genes and opened chrY and chrM. A symbol is matched in
  its own case before any other (`indexedGeneRegion`): fly's `Dl` opened dl and
  `H` opened h. An example's name of one or two letters opens it only in its own
  case, and names its gene on the map whole, not by prefix: HP, mouse's a and
  fly's w, g, f and px drew grey in their own examples. The box suggests only
  genes on a sequence the graph holds, since mouse's graph has no chrY for Sry.
- **The url holds the question as `?region=`, a clicked row as `?row=` and a
  layout other than stress as `?layout=`.** A bare visit writes its opening
  example into the url, so every view the page shows can be copied as a link;
  asking a new question clears `?row=`. While the first drawing of a graph
  loads, the page says so in the space the graph will fill (2026-12-10: a bare
  visit showed neither the place nor that the graph was coming). Open in JBrowse
  and the other launches sit beside the answer's heading, so the map and the
  graph read as one block (Colin's pick, 2026-12-10). A window past
  `MAX_DETAIL_WINDOW_BP` (150 kb) gets the graph, plus the bubble lanes where
  the dataset has no callset, since a callset has no coarse tier.
- **The repo commits no panel.** `check-pangenome-launches` asks the live
  sidecar for each example's window the way the box does and boots what
  `regionLaunches` returns, so the check opens the urls the page offers. The
  unit tests use a fixed haplotype list.

### One rule decides how wide a window is drawn

`lanes()` in `website/src/pangenome/pangenomeLinks.ts` picks the segment-level
lanes under `MAX_DETAIL_WINDOW_BP` (150 kb) and the coarse bubble tier above it.
A graph launch (`graphRegionUrl`) is one linear view: a compact gene row, the
segments track opened as its `LinearGraphDisplay` at 420 px, the callset's
haplotype matrix where the window can draw it (`drawsCallset`), then those
lanes. The graph comes first because lanes above it put the graph 732 px down a
900 px window, and 1,415 px down under Arabidopsis's SyRI rows.

- **The narrow lane is the bubbles.** The allele inventory, an AlignmentsTrack
  of one row per allele, showed nothing about which haplotypes have an allele
  and confused readers; the matrix shows exactly that. Mouse, Arabidopsis, fly
  and rice publish no callset, so their narrow lane is the bubbles alone.
- **The graph picks its tier by zoom**, past the adapter's
  `coarse.aboveBpPerPx`. The segments lane and the graph are one track, and a
  view shows a track once, so a graph launch has no segments lane and no tier
  lane. The graph's handover depends on the view's width: at 1000 px HPRC's
  graph stays fine to ~1 Mb, while a lane switched at 150 kb would already be
  coarse.
- **Every rGFA track in the six configs is a `GraphTrack`**, which opens as the
  graph, its first display, so a lane over one names `LinearBasicDisplay`. The
  plugin defines a GraphTrack's displays, not the config, so
  `pangenomeLinks.test.ts` checks every launch against the displays the plugin
  registers on it.
- **A chromosome is the widest region and takes the coarse branch**, so the
  whole-chromosome launch and the region launch are one builder.
- **A region has no upper bound.** A coarse cut has no bp cap, so the launch
  does not cap a window at the view's `maxRegionBp`.
- **The callset gets no coarse tier**, so `regionLaunches` offers no variants
  launch past `MAX_DETAIL_WINDOW_BP`, and the graph launch includes no matrix
  there. A VCF has no coarse tier, so wiring cannot change this.

### Every dataset's examples are curated

Fly and dog offer six named loci each, mouse four, Arabidopsis and rice three
each, cattle two and tomato one, in `pangenomeFlyLoci.ts`,
`pangenomeRiceLoci.ts`, `pangenomeMouseLoci.ts`, `pangenomeBovineLoci.ts`,
`pangenomeDogLoci.ts`, `pangenomeTomatoLoci.ts` and
`pangenomeArabidopsisLoci.ts`, beside HPRC's 13 in `pangenomeLoci.ts`. A
catalogue derived by ranking each graph's coarse tier by segments per bubble
(9f4a5aa removed it) found real places and labelled them "Gm10439 +10",
"LOC790886" and "AT4G05215 +19". It never found a single-event locus (Nnt, Mx1,
POLLED, RPM1), each one allele in a quiet window with a segment count of 3 to 9.

Each curated window was measured on 2026-10-08 with ranged `tabix` reads of the
dataset's published `.bubbles.bed.gz`, `.alleles.bed.gz` and
`.tier10000.segs.bed.gz`, plus `.vcf.gz` for cattle and `syri_regions.bed.gz`
for Arabidopsis. Gene coordinates came from the UCSC REST API's `ncbiRefSeq`
track (mm39, bosTau9) and mygene.info species 3702 (TAIR10). No bubble crosses a
window's edge, the rule AMY1's comment states for HPRC. Each locus has its
measured sizes as comments, and each file lists the loci measured and declined
at the top.

Three traps when re-measuring a window against the published files:

- **The bubble and tier files name sequences in PanSN** (`mm39#0#chr4`,
  `bosTau9#0#chr6`, `TAIR10#1#Chr4`), and the allele files and the VCF use the
  bare name. A bare-name query against the bubble index returns nothing, which
  looks like a flat graph.
- **`tabix` on a url writes the `.tbi` into the working directory.** Run it from
  a scratch directory.
- **The mouse, Arabidopsis, fly and rice graphs record no per-haplotype
  membership.** The allele file's `firstSeenIn` is the first assembly, in build
  order, to add the node, so it can rule a strain out and never rules one in.
  Cattle's VCF records which breed has what, and so do the Arabidopsis, fly and
  rice sidecars, from each assembly mapped back onto the graph.
- **The fly sidecar hides an allele nested in a larger bubble.** At Cyp6g1 the
  Accord insertion sits inside a bubble that three founders extend by 17 to 44
  kb, and the other 26 assemblies read as the reference. Over parts of chrX it
  has no call for BDSC_1570 or BDSC_6027. The fly windows were measured on
  2026-11-14, before the upload, from the build directories on ada; the rice
  windows on 2026-11-15 the same way.

**Known alleles: what each does, and the paper that says so.** Each dataset
lists its named alleles beside its loci (`HUMAN_KNOWN_ALLELES`,
`MOUSE_KNOWN_ALLELES`, …, typed in `pangenomeKnownAlleles.ts`). The list feeds
three places:

- **The page** has a card for each allele in a window that it reads, with what
  it does, what the reference has, and its papers, where the page has rows or
  its locus lanes of its own.
- **The map** calls a change by the allele's drawn name ("Celtic polled" for
  "adds 209 bp", "Hp1" for "skips 1.7 kb" at HP). `drawnChangeOf` matches a mark
  in the same direction, within 10% of the size, and placed at the allele: a
  walk mark within 1 kb of it, a sidecar mark inside its span, since a sidecar
  mark is a record and one outside the span is another. At qSW5 a +240 bp
  insertion 266 bp before the site named the 950 bp allele, so one haplotype
  with Kasalath's allele at the site carried both and the card counted 12 of the
  11 (2026-12-11). An allele named against the ancestral sequence draws in the
  reference's direction: AGIS-1.0 carries the 1,212 bp deletion, so the 950 bp
  deletion is "260 bp longer".
- **Every launch over an allele** opens a "Known alleles" track under the genes,
  a session track over `pangenome-config/<graph>/known-alleles.gff3`. Run
  `node src/pangenome/build/generatePangenomeKnownAlleles.ts` after editing a
  list (a test fails on a stale file), then `upload.sh`.

The rules for adding one, after the first set (2026-10-23):

- **Cite a paper whose abstract or text states the claim**, checked on PubMed,
  and say no more than it does. A first reading of KIT's spotting allele had the
  insertion as the derived one; Jivanji et al.'s text puts the deletion on
  Herefords.
- **Read the span and the carriers off the walks, or the sidecar for a graph
  without them**, and say which allele the reference carries. At HP, nonagouti,
  ASIP and KIT the reference carries the derived allele, so the map draws the
  ancestral one as a change, and `drawn` names that change: at HP the 1.7 kb
  deletion is Hp1.
- **Leave `drawn` empty where the map draws the allele in pieces.** GSTM1's 18
  kb deletion sits beside an 18 kb insertion of a copy on about 80 haplotypes.
- **List none under 50 bp.** Fourteen were named on the bars (above). Their rows
  are still in the hosted human `known-alleles.gff3`, which JBrowse shows where
  a launch over a larger allele is moved to one of them. The generator and then
  `upload.sh` take them off.

**Catalogs open under the known alleles** (`pangenomeCatalogs.ts`), in launches
under 150 kb:

- **HPRC: the GWAS Catalog**, the copy the hg38 config mirrors beside itself
  (`gwasCatalog.bed.gz`, CSI), with UCSC's column names so a feature's details
  name its trait, paper and p-value.
- **Cattle: OMIA's variants**, which `generatePangenomeOmia.ts` writes from
  OMIA's current table into
  `pangenome-config/bovine-arsucd12/ omia-variants.gff3`. It places ARS-UCD1.2
  and 1.3 rows, whose chromosome sequences match (RefSeq version .1); 2.0 and
  UMD3.1 rows would need a liftover. 219 of 309 placed on 2026-10-23, and the
  script refuses under 150. OMIA states no license and asks to be cited, so the
  script writes only positions, genes, phenotypes, OMIA ids and PubMed ids,
  under a header line citing OMIA.
- **Mouse, Arabidopsis, fly and rice have none.** MGI places spontaneous alleles
  only to their gene, and AraGWAS's 859k SNP associations say nothing about
  structure. Fly's (FlyBase alleles) was not looked for.

Declined for want of a source or a single drawn change: C4 and AMY1 (copy number
over several forms), LPA, Ly49H (the −33 kb site ends inside Klra8 and no paper
places it), FLC (no line here has the Ler allele: Ler's 1.2 kb element is at
3,175,903 and KBS-Mac-74's, of its family, 2.9 kb away and turned), MAM (whether
an accession has MAM1 or MAM2 is spread over a 10-allele insertion inside MAM1
and a 7-allele deletion beside it), and the Arabidopsis knob (its walks align
little of it inverted).

The windows below were measured the same way and are not offered; any of them
can swap in. The columns are the bubble index's rows in the window, allele rows
of 1 kb or more, the largest allele row, and the segments in the largest
coarse-tier bubble (blank where none reaches the tier's 10 kb floor):

| dataset     | id      | window                       | bubbles | ≥1 kb | largest     | top bubble |
| ----------- | ------- | ---------------------------- | ------- | ----- | ----------- | ---------- |
| mouse       | `mup20` | chr4:61,860,000-61,990,000   | 4       | 12    | 81,139 del  | 30 seg     |
| mouse       | `raet1` | chr10:21,955,000-22,093,000  | 28      | 13    | 73,095 ins  | 25 seg     |
| mouse       | `h2-ea` | chr17:34,500,500-34,620,000  | 30      | 4     | 7,833 del   |            |
| mouse       | `amy2`  | chr3:113,098,000-113,335,000 | 2       | 18    | 127,314 del | 121 seg    |
| cattle      | `lyz`   | chr5:44,205,000-44,345,000   | 11      | 9     | 69,315 del  | 32 seg     |
| cattle      | `ulbp`  | chr9:84,665,000-84,795,000   | 6       | 4     | 109,893 del | 25 seg     |
| Arabidopsis | `maf`   | Chr5:25,970,000-26,010,000   | 7       | 10    | 15,980 ins  | 41 seg     |
| Arabidopsis | `aop`   | Chr4:1,335,000-1,365,000     | 7       | 9     | 22,087 ins  | 46 seg     |
| Arabidopsis | `acd6`  | Chr4:8,280,000-8,313,000     | 13      | 10    | 5,902 ins   | 47 seg     |
| Arabidopsis | `rps4`  | Chr5:18,295,000-18,340,000   | 8       | 9     | 13,774 del  | 73 seg     |

Mouse `amy2` is one 225 kb bubble (113,101,029-113,326,354), so it would be a
third coarse-tier example. Cattle `polled` is the smallest event offered: one
202 bp record in a 1.9 kb window.

**A locus window has to keep its event above the graph's fold.**
`LinearGraphDisplay` folds every variant narrower than 10 px into the reference,
so a 60 kb window on an 1,800 px view folds at 325 bp. `polled` shipped that way
and drew its 202 bp insertion as one straight 60 kb segment (2026-10-21). Size a
single-event window at most 50 times its event's length.

### What a launch must show, from the 2026-10-08 audit

An audit opened all 202 links the four pages then offered on `main`, at 1400 by
900, and timed each until its screenshot stopped changing. Medians to drawn were
variants 1.7 s, graph 2.5 s, bubbles 2.5 s, a whole chromosome 3.2 s, haplotype
lanes 4.7 s and panbandage 5.3 s; the slowest link that drew took 7.0 s. The
problems were in what the links showed, and each finding below is a rule in
`pangenomeLinks.ts` or a flag on a locus:

- **`callsetBlank` on a locus drops the matrix from its launch**, for the
  example and for a typed window that overlaps it, the way `graphCollapsed`
  drops the graph. The matrix was a flat grey block at AMY1, MNS, PRSS, UGT2B17
  and NPHP1, whose records of 50 bp or more are absent or too small to draw at
  the window's zoom. At SMN the callset had no record at all and the track never
  left "Loading…"; after three minutes the browser crashed. A window nobody
  curated can still land on such a hole.
- **SRGAP2 and DEFB (8p23.1) are not HPRC examples, and SMN1 / SMN2 was not one
  until it had lanes read from the assemblies (2026-12-25).** Every launch of
  SRGAP2 and DEFB showed nothing: a 5-node and a 7-node graph, a blank or hung
  matrix, and no panel or one lane. The callset has no record between
  chr8:7,546,668 and 8,096,808. SMN's one launch drew 4 of 8 lanes, the
  commonest labelled "a rarer change at 1 site", over 24 forms. SRGAP2's window
  has no launch and no change that five haplotypes share in the walks, so the
  page says only "Nothing draws legibly at this window." (`NOTHING_DRAWS`),
  which `check-pangenome-graphs` holds it to.
- **A dropped example stays in `PANGENOME_LOCI` as `unlisted`.** A typed window
  reads `graphCollapsed` and `callsetBlank` off the loci, so deleting a locus
  gives a typed window back the launch that hangs. HPRC offers 11 examples.
- **A window over 10 Mb opens no gene lane** (`MAX_GENE_LANE_BP`). The lane was
  a "Too many features" banner on 58 of 78 whole-chromosome launches, and the
  graph labels its own genes at that zoom.
- **A `graphCollapsed` locus offers no graph launch**, for a window whose graph
  draws as a straight line. The flag applies to a wide window only when the
  locus covers all of it, so a chromosome that holds such a locus still opens as
  a graph. Arabidopsis's knob needs none: the accessions that carry its
  inversion leave TAIR10 there in the Minigraph-Cactus walks, so its graph
  launch draws the coarse tier over SyRI's rows.

Arabidopsis RPP5 (1,207 nodes) and RPP1 (1,130) and cattle DEFB (1,114) draw as
dense knots; the audit left them as they are.

Screenshotting launches in parallel needs one browser per worker, since a
background tab does not paint. A display's `isLoading` shows whether a track is
still fetching.

### Other callsets under the HPRC matrix

The HPRC graph launch opens four tracks under the matrix in a window up to 150
kb (`svTrackIds`): 1000 Genomes' Illumina SV callset (3,202 samples), HGSVC3's
insertions and deletions (65 phased assemblies, PAV), and UCSC's HPRC inversion
and duplication BEDs. They open with `genotypes.show` off, one band of records
each: 3,202 genotype rows in a track's height read as a stripe. The graph config
carries them under the hg38 config's trackIds and adapters, which
`pangenomeLinks.test.ts` holds equal; HGSVC3's two VCFs are ours, in
`ucsc2jbrowse/ucscExtensions/hg38.json`.

Measured 2026-11-30 over the known alleles' windows (size in bp, allele
frequency):

| Allele      | HPRC callset  | 1000 Genomes Illumina | HGSVC3        | 1000 Genomes ONT |
| ----------- | ------------- | --------------------- | ------------- | ---------------- |
| CFHR3–CFHR1 | 84,684 · 0.30 | 91,000 · 0.27         | 84,683 · 0.31 | none             |
| RHD         | none          | 70,082 · 0.18         | 70,323 · 0.21 | none             |
| GSTM1       | 18,445 · 0.84 | 16,665 · 0.42         | 18,445 · 0.59 | 13,627           |
| UGT2B17     | none          | 117,298 · 0.46        | 95,573 · 0.34 | none             |
| HBA α-3.7   | 3,804 · 0.065 | 3,813 · 0.005         | 3,804 · 0.14  | none             |

UGT2B17's deletion is over the 100 kb vcfbub drops
(`agent-docs/ideas/ready/host-the-vcf-parents-vcfbub-dropped.md`); RHD's 70 kb
deletion has no callset record either, and the graph holds both as skipped
paths. Short reads undercount inside segmental duplications (HBA, GSTM1). HGSVC3
shares 4 of its 65 samples with HPRC release 2. The 1KG ONT callset
(`1KG_ONT_VIENNA` v1.1, 1,019 samples) is not offered: it called none of the
large alleles, its sites were genotyped on a graph seeded from HPRC release 1,
and its track opens with a warning icon. HGSVC3's inversion VCF is in the hg38
config only: the HPRC inversion BED covers the same events and it was empty in
four of five example windows.

### Removed from the pangenome pages

The page was 15,286 px rendered, and ~10,000 px of that was a static 232-row
HPRC sample table plus two mouse-strain tables. `/hubs/HPRC` is a searchable
version of the first, and the accession pages cover the other two; the page
links neither since 2026-11-11, and HPRC renders through `[dataset].astro` like
the others.

None of these is worth rebuilding as it was:

- **The per-locus MSA panel** (`generatePangenomeMsa.ts`, `PangenomeMsaSection`,
  `MsaPanel`) reconstructed 465 haplotypes over one 800 bp window per locus. It
  was 8.1 MB of the 8.4 MB committed under `public/pangenome/`, HPRC-only, and
  its first paint on the headline locus was 465 rows of dashes, because the
  window picker ranked by indel-weighted variation and landed inside a `GAA`
  expansion that one haplotype has.
- **The pangene copy-number matrix** (`generatePangenomePangene.ts`,
  `PangeneMatrix`) drew 100 haplotypes from lh3's `human100` graph under charts
  computed over HPRC's 232 samples. It mixed two cohorts at one locus, and only
  the caption said so.
- **The Variants and panbandage links** beside Open in JBrowse (dropped
  2026-11-30). Variants opened the same callset matrix over the hg38 config
  without the graph, plus the HPRC array inversion and duplication BEDs.
  panbandage opened the window's walk cut in another app; the owner would rather
  not send readers there, and the page draws the cut itself.
- **`/pangenomes/explorer`**, a card grid of loci with class filters and a
  per-locus dashboard of four bar charts over the callset, with the per-locus
  `*.vcfsummary.json` summaries, the `notes[]` caveats, the per-locus
  `significance` sentences and the PangyPlot fallback (`externalGraphBrowser`).

### A locus's haplotypes group by structure, and the callset picks which

The panel is one haplotype per structural **form** in the window, commonest
first: every form where there are at most 10, and the commonest 8 otherwise. The
lanes fold and its header link open the `hprc_v2_1_walk_lanes` track
(`GfaWalksSyntenyAdapter` over the walk files at `walksUri`), as the tutorial
figures' saved sessions do, so its lanes display names the reference lane's
genes in `laneGeneTracks`. Unnamed, the reference lane would take the first GFF3
on hg38, and a session's own tracks, such as the known alleles, are listed
before the config's.

**The reference lane draws GENCODE by CAT's rules (2026-12-11).** It drew
`hg38_ncbiRefSeq_ucsc`, every RefSeq model, against the haplotypes' one CAT
model per gene, so one gene read under two names (WHR1 on GRCh38, STK19 on every
haplotype), C4A-AS1 and C4B-AS1 read as gains (CAT projects them, UCSC's RefSeq
has none), and HLA-DQA1 drew its 18 kb `XM_` model.

- **`hg38_gencode_canonical`** reads `genes/GRCh38.genes.bed.gz`, which
  `buildHprcGenes.sh` builds from the same GENCODE v48 GFF3 with
  `generatePangenomeGeneModels.ts --reference`: each transcript is its own
  source, so the canonical, named-gene and 5 Mb rules pick the transcript CAT
  projects. 42,742 genes, 19,856 coding names; HG00097#1 shares 19,689 of its
  19,691.
- **One filter, coding models only,** on it and on every haplotype gene track:
  `displayDefaults.filter` `get(feature,'type')=='mRNA'`. BedTabixAdapter types
  a BED12 row whose thickStart equals thickEnd `transcript`, so no biotype
  column is needed, and the lane takes its track's filter (`laneGeneFilter`).
  The non-coding rows stay in the files. v4.3.0 reads only `jexlFilters`, so it
  draws them; it has no lanes display.
- **`generatePangenomeHaplotypes.ts` writes all of it**: the track
  `HPRC_GRAPH_BROWSER.laneGenes` names, the filter and the lanes display's
  `laneGeneTracks`. The map's own gene row stays RefSeq.
- **What still differs is real or CAT's:** CFHR3 and CFHR1 where a haplotype
  carries the deletion, HG01109#1's second TNXA in place of TNXB, the 167 coding
  names HG00097#1 lacks (chrY's, and copies such as AMY1B), and HG002's Liftoff
  RefSeq symbols (SKIV2L for SKIC2).

**A graph without a walk file takes its forms from a genome-wide sidecar, not
from a per-locus read of the callset**, so the box can answer the same question
for a window nobody curated. A `website/pangenome-config/build*SvStates.sh`
script publishes one tabix-indexed file of every structural record in the
dataset's callset (`svStatesUrl`). Each row holds where the record is, what each
state does to the reference's structure, and one character per haplotype.
`structuralForms` (`pangenomeSvStates.ts`) groups a window's haplotypes out of a
ranged read of it. The box on the page (`PangenomeRegionBox.tsx`) runs it and
`structuralPanel` (`pangenomePanels.ts`) in the reader's browser for an example,
a locstring or a gene symbol, over a window of up to 500 kb, and
`check-pangenome-launches` runs the same two functions over each example before
booting it. An example and the same window typed in the box therefore get the
same answer, because both go through the same two functions. HPRC, dog, rice,
Arabidopsis and fly have a walk file and no `svStatesUrl`.
`agent-docs/reference/PANGENOME_PORTAL.md` records why the panel uses 10 and 8
and the measurements behind each sidecar rule.

Mouse, cattle and tomato draw a graph beside their sidecar's rows from a walk
file named apart, `graphWalks` (`pangenomeGraphSource.ts`, 2027-01-01). The rows
are held to each assembly's own sequence and those walks are not, so at some
typed windows the two can disagree; the examples were looked at one by one and
agree. The walks put `#1` or `#0` after the sidecar's names. A graph with no
fork is left out there, since the sidecar counts changes from 50 bp and the
graph from 1 kb.

The sidecar's rows:

- **Every state at an informative site is its own key; none folds into the
  site's majority.** A form fewer than `minCarriers` share has no row, and its
  haplotypes count as rare. At 11 to 47 haplotypes `minCarriers` is 1, so the
  fold and its "another change" never fired, and no published sidecar holds a
  `~` or a `_` (checked 2026-12-14), so their "another change" and "another
  route" went too. The build throws on a record of more size states than the
  sidecar names.
- **Each call is held to the assembly's own sequence** (v3, 2026-12-25;
  `build/pangenomeOwnLengths.ts`). A call's size was that of its route through
  the graph, so a route short of the reference read as a loss over a gap in the
  assembly, and where the contig has sequence the graph lacks. The build now
  aligns each assembly to the graph base by base and compares its contig with
  the reference between the two nearest places that match over 50 bases in a
  row:
  - A run of 10 N or more there, in the assembly or in the reference, is no
    call. C57BL_6NJ read "130 kb shorter" at chr12:23,864,871-23,994,788 of
    mm39, over 200 N, and thousands of calls of the reference's own allele over
    a gap read "Same length as GRCm39 (within 50 bp)". Nor is there a call where
    the stretch minigraph read it from, out to its nearest seeds, holds a gap:
    cerasiforme_BGV006232 has 13 kb of a repeat between one and a jump of 306 kb
    at tomato chr6:14.62 Mb
  - Nor is there a call where the contig matches under 80% of the graph in the 2
    kb on either side of the site, or has N in them. Beside a gap an aligner
    puts what is left of a contig where a repeat matches: BALB_cJ has 492 bp at
    93% between 27,500 N and a jump of 10 kb at chr5:146.10 Mb. The worse of a
    loss's two flanks matches at 98% in the strains and at 93-95% in wild
    tomatoes, by the median, and is under 80% for 1% of losses in most strains
    and 2-3% in wild tomatoes
  - Where the contig's own size change is 50 bp or more off the route's, or
    under half of it, the row states the contig's. It is no call where 50 bp or
    more of that change, and a tenth, lies beside the site: AKR_J has 26 kb less
    than mm39 round chrX:121,830,619, a site of 2 bp
  - Where other bubbles lie between the two places as well, what the contig has
    beyond its route in one piece of 50 bp or more could lie at any of them. The
    call stands where that is under 50 bp or a tenth of it, the contig has its
    route's length at the site to within as much, and the contig over the whole
    stretch bears it out. It is no call elsewhere: habrochaites_LA1777's 117 kb
    at tomato chr1:12,244,784, where its contig has 125 kb that the graph lacks
  - A loss of 1 kb or more is no call where the contig has the stretch right
    beside the site, in line with the reference (`inLineLosses.py`). Of two like
    copies the aligner may take either for the missing one: 16 strains' calls
    lack 5.3 kb at chr13:97.98 Mb that their contigs have as sequence of their
    own next to it. `besideLoss` picks the losses with 80% of their length or
    more beside them, and minimap2 reads the contig against the reference in one
    go. A transposon that is missing here and there at another place near by is
    not in line, and is a loss
  - Nor is there a call at the 202 losses of `mouseContradictedLosses.tsv` and
    the 92 of `tomatoContradictedLosses.tsv`. A contig that the aligner laid on
    another copy of a repeated stretch has nothing beside the loss, so the rules
    above pass it: 15 strains read "170 kb shorter" at chr7:105.80-105.94 Mb,
    and 9 of them have that stretch in one block. Heinz1706 read "18 kb shorter"
    at tomato chr8:10,746,655, and its contig has 19,062 of the 19,067 bp there.
    minimap2 read the losses whose two sides match the reference unequally well,
    or badly, once and by hand. Testing them in the build is left to do
  - An inversion is read off the route, so it is stated only where the contig's
    size is the route's
  - Each build fails where one of the places above reads as a loss again
    (`assert_no_loss` in `svStates.sh`)
- **The object name includes the format** (`…sv-states.v3.tsv.gz`), and the
  build copies to the bucket and never syncs, so the file deployed pages read
  stays. Bump `FORMAT` in the script and `svStatesUrl` together whenever a row's
  meaning changes, and upload before deploying the reader.

Cattle has a sidecar in the same format, from
`website/pangenome-config/buildBovineSvStates.sh`
(`…/bovine-arsucd12/sv-states/bovine-arsucd12-minigraph.sv-states.v2.tsv.gz`,
2.6 MB, 153,334 rows, built 2026-10-20):

- **Each assembly is one haplotype**, named by its code (`ANG`, `YAK`), because
  `vg deconstruct` writes one haploid column per assembly. The packer reads it
  with `--haploid`.
- **The build keeps only top-level records.** `vg deconstruct -a` writes every
  nested snarl beside its parent; none of the 11,441 nested records lacks one,
  so nothing is restored and every no call is `.`.
- **Its calls are the callset's own**, not yet held to the assemblies as mouse's
  and tomato's are. The assemblies have gaps: Angus has 500 N at 6,368,957 of
  its chr27, across which the callset has it lose 790 kb.
- **An inversion is an ALT whose traversal walks a node backwards**
  (`invertedAlleles`, `--traversals`), since minigraph writes no INV flag: 196
  rows.
- **A form needs 1% of the haplotypes, at least one** (`minCarriersFor`): HPRC's
  462 give 5, cattle's 11 give 1. With HPRC's 5, a yak-only deletion would fold
  into the majority.
- **A focused row opens no lanes and cuts no graph**: cattle has no lane track
  and no walk file, so "Open in JBrowse" stays on the first launch.

Mouse has a sidecar in the same format, from
`website/pangenome-config/buildMouseSvStates.sh`
(`mouse-mm39-minigraph.sv-states.v3.tsv.gz`, 7.5 MB, 433,036 rows over 18
strains, its calls of 2026-10-21 held to the strains' sequence on 2026-12-25):

- **Each strain's chromosome is called against that chromosome's graph**, the
  files `build_mouse_pangenome.sh` built the graph from: 379 calls took 4 h 52 m
  and 34 CPU hours on ada, eight at a time with 2 threads each.
- **The build shifts each chromosome's segment ids by its rank times
  10,000,000**, as the published rGFA numbers them, so a row's id names segments
  of `mouse-mm39-minigraph.rgfa.gz`.
- **C57BL_6J_T2T, mm39's own strain, is the reference's structure at 98% of
  autosomal rows**, the check that the columns line up. Its assembly has no
  chrX, so the build writes its chrX calls as no calls.
- `svStates.sh` holds the merge and packing steps the mouse, Arabidopsis, fly
  and rice builds share.

A lane draws its haplotype's gene models when the config has a track declared
for that haplotype's assembly alone, which is the rule `MultiWaySyntenyDisplay`
applies; there is no spec key for it. So every HPRC release 2 haplotype is an
assembly in `hprc-grch38.json` with a gene track: CAT's for the 462 that CAT
annotates, JHU's Liftoff for HG002's two. Two scripts keep it that way:

- **`website/src/pangenome/build/generatePangenomeHaplotypes.ts`** writes the
  haplotype half of the config and each assembly's `chrom.sizes`, read off the
  release 2 assembly's `.fai`. Measured with all 465 assemblies on 2026-09-17,
  the haplotypes add ~0.1 s at boot and 19 KB gzipped, and nothing per launch
  beyond the lanes it opens, because jbrowse-web loads an assembly only when
  something reads it.
- **`website/pangenome-config/buildHprcGenes.sh`**, on the build box, reduces
  each annotation to one transcript per named gene as BED12
  (`generatePangenomeGeneModels.ts`) and publishes it under
  `jbrowse.org/pangenome/hprc-grch38/genes/`, ~2 MB a haplotype (the sizes are
  in PANGENOME_PORTAL.md). It keeps what it has built.
- **CAT's names can be on the wrong copy.** CAT names a model by the GRCh38 gene
  it projected. Read against the assemblies on 2026-12-25, 135 of 2,598 SMN, C4,
  RHD and RHCE models in 464 haplotypes had another gene's name, and 20 could
  not be told: 59 "SMN2" are SMN1, and RHD and RHCE were swapped in all nine
  haplotypes with the 33 kb inversion, which the RHD page draws.
  `pangenomeGeneNames.ts` now names these from the haplotype's bases, and
  `checkHprcGeneNames.py`, with code of its own, fails the build on a wrong one.
  - A family goes in only where a published definition reads the name from
    stated bases. A copy they do not name takes the family's name, `SMN`, `C4`
    or `RHD/RHCE`, never a best guess.
  - For RHD and RHCE the sequence is not enough alone: some RHD genes have
    RHCE's exons 4 to 7, and counting differences calls them RHCE. The walk has
    to put the model at the same gene, or it is `RHD/RHCE`.
  - CYP2D6 and CYP2D7 are held to exon 1 as well as to the best alignment, and a
    hybrid is `CYP2D6/CYP2D7`. An exon 1 marker one codon off called all 976
    copies CYP2D6, so try a marker on every copy before trusting it. The marker
    is three bases since 2026-12-28. The one before, a T at c.137, is in
    CYP2D6\*15 too, and is missing from one CYP2D7.
  - 52 copies on 45 haplotypes are `CYP2D6*36` since 2026-12-28: CYP2D7's exon
    9, a T at c.100, and no CYP2D6\*4. HG00597#1 has a copy with that exon 9 and
    no T, which stays `CYP2D6`.
  - UGT2B17 and UGT2B15 are read at both ends and CFHR3 and CFHR4 at the last
    exon, for three names that CAT has wrong: NA19776#1's second UGT2B15 was
    UGT2B17, HG04160#1 has a hybrid of the two, and HG00272#2's CFHR3 is CFHR4.
  - FCGR2 needs both ends: FCGR2C is FCGR2B up to its last exons and FCGR2A from
    there, and ten haplotypes have a gene with the ends of two. c.818, the one
    coding base between the ends of FCGR2A and FCGR2C, is borne out by bases of
    the intron before it. All 2,326 FCGR2 and FCGR3 genes of the 459 haplotypes
    counted by other code read the same (2026-12-26).
  - TPSAB1 and TPSB2 are named by the type of tryptase, since Trivedi et al.
    2009 find alpha at TPSAB1 alone and beta III at TPSB2 alone. CAT had alpha
    as TPSB2 on 203 haplotypes, and the beta II beside it as TPSAB1, which read
    as the two genes swapped. Beta I and beta II are at either, so a lone one is
    `TPSAB1/TPSB2`, and beside copies that are all one gene it is the other. Of
    two beta III on a haplotype neither is named, and two alphas are both
    TPSAB1.
- **The build box is not needed to change a name or add a gene** (2026-12-26).
  `FROM_PUBLISHED=1` starts `buildHprcGenes.sh` from the files hosted now, 1 GB,
  where a full build starts from 50 GB of annotation. On seven haplotypes,
  HG002#1 among them, the two gave the same bytes. It uploads nothing. The
  laptop's bgzip is not the build box's, so there it needs
  `ALLOW_BGZIP_DRIFT=1`; 458 of the files hosted since 2026-12-26 are its. The
  full build's last step is a sync, which deletes what the folder lacks, so copy
  the changed files up by hand.
- **CAT gives some copies no model, which draws as a deletion.** On 2026-12-25
  213 of 462 haplotypes lacked a CYP2D6 they have, 158 of them their only one,
  and two rows of the CYP2D6 page showed a duplication as one gene. The loci in
  `pangenomeLocusGenes.ts` add them. The files hosted since the evening of
  2026-12-26 have them; `genes-backup-2026-12-26/` beside `genes/` in the bucket
  is what was there before. To test a page, splice its genes' transcripts onto
  each haplotype's stretch and compare with the models, with GRCh38 as the
  control: HPR over HP1 is the method's noise. DDT over DDTL was taken for noise
  too, and was a gene that 250 files lacked.
- **CAT leaves out whole genes too**, and the same step now adds them, with a
  score of 1 (2026-12-28, PANGENOME_PORTAL.md). GSTT1's page drew no DDT on
  three of its seven lanes, and all three chromosomes have it. A gene that CAT
  cuts short, as it does NF1 to 41 coding bases, is put back whole the same way.

Then `upload.sh` publishes the config. `pangenomePanels.test.ts` fails if a
haplotype the lane track maps has no gene track.

Two things keep the lanes drawing, and when either breaks the lanes disappear
with no error:

- **A haplotype the track maps to an assembly must be that assembly's alias.**
  The launch filters by PanSN prefix (`HG00099#1`) and the adapter names a
  mapped lane after the assembly (`HG00099.1`); only an alias lets the display
  match the two as one lane. Without it the CFHR panel drew 6 of 8.
  `pangenomeLinks.test.ts` pins it against the config.
- **`pnpm check-pangenome-launches` reads the lanes back**, lane by lane, rather
  than the display type, which passed on 2026-09-17 while every lane on every
  host errored. That fault was in the graph plugin, which read
  `@jbrowse/synteny-core` from a host global the RPC worker serves as UI stubs,
  and a stub stringifies to `''` (fixed in the plugin, `5d05a20`). The check's
  `--local` pauses only the urls it substitutes: puppeteer's request
  interception stalls every request the worker makes, so under it no track data
  loads and a lane check can only fail. The check also fails a lane whose
  haplotype has a gene track and reads "no annotation" or never fetches its
  genes, which is how an unpublished `hprc-grch38.json` shows up without
  `--local`.
