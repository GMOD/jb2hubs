#!/bin/bash
# Builds and publishes the structural-state sidecar of the mouse strain graph,
# to s3://jbrowse.org/pangenome/mouse-mm39/sv-states/, in the row format
# `pangenomeSvStates.ts` reads.
#
# - **The graph records no paths, so the build maps each strain back onto
#   it**, as buildTomatoSvStates.sh does: `minigraph -cxasm --call` per
#   assembly, then `mgutils.js merge` and `mgutils-es6.js merge2vcf -r0`
#   (`svStates.sh`).
# - **The calls run per chromosome**, each strain's chromosome against that
#   chromosome's graph: the same FASTA and graph files
#   build_mouse_pangenome.sh (jbrowse-components) built the graph from, 379
#   small jobs in place of 19 whole-genome ones.
# - **A chromosome's segment ids are shifted by its rank times 10,000,000**,
#   as that script's concatenation numbers them, so a record's id names
#   segments of the published mouse-mm39-minigraph.rgfa.gz.
# - **Each call is held to the strain's own sequence** (`own_lengths` in
#   svStates.sh), since a call's size is that of its route through the graph.
#   C57BL_6NJ's route at chr12:23.86-23.99 Mb is 130 kb short of mm39 over a
#   run of N. A call over N in the strain or in mm39 is written as no call, and
#   one whose size is not the strain's takes the strain's. The alignments that
#   show it are `minigraph -cxasm --vc`'s, which the hosted walk file is made
#   from too.
# - **A loss that the strain's contig contradicts is no call**
#   (mouseContradictedLosses.tsv, tested once and not by this script): the
#   aligner laid the contig on another copy of a repeated stretch.
# - **mm39 is the reference column, not a haplotype**, dropped as TAIR10 is.
# - **C57BL_6J_T2T has no chrX**, so its chrX calls are written as no calls.
#   chrY holds mm39 alone and no bubble, so the build skips it.
#
# Every step keeps its output in the work dir and skips itself when that output
# is there, so a rerun after a failure starts where it stopped. The object name
# carries FORMAT, the row format HPRC's sidecar shares; the upload copies and
# never deletes.
#
# Usage: website/pangenome-config/buildMouseSvStates.sh
#   MOUSE_SV_STATES_DIR  work dir (default /mnt/sdb/cdiesh/mouseSvStates)
#   MOUSE_PANGENOME_DIR  build_mouse_pangenome.sh's outdir, with graph/ and
#                        chrom/ (default /mnt/sdb/cdiesh/mousePangenome)
#   MOUSE_ALIGNMENTS_DIR where <chrom>.<strain>.gaf is read, and made where it
#                        is not (default MOUSE_SV_STATES_DIR/alignments)
#   MINIGRAPH_JOBS, MINIGRAPH_THREADS  concurrent calls and threads each (8, 2)
#   PUBLISH=0            build and stop before the upload
set -euo pipefail
cd "$(dirname "$0")"
source ../../lib/common.sh
source svStates.sh

WORK="${MOUSE_SV_STATES_DIR:-/mnt/sdb/cdiesh/mouseSvStates}"
PANGENOME="${MOUSE_PANGENOME_DIR:-/mnt/sdb/cdiesh/mousePangenome}"
ALIGNMENTS="${MOUSE_ALIGNMENTS_DIR:-$WORK/alignments}"
FORMAT=v3
DEST=jbrowse-data:jbrowse.org/pangenome/mouse-mm39/sv-states
BASENAME=mouse-mm39-minigraph
NAME="$BASENAME.sv-states.$FORMAT"
VCF="$WORK/$BASENAME.vcf.gz"
# In the concatenated graph's order, which sets each one's id offset.
CHROMS=(chr1 chr2 chr3 chr4 chr5 chr6 chr7 chr8 chr9 chr10 chr11 chr12 chr13
  chr14 chr15 chr16 chr17 chr18 chr19 chrX)
# mm39 first for merge2vcf's -r0, then the graph's construction order.
SAMPLES=(mm39 C57BL_6J_T2T CAST_EiJ_T2T C57BL_6NJ NZO_HlLtJ BALB_cJ FVB_NJ
  129S1_SvImJ C3H_HeJ AKR_J DBA_2J A_J LP_J NOD_ShiLtJ CBA_J CAST_EiJ WSB_EiJ
  JF1_MsJ PWK_PhJ)

assert_bgzip_toolchain
mkdir -p "$WORK/out" "$WORK/segments" "$ALIGNMENTS"
for c in "${CHROMS[@]}"; do mkdir -p "$WORK/calls/$c" "$WORK/own/$c"; done
exec > >(tee -a "$WORK/build.log") 2>&1
log "Building $NAME in $WORK from $PANGENOME/graph"

