---
name: website
description:
  'The symlink-swap deploy and why it replaced an in-place untar, plus the
  website internals worth knowing: search index, launch page, astro build log
  filter, taxonomy builder.'
---

# Website deploy and internals

## The website deploy is a symlink swap, and the old one was a scheduled outage

`website/deploy.sh` (`pnpm run deploy`, `pnpm run deploy:staging`) unpacks the
build into `/var/www/releases/<target>/<utc-timestamp>/`, verifies it, and then
`mv -T`s the `/var/www/html` symlink onto it. The move is one `rename(2)`, so
the old release or the new one serves each request entirely.

The swap replaced an `rm -rf` of the webroot followed by an untar over ssh. The
tree is 5.4GB in 128,963 files and takes ~4 minutes to unpack, so every deploy
404'd the site for that window, and CloudFront cached the 404s past the end of
it.

The deploy depends on three properties:

- **Nothing is deleted until the new release serves traffic.** The script prunes
  old releases at the _start_ of the next deploy, so peak disk is two releases
  (11GB of the 34GB free); pruning at the end of this one would make it three.
  `KEEP_RELEASES=2` therefore means "current plus one rollback", and the prune
  keeps `keep - 1` because the incoming release does not exist yet. An
  off-by-one here costs 5.4GB per target and reports no error.
- **Both guards must run before the swap.** A pipeline's exit status is that of
  its last command, so a truncated archive piped into a healthy `ssh` exits 0;
  the old deploy line could have invalidated CloudFront over a half-uploaded
  site that way. The remote unpack therefore runs under pipefail, and the script
  compares the remote file count against the local one before it moves the
  symlink. We tested both guards by injecting a truncated stream and a short
  archive, and each aborted with the previous release still serving.
- **`ubuntu` owns `/var/www`**, and the webroots are symlinks. Without the
  ownership the swap cannot happen unprivileged, and without the symlink `mv -T`
  refuses. The script migrates a real-directory webroot itself, so a rebuilt
  server needs only the `chown`.

**tar+zstd, not rsync**, because `prebuild` runs `pnpm clean`, which gives every
one of the 129k files a fresh mtime on every build. rsync's quick check compares
size and mtime, so rsync would treat the entire tree as changed and make a round
trip per file, which is why "rsync was slow". For rsync to pay off, the deploy
would need `--checksum` (reading 5.4GB on both ends) plus `--link-dest` against
the previous release to hardlink the unchanged files. That is a real option if
deploys need to get faster, but it is a different trade-off, not a drop-in
replacement.

**A production deploy refuses pangenome inputs no browser check has passed.**
`predeploy` and `presync` run `scripts/pangenomeGate.sh production`, and
`postsync:staging` runs the checks that write its stamp, so a change to the
pangenome pages reaches production through staging, as `run.sh` orders it
(`PANGENOME_PAGES.md`, "One pipeline, held before it ships").

## CloudFront keys its cache on the query string

The production and staging CloudFront distributions (`E12EBG02P68TDO` and
`E3IPPUV528KQIX`; one EC2 origin, with an `X-Site: staging` origin header
picking staging) use the cache policy `genomes-caching-optimized-querystrings`
(`1d7f303f-9966-41fa-9888-446fecbed7bc`). The policy is Managed-CachingOptimized
with every query string in the cache key, which also forwards the query to the
origin.

A page here reads its question from the query (`/gene/?gene=`,
`/pangenomes/hprc/?region=`), and nginx answers a path without its trailing
slash with a 301 to the slash form. Until 2026-10-08 both distributions used
Managed-CachingOptimized, whose key has no query, and each distribution got the
redirect wrong in a different way:

- **Production forwarded the query** (origin request policy Managed-AllViewer),
  so the 301 included it, and CloudFront then served that one cached 301 to
  every query for a day. After a request for `/pangenomes/hprc?region=chr1:1-2`,
  both `?region=ZZZ` and the bare path redirected to `?region=chr1:1-2`
  (`Hit from cloudfront`, age 476), so one reader's slash-less link set the
  redirect for everyone.
- **Staging forwarded nothing**, so its 301 dropped the query, and the
  jbrowse-components figure generator timed out on a staging url.

Do not move either distribution back to a policy without the query in its key.
The configs from before the change are on ada as
`~/cloudfront-<id>-before-*.json`.

## Key website internals

