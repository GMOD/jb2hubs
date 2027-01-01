---
name: gene-page
description:
  What /gene, /orthologs and /conserved-gene-order are (one shared query form,
  an ortholog preview, the full table and the gene-order figure on their own
  pages, launch cards), the NCBI throttle that shaped them, and which layers the
  Lambda serves. Read before adding a gene-first view.
---

# The gene page

`/gene` (`website/src/pages/gene.astro`, `components/GenePage.tsx`) is the hub
for every gene-first view. Why it links out to `/protein-browser` and `/synteny`
instead of absorbing them, and the test a new section has to pass, are in
`agent-docs/architecture-decision-records/0007-gene-page-is-a-hub.md`; why the
ortholog table and the gene-order figure left it again is in
`agent-docs/architecture-decision-records/0008-gene-tools-get-their-own-pages.md`.
Open work is in `agent-docs/ideas/ready/gene-page-served-by-the-lambda.md`.

## What the page holds

- **One form**, `GeneQueryForm.tsx`, shared with `/orthologs` and
  `/conserved-gene-order`: gene box, free-text reference species, example chips.
  The url is the query, `?gene=&ref=`, through `useUrlState`.
- **One resolution.** `useGeneQuery` wraps `resolveGeneIdentity` in
  `components/geneHub.ts` (taxon, then the gene report) as one SWR key, and
  every section is keyed on its answer.
