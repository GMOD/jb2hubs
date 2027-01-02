#!/bin/bash
#
# make.sh
#
# Main build script for genark2jbrowse.
#
# Usage:
#   ./make.sh                 # Process every hub (only stale outputs are rebuilt)
#   ./make.sh --reprocess-all # Re-derive everything from cached downloads
#   ./make.sh --configs-only  # Rebuild configs from what is on disk, nothing else
#
# There is no "new hubs only" mode any more. Every phase below is gated per
# file -- a GFF is downloaded when absent, processed when newer than its
# output, chain files probed once per hub, a config written when its text
# changed -- so visiting all 52,000 hubs costs a couple of minutes on a warm
# tree, and a converter change reaches every config without a stamp deciding
# whether to escalate. The old mode needed a repo-level pipeline hash to catch
# exactly that case, and lost its work list when a run died.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
source "$SCRIPT_DIR/common.sh"
# For pif_stamp_current: the liftOver gate below compares the stamp's contents,
# not its presence, so a PIF format bump re-probes and rebuilds the PIFs.
source "$SCRIPT_DIR/../lib/chainpif.sh"
cd "$SCRIPT_DIR"

# Parse arguments. --all, --reprocess-all and --help are handled by parse_flags;
# --all is accepted for compatibility and changes nothing here (parse_flags sets
# PROCESS_ALL, which only ucsc2jbrowse reads).
EXPLAIN=false
USAGE="Usage: $0 [OPTIONS]

Every run visits every hub; each phase rebuilds only what is missing or stale.
The oldest slice of stale NCBI metadata is re-fetched as well, so upstream
changes trickle in without a full --reprocess-all.

Options:
  (default)        Rebuild whatever is stale"
handle_flag() { return 1; }
parse_flags "$@"

# Refuse to derive anything with a bgzip that would emit different bytes than
# the corpus holds -- see assert_bgzip_toolchain in lib/common.sh. Checked before
# any derivation runs, because the damage is done by the time output exists.
assert_bgzip_toolchain

if [ "$EXPLAIN" = true ]; then
  echo
  echo "=== genark2jbrowse --explain ====================================="
  echo
  echo "Every run visits every hub. Nothing here is decided by a stamp: each"
  echo "phase is gated per file, so what a run rebuilds is whatever is missing"
  echo "or older than its inputs, plus any new accession the hub list names."
  if [ -n "${REPROCESS:-}" ]; then
    echo "  --reprocess-all: every derived file and config is rebuilt from"
    echo "  cached downloads, and every text index redone."
  fi
  echo "  $(find "$SCRIPT_DIR/../hubs" -name config.json 2>/dev/null | grep -c . || true) hub configs on disk."
  echo
  exit 0
fi

ALL_META_FILE=$(mktemp)
NEEDS_INDEX_FILE=$(mktemp)
UPSTREAM_HUB_LIST=$(mktemp)
STALE_HUB_TXT=$(mktemp)
trap 'rm -rf "$ALL_META_FILE" "$NEEDS_INDEX_FILE" "$UPSTREAM_HUB_LIST" "$STALE_HUB_TXT" "${CHAIN_MANIFEST:-}"' EXIT

# Phase 4, also the whole of --configs-only, which asks hgdownload for nothing.
build_configs() {
  log "Listing the hub files in UCSC's Amazon bucket..."
  # run.sh's summary reports the marker
  rm -f .bucket-listing-kept
  if ! node src/listBucketHubs.ts .bucketHubs.txt.gz; then
    if [ ! -f .bucketHubs.txt.gz ]; then
      log "No listing of UCSC's bucket to build from; run 'node src/listBucketHubs.ts .bucketHubs.txt.gz' in genark2jbrowse/ once it answers"
      exit 1
    fi
    log "The listing failed; building from the last one"
    touch .bucket-listing-kept
  fi
  log "Finding a gene to open each hub at..."
  node src/deriveOpeningRegions.ts <"$ALL_META_FILE"
  node src/deriveBucketOpenings.ts <"$ALL_META_FILE"
  log "Building configs..."
  node src/buildConfigsBatch.ts "$@" <"$ALL_META_FILE" >"$NEEDS_INDEX_FILE"

  log "Text indexing NCBI GFF tracks..."
  ../lib/textIndex.sh 16 <"$NEEDS_INDEX_FILE"
}

