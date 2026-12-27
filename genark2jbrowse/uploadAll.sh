#!/bin/bash

#
# uploadAll.sh
#
# Uploads the GenArk JBrowse data to AWS S3 and invalidates the CloudFront cache.
# Uses rclone's hasher backend to cache MD5 computations for fast syncing.
#

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
source "$SCRIPT_DIR/common.sh"
cd "$SCRIPT_DIR"

echo "=== Syncing GenArk JBrowse data to S3 ==="
echo ""

UPLOAD_MARKER="$SCRIPT_DIR/.upload-incomplete"
unfinished=$(begin_upload "$UPLOAD_MARKER")

# Category index (drives the category picker in JBrowse Desktop's "available
# genomes" dialog), regenerated from hubCategories every run by make.sh so it
# can't drift out of sync with the real category list. The stamp file is
# git-tracked (same pattern as .mouse_strain_stamp) so change detection
# survives a fresh checkout, not just a persistent server disk.
echo "[1/4] Checking category index..."
categories_changed=$(upload_if_changed \
  categoryIndex/categories.json \
  s3://jbrowse.org/hubs/categories.json \
  "$SCRIPT_DIR/.categories-uploaded.json")

echo ""

# Sync hub data + tabix/CSI indexes (see rclone_sync_with_indexes for the
# cache-control rationale). The genark-hubs-hashed remote caches MD5 hashes to
# avoid slow re-hashing.
echo "[2/4] Syncing hubs (data + indexes via rclone hasher)..."
hub_changed=$(rclone_sync_with_indexes \
  genark-hubs-hashed: jbrowse-data:jbrowse.org/hubs/genark \
  --exclude "*.hash" \
  --exclude "*.xxh" \
  --exclude "*meta.json" \
  --exclude "*ncbi.json" \
  --exclude "*.notfound" \
  --exclude "*.gone" \
  --exclude "*.checked" \
  --exclude "image.json" \
  --exclude "*.tmp" \
  --exclude "hub.txt")

echo ""

# Save processed hub json, which is used for desktop
# --no-progress, not --quiet: the per-object `upload:`/`delete:` lines below are
# what s3_changed counts, and they are also the only record of what moved. What
# it drops is the "Completed 42.1 MiB/161.8 MiB ... with 12 file(s) remaining"
# ticker, which is carriage-return animation on a terminal and hundreds of
# overwritten fragments on one line in logs/run_*.log.
echo "[3/4] Syncing processed hub JSON..."
s3_log=$(mktemp)
aws s3 sync --no-progress processedHubJson s3://jbrowse.org/processedHubJson/ | tee "$s3_log"
s3_changed=$(grep -cE '^(upload|delete):' "$s3_log" || true)
rm -f "$s3_log"

echo ""

# The hub data, processedHubJson, and categories.json live under different
# prefixes, so invalidate only the prefix(es) that actually changed
# (invalidating /hubs/* would not cover a processedHubJson-only change, and
# vice versa; categories.json is one specific object, not a whole prefix).
# After an upload that did not finish, what it changed is unknown, so all three.
invalidate_paths=()
[ $((hub_changed + unfinished)) -gt 0 ] && invalidate_paths+=("/hubs/genark/*")
[ $((s3_changed + unfinished)) -gt 0 ] && invalidate_paths+=("/processedHubJson/*")
[ $((categories_changed + unfinished)) -gt 0 ] && invalidate_paths+=("/hubs/categories.json")

if [ "${#invalidate_paths[@]}" -gt 0 ]; then
  echo "[4/4] Changes detected ($hub_changed hub objects, $s3_changed processedHubJson objects, categories index changed: $categories_changed); invalidating CloudFront cache for ${invalidate_paths[*]}..."
  cloudfront_invalidate "${invalidate_paths[@]}"
  echo "1" >"$SCRIPT_DIR/.upload-changed"
else
  echo "[4/4] Nothing changed on S3; skipping CloudFront invalidation."
  echo "0" >"$SCRIPT_DIR/.upload-changed"
fi
rm -f "$UPLOAD_MARKER"

echo ""
echo "Upload complete!"
