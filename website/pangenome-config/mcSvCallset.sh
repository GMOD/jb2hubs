# shellcheck shell=bash
# Sourced by buildHprcSvCallset.sh, buildDogSvCallset.sh, buildRiceSvCallset.sh,
# buildArabidopsisSvCallset.sh and buildFlySvCallset.sh: the callset the
# /pangenomes matrix reads, from a Minigraph-Cactus vcfwave-normalized callset
# (VCF, cached in CACHE). The caller sets WORK, CACHE, JOBS, FORMAT, DEST, VCF,
# WALKS (the walk file the page reads), PREFIX (what it puts before the names of
# the reference's sequences), GRAPH (the GFA the walk file was made from),
# EXCLUDE (a second reference's sample, or empty) and ABSENT (a sentence for the
# README on a known change the callset lacks, or empty), and defines `readme`.
#
# **What a loss states.** A haplotype has a loss only where its own contig bears
# it out: lined up end to end with the reference from 10 kb before the loss to
# 10 kb after, ten times its length where that is more, the contig is nearer to
# the reference with the loss than to the reference as it is (lineUp.mjs). One
# test decides, of the haplotype's own sequence. checkCalls.py then takes 300
# losses of the finished table at random and asks the same of the assemblies
# themselves, with minimap2 as well, neither of which knows the graph, and stops
# the build where too many are not borne out. It needs REFERENCE_FASTA and
# HAPLOTYPES, see its head.
#
# - **One allele per record** (`bcftools norm -m -any`). The release merges
#   every allele starting at a position into one record, and the matrix's
#   `svType` color classes a record: C4's 33 kb module record held a deletion
#   and an insertion, so its 130 carriers drew "Other / mixed", and CFHR's
#   record read "Deletion" for 111 haplotypes carrying a same-length rewrite.
#   Split, a haplotype carrying another allele is reference in this record.
# - **An allele is no longer than its change** (trimAlleles.py). Split from a
#   site, an allele keeps the site's whole REF: 11 haplotypes' loss of 108 bp at
#   chr13:111.70 Mb was a deletion 85 kb wide in format v6.
# - **No genotype at a gap in an assembly** (gapAlleles.py, gapSpans.py,
#   maskGapAlleles.py). Minigraph-Cactus keeps a gap, a run of N, as sequence,
#   so a haplotype with 100 N in place of 80 kb it has not read was given an
#   80 kb deletion. A haplotype is `.` in a record that touches the reference
#   its walk leaves out at a gap, and in all the records of a snarl where its
#   allele has the N. Format v4 had 158 such deletions of 10 kb and over in dog,
#   27 in HPRC. v5, which no page read, went by the snarls alone and kept dog's
#   81 kb one at chr16:14.68 Mb.
# - **No record over a gap in the reference** (maskGapAlleles.py): its length is
#   not known. chr2:97.44 Mb, 50 kb of N in GRCh38, was a deletion in all 462
#   haplotypes of format v6.
# - **Each loss is held to its haplotype's contig** (holdLosses.py). A graph can
#   leave a stretch out of a walk at one place and set the same bases down as the
#   haplotype's own at another, so GSTM1 was lost in 84 HPRC haplotypes that have
#   it, and vcfwave can put a deletion on a stretch the haplotype has. Such a
#   haplotype is `0`, or `.` where it cannot be told.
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
#   mergeSplitEvents uses. Losses merge only where every carrier's contig bears
#   out the merged record as well as its own. checkSnarlEvents.py audits every
#   merge.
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

# the scripts import each other, and leave nothing behind in the checkout
export PYTHONDONTWRITEBYTECODE=1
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
# WALKS_FILE names a local copy, with its .idx beside it
LOCAL_WALKS="${WALKS_FILE:-$CACHE/$(basename "$WALKS")}"
for suffix in .idx ''; do
  if [ ! -f "$LOCAL_WALKS$suffix" ]; then
    curl -fsS -C - -o "$LOCAL_WALKS$suffix.part" "$WALKS$suffix"
    mv "$LOCAL_WALKS$suffix.part" "$LOCAL_WALKS$suffix"
  fi
done
# The graph's segments, for the bases of a haplotype's own. SEGMENTS names a store made
# before, and GRAPH_FILE a local copy of the graph
SEGMENTS="${SEGMENTS:-$CACHE/$(basename "${GRAPH%.gfa.gz}").segments}"
if [ ! -f "$SEGMENTS.size" ]; then
  case "${GRAPH_FILE:-$GRAPH}" in
    https:*) curl -fsS "$GRAPH" ;;
    *) cat "$GRAPH_FILE" ;;
  esac | bgzip -dc -@ "$JOBS" | LC_ALL=C grep -a '^S' | python3 -I segments.py "$SEGMENTS"