list_hubs() {
  fd '^meta\.json$' hubs >"$ALL_META_FILE"
  log "Found $(wc -l <"$ALL_META_FILE") hub assemblies"
}

if [ "$CONFIGS_ONLY" = true ]; then
  list_hubs
  build_configs
  node src/moveMouseStrainsToBucket.ts
  log "Configs rebuilt from the files on disk"
  exit 0
fi

# A failed chunk leaves its hub.txt files stale, so the next run lists and
# fetches them again.
refresh_hub_txt_files() {
  local failed=0
  rsync_files_from_chunked "$1" rsync://hgdownload.soe.ucsc.edu/hubs/ hubs/ || failed=$?
  if [ "$failed" -gt 0 ]; then
    log "$failed hub.txt chunk(s) failed to refresh; those hubs refresh next run"
  fi
}

# --- Phase 1: Download hub list and hub.txt files ---

UPSTREAM=true
if ! hgdownload_answering; then
  log "hgdownload refused us within the last hour ($HGDOWNLOAD_BACKOFF_FILE); building from the hubs on disk"
  UPSTREAM=false
fi

# hgdownload's daily manifest of every GenArk path, kept from the last run that
# fetched it whole. It lands truncated now and then, while UCSC regenerates it;
# the listing below can read an older copy, the chain probe only today's.
GENARK_FILE_LIST="$SCRIPT_DIR/.genArkFileList.txt.gz"
FRESH_FILE_LIST=false
GENARK_FILE_LIST_URL=https://hgdownload.soe.ucsc.edu/hubs/genArkFileList.txt.gz
if [ "$UPSTREAM" = true ]; then
  manifest_rc=0
  curl -fsS --connect-timeout 30 --max-time 300 -o "$GENARK_FILE_LIST.tmp" "$GENARK_FILE_LIST_URL" || manifest_rc=$?
  note_hgdownload_refusal "$GENARK_FILE_LIST_URL" curl "$manifest_rc"
  if [ "$manifest_rc" -eq 0 ] && gzip -t "$GENARK_FILE_LIST.tmp"; then
    mv "$GENARK_FILE_LIST.tmp" "$GENARK_FILE_LIST"
    FRESH_FILE_LIST=true
  fi
  rm -f "$GENARK_FILE_LIST.tmp"
  if hgdownload_resting; then
    log "hgdownload is refusing us; building from the hubs on disk"
    UPSTREAM=false
  fi
fi

log "Downloading list of hubs..."
node src/downloadHubList.ts

# A hub.txt was fetched once and never again, so tracks, labels and liftOver
# chains UCSC adds to an existing hub never reached its config (measured
# 2026-09-01: about a quarter of the hub.txt files upstream had changed since
# we fetched them). Refreshed in three steps, one rsync connection each way:
# list every hub.txt upstream with its size and mtime (~12s: hgdownload's own
# genArkFileList.txt.gz names the accessions, so rsync stats the paths we read
# instead of traversing the tree), copy the ones that differ from the local
# file (rsync -t leaves upstream's mtime on the copy, so the next listing sees
# them as current), and re-probe the chain directory of any hub whose hub.txt
# content moved. A failed listing skips the refresh rather than guessing.
log "Listing upstream hub.txt files..."
if [ "$UPSTREAM" = true ] && ./listUpstreamHubs.sh "$UPSTREAM_HUB_LIST" "$GENARK_FILE_LIST"; then
  export UPSTREAM_HUB_LIST
  log "Refreshing hub.txt files that changed upstream..."
  node src/staleHubTxt.ts "$UPSTREAM_HUB_LIST" >"$STALE_HUB_TXT"
  if [ -s "$STALE_HUB_TXT" ]; then
    refresh_hub_txt_files "$STALE_HUB_TXT"
  fi
