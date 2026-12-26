# shellcheck shell=bash
# Sourced by the sidecar builds, after lib/common.sh: the steps they share,
# holding each assembly's calls to its own sequence, writing a sidecar and
# publishing what a build made, and for buildMouseSvStates.sh and
# buildTomatoSvStates.sh the turn of one `minigraph -cxasm --call` file per
# assembly into the VCF, and of the VCF into the sidecar rows
# `pangenomeSvStates.ts` reads. Each function logs what it counted with `log`.

MGUTILS="${MGUTILS_DIR:-$HOME/src/minigraph/misc}"
BUILD_SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/src/pangenome/build"
PACKER="$BUILD_SRC/generatePangenomeSvStates.ts"
OWN_LENGTHS="$BUILD_SRC/generatePangenomeOwnLengths.ts"
IN_LINE_LOSSES="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/inLineLosses.py"
export OWN_LENGTHS IN_LINE_LOSSES

# Prints each segment of the rGFA on stdin: its id, its length, and its start
# and rank on the sequence it came from.
rgfa_segments() {
  awk -F'\t' -v OFS='\t' '$1 == "S" {
    len = length($3); start = rank = ""
    for (i = 4; i <= NF; i++) {
      if ($i ~ /^LN:i:/) { len = substr($i, 6) }
      if ($i ~ /^SO:i:/) { start = substr($i, 6) }
      if ($i ~ /^SR:i:/) { rank = substr($i, 6) }
    }
    if (start == "" || rank == "") { print "segment " $2 " has no SO or SR tag" > "/dev/stderr"; exit 1 }
    print $2, len, start, rank
  }'
}

# Writes <out>, what an assembly's own sequence shows of each line of its
# <calls.bed> (`pangenomeOwnLengths.ts`), from its alignments to the graph.
# <gaps.bed> holds the runs of N in the assembly and <reference gaps.bed> those
# in the reference, both under the names the graph and its alignments use, as
# are those in the two FASTAs. A loss that the assembly has right beside is no
# call (`inLineLosses.py`), and <out>.in-line has its line in <calls.bed>.
own_lengths() {
  local calls="$1" segments="$2" gaps="$3" reference_gaps="$4" fasta="$5" reference="$6" out="$7"
  shift 7
  [ -s "$out" ] && return 0
  node --max-old-space-size="${OWN_LENGTHS_HEAP:-12000}" "$OWN_LENGTHS" "$calls" "$segments" "$gaps" \
    "$reference_gaps" "$out.beside" "$@" >"$out.shown"
  "$IN_LINE_LOSSES" "$out.beside" "$fasta" "$reference" >"$out.in-line"
  no_call_at "$out.in-line" <"$out.shown" >"$out.part"
  if [ "$(wc -l <"$out.part")" -ne "$(wc -l <"$calls")" ]; then
    echo "$out.part has not one line for each of $calls" >&2
    return 1
  fi
  rm "$out.shown"
  mv "$out.part" "$out"
}

# Prints stdin with `.` on each line that <lines> names, counted from 0
no_call_at() {
  awk -v lines="$1" 'BEGIN { while ((getline n < lines) > 0) { held[n] } }
    { if ((NR - 1) in held) { print "." } else { print } }'
}
export -f own_lengths no_call_at

