#!/bin/bash
# Makes a graph's list of moved copies: the stretches of the reference that it has some haplotypes
# skip although their own contigs have them near by. What a line says is in gfa-to-tabix's
# docs/moved-copies.md, and how a haplotype is asked in movedCopies.py.
#
# Usage: build.sh GRAPH.walks.gz GRAPH.gfa.gz REFERENCE.fa WORK [ASSEMBLIES.tsv]
#   GRAPH.walks.gz  a file, with its .idx beside it
#   GRAPH.gfa.gz    the GFA it was made from, a file or an address. Of one on a web server, which
#                   has to be bgzipped, only the segments are read
#   REFERENCE.fa    the reference, plain or bgzipped, with its .fai, its sequences named as in the
#                   graph (chr1 for GRCh38#0#chr1)
#   WORK            a folder for all that is made. Started again, it goes on where it was
#   ASSEMBLIES.tsv  a haplotype (SAMPLE#HAPLOTYPE) and its FASTA, a file or an address, a line: for
#                   the parts of contigs that a clipped graph lacks
#   JOBS            processes (default 4)
# The list is WORK/GRAPH.moved-copies.v1.bed.gz. Needs g++, zlib, numpy, minimap2, samtools and
# bgzip. For human: 5 GB of disk and some hours, most of them for a few hundred arrays.
set -euo pipefail
CODE="$(cd "$(dirname "$0")" && pwd)"
WALKS="$(realpath "$1")" GFA="$2" REFERENCE="$(realpath "$3")" WORK="$4" ASSEMBLIES="${5:-}"
JOBS="${JOBS:-4}"
mkdir -p "$WORK/bin" "$WORK/skips"
WORK="$(realpath "$WORK")"
py() { python3 -I "$CODE/movedCopies.py" "$@"; }
# each process has a number and takes what no other has taken
jobs() {
  rm -rf "$WORK/taken"
  seq 0 $((JOBS - 1)) | xargs -P "$JOBS" -I{} python3 -I "$CODE/movedCopies.py" "$1" "$WORK" {} "${@:2}"
}

for tool in skips segments windows elsewhere marks; do
  g++ -O2 -std=c++20 -o "$WORK/bin/$tool" "$CODE/$tool.cpp" -lz
done
for end in "" .fai .gzi; do
  [ ! -e "$REFERENCE$end" ] || ln -sfn "$REFERENCE$end" "$WORK/reference.fa$end"
done

[ -s "$WORK/gaps.txt" ] || {
  python3 -I "$CODE/../fastaGaps.py" "$REFERENCE" > "$WORK/gaps.part"
  mv "$WORK/gaps.part" "$WORK/gaps.txt"
}
py settings "$WORK" "$WALKS"

[ -e "$WORK/skips.done" ] || {
  grep -v '^#' "$WALKS.idx" | cut -f1 | xargs -P "$JOBS" -n 1 "$WORK/bin/skips" "$WALKS" "$WORK/skips"
  touch "$WORK/skips.done"
}

[ -e "$WORK/segments.done" ] || {
  if [ -e "$GFA" ]; then
    gzip -dc "$GFA"
  else
    python3 -I "$CODE/segmentLines.py" "$GFA"
  fi | "$WORK/bin/segments" "$WORK/segments"
  touch "$WORK/segments.done"
}

py stretches "$WORK" > "$WORK/stretches.fa"
if [ -s "$WORK/stretches.fa" ]; then
  "$WORK/bin/elsewhere" "$REFERENCE" "$WORK/stretches.fa" > "$WORK/elsewhere.part"
  cat "$WORK/elsewhere.part" >> "$WORK/elsewhere.tsv"
fi
rm -f "$WORK/stretches.fa" "$WORK/elsewhere.part"

jobs test
if [ -n "$ASSEMBLIES" ]; then
  cp "$ASSEMBLIES" "$WORK/assemblies.tsv"
  jobs fill "$JOBS"
  jobs again
fi
jobs marks
if [ -n "$ASSEMBLIES" ]; then
  jobs fillmarks "$JOBS"
  jobs remark
fi
jobs pay

OUT="$WORK/$(basename "$WALKS" .walks.gz).moved-copies.v1.bed.gz"
py list "$WORK" | bgzip > "$OUT.part"
mv "$OUT.part" "$OUT"
py check "$WORK" "$OUT"
echo "$OUT"