else
  log "Upstream listing failed; existing hub.txt files are not refreshed this run"
  unset UPSTREAM_HUB_LIST
fi
# A modified hub.txt loses its chain-probe stamp only when its liftOver lines
# moved: the rest of a refresh (comments, taxId) names no chain. Unconditional,
# so a run that copied hub.txt files and died before this point still has them
# re-probed by the next one. `$1 ~ /M/` rather than `== "M"`: porcelain's
# status is two columns, and a staged-and-modified hub.txt reads `MM`.
git -C .. status --porcelain -- ':(glob)hubs/**/hub.txt' |
  awk '$1 ~ /M/ { print $2 }' |
  while read -r hub_txt; do
    if ! diff -q <(git -C .. show "HEAD:$hub_txt" | grep '^liftOver' || true) \
      <(grep '^liftOver' "$hub_txt" || true) >/dev/null; then
      rm -f "${hub_txt%/hub.txt}/liftOver/.checked"
    fi
  done

# Fetches hubs with no hub.txt yet, and reports hubs the assembly list names
# that the walk above did not find (their configs name files that 404).
log "Downloading hub.txt files..."
node src/downloadHubs.ts >/dev/null

# --- Phase 2: Fetch metadata ---

# buildNcbiQueue.ts decides what to fetch: assemblies with no ncbi.json yet,
# plus a bounded, oldest-first slice of already-fetched ones whose metadata has
# aged out (see fetchNcbiMetadata.sh). This trickle keeps NCBI metadata fresh
# on ordinary runs, so picking up upstream changes (status flips,
# re-annotation, new fields) does not need a full --reprocess-all.
log "Fetching NCBI metadata..."
./fetchNcbiMetadata.sh

log "Processing hub JSON data..."
node src/processHubJson.ts

log "Generating category index..."
node src/generateCategoriesJson.ts

log "Processing UCSC list data..."
node src/processUcscList.ts

list_hubs

# --- Phase 3: Per-hub data files (nothing here touches config.json) ---

log "Downloading NCBI GFF files..."
mkdir -p gff
./downloadNcbiGff.sh

log "Processing NCBI GFF files..."
mkdir -p bgz
./processGffFiles.sh

log "Deriving genetic codes from NCBI GFF files..."
./deriveGeneticCodes.sh

log "Deriving circular sequences from NCBI GFF files..."
./deriveCircularSeqids.sh

# GCA hubs have no NCBI GFF, so their gene search is built from xenoRefGene's
# RefSeq accessions mapped to symbols. Before the config build, which gives a
# hub the trix entry only once its index exists.
log "Building xenoRefGene gene-symbol indexes for GCA hubs..."
./xenoSymbolIndex.sh <"$ALL_META_FILE"

# Each hub's liftOver directory is probed for chain files once, recorded by its
# .checked stamp, which names the PIF format the PIFs were written in. The gate
# reads it rather than testing for the file: gating on presence alone (which is
# what this did until 2026-09-02) pinned all 52,720 hubs to whichever CLI first
# visited them, and the 5.0 coarse tier reached none of them. REBUILD_PIFS forces
# it.
log "Processing liftOver chain files and creating PIFs..."
# hgdownload's manifest already names every chain, so a hub's directory is not
# listed over HTTP, which hgdownload throttles. Only today's manifest: a hub
# probed against an older one is stamped without the chains added since. With
# none, or one naming under 500 chains, no hub is probed this run; listing
# every hub's directory instead, on 2026-12-09, helped get us refused for hours.
CHAIN_MANIFEST=$(mktemp)
# In this shell, so the memo reaches the pipeline's subshells and every job.
load_pif_format
if [ "$FRESH_FILE_LIST" = false ] ||
  ! zcat "$GENARK_FILE_LIST" |
  awk -F/ '$6 == "liftOver" && $7 ~ /\.over\.chain\.gz$/ { print $5 "\t" $7 }' \
    >"$CHAIN_MANIFEST" ||
  [ "$(wc -l <"$CHAIN_MANIFEST")" -lt 500 ]; then
  log "No usable chain manifest from hgdownload this run; liftOver chains are probed next run"
