#!/bin/bash
# Publishes the pangenome graph configs to the jbrowse.org bucket. They live
# there, not on genomes.jbrowse.org, because jbrowse-web fetches `?config=` from
# the visitor's browser and our site sends no CORS headers; the bucket does.
#
# The stamp beside each file is a byte-exact copy of what was last uploaded
# (see upload_if_changed in lib/common.sh), so a run that changes nothing
# neither uploads nor invalidates. `.oxfmtrc.json` must keep ignoring the stamp.
set -euo pipefail
cd "$(dirname "$0")"
source ../../lib/common.sh

# Two sessions upload from their own checkouts, so before sending anything this
# compares what is live with what this checkout last knew to be live, its
# stamps. A file that is neither the stamp's bytes nor this checkout's was
# uploaded by someone else, and uploading would put an older version over it
# (2026-12-21: edbaf01's configs went over c1694eb's seconds after they did).
#
#   ./upload.sh --check          compare only
#   UPLOAD_OVER_LIVE=1 ./upload.sh   replace the live files that differ
#
# It also refuses a config that starts to read a graph file, one that its stamp does not
# name, where that file is out of date, is not hosted or has no row in hosted-files.tsv
# (scripts/checkHostedFiles.mjs). A file that goes out of date where it is read already
# stops nothing.
#
#   UPLOAD_OUT_OF_DATE=1 ./upload.sh upload such a config all the same
check_only=0
case "${1:-}" in
'') ;;
--check) check_only=1 ;;
*)
  echo "usage: [UPLOAD_OVER_LIVE=1] $0 [--check]" >&2
  exit 2
  ;;
esac

# before the comparison below, which can take stamps away
if [ "$check_only" = 0 ] && [ -z "${UPLOAD_OUT_OF_DATE:-}" ] && ! node ../../scripts/checkHostedFiles.mjs --upload >&2; then
  {
    echo "pangenome upload: refusing. A config would start to read graph files, and the check"
    echo "above did not pass them. UPLOAD_OUT_OF_DATE=1 uploads it all the same."
  } >&2
  exit 1
fi

# Sidecars FIRST, and the order is load-bearing rather than tidy. A config's
# assembly block names its `chrom.sizes` relatively, so jbrowse-web resolves it
# against the config's own url; a config published ahead of its sidecars names
# objects that 404, and `loadPre()` fetches sequence regions and aliases in one
# Promise.all, so one 404 fails the whole assembly rather than costing a track.
# The reverse order is inert: an uploaded sidecar nothing references yet. The
# haplotype gene files under hprc-grch38/genes/ are the same kind of object and
# too big for git, so buildHprcGenes.sh publishes them, and has to run first.
#
# `<name>/` beside `<name>.json` is the directory of them, mirroring the bucket
# prefix the config is published under. The glob skips dotfiles, which is what
# keeps each sidecar's own stamp from being uploaded beside it.
# One line a file: the file, its key under pangenome/, its stamp.
uploads() {
  local dir name f base
  for dir in */; do
    name="${dir%/}"
    [ -f "$name.json" ] || continue
    for f in "$name"/*; do
      [ -f "$f" ] || continue
      base="$(basename "$f")"
      printf '%s\t%s\t%s\n' "$f" "$name/$base" "$name/.$base-uploaded"
    done
  done
  for f in *.json; do
    name="${f%.json}"
    printf '%s\t%s\t%s\n' "$f" "$name/config.json" ".$name-uploaded.json"
  done
}

list=$(uploads)
listing=$(aws s3api list-objects-v2 --bucket jbrowse.org --prefix pangenome/ --query 'Contents[].[Key,ETag]' --output text)
declare -A live sum
while IFS=$'\t' read -r key etag; do
  etag="${etag//\"/}"
  [[ "$etag" =~ ^[0-9a-f]{32}(-[0-9]+)?$ ]] && live["${key#pangenome/}"]="$etag"
done <<<"$listing"
if [ "${#live[@]}" = 0 ]; then
  echo "pangenome upload: the bucket listing named no object under pangenome/; not uploading blind." >&2
  exit 1
fi
while read -r md5 f; do
  sum["$f"]="$md5"
done < <(cut -f1,3 <<<"$list" | tr '\t' '\n' | while IFS= read -r f; do [ ! -f "$f" ] || printf '%s\0' "$f"; done | xargs -0 md5sum)

moved=()
while IFS=$'\t' read -r f key stamp; do
  now="${live[$key]:-}"
  # no stamp and nothing live is a new file, and a multipart ETag is no md5
  if [ "$now" = "${sum[$f]}" ] || [ "$now" = "${sum[$stamp]:-}" ] || [[ "$now" == *-* ]]; then
    continue
  fi
  moved+=("$f")
  # the stamp no longer says what is live, so it must not skip the upload
  if [ "$check_only" = 0 ] && [ -n "${UPLOAD_OVER_LIVE:-}" ]; then
    rm -f "$stamp"
  fi
done <<<"$list"

if [ "${#moved[@]}" -gt 0 ] && { [ "$check_only" = 1 ] || [ -z "${UPLOAD_OVER_LIVE:-}" ]; }; then
  {
    echo "pangenome upload: refusing. These are live in a version this checkout has not seen:"
    printf '  %s\n' "${moved[@]}"
    echo "Another checkout uploaded them. Pull main, which carries its stamps, and run this again. If main"
    echo "is current and holds what should be live, UPLOAD_OVER_LIVE=1 replaces them."
  } >&2
  exit 1
fi
if [ "$check_only" = 1 ]; then
  echo "pangenome upload: every live file is one this checkout knows"
  exit 0
fi

# Each stamp is written as its file lands, so a run that dies before the
# invalidation below leaves this marker to say one is owed.
UPLOAD_MARKER=.upload-incomplete
changed=$(begin_upload "$UPLOAD_MARKER")
failed=0
while IFS=$'\t' read -r f key stamp; do
  n=$(upload_if_changed "$f" "s3://jbrowse.org/pangenome/$key" "$stamp" </dev/null) || {
    failed=1
    continue
  }
  if [ "$n" = 1 ]; then
    echo "uploaded $f"
    changed=1
  fi
done <<<"$list"

# `/pangenome/*`, NOT `/pangenome/*/config.json`, and the difference is silent.
# CloudFront requires the `*` to be the LAST character of an invalidation path;
# a mid-path wildcard is accepted, reports Status: Completed, and matches
# nothing. Measured 2026-09-09: after the publish that fixed a 404 bovine config
# and a stale hprc one, the mid-path invalidation completed and the edge went on
# serving the previous hprc config for twenty minutes -- while the two configs
# that had never been cached read correctly, which is exactly the pattern that
# makes this look like propagation delay rather than a no-op. Every other
# `cloudfront_invalidate` call in this repo already uses a trailing wildcard.
#
# The wide path is now doing real work rather than costing nothing: the prefix
# holds the three configs plus the haplotype lanes' chrom.sizes, and a stale
# cached sidecar beside a fresh config is the same desynchronization the
# two-phase rclone sync exists to prevent.
# A failed upload does not skip the invalidation the successful ones need: their
# stamps are already written, so no later run would invalidate for them.
if [ "$changed" = 1 ]; then
  cloudfront_invalidate "/pangenome/*"
else
  echo "pangenome configs unchanged"
fi
rm -f "$UPLOAD_MARKER"
exit "$failed"
