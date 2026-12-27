#!/bin/bash
# Holds a callset of one allele a record to the haplotypes' own contigs, with the graph's list of
# moved copies: movedCopyAlleles.py says what is taken out. mcSvCallset.sh runs it where a graph has
# a list, and format v7 of the human table is v6 put through it.
#
# Usage: movedCopyAlleles.sh IN.vcf.gz LIST.bed.gz GRAPH.walks.gz OUT.vcf.gz [WHY.tsv.gz]
#   GRAPH.walks.gz  a file, with its .idx beside it. The list has to be made for it
#   WHY.tsv.gz      gets a line a genotype taken away
#   JOBS            sequences at once (default 3). One of human's takes up to 2 GB
# Needs g++, zlib, python3, bcftools, bgzip and tabix.
set -euo pipefail
CODE="$(cd "$(dirname "$0")" && pwd)"
IN="$1" LIST="$2" WALKS="$3" OUT="$4" WHY="${5:-}"

tag() { grep -oE "$1:Z:[^[:space:]]+" | head -1; }
made_for=$(gzip -dc "$LIST" | sed -n 2p | tag graph)
graph=$(head -1 "$WALKS.idx" | tag graph)
[ -n "$graph" ] && [ "$made_for" = "$graph" ] || {
  echo "$LIST is of $made_for, and $WALKS of $graph" >&2
  exit 1
}

WORK=$(mktemp -d "$OUT.XXXXXX")
trap 'rm -rf "$WORK"' EXIT
g++ -O2 -std=c++20 -o "$WORK/runs" "$CODE/movedCopies/runs.cpp" -lz

hold() {
  set -euo pipefail
  local c=$1 path
  path=$(cut -f1 "$WALKS.idx" | grep -m1 "#$1\$")
  bcftools query -r "$c" -f '%ID\n' "$IN" | { grep -oE '[<>][0-9]+' || true; } | tr -d '<>' |
    "$WORK/runs" "$WALKS" "$path" >"$WORK/$c.runs"
  bcftools view --no-version -r "$c" "$IN" |
    python3 -I "$CODE/movedCopyAlleles.py" "$LIST" "$WORK/$c.runs" "$WORK/$c.why" 2>"$WORK/$c.said" |
    bcftools +fill-tags --no-version -Oz -o "$WORK/$c.vcf.gz" -- -t AC,AF,AN,NS || {
    echo "$c: $(cat "$WORK/$c.said")" >&2
    return 1
  }
  rm "$WORK/$c.runs"
}
export -f hold
export CODE IN LIST WALKS WORK
tabix -l "$IN" >"$WORK/chroms.txt"
xargs -P "${JOBS:-3}" -n 1 bash -c 'hold "$@"' _ <"$WORK/chroms.txt"

sed "s#^#$WORK/#; s#\$#.vcf.gz#" "$WORK/chroms.txt" >"$WORK/parts.txt"
bcftools concat --no-version --naive -f "$WORK/parts.txt" -Oz -o "$WORK/out.vcf.gz"
tabix -p vcf "$WORK/out.vcf.gz"
if [ -n "$WHY" ]; then
  sed "s#^#$WORK/#; s#\$#.why#" "$WORK/chroms.txt" | xargs cat | bgzip >"$WHY"
fi
mv "$WORK/out.vcf.gz" "$OUT"
mv "$WORK/out.vcf.gz.tbi" "$OUT.tbi"
sed "s#^#$WORK/#; s#\$#.said#" "$WORK/chroms.txt" | xargs cat |
  awk -F'\t' '{ n[$1] += $2 } END { for (what in n) printf "%s: %d\n", what, n[what] }' | sort
