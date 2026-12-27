# shellcheck shell=bash
# Sourced by buildHprcSvCallset.sh, buildDogSvCallset.sh, buildRiceSvCallset.sh,
# buildArabidopsisSvCallset.sh and buildFlySvCallset.sh: the callset the
# /pangenomes matrix reads, from a Minigraph-Cactus vcfwave-normalized callset
# (VCF, cached in CACHE). The caller sets WORK, CACHE, JOBS, FORMAT, DEST, VCF,
# WALKS (the walk file the page reads) and EXCLUDE (a second reference's sample,
# or empty), and defines `readme`. MOVED_COPIES is the graph's list of moved
# copies, where it has one.
#
# - **One allele per record** (`bcftools norm -m -any`). The release merges
#   every allele starting at a position into one record, and the matrix's
#   `svType` color classes a record: C4's 33 kb module record held a deletion
#   and an insertion, so its 130 carriers drew "Other / mixed", and CFHR's
#   record read "Deletion" for 111 haplotypes carrying a same-length rewrite.
#   Split, a haplotype carrying another allele is reference in this record.
# - **No genotype at a gap in an assembly** (gapAlleles.py, gapSpans.py,
#   maskGapAlleles.py). Minigraph-Cactus keeps a gap, a run of N, as sequence,
#   so a haplotype with 100 N in place of 80 kb it has not read was given an
#   80 kb deletion. A haplotype is `.` in a record that touches the reference
#   its walk leaves out at a gap, and in all the records of a snarl where its
#   allele has the N. Format v4 had 158 such deletions of 10 kb and over in dog,
#   27 in HPRC. v5, which no page read, went by the snarls alone and kept dog's
#   81 kb one at chr16:14.68 Mb.
# - **Same-site alleles of one event merge back** (collapseSiteAlleles.py).
#   The graph makes each distinct traversal an allele, so the FLNA/EMD
#   inversion was 64 records of one or two carriers each. Alleles at one POS
#   and REF length, of one SV type and within 5% in size, become one record;
#   deletions also need leftovers within 50 bp of each other. The merge leaves
#   C4's deletion and insertion apart. checkSiteAlleles.py audits every merge
#   and stops the build on a problem, and bcftools +fill-tags recomputes
#   AC/AF/AN. Format v3 is 696,361 records where v2 was 1,460,052.
# - **One snarl's anchors of one event merge too** (mergeSnarlEvents.py).
#   vcfwave anchors an event at a different base for each sequence variant of
#   it, so GSTT1's 54 kb insertion was six records within 733 bp and LCE3's
#   32 kb deletion two records 4 bp apart. Records of one snarl, SV type and
#   size within 5%, starting within the event's size (1 kb at least) of each
#   other and sharing no carrier, become one, the reach the map's
#   mergeSplitEvents uses. checkSnarlEvents.py audits every merge.
# - **No loss or gain that a haplotype's own contigs do not bear out**, where
#   the graph has a list of moved copies (movedCopyAlleles.sh). A haplotype on
#   the list has near by what the graph has it skip, and is `.` in the records
#   of the skip and of the copy, as is one whose walk passes what a record says
#   it lost. Each allele is cut to its own change, and no record lies over a gap
#   of the reference. Format v6 had GSTM1 lost in 390 haplotypes, and 306 lack
#   it. checkMovedCopyAlleles.py accounts for each genotype taken away.
# - **Structural alleles only**: a length change of 50 bp or more, or an
#   inversion, so a window is a fraction of the release's bytes. Format v1 kept
#   any allele whose REF or ALT reached 50 bp, and 190,441 of its 1,650,445
#   records were long same-length or near-same-length substitutions (CFHR's
#   84,685 bp REF to an 84,685 bp ALT), which no SV type names and the matrix
#   drew as "(no value)".
# - **vcfwave's INV flag is stated as `SVTYPE=INV`**, the field the display's
#   `svType` preset reads. Nothing else is added: an allele 50 bp longer or
#   shorter than REF is an insertion or deletion by the preset's own rule.
#   vcfwave 1.0.15 declares INV a Flag, cmdcolin/vcflib's bounded vcfwave a
#   String (INV=YES), and bcftools refuses `INFO/INV=1` on a String, so the
#   filter follows the VCF's header.

