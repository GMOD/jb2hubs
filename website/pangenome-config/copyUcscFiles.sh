#!/bin/bash
# Copies the UCSC files the pangenome configs read (reference 2bits, their
# chrom.sizes and aliases, a few bigBeds) to our bucket, so that neither a
# launch nor the deploy's browser checks depend on hgdownload, which refuses a
# host for hours after a burst (agent-docs/reference/TRACK_URL_CHECKS.md).
#
# The configs are the list: https://jbrowse.org/demos/ucsc/<path> is
# https://hgdownload.soe.ucsc.edu/<path>. A file already in the bucket is left
# alone. Files come one at a time, and none while hgdownload is refusing us.
# Prints a hosted-files.tsv row for each file copied.
#
#   ./copyUcscFiles.sh <work dir>
set -euo pipefail
work=$(realpath "${1:?usage: $0 <work dir>}")
cd "$(dirname "$0")"
source ../../lib/common.sh

ours=https://jbrowse.org/demos/ucsc
grep -ohE "$ours/[^\"]+" ./*.json | sort -u | while IFS= read -r url; do
  path=${url#"$ours/"}
  if aws s3api head-object --bucket jbrowse.org --key "demos/ucsc/$path" >/dev/null 2>&1; then
    echo "have $path" >&2
    continue
  fi
  if ! hgdownload_answering; then
    echo "hgdownload is refusing this host; stopped before $path" >&2
    exit 1
  fi
  file="$work/$path"
  source="https://hgdownload.soe.ucsc.edu/$path"
  mkdir -p "$(dirname "$file")"
  # curl fails a body shorter than its Content-Length, so a cut-off copy stops
  # here; -R keeps UCSC's date.
  if ! curl -fsS -R --connect-timeout 20 --speed-limit 10000 --speed-time 60 -o "$file.part" "$source"; then
    mark_hgdownload_refusing
    echo "could not fetch $source" >&2
    exit 1
  fi
  mv "$file.part" "$file"
  aws s3 cp --only-show-errors "$file" "s3://jbrowse.org/demos/ucsc/$path" >&2
  printf 'ucsc\t%s\t%s\t%s\t%s\t%s\tUCSC\tcopyUcscFiles.sh\t%s\t\tcopied unchanged\n' \
    "$url" "$(stat -c %s "$file")" "$(date -u -r "$file" '+%a, %d %b %Y %H:%M:%S GMT')" \
    "$(sha256sum "$file" | cut -d' ' -f1)" "$source" "$(date -u +%F)"
  sleep 5
done