- Astro extracts a page's `getStaticPaths` into a module of its own and
  tree-shakes the rest of the frontmatter, so a helper defined beside it is a
  ReferenceError at build time. `lib/hubPages.ts`, `utils/accessionData.ts` and
  `DataTable/hubRow.ts` hold the helpers the pages' `getStaticPaths` call.
- `src/components/SearchPage.tsx` runs client-side search over
  `public/searchIndex.json`, ranked by `searchGenomes` (`searchScoring.ts`),
  which the header typeahead (`headerSearch.ts`) also uses. `searchGenomes`
  lowercases each entry's fields once per index load, not once per keystroke.
  Every search box and table filter on the site splits a query with
  `src/lib/searchTerms.ts` and requires every term. A query that is one
  versioned accession is looked up rather than text-matched, and where we host
  only other versions the result says so.
- `src/lib/searchIndex.ts` declares the `IndexEntry` tuple once, for the
  generator that writes the index, the generators that read it back and the
  client:
  `[accession, commonName, scientificName, assemblyName, assemblyStatus, source, taxonId, ncbiStatus, year, ucscRank, altAccession, aliases?, otherAccessions?, everydayNames?, ucscDb?]`,
  where `ncbiStatus` is a bitfield of `IS_REFERENCE` (1) and `IS_SUPPRESSED`
  (2). Installed JBrowse Desktops and BandageJS read this file too, so a field
  keeps its meaning and a new one goes at the end: Desktop shows `altAccession`
  as the paired accession. Search matches `aliases` to `everydayNames` and no
  page shows them. `aliases` is for the 50 UCSC dbs whose organism is an
  abbreviated binomial (`D. melanogaster`) and lists the common names GenArk
  gives the same organism; `everydayNames` is `src/lib/everydayNames.ts` (rice,
  corn, fly). `ucscDb` is the db a GenArk row's assembly is, by the accession
  page's own map (`mapAccessionsToUcsc`), and the row's JBrowse link opens that
  db's config: GRCh38.p14's GenArk hub is gone from hgdownload, and its config
  opens from the copy UCSC's bucket keeps, which nobody updates. A bare number
  is looked up as a taxon id before it is matched as text.
  `src/hooks/useSearchIndex.ts` fetches the index through the same
  `loadJsonOnce` cache as the typeahead, so the two share one download.
- A search may name a place as well as a genome: `hg38 BRCA1`,
  `mouse chr11:69,471,173-69,482,698`, a pasted UCSC link. `placeQuery.ts` reads
  the text and picks the genomes, up to four builds of one species;
  `genomePlaces.ts`, loaded on demand, finds the gene in each one's published
  trix index and builds the launch. A lookup is three range reads of our bucket,
  0.2 to 1 s and about 300 KB a genome (2026-12-25), so it needs no server. The
  answer is one line on `/search` and rows in the header's list, and shows only
  when there is one. A search that already has results looks a gene up only
  where the other words are the whole of a genome's name, or "human herpesvirus"
  would read four indexes for nothing. 137 of the 239 UCSC configs have no name
  index, and the line says so rather than that they lack the gene.
- A dbSNP id, `rs334` or `hg19 rs334`, is a place too: NCBI's esummary gives its
  position on GRCh38 and GRCh37, and the launch highlights that base, since
  dbSNP draws hundreds in the same window.
- "king cobra" was answered `No gene named "cobra" in bCotChi1.hap2`, the king
  quail. A word with no digit and no two capitals is now read as part of a
  genome's name until the gene is found (`wordsOfName`, `SearchPage.tsx`).
- A binomial typed whole puts that taxon's rows first (`taxaNamed`,
  `searchScoring.ts`). Before 2027-01-01, 31 of the 5,102 animals, plants and
  fungi were listed under another species: "Panthera leo" gave leopards.
- A search that matches no genome is checked for a misspelling
  (`src/components/spelling.ts`): "sacharomyces" offers "saccharomyces", on
  `/search` and in the header's list. Until 2026-12-29 it offered to look the
  word up as a gene or to ask UCSC for a genome we host. The words come from the
  names in the search index, so there is no dictionary to keep. It runs only
  when nothing matches, since it reads every name.
- `robots.txt` blocks the crawlers that take the whole site, 130,000 pages a
  pass, for what the traffic costs. Agents that fetch a page because someone
  asked (ChatGPT-User, Claude-User) are let in (Colin, 2026-12-25).