NAME="$(basename "${VCF%.wave.vcf.gz}").sv.$FORMAT"
PARTS="$WORK/chroms/$FORMAT/$(basename "$VCF")"

assert_bgzip_toolchain
mkdir -p "$PARTS" "$WORK/out"
exec > >(tee -a "$WORK/build.log") 2>&1
log "Building $NAME in $WORK from $VCF"

LOCAL_VCF="$CACHE/$(basename "$VCF")"
mkdir -p "$CACHE"
for suffix in '' .tbi; do
  if [ ! -f "$LOCAL_VCF$suffix" ]; then
    curl -fsS -C - -o "$LOCAL_VCF$suffix.part" "$VCF$suffix"
    mv "$LOCAL_VCF$suffix.part" "$LOCAL_VCF$suffix"
  fi
done
tabix -l "$LOCAL_VCF" >"$WORK/chroms.txt"
# Read from the VCF before vcfbub and vcfwave, which has each snarl's alleles
# whole. RAW_VCF names a local copy
GAPS="$WORK/gaps.tsv"
if [ ! -f "$GAPS" ]; then
  RAW="${RAW_VCF:-${VCF%.wave.vcf.gz}.raw.vcf.gz}"
  case "$RAW" in
    https:*) curl -fsS "$RAW" ;;
    *) cat "$RAW" ;;
  esac | bgzip -dc -@ 4 |
    awk -F'\t' '/^#CHROM/ || $5 ~ /[Nn][Nn][Nn][Nn][Nn][Nn][Nn][Nn][Nn][Nn]/' |
    python3 -I gapAlleles.py >"$GAPS.part"
  mv "$GAPS.part" "$GAPS"
fi
log "$(wc -l <"$GAPS") haplotype alleles have a gap in them"
# From the walk file, which marks a gap that no snarl's alleles have too.
# WALKS_FILE names a local copy
SPANS="$WORK/gapSpans.tsv"
if [ ! -f "$SPANS" ]; then
  case "${WALKS_FILE:-$WALKS}" in
    https:*) curl -fsS "$WALKS" ;;
    *) cat "$WALKS_FILE" ;;
  esac | bgzip -dc -@ 4 |
    awk -F'\t' '$4 == "walk" || $4 == "abridged" || ($4 == "departure" && ($8 == 0 || /\tnBp:i:/))' |
    python3 -I gapSpans.py >"$SPANS.part"
  mv "$SPANS.part" "$SPANS"
fi
[ -s "$SPANS" ] || {
  log "$WALKS marks no gap"
  exit 1
}
log "$(wc -l <"$SPANS") gaps in the walks"
# shellcheck disable=SC2089
case "$(bcftools view -h "$LOCAL_VCF")" in
  *'##INFO=<ID=INV,Number=0,'*) INV_SET='INFO/INV=1' ;;
  *) INV_SET='INFO/INV!="."' ;;
esac