# Prints the own.tsv on stdin with `.` for each loss of <list>: an assembly of
# the ones named after it, in the order of own.tsv's columns, and its bubble's
# chromosome and start. Fails where the list names an assembly or a bubble that
# is not there.
no_call_listed() {
  local list="$1"
  shift
  awk -F'\t' -v OFS='\t' -v assemblies="$*" '
    BEGIN { n = split(assemblies, names, " "); for (i = 1; i <= n; i++) { column[names[i]] = i + 3 } }
    NR == FNR {
      if ($0 !~ /^#/) { listed++; at[$2 "\t" $3] = at[$2 "\t" $3] " " column[$1]; known += $1 in column }
      next
    }
    ($1 "\t" $2) in at { n = split(at[$1 "\t" $2], held, " "); for (i = 1; i <= n; i++) { $(held[i]) = "."; found++ } }
    { print }
    END { if (found != listed || known != listed) { print FILENAME ": " listed " losses listed, " found + 0 " found" > "/dev/stderr"; exit 1 } }
  ' "$list" -
}

# Logs how many of the calls in <own.tsv>, from its fourth column on, stand,
# take the contig's own size, and are no call.
log_own_lengths() {
  log "$(awk -F'\t' '{ for (i = 4; i <= NF; i++) { n[$i == "=" ? "stand" : $i == "." ? "none" : "own"]++ } }
    END { printf "%d calls stand as the graph has them, %d take the size of the assembly'"'"'s own sequence, %d are no call", n["stand"], n["own"], n["none"] }' "$1")"
}

# Writes the sidecar rows on stdin to <out.tsv.gz> and its .tbi, under a
# `#haplotypes` line naming <haplotypes.txt>'s haplotypes in the order the
# rows' genotypes follow.
write_sv_states() {
  local haplotypes="$1" out="$2"
  {
    printf '#haplotypes\t%s\n' "$(paste -sd, "$haplotypes")"
    cat
  } | bgzip -c >"$out.part"
  mv "$out.part" "$out"
  tabix -f -0 -s 1 -b 2 -e 3 -c '#' "$out"
  log "$(gzip -dc "$out" | tail -n +2 | wc -l) records over $(wc -l <"$haplotypes") haplotypes, $(stat -c %s "$out") bytes"
}

# Fails where the sidecar <out.tsv.gz> gives <haplotype> a loss at its row
# starting at <chrom> <start>, 0-based, or has no such row: a place once read as
# deleted over a gap in the assembly, or over sequence the graph lacks.
assert_no_loss() {
  local out="$1" chrom="$2" start="$3" haplotype="$4" said
  said=$(tabix -h "$out" "$chrom:$((start + 1))-$((start + 1))" | awk -F'\t' -v start="$start" -v haplotype="$haplotype" '
    /^#haplotypes/ { n = split($2, names, ","); for (i = 1; i <= n; i++) { if (names[i] == haplotype) { at = i } } next }
    $2 == start && at {
      state = substr($6, at, 1); says = state; m = split($5, states, ",")
      for (i = 1; i <= m; i++) { if (substr(states[i], 1, 2) == state ":") { says = substr(states[i], 3) } }
      print says; exit
    }')
  if [ -z "$said" ] || [[ "$said" == -* ]]; then
    echo "$out gives $haplotype \"${said:-no row}\" at $chrom:$start, where its own sequence shows no loss" >&2
    return 1
  fi
  log "$haplotype at $chrom:$start: $said"
}

# Copies <dir>'s <name>.* to <dest>, an rclone remote under jbrowse.org/, and
# invalidates them where any changed, unless PUBLISH=0. A build copies and
# never syncs, so the file deployed pages read stays in place.
publish_built() {
  local dir="$1" dest="$2" name="$3" changed
  if [ "${PUBLISH:-1}" = 0 ]; then
    log "PUBLISH=0: built $dir/$name.*, nothing uploaded"
  else
    changed=$(rclone_copy_with_indexes "$dir" "$dest" "$name.*")
    log "$changed object(s) changed under $dest"
    if [ "$changed" -gt 0 ]; then
      cloudfront_invalidate "/${dest#*jbrowse.org/}/$name*"
    fi
  fi
}

# Prints the bubble count the call files share, and fails unless they share one.
call_file_bubbles() {
  local lines
  lines=$(for f in "$@"; do wc -l <"$f"; done | sort -u)
  if [ "$(wc -l <<<"$lines")" -ne 1 ] || [ "$lines" -eq 0 ]; then
    echo "the call files differ in line count ($(paste -sd, <<<"$lines")), so their bubbles do not line up" >&2
    return 1
  fi
  echo "$lines"
}

# Writes <vcf> from the call files, one per line of <samples.txt>, in its order.
# The first sample is the reference: merge2vcf -r0 reads its call as allele 0,
# a record whose reference call is not that allele is dropped, and so is its
# column. <contigs> lists the reference's sequences as `name length`, and
# <prefix> is the PanSN prefix the graph's sequence names carry.
minigraph_calls_to_vcf() {
  local vcf="$1" samples="$2" contigs="$3" prefix="$4"
  shift 4
  local work reference
  work=$(dirname "$vcf")
  reference=$(head -1 "$samples")
  awk '{ printf "##contig=<ID=%s,length=%d>\n", $1, $2 }' "$contigs" >"$work/header.txt"
  cat >>"$work/header.txt" <<'EOF'
##INFO=<ID=END,Number=1,Type=Integer,Description="End of the bubble">
##INFO=<ID=AN,Number=1,Type=Integer,Description="Number of called alleles">
EOF
  {
    cat "$work/header.txt"
    paste "$@" | k8 "$MGUTILS/mgutils.js" merge -s "$samples" - |
      sed "s/^$prefix//"
  } >"$work/merged.bed"
  k8 "$MGUTILS/mgutils-es6.js" merge2vcf -r0 -a "$#" "$work/merged.bed" |
    bcftools annotate --set-id '%INFO/VS%INFO/VE' -Ou |
    bcftools view -i 'GT[0]="ref"' -Ou |
    bcftools view -s "^$reference" -Ou |
    bcftools sort -Oz -o "$vcf.part"
  mv "$vcf.part" "$vcf"
  tabix -f -p vcf "$vcf"
  rm "$work/merged.bed"
}

# Packs every record of <vcf> with an allele at least 50 bp long into
# <out.tsv.gz> and its .tbi, the haplotypes named on its first line, each call
# as <own.tsv> has the assembly's own sequence show it: chrom, start and id,
# then `own_lengths`' answer for each haplotype in the VCF's order.
#
# Bubbles do not nest, so every record is kept and no parent is restored. A
# bubble whose span overlaps the one before starts at that one's end segment,
# so the two sit side by side in the graph; the log counts them.
pack_minigraph_sv_states() {
  local vcf="$1" out="$2" own="$3" work
  work=$(dirname "$vcf")
  bcftools query -l "$vcf" >"$work/haplotypes.txt"
  bcftools query -i 'MAX(INFO/ALEN)>=50' \
    -f '%CHROM\t%POS\t%ID\t.\t.\t%INFO/AWALK\t%INFO/ALEN\t%INFO/END[\t%GT]\n' "$vcf" |
    node "$PACKER" --haploid --symbolic --own "$own" "$work/haplotypes.txt" |
    cut -f1-4,7,8 | LC_ALL=C sort -k1,1V -k2,2n -k3,3n >"$work/kept.tsv"
  if [ ! -s "$work/kept.tsv" ]; then
    echo "no structural record kept from $vcf" >&2
    return 1
  fi
  local overlaps
  overlaps=$(awk -F'\t' '
    { match($4, /^[<>][^<>]+/); source = substr($4, 2, RLENGTH - 1); sink = substr($4, RLENGTH + 2) }
    $1 == chrom && $2 < end { n++; if (source != prevSink) apart++ }
    $1 != chrom || $3 > end { end = $3 }
    { chrom = $1; prevSink = sink }
    END { printf "%d overlapping the one before, %d of them not at its end segment", n, apart }' "$work/kept.tsv")
  log "$(wc -l <"$work/kept.tsv") structural records kept, $overlaps"

  write_sv_states "$work/haplotypes.txt" "$out" <"$work/kept.tsv"
}
