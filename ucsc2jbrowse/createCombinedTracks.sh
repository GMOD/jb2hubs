#!/bin/bash
#
# createCombinedTracks.sh
#
# Writes <db>/combined/<composite>-<type>.bed.gz for each family in
# combinedTracks/<db>.json: the composite's bigBed subtracks, as trackDb lists
# them on this run, rsynced from hgdownload's /gbdb/ into <db>/gbdb/ under the
# downloads directory (a top-level gbdb/ would read as an assembly to
# list_assembly_dirs), and dumped into one
# tabix-indexed BED with a `source` column. A family drawn by its edges
# (src/combinedEdges.ts) also gets <composite>-<type>.share.bed.gz and
# .groups.json, and where its spec asks .summary.bed.gz (src/sharedBoundaries.ts)
# and .domains.bed.gz (src/sharedDomains.ts).
# A family rebuilds when a source file, the source list or this
# code changes.
#
# Usage: ./createCombinedTracks.sh [--skip-download]

set -euo pipefail

source "$(dirname "$0")/common.sh"
cd "$(dirname "$0")"

SKIP_RSYNC=false
if [ "${1:-}" = --skip-download ]; then
  SKIP_RSYNC=true
fi
CODE=(createCombinedTracks.sh src/combinedTracks.ts src/combinedEdges.ts
  src/sharedBoundaries.ts src/sharedDomains.ts)

combined_bed() {
  local tmp rc=0
  tmp=$(mktemp)
  node src/combinedTracks.ts "$@" >"$tmp" || rc=$?
  if [ "$rc" -eq 0 ]; then
    head -n 1 "$tmp"
    tail -n +2 "$tmp" | sort -S 2G -k1,1 -k2,2n || rc=$?
  fi
  rm -f "$tmp"
  return "$rc"
}

# The caller stamps the family after all of them, so a run that stops between
# them builds them again
write_family() {
  local out="$1" edges="$2" base
  shift 2
  base="${out%.bed.gz}"
  write_indexed_gz_from "$out" bed combined_bed combine "$@" || return 1
  if [ -n "$edges" ]; then
    write_indexed_gz_from "$base.share.bed.gz" bed combined_bed share "$@" || return 1
    if [[ "$edges" == *summary* ]]; then
      write_indexed_gz_from "$base.summary.bed.gz" bed combined_bed summary "$@" || return 1
    fi
    if [[ "$edges" == *domains* ]]; then
      write_indexed_gz_from "$base.domains.bed.gz" bed combined_bed domains "$@" || return 1
    fi
    if ! node src/combinedTracks.ts groups "$@" >"$base.groups.json.tmp"; then
      rm -f "$base.groups.json.tmp"
      return 1
    fi
    mv "$base.groups.json.tmp" "$base.groups.json"
  fi
}

combine_family() {
  local db="$1" tracks_json="$2" list="$3" key="$4" gbdb_dir="$5" out members edges
  out="$UCSC_BUILT_DIR/$db/combined/$key.bed.gz"
  members=$(mktemp)
  awk -F'\t' -v k="$key" '$1 == k' "$list" >"$members"
  edges=$(awk -F'\t' 'NR == 1 { print $4 }' "$members")
  local sources=()
  mapfile -t sources < <(cut -f3 "$members" | sed "s#^#$gbdb_dir/#")
  mkdir -p "$(dirname "$out")"
  if needs_rebuild "$out" "$members" "$out.hash" "${CODE[@]}" "${sources[@]}"; then
    if write_family "$out" "$edges" "$db" "$tracks_json" "$key" "$gbdb_dir"; then
      save_rebuild_stamp "$out" "$members" "$out.hash" "${CODE[@]}" "${sources[@]}"
      log "Combined ${#sources[@]} sources into $db/combined/$key.bed.gz"
    else
      log "Combining $db's $key failed; keeping the previous file"
    fi
  fi
  rm -f "$members"
}

for spec in combinedTracks/*.json; do
  db=$(basename "$spec" .json)
  tracks_json="$UCSC_BUILT_DIR/$db/tracks.json"
  if [ ! -f "$tracks_json" ]; then
    log "$db has no tracks.json; no combined tracks for it"
    continue
  fi
  gbdb_dir="$UCSC_DOWNLOADS_DIR/$db/gbdb"
  list=$(mktemp)
  node src/combinedTracks.ts sources "$db" "$tracks_json" >"$list"
  if [ "$SKIP_RSYNC" = false ] && [ -s "$list" ]; then
    cut -f3 "$list" | sort -u >"$list.files"
    if hgdownload_resting; then
      log "hgdownload is refusing us; combining $db's copies on disk"
    elif ! rsync_ok --timeout=600 -a --files-from="$list.files" \
      rsync://hgdownload.cse.ucsc.edu/gbdb/ "$gbdb_dir/"; then
      log "rsync of $db's combined sources failed; combining the copies on disk"
    fi
    rm -f "$list.files"
  fi
  while read -r key; do
    combine_family "$db" "$tracks_json" "$list" "$key" "$gbdb_dir"
  done < <(cut -f1 "$list" | uniq)
  rm -f "$list"
done
