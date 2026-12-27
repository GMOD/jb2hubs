#!/bin/bash
#
# lib/textIndex.sh
#
# Builds the trix text index for each line on stdin, which both pipelines'
# config builds print for a config whose index is missing, older than the files
# it covers, or stamped under another policy or text-indexing-core:
#
#   <config dir>\t<trackIds>\t<attributes, or ->\t<index name>\t<stamp>
#
# An assembly's tracks go in one pass, because --tracks REPLACES its aggregate
# index rather than adding to it. The attributes are for a track that carries no
# policy of its own in its textSearching slot, which `jbrowse text-index` reads
# first: hence it runs after the config is written. It also rewrites config.json
# in its own layout, which formatConfigs.ts puts back.
#
# The stamp goes to trix/indexed.hash only once the index is written, so a
# failed job is retried on the next run. An empty .ix is a written index: a GFF
# whose rows are all excluded types (411 viral hubs carrying only CDS and region
# rows) indexes nothing.
#
# Usage: ... | lib/textIndex.sh <jobs>, few of them where the GFFs are large:
# text-index is memory-hungry

set -euo pipefail

source "$(dirname "$0")/common.sh"

text_index() {
  set -eo pipefail
  local dir="$1" tracks="$2" attributes="$3" name="$4" stamp="$5" policy=()
  [ "$attributes" = - ] || policy=(--attributes "$attributes")
  "$JBROWSE_CLI" text-index --force --quiet --out "$dir" --tracks "$tracks" \
    "${policy[@]}" >/dev/null
  if [ -f "$dir/trix/$name.ix" ]; then
    printf '%s\n' "$stamp" >"$dir/trix/indexed.hash"
  else
    echo "text_index: $dir/trix/$name.ix is missing; leaving it unstamped" >&2
    return 1
  fi
}
export -f text_index

INDEX_LIST=$(mktemp)
trap 'rm -f "$INDEX_LIST"' EXIT
cat >"$INDEX_LIST"

count=$(grep -c . "$INDEX_LIST" || true)
if [ "$count" -eq 0 ]; then
  echo "Every text index is current"
else
  echo "Text indexing $count config(s)..."
  run_parallel_reporting --refuse-if-all-fail 'text index' "-j$1" --colsep '\t' text_index '{1}' '{2}' '{3}' '{4}' '{5}' <"$INDEX_LIST"
  cut -f1 "$INDEX_LIST" | sed 's|$|/config.json|' |
    node "$(dirname "$0")/../scripts/formatConfigs.ts"
fi
