#!/usr/bin/env bash
# Rebuilds the walk-file fixtures from their GFAs with gfa-to-tabix 5.0, in
# walk format 8, and the events file and the list of moved copies beside one, which needs bgzip.
# Usage: fixtures/build.sh <gfa-to-tabix binary>
set -euo pipefail
cd "$(dirname "$0")"
B=${1:?the gfa-to-tabix binary}
build() {
  local name=$1 gfa=$2; shift 2
  "$B" "$gfa" --walks -o "$name.tmp" "$@" > /dev/null 2>&1
  local out
  for out in "$name".tmp.*.walks.gz; do
    local sample=${out#"$name".tmp.}; sample=${sample%.walks.gz}
    mv "$out" "$name.$sample.walks.gz"
    mv "$out.idx" "$name.$sample.walks.gz.idx"
  done
}
build bubble bubble.GRCh38.gfa --refs GRCh38 --tile 65536
build ecoli_pggb ecoli_pggb.K12.gfa --refs K12 --tile 65536
build ecoli_pggb_abridged ecoli_pggb.K12.gfa --refs K12 --tile 65536 --abridge-steps 20
build reach reach.R.gfa --refs R --tile 1000
build copies copies.R.gfa --refs R --tile 1000
build unknown unknown.GRCh38.gfa --refs GRCh38 --tile 65536
build moved moved.R.gfa --refs R --tile 1000
build hole hole.R.gfa --refs R --tile 1000
# gfa-tabix's test_data/lines/forms.R.gfa: a haplotype for each kind of change
build kinds kinds.R.gfa --refs R --tile 10000 --gaps kinds.R.gaps.bed
# the haplotypes' paths, by gfa-to-tabix 6.9.0 or later
for walks in moved copies hole kinds; do
  "$B" events "$walks.R.walks.gz" -o "$walks.R.walks.gz.paths"
done
# FAR has 2000-5000 at 10000, and TURN has it in its own place, turned round
{
  echo "# graph:Z:$(grep -o 'graph:Z:[0-9a-f]*' moved.R.walks.gz.idx | cut -d: -f3) reference:Z:R"
  printf '#chrom\tstart\tend\tstretch\tcopies\thaplotypes\n'
  printf 'c\t2000\t10000\t2000-5000\t10000-10000 2000-5000\tFAR#1 TURN#1\n'
} | bgzip > moved.R.moved-copies.v1.bed.gz