- The accession and UCSC genome pages share a layout: a list of facts ending in
  an "Open in" row of plain links, then folds. Colin chose the links over
  outlined buttons (2026-12-24). The Files row comes from the config the JBrowse
  link launches (`src/utils/genomeConfig.ts`). A gene box beside that link was
  built and taken out before it shipped: it read as a step the visitor had to
  fill in, and JBrowse has its own search. A "Compare with" row of links to
  /synteny was turned down too (2027-01-02): a reader who wants it goes there.
- `src/pages/recently-updated/` has one server-rendered page per GenArk category
  (`[category].astro`) plus the all-categories `index.astro`, linked as tabs.
  The index page forwards the old `?category=` links to the category's page.
- `src/recentlyUpdated.json` is build-time generated data for the
  recently-updated page, from `genark2jbrowse/hubFirstSeen.json`. The generator
  writes only each category's newest 500, the rows the pages show.
- `src/pages/ucsc/launch.astro` turns a UCSC `hgTracks?db=…&position=…` query
  into a JBrowse launch on `/ucsc/<db>/config.json`, opening the
  defaultSession's tracks (read from `configs-minimal/`) plus any
  `<track>=pack`.
  - A relative UCSC link resolves against the JBrowse app's page and 404s, so
    hubtools' `ucscFormatDetails` (`ucscDetailLinks.ts`) points such links at
    this page. That covers links inside a data column (NCBI Orthologs' `url`)
    and trackDb `url`/`urls`, which it turns into details-panel links the way
    hgc does (kent's `replaceInUrl` and `printIdOrLinks`). A comma list stays
    unlinked, since jexl has no map.
  - `enhanceConfigObject`'s `ucscDb` option turns the trackDb links on and sets
    `$D`: the db for a UCSC config, and for a GenArk config the accession, which
    UCSC uses as the hub's db name.
  - The NCBI GFF tracks have no trackDb, so `addNcbiGffLinks` (`ncbiGff.ts`)
    links their GeneID and transcript accessions from the attributes in the GFF
    file.
  - A `formatDetails` callback receives the feature as a plain object, so it
    reads `feature.url`. `get(feature,…)` throws there, and the details panel
    shows an error in place of its contents.
- `astroBuild.sh` runs `astro build` and replaces its per-route log lines with a
  counter. Astro logs one line per generated route at info level
  (`core/build/generate.js`, `logRenderTime`), and its only option to stop them
  is `--silent`, which would also drop the vite warnings and the build summary.
  This site has one route per GenArk accession, so on 2026-09-09 those lines
  were **129,261 of run.sh's 130,796**, 98.8% of a full pipeline log. They
  buried every line the pipeline itself wrote and made each `logs/run_*.log`
  ~50MB. The filter matches only the route lines, so errors pass through, and a
  build that dies mid-generation still reports how far it got.
- `taxonomyBuilder/` runs one `build_taxonomy.py` process for all 19 categories.
  The script parses `nodes.dmp` + `names.dmp` (477MB, 2.6s) before it can build
  anything, and those files cannot change between two categories of the same
  run, so the old per-category loop spent ~50s re-reading them. One process took
  the build from **52.9s to 4.7s**, with all 19 `.newick` files byte-identical.
  The script still takes each category as a separate `--input`/`--output` pair
  and continues past one it cannot build, so a bad input costs one tree, and the
  other 18 still build.
- `taxonomyBuilder/fetchTaxdump.sh` refreshes `nodes.dmp`, `names.dmp` and
  `merged.dmp` once they are 30 days old (`TAXDUMP_MAX_AGE_DAYS`), for both
  `generate_taxonomy.sh` and `generateTaxonomyFilter.ts`. Each consumer used to
  download only a missing file, so ada built from a 2025-10-12 dump until
  2026-10-27 and put 209 taxa under the root as `Unknown_<id>`, outside every
  /search clade filter; a fresh dump left 2. `merged.dmp` maps a retired id that
  hub metadata still quotes to its surviving one. A failed refresh keeps the
  stale copy with a warning.
- `astroBuild.sh` ends with `checkBuiltLinks.mjs`, which reads every page in
  `dist/` (133,116 pages, 7 s on ada) and fails on a same-site `href` to a file
  `dist/` lacks or to a page without its trailing slash. Each slash-less link
  costs a CloudFront redirect; on 2026-10-27 the footer's `/about` was one on
  every page, among 59 such targets.