split_chrom() {
  set -euo pipefail
  local c=$1 out="$PARTS/$1.vcf.gz" tmp="$PARTS/$1.tmp" report
  [ -f "$out" ] && return
  mkdir -p "$tmp"
  bcftools view -r "$c" ${EXCLUDE:+-s "^$EXCLUDE" --force-samples} -Ou "$LOCAL_VCF" |
    bcftools norm -m -any -Ou |
    bcftools view -i "abs(STRLEN(ALT)-STRLEN(REF))>=50 || $INV_SET" -Ov |
    awk 'BEGIN { OFS = "\t" }
      /^##INFO=<ID=INV,/ {
        print
        print "##INFO=<ID=SVTYPE,Number=1,Type=String,Description=\"INV where vcfwave flags an inversion\">"
        next
      }
      /^#/ { print; next }
      # vcfwave writes the flag bare and as INV=YES (174 and 157 records)
      $8 ~ /(^|;)INV(=YES)?(;|$)/ { $8 = $8 ";SVTYPE=INV" }
      { print }' |
    python3 -I maskGapAlleles.py "$GAPS" "$SPANS" >"$tmp/split.vcf" 2>"$tmp/masked.txt" || {
    echo "$c: maskGapAlleles.py failed, $tmp kept: $(cat "$tmp/masked.txt")" >&2
    return 1
  }
  echo "$c: $(cat "$tmp/masked.txt")"
  python3 -I collapseSiteAlleles.py "$tmp/members.tsv" <"$tmp/split.vcf" >"$tmp/collapsed.vcf"
  report=$(python3 -I checkSiteAlleles.py "$tmp/split.vcf" "$tmp/collapsed.vcf" "$tmp/members.tsv" 2>&1) || {
    echo "$c: checkSiteAlleles.py failed, $tmp kept: $report" >&2
    return 1
  }
  echo "$c: $report"
  python3 -I mergeSnarlEvents.py "$tmp/snarl-members.tsv" <"$tmp/collapsed.vcf" >"$tmp/merged.vcf"
  report=$(python3 -I checkSnarlEvents.py "$tmp/collapsed.vcf" "$tmp/merged.vcf" "$tmp/snarl-members.tsv" 2>&1) || {
    echo "$c: checkSnarlEvents.py failed, $tmp kept: $report" >&2
    return 1
  }
  echo "$c: $report"
  bcftools +fill-tags "$tmp/merged.vcf" -Oz -o "$out.part" -- -t AC,AF,AN
  mv "$out.part" "$out"
  rm -rf "$tmp"
}
export -f split_chrom
# shellcheck disable=SC2090
export WORK LOCAL_VCF PARTS EXCLUDE INV_SET GAPS SPANS

xargs -P "$JOBS" -n 1 bash -c 'split_chrom "$@"' _ <"$WORK/chroms.txt"

sed "s#^#$PARTS/#; s#\$#.vcf.gz#" "$WORK/chroms.txt" >"$WORK/parts.txt"
bcftools concat --naive -f "$WORK/parts.txt" -Oz -o "$WORK/out/$NAME.vcf.gz.part"
if [ -n "${MOVED_COPIES:-}" ]; then
  # a sequence's units are read by place, so the walk file has to be a file here
  held="$WORK/held"
  mkdir -p "$held"
  mv "$WORK/out/$NAME.vcf.gz.part" "$held/merged.vcf.gz"
  tabix -f -p vcf "$held/merged.vcf.gz"
  curl -fsS -o "$held/list.bed.gz" "$MOVED_COPIES"
  if [ -n "${WALKS_FILE:-}" ]; then
    ln -sfn "$(realpath "$WALKS_FILE")" "$held/walks.gz"
    ln -sfn "$(realpath "$WALKS_FILE").idx" "$held/walks.gz.idx"
  else
    curl -fsS -o "$held/walks.gz" "$WALKS"
    curl -fsS -o "$held/walks.gz.idx" "$WALKS.idx"
  fi
  JOBS="$JOBS" ./movedCopyAlleles.sh "$held/merged.vcf.gz" "$held/list.bed.gz" "$held/walks.gz" "$held/held.vcf.gz" "$held/why.tsv.gz"
  mv "$held/held.vcf.gz" "$WORK/out/$NAME.vcf.gz.part"
fi
mv "$WORK/out/$NAME.vcf.gz.part" "$WORK/out/$NAME.vcf.gz"
tabix -f -p vcf "$WORK/out/$NAME.vcf.gz"
log "$(bcftools index -n "$WORK/out/$NAME.vcf.gz") records, $(stat -c %s "$WORK/out/$NAME.vcf.gz") bytes"

readme >"$WORK/out/$NAME.README.txt"
publish_built "$WORK/out" "$DEST" "$NAME"