# xargs runs these in a bash of their own, which has none of this script's
# options: without them a killed minigraph's partial output is moved into place.
call_one() {
  set -euo pipefail
  local c="$1" sample="$2" out="$WORK/calls/$1/$2.call.bed"
  [ -s "$out" ] && return 0
  minigraph -cxasm --call -t"${MINIGRAPH_THREADS:-2}" "$PANGENOME/graph/$c.gfa" \
    "$PANGENOME/chrom/$c/$sample.$c.fa" >"$out.part" 2>"$WORK/calls/$c/$sample.log"
  mv "$out.part" "$out"
}
export -f call_one
export WORK PANGENOME MINIGRAPH_THREADS
for c in "${CHROMS[@]}"; do
  for s in "${SAMPLES[@]}"; do
    if [ -s "$PANGENOME/chrom/$c/$s.$c.fa" ]; then echo "$c $s"; fi
  done
done >"$WORK/jobs.txt"
log "$(wc -l <"$WORK/jobs.txt") calls of ${#SAMPLES[@]} assemblies on ${#CHROMS[@]} chromosomes"
if ! xargs -P "${MINIGRAPH_JOBS:-8}" -L1 bash -c 'call_one "$@"' _ <"$WORK/jobs.txt"; then
  echo "minigraph --call failed; see $WORK/calls/*/*.log" >&2
  exit 1
fi

renumber() {
  perl -pe "s/([<>])s(\\d+)/\$1.'s'.(\$2 + $1 * 10000000)/ge"
}
calls=()
for s in "${SAMPLES[@]}"; do
  out="$WORK/calls/$s.call.bed"
  calls+=("$out")
  [ -s "$out" ] && continue
  k=0
  for c in "${CHROMS[@]}"; do
    k=$((k + 1))
    if [ -s "$WORK/calls/$c/$s.call.bed" ]; then
      renumber "$k" <"$WORK/calls/$c/$s.call.bed"
    else
      awk 'BEGIN { FS = OFS = "\t" } { $6 = "."; print }' "$WORK/calls/$c/mm39.call.bed" | renumber "$k"
    fi
  done >"$out.part"
  mv "$out.part" "$out"
done
lines=$(call_file_bubbles "${calls[@]}")
log "${#SAMPLES[@]} call files of $lines bubbles each"

align_one() {
  set -euo pipefail
  local c="$1" sample="$2" out="$ALIGNMENTS/$1.$2.gaf"
  [ -s "$out" ] && return 0
  minigraph -cxasm --vc -t"${MINIGRAPH_THREADS:-2}" "$PANGENOME/graph/$c.gfa" \
    "$PANGENOME/chrom/$c/$sample.$c.fa" >"$out.part" 2>"$WORK/calls/$c/$sample.align.log"
  mv "$out.part" "$out"
}
own_one() {
  set -euo pipefail
  local c="$1" sample="$2"
  own_lengths "$WORK/calls/$c/$sample.call.bed" "$WORK/segments/$c.tsv" "$WORK/gaps.bed" \
    "$WORK/mm39.gaps.bed" "$PANGENOME/chrom/$c/$sample.$c.fa" "$PANGENOME/chrom/$c/mm39.$c.fa" \
    "$WORK/own/$c/$sample.txt" "$ALIGNMENTS/$c.$sample.gaf"
}
export -f align_one own_one
export ALIGNMENTS
grep -v ' mm39$' "$WORK/jobs.txt" >"$WORK/strain-jobs.txt"
xargs -P "${MINIGRAPH_JOBS:-8}" -L1 bash -c 'align_one "$@"' _ <"$WORK/strain-jobs.txt"
if [ ! -s "$WORK/gaps.bed" ]; then
  while read -r c s; do echo "$PANGENOME/chrom/$c/$s.$c.fa"; done <"$WORK/strain-jobs.txt" |
    xargs ./fastaGaps.py >"$WORK/gaps.bed.part"
  mv "$WORK/gaps.bed.part" "$WORK/gaps.bed"
fi
if [ ! -s "$WORK/mm39.gaps.bed" ]; then
  for c in "${CHROMS[@]}"; do echo "$PANGENOME/chrom/$c/mm39.$c.fa"; done |
    xargs ./fastaGaps.py >"$WORK/mm39.gaps.bed.part"
  mv "$WORK/mm39.gaps.bed.part" "$WORK/mm39.gaps.bed"
fi
log "$(wc -l <"$WORK/gaps.bed") runs of 10 N or more in the strains, $(wc -l <"$WORK/mm39.gaps.bed") in mm39"
for c in "${CHROMS[@]}"; do
  [ -s "$WORK/segments/$c.tsv" ] || rgfa_segments <"$PANGENOME/graph/$c.gfa" >"$WORK/segments/$c.tsv"