elif [ -n "${REBUILD_PIFS:-}" ]; then
  export CHAIN_MANIFEST
  run_hgdownload_jobs 'chain PIFs' './createChainTrackPifs.sh {}' <"$ALL_META_FILE"
else
  export CHAIN_MANIFEST
  # An `if` rather than a `&&`: the loop's exit status is its last iteration's,
  # so a `&&` whose test fails on the final hub would fail the pipeline under
  # pipefail.
  while IFS= read -r meta; do
    if ! pif_stamp_current "${meta%/meta.json}/liftOver/.checked"; then
      echo "$meta"
    fi
  done <"$ALL_META_FILE" | run_hgdownload_jobs 'chain PIFs' './createChainTrackPifs.sh {}'
fi

log "Fetching taxon-level images (Wikidata + Wikipedia)..."
node src/getTaxonImages.ts

log "Copying taxon images to accession directories..."
node src/copyTaxonImages.ts

# --- Phase 4: Build configs, one pass per hub ---
#
# src/buildConfigsBatch.ts assembles each config.json in memory from hub.txt,
# the GFF/codes/PIF files above and genArkExtensions/, enhances it, and writes
# it once, already in the tree's committed format. It used to be seven
# read-modify-write passes by five tools (generate, `jbrowse add-track`,
# `jbrowse text-index`, two jq splices, extensions, chain tracks, enhance), each
# leaving a half-built config on disk between them. The hub directories it
# prints are the ones whose text index is missing, older than the GFF, or
# stamped under another indexing policy or text-indexing-core
# (hubtools/src/textIndexStamp.ts).

if [ "$UPSTREAM" = true ]; then
  build_configs --fetch-sidecars
else
  build_configs
fi

# --- Phase 5: Mouse strain assemblies ---
# Mouse strain hubs change very rarely; skip unless the stamp is older than 30 days.

MOUSE_STRAIN_STAMP=".mouse_strain_stamp"
MOUSE_STRAIN_MAX_AGE_DAYS=30
run_mouse_strains=true
age_days=0 # set by stamp_age_days below

if [ -z "${REPROCESS:-}" ] && stamp_age_days age_days "$MOUSE_STRAIN_STAMP" &&
  [ "$age_days" -lt "$MOUSE_STRAIN_MAX_AGE_DAYS" ]; then
  log "Skipping mouse strain processing (last run ${age_days} day(s) ago, threshold: ${MOUSE_STRAIN_MAX_AGE_DAYS} days)"
  run_mouse_strains=false
elif ! hgdownload_answering; then
  # The strains' hub.txt is read from hgdownload, and a read it refuses would end
  # the run with every config already built. The stamp stays old, so the next run
  # takes the phase up.
  log "Skipping mouse strain processing: hgdownload refused us within the last hour ($HGDOWNLOAD_BACKOFF_FILE)"
  run_mouse_strains=false
fi

if [ "$run_mouse_strains" = true ]; then
  log "Processing UCSC mouse strain assemblies..."
  node src/processMouseStrainsHub.ts

  log "Adding mm10 synteny tracks to mouse strain configs..."
  node src/createMouseStrainsChainTracks.ts
  node src/moveMouseStrainsToBucket.ts

  log "Generating Ensembl mouse strains portal..."
  node src/processEnsemblMouseStrainsPortal.ts

  touch "$MOUSE_STRAIN_STAMP"
fi

log "Done processing all hubs"