fi
# From the walk file, which marks a gap that no snarl's alleles have too
SPANS="$WORK/gapSpans.tsv"
if [ ! -f "$SPANS" ]; then
  bgzip -dc -@ 4 "$LOCAL_WALKS" |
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
  local c=$1 out="$PARTS/$1.vcf.gz" tmp="$PARTS/$1.tmp" report step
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
    python3 -I trimAlleles.py 2>"$tmp/trimAlleles.txt" |
    python3 -I maskGapAlleles.py "$GAPS" "$SPANS" >"$tmp/masked.vcf" 2>"$tmp/maskGapAlleles.txt" || {
    echo "$c: maskGapAlleles.py failed, $tmp kept: $(cat "$tmp/maskGapAlleles.txt")" >&2
    return 1
  }
  python3 -I holdLosses.py "$LOCAL_WALKS" "$PREFIX" "$SEGMENTS" "$PARTS/$c.losses.tsv" <"$tmp/masked.vcf" >"$tmp/split.vcf" 2>"$tmp/holdLosses.txt" || {
    echo "$c: holdLosses.py failed, $tmp kept: $(cat "$tmp/holdLosses.txt")" >&2
    return 1
  }
  for step in trimAlleles maskGapAlleles holdLosses; do
    sed "s/^/$c: /" "$tmp/$step.txt"
  done
  # what each step took away, for the README
  cat "$tmp"/{trimAlleles,maskGapAlleles,holdLosses}.txt >"$PARTS/$c.steps.txt"
  python3 -I collapseSiteAlleles.py "$tmp/members.tsv" <"$tmp/split.vcf" >"$tmp/collapsed.vcf"
  report=$(python3 -I checkSiteAlleles.py "$tmp/split.vcf" "$tmp/collapsed.vcf" "$tmp/members.tsv" 2>&1) || {
    echo "$c: checkSiteAlleles.py failed, $tmp kept: $report" >&2
    return 1
  }
  echo "$c: $report"
  python3 -I mergeSnarlEvents.py "$LOCAL_WALKS" "$PREFIX" "$SEGMENTS" "$tmp/snarl-members.tsv" <"$tmp/collapsed.vcf" >"$tmp/merged.vcf"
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
export WORK LOCAL_VCF PARTS EXCLUDE INV_SET GAPS SPANS LOCAL_WALKS PREFIX SEGMENTS

xargs -P "$JOBS" -n 1 bash -c 'split_chrom "$@"' _ <"$WORK/chroms.txt"

sed "s#^#$PARTS/#; s#\$#.vcf.gz#" "$WORK/chroms.txt" >"$WORK/parts.txt"
bcftools concat --naive -f "$WORK/parts.txt" -Oz -o "$WORK/out/$NAME.vcf.gz.part"
mv "$WORK/out/$NAME.vcf.gz.part" "$WORK/out/$NAME.vcf.gz"
tabix -f -p vcf "$WORK/out/$NAME.vcf.gz"
log "$(bcftools index -n "$WORK/out/$NAME.vcf.gz") records, $(stat -c %s "$WORK/out/$NAME.vcf.gz") bytes"

# CHECK=0 leaves the check for another machine, one that has the assemblies, and publishes nothing
if [ "${CHECK:-1}" = 0 ]; then
  log "NOT held to the assemblies"
  export PUBLISH=0
else
  python3 -I checkCalls.py "$WORK/out/$NAME.vcf.gz" "$REFERENCE_FASTA" "$HAPLOTYPES" --out "$WORK/checked-losses.tsv" | tee "$WORK/checked-losses.txt"
fi

# The sum over the sequences of the number after each `<name>: ` in their steps
counted() {
  sed "s#^#$PARTS/#; s#\$#.steps.txt#" "$WORK/chroms.txt" | tr '\n' '\0' | xargs -0 cat |
    awk -v name="$1: " 'index($0, name) == 1 { n += substr($0, length(name) + 1) } END { printf "%d", n }'
}
# What a loss states and how many each rule took away, which every README has
readme_losses() {
  cat <<TEXT
Each loss of 50 bp or more was held to the contig of each haplotype that has it.
The contig was lined up end to end with the reference from 10 kb before the loss
to 10 kb after it, or ten times its length where that is more. A haplotype keeps
the loss where its contig is nearer to the reference with the loss than to the
reference as it is, which $(counted 'losses, it is so') of the haplotypes' losses are.
$(counted 'losses, it has the stretch') were of sequence the haplotype has: the graph had left it out at one place
and set the same bases down at another, or the callset had put the loss on the
wrong bases. The haplotype is reference there, and $(($(counted 'gains near one of those, it has the stretch') + $(counted 'gains near one of those, part of it') + $(counted 'gains near one of those, it cannot be told in the window'))) gains beside those went with
them. $(($(counted 'losses, part of it') + $(counted 'losses, turned round') + $(counted 'losses, another contig has it') + $(counted 'losses, overlaps a longer loss') + $(counted 'losses, it cannot be told in the window') + $(counted 'losses, no contig goes through'))) more are not known, and the haplotype has no genotype there: its contig
has part of the stretch, or has it turned round, or ends or has a gap before that
can be told.

A haplotype has no genotype either in a record that touches a gap in its
assembly, 10 N or more in a row, nor in the records of a snarl where its allele
has the N. $(counted 'reference gap') records were left out because they span a gap in the reference,
whose length is not known. $(counted 'alleles cut to their change') alleles were cut to the bases that change: they had
kept those of their whole site.
$(if [ -s "$WORK/checked-losses.txt" ]; then echo; echo "Checked against the assemblies: $(head -1 "$WORK/checked-losses.txt")."; fi)

The table lacks the changes that the graph's own list of sites does not give.
${ABSENT:-}
TEXT
}
readme >"$WORK/out/$NAME.README.txt"
publish_built "$WORK/out" "$DEST" "$NAME"