done
xargs -P "${MINIGRAPH_JOBS:-8}" -L1 bash -c 'own_one "$@"' _ <"$WORK/strain-jobs.txt"
columns=()
for s in "${SAMPLES[@]:1}"; do
  out="$WORK/own/$s.txt"
  columns+=("$out")
  for c in "${CHROMS[@]}"; do
    if [ -s "$WORK/own/$c/$s.txt" ]; then
      cat "$WORK/own/$c/$s.txt"
    else
      sed 's/.*/./' "$WORK/calls/$c/mm39.call.bed"
    fi
  done >"$out"
done
paste <(awk -F'\t' -v OFS='\t' '{ sub(/^mm39#0#/, "", $1); print $1, $2, $4 $5 }' "$WORK/calls/mm39.call.bed") \
  "${columns[@]}" | no_call_listed ./mouseContradictedLosses.tsv "${SAMPLES[@]:1}" >"$WORK/own.tsv"
log_own_lengths "$WORK/own.tsv"
log "$(cat "$WORK"/own/chr*/*.in-line | wc -l) losses of 1 kb or more are no call, since the strain has the stretch right beside"

if [ ! -s "$VCF" ]; then
  printf '%s\n' "${SAMPLES[@]}" >"$WORK/samples.txt"
  awk 'NR == FNR { keep[$1] = 1; next } $1 in keep' <(printf '%s\n' "${CHROMS[@]}") \
    "$PANGENOME/fasta/mm39.chrom.sizes" >"$WORK/contigs.txt"
  minigraph_calls_to_vcf "$VCF" "$WORK/samples.txt" "$WORK/contigs.txt" 'mm39#0#' "${calls[@]}"
fi
records=$(bcftools index -n "$VCF")
log "$records records in $VCF, of $lines bubbles"

pack_minigraph_sv_states "$VCF" "$WORK/out/$NAME.tsv.gz" "$WORK/own.tsv"
# 200 N at 17,241,717 of C57BL_6NJ's chr12, and 200 in FVB_NJ's chr8 at 16.6 Mb
assert_no_loss "$WORK/out/$NAME.tsv.gz" chr12 23864871 C57BL_6NJ
assert_no_loss "$WORK/out/$NAME.tsv.gz" chr8 21509962 FVB_NJ
# where the strain has a gap or another repeat within 2 kb of the site
assert_no_loss "$WORK/out/$NAME.tsv.gz" chr5 146103206 BALB_cJ
assert_no_loss "$WORK/out/$NAME.tsv.gz" chr1 117827507 AKR_J
# laid on another copy of a repeated stretch
assert_no_loss "$WORK/out/$NAME.tsv.gz" chr7 105764508 A_J

cat >"$WORK/out/$NAME.README.txt" <<EOF
Mouse strain pangenome structural states, one row per bubble, for JBrowse 2
===========================================================================

A derivative of the minigraph graph of 18 Mouse Genomes Project strain
assemblies on GRCm39 (mm39) published at

  https://jbrowse.org/demos/mouse_pangenome/$BASENAME.rgfa.gz

whose README.txt beside it names the assemblies and how the graph was built.
Each strain's chromosomes were mapped back onto that chromosome's graph with
minigraph -cxasm --call, the calls merged with mgutils.js merge and
mgutils-es6.js merge2vcf -r0, and mm39's column dropped. Each call was then held
to the strain's own sequence between the two nearest places that match the graph
over 50 bases in a row, by its minigraph -cxasm --vc alignment, and stands only
where the strain matches 80% of the graph for 2 kb on either side of the bubble.
$NAME.tsv.gz holds every bubble with an allele at least 50 bp long, as

  chrom  start(0-based)  end  id  states  genotypes

where id is the bubble's start and end segments in the published graph,
genotypes is one character per strain, in the order the first line names, and
states says what each character does to mm39's structure: 0 its own
structure, v inverted (an allele whose walk steps through a segment
backwards), . no call, and 1-9a-zA-Z a size change to two significant figures
(1:-1700 is a 1.7 kb deletion), ranked by how many strains carry it. No call
means that the assembly does not align across the bubble and 2 kb either side of
it, that the assembly or mm39 has a run of N there, that other changes beside
the bubble leave open which of the strain's bases are its own, or that the strain
has the 1 kb or more its call lacks, read against mm39 in one go; C57BL_6J_T2T
has no chrX. A size is the graph's where the strain's own sequence is within 50
bp of it, and the strain's own where it is not. An inversion is stated only where the
strain's size is the graph's. v2, beside this file, states every call's size as
the graph's, N or not. Rebuilt by website/pangenome-config/buildMouseSvStates.sh in
https://github.com/GMOD/jb2hubs with minigraph $(minigraph --version),
$(bcftools --version | head -1), $(bgzip --version | head -1) and node
$(node --version).
EOF

publish_built "$WORK/out" "$DEST" "$NAME"