- **A summary card**, a labelled facts grid in the shape of NCBI's summary box
  (Organism, Location as NCBI's map location, Also known as, See also), with
  NCBI Gene, Ensembl (the gene's own page where NCBI gives an `ENS…` id, else a
  symbol search) and UniProt links. The gene's coordinates on the genome we
  host, and its JBrowse launch, are not in the card: since 2026-11-20 they are
  the preview's first row, shaded and tagged "reference · hg38", in the
  orthologs' own columns. The card's Location line had mixed the band, monospace
  coordinates, a strand sign and "on hg38" in one run of text.
- **The ortholog section opens on the reference's row and a preview of eight
  orthologs**, model organisms first (`previewOrthologs`: `COMMON_TAX_RANK`
  members, filled from the reference's own clade and then the rest), with
  Species, Location and Links only, fetched by `useOrthologs` with the default
  scope. "All N species" links to `/orthologs`. A "By clade" line of chips and
  an "N of M orthologs" sentence sat under the preview until 2026-10-15; both
  went as clutter. A preview is the default because the full table made human
  TP53's page 4,868 px tall, Primates alone filling three screens; with the
  preview it is 1,715 px with every section visible (2026-10-11). The Desktop
  launch checkbox sits beside the section's heading, which holds every JBrowse
  link on the page.
- **Both tables give the strand its own column** and set coordinates in the body
  font's tabular digits, and `OrthologLinks` keeps JBrowse, Synteny and Protein
  in fixed slots, with a faint dash where we host no alignment, so Protein lines
  up down the column.
- **Launch cards**: Gene order (`/conserved-gene-order/?gene=&ref=`) and
  `/protein-browser/?gene=&ref=`. Synteny is a link on each ortholog row, which
  opens the reference and that species in JBrowse at the gene. A card opening
  `/synteny` on the reference genome alone was removed on 2026-11-12: it landed
  on a picker that still wanted a second species, the row links already name
  both, and the nav lists the Synteny browser.
- **Sections fail on their own.** Each has its own SWR state and error line.

All four flags are on in production.

## The orthologs page

`/orthologs` (`OrthologsPage.tsx`) takes `?gene=&ref=` plus `scope=`, the clade
NCBI is asked about, and draws the grouped table (`OrthologResultsTable.tsx`)
with its filter, download, tick boxes and launch bar. `OrthologSection.tsx`
draws it with the "Limit to" control, and `OrthologPreview.tsx` draws `/gene`'s
preview; each fetches for itself (`useOrthologs`, `useLineages`) and shares the
loading, error and no-result lines (`OrthologStatus.tsx`).

- **The reference's own clade runs from its nearest relatives outward**
  (`groupByClade`), the others by name: by name, human TP53's chimp was row 22
  of 34 primates.
- **A × badge compares a gene's span with its clade's median** (`typicalSpan`),
  in clades of five species or more. Against the reference's span, BRCA1 marked
  195 of 559 rows, 179 of them birds; against the clade's it marks 4.
- **The filter takes a clade's name** (`cladeNames`), broad ones too: "birds",
  "mammals", "fish".

## The gene-order page

`/conserved-gene-order` (`GeneOrderPage.tsx`) takes the same `?gene=&ref=`, plus
`anchors=`/`layout=` for the figure, with those options in view.

- **The figure** (`GeneOrderSection.tsx`) starts at 15 species
  (`INITIAL_SPECIES`), up to 80 (`species=80`). It opens evenly spaced
  (`layout=bp` draws to scale) and always mirrors a row whose locus runs
  opposite the reference's with no mark, since most such rows differ only in
  which strand the assembly stores.
- **The reference leads** (`referenceFirst`): its row first, the tree turned so
  relatives follow nearest first, as the ortholog table leads with the
  reference. Ribbons join adjacent rows only, so a reference mid-figure drew one
  great-ape difference as two bands of crossings.
- **Each gene in its reference gene's column** (`referenceColumns`), as near as
  the row's order allows, the query weighted to hold its column. Packing rows
  from the left drew a missing ortholog as every later gene moving over. Headers
  name the columns when evenly spaced, and a gene drawn outside its column
  carries its own name, since the header over it names another; a row holding
  every gene in another order has no free column, so all its genes are named. To
  scale keeps the legend. Headers had been dropped on 2026-10-15 while rows
  still packed from the left.
- **A gene the row has elsewhere is a dashed box in its column**: on another
  scaffold, or too far along this one to draw as a neighbor. A blank then means
  only that NCBI calls no ortholog there (Fable's design review, 2026-11-21: fly
  Antp's three-gene rows read as gene loss).
- **The caption states what is drawn**: how many neighbors were found (fewer
  than asked when the window holds fewer), on which sequence, how many species
  of how many. It gives no count of species keeping the order: a row of two
  genes always passed and a gene on another sequence did not count against a row
  (removed 2026-11-25). One note under the figure says what a crossing, a blank
  and a dashed box mean in the spacing drawn, since to scale has no boxes. The
  `?` beside the form (`GeneOrderHelp.tsx`) says what else a gap can be: an
  unannotated gene, an assembly gap, an unpaired duplicate, an unplaced
  scaffold. All of it sat on the page until 2026-12-31, twice over.
- **Neighbors come from ±500 kb** (`DEFAULT_FLANK_BP`), the widest the assembler
  takes, with no control. Only the nearest are kept, so TP53, BRCA1, HBB and
  HOXA13 got the same answer as at ±150 kb, while SHH went from one neighbor to
  four, PAX6 from one to five and CFTR from two to four; a build took as long
  (2026-12-31).
- **Nested genes have no order of their own.** OMG, EVI2A and EVI2B sit in an
  intron of NF1, HOXA4 to A6 inside HOXA3. A mirrored row is drawn by end,
  descending, and a nested pair keeps the reference's order (`drawingOrder`); a
  nested pair also has no vote in `isInverted`. Sorting by start drew 150 of
  HOXA9's 888 species out of order, and the nested votes left cattle unmirrored
  against baboon in NF1's figure (85 crossings, 28 after). Ordering by midpoint
  instead was measured and rejected on 2026-11-21: NF1 reads better, but HOXA3's
  span varies between species and HOXA9 went to 364 rows out of order. Only
  containment counts: a one-base overlap hid MAPT and KANSL1's inversion in
  seven birds and reptiles.
- **One reference order** (`referenceOrder`): the reference row as drawn, an
  anchor it does not draw at NCBI's position. The legend, every row's columns
  and the mirror vote take it.
- **A row is kept when it draws two genes or the query.** Counting genes
  anywhere in the genome kept 134 of TP53's rows that drew one, non-query gene.
- **The default 15 reach the far clades.** With more kinship rings than rows,
  `spreadOverRings` gives a row each to rings spread from nearest to farthest:
  human has 19 rings, and one each to the 14 nearest showed no fish.
- **A gene glyph spans its coding exons when NCBI's span is an outlier.** NCBI's
  gene range runs from its first transcript to its last, so a far-off UTR exon
  drew human OR51B5's 939 bp ORF as 165 kb. `longOutliers` in `neighborhood.ts`
  picks orthologs over twice their anchor's median span (25 of HBB's 190, 989 of
  TP53's 6,121) and `codingExtent.ts` maps their CDS onto the genome from one
  Datasets `product_report` POST per 1,000 genes. Asking for every ortholog
  would add about ten calls to TP53's build.
- **A species keeps its place when NCBI merges its taxon.** Gene reports keep
  the old id and the taxonomy subtree answers under the new one alone, so Rhea
  pennata (8795, now 301542) drew as a species named "8795" below the sharks, in
  four of seven genes' default rows, and stood alone under "Unclassified" on
  `/orthologs`. `fetchSubtreeEdges` asks Taxonomy for the ids the subtree lacks,
  and a row the tree still cannot name takes the gene report's name.
- **The 447-way Cactus button went on 2026-10-15.** It opened a human-only
  base-level alignment unrelated to the genes drawn.
- **The star launch is a link under the figure**, "Open <gene> in JBrowse across
  N genomes" (`geneOrderStarUrl`, `geneOrderStar.ts`): one genome view on the
  reference's UCSC config with a session MultiWaySyntenyDisplay, a lane per
  genome placed by the reference's liftOver chain. Its genomes are not the
  figure's rows. hg38 opens the twelve of `STAR_PANELS.hg38`; any other
  reference `synteny_stars.json` holds (mm39, dm6, rheMac10, galGal6, ...) opens
  up to twelve lanes, one per species of its star, a share from each ring of
  kinship around the reference as the figure's own trim takes them
  (`spreadOverRings`), nearest first. A reference with no star, or no UCSC db,
  gets no link. Measurements are in `SYNTENY_LAUNCH_MEASUREMENTS.md`, "The
  gene-order star".

## NCBI calls are serialized in the browser

`ncbiFetch.ts` serializes every NCBI call through one promise chain with a
minimum gap, and reads its API key from `process.env`, which is always undefined
in the client bundle. So in a visitor's browser `MIN_GAP_MS` is 350 (110 with a
key) and calls never overlap, so wrapping them in `Promise.all` makes nothing
faster. Counted at `eae67744f68` (2026-08-27), when the three views were
separate pages:

| View                    | NCBI calls         | Floor at 350 ms serialized |
| ----------------------- | ------------------ | -------------------------- |
| `/orthologs`            | 3, +1 after render | ~1.4 s                     |
| `/protein-browser`      | 6                  | ~2.1 s                     |
| `/conserved-gene-order` | **15**             | **~5.3 s**                 |

The gene-order count follows from the assembler: `assembleNeighborhood` fetches
ortholog rows for the query gene and for each of `maxAnchors - 1` neighbours, 10
further calls at the default 11.

## The Lambda serves the figure, and only the figure

`aws/ortholog-assembler/` assembles a gene's ortholog neighbourhood server-side,
caches it in S3 and serves it with `Cache-Control: public, max-age=86400`. It
bundles `website/src/components/neighborhood.ts` through esbuild, so the Lambda
and the page share one assembler. `neighborhoodClient.ts` names the endpoint
(`ORTHOLOG_API`, the `/ortholog-set` route) and has no in-browser fallback: on a
cache hit the figure's 15 calls are one request.

The cache key is versioned on assembler behaviour (`PREFIX = 'neighborhood/v8'`
in `src/index.ts`), so a resolver fix invalidates old entries instead of leaving
wrong answers cached. v3 existed because human `TTN` had resolved to TTR; v4
keeps the symbol's case, so fly `Dl` (Delta) and `dl` (dorsal) no longer share
an entry; v5 draws outlier glyphs over their coding exons; v6 reads every
candidate neighbour (Datasets pages at 20 by default, which drew 6 of HBB's 11),
drops readthrough loci and GeneIDs merged into the query, and searches a
sequence by accession as well as by chromosome name, so a reference on an
unplaced scaffold (Chinese hamster Tp53) gets its neighbours; v7 ranks a symbol
in any case before another gene's alias outside fly, and a pseudogene's alias
last; v8 keeps the name and the tree place of a species NCBI has merged into
another taxon. An answer older than 30 days is served as it stands while a call
of its own rebuilds it: TP53's differed from live NCBI in 12 of about 666
species after 37 days. A search that misses the query itself is an error, not a
cached one-gene answer.

The Lambda's 120 s timeout sits behind API Gateway's 29 s limit, so a slow cold
miss would be a 504 the client retries once. It has not happened: over the 30
days to 2026-11-18 the Lambda ran 71 times, 31 of them cold, with the slowest at
16.6 s. The ortholog-assembler log group keeps 30 days
(`aws/ortholog-assembler/template.yaml`).

The identity and the ortholog table still resolve in the visitor's browser. For
a species `knownTaxon` names, that is the Datasets symbol lookup and the
ortholog report, throttled as above, and the figure waits on the identity before
it asks the Lambda.

## The site is static

`astro.config.mjs` sets no `output`, and `website/deploy.sh` unpacks a tarball
and swaps a symlink, so there is no server to add SSR to. A gene page for an
arbitrary gene is therefore a query parameter, not `/gene/<symbol>`.
