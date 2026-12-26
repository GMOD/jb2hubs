#!/bin/bash
#
# maskGapAlleles.test.sh
#
# Tests for gapAlleles.py, gapSpans.py and maskGapAlleles.py on synthetic
# snarls and walks.
# Run: ./maskGapAlleles.test.sh
#

set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

fail=0
check() {
  local desc="$1" expected="$2" actual="$3"
  if [[ "$expected" == "$actual" ]]; then
    echo "ok   - $desc"
  else
    echo "FAIL - $desc"
    echo "       expected: $expected"
    echo "       actual:   $actual"
    fail=1
  fi
}

gap=$(printf 'N%.0s' {1..12})
tabs() { tr ' ' '\t'; }
# a snarl where a's second copy, and haploid c, have a gap; one where a lower-case
# run of 10 is b's; one with 9 N; and one whose reference has the N
tabs >"$tmp/raw.vcf" <<VCF
##fileformat=VCFv4.2
#CHROM POS ID REF ALT QUAL FILTER INFO FORMAT a b c
chr1 100 >1>9 ACGT A,AC${gap}G . . . GT:DP 1|2:5 0|1:5 2:5
chr1 200 >9>12 ACGT Annnnnnnnnn . . . GT 0|0 .|1 0
chr1 300 >12>15 ACGT ANNNNNNNNN . . . GT 0|1 0|0 0
chr1 400 >15>18 A${gap} A . . . GT 0|1 0|0 0
VCF
python3 -I "$here/gapAlleles.py" <"$tmp/raw.vcf" >"$tmp/gaps.tsv"
check 'haplotypes with a gap in their allele' \
  "$(printf '%s\n' '>1>9 a 1' '>1>9 c 0' '>9>12 b 1' | tabs)" \
  "$(cat "$tmp/gaps.tsv")"

# vcfwave's records of the first snarl: a deletion only the gapped copies carry, one b
# carries too, and one a's other copy carries; then snarls the list lacks, one of a like name
tabs >"$tmp/wave.vcf" <<'VCF'
##fileformat=VCFv4.2
#CHROM POS ID REF ALT QUAL FILTER INFO FORMAT a b c
chr1 100 >1>9_1 ACGT A . . . GT:DP 0|1:5 0|0:5 1:5
chr1 101 >1>9_2 ACGT A . . . GT:DP 0|1:5 0|1:5 1:5
chr1 102 >1>9 ACGT A . . . GT:DP 1|0:5 0|0:5 0:5
chr1 103 >1>90 ACGT A . . . GT 0|1 0|0 1
chr1 300 >12>15_4 ACGT A . . . GT 0|1 0|0 0
VCF
: >"$tmp/none.tsv"
mask() { python3 -I "$here/maskGapAlleles.py" "$@"; }
rows() { grep -v '^#' | cut -f2,10- | tr '\t' ' '; }
mask "$tmp/gaps.tsv" "$tmp/none.tsv" <"$tmp/wave.vcf" >"$tmp/masked.vcf" 2>"$tmp/said"
check 'they have no genotype in any record of the snarl' \
  "$(printf '%s\n' '101 >1>9_2 0|.:5 0|1:5 .:5' '102 >1>9 1|.:5 0|0:5 .:5' \
    '103 >1>90 0|1 0|0 1' '300 >12>15_4 0|1 0|0 0')" \
  "$(grep -v '^#' "$tmp/masked.vcf" | cut -f2,3,10- | tr '\t' ' ')"
check 'what it says it did' \
  "$(printf '%s\n' '6 genotypes at a gap taken away, 1 records left with no carrier dropped' 'reference gap: 0')" \
  "$(cat "$tmp/said")"

# the walks' own gaps: b's from 200 to 300, read backwards; c's at a point, 500; a's
# second copy's from 700 to 900, on the reference's own N, so no allele has it, and
# another from 1000 to 2000, of which its other contigs read two stretches and a change
# from 1750 to 1800, but not one from 1850 to 1900 that lacks sequence; and one of its
# first copy's at 1500, which one of its other contigs walks past
tabs >"$tmp/walks" <<'ROWS'
R#0#chr1 199 301 departure b#1#k 0 120 100 300 + 1 200 + 1 . nBp:i:100
R#0#chr1 499 501 departure c#0#k 0 100 100 500 + 1 500 + 1 . nBp:i:93
R#0#chr1 699 901 departure a#2#k 0 100 100 700 + 1 900 + 1 . ps:Z:x nBp:i:10
R#0#chr1 999 2001 departure a#2#k 0 100 100 1000 + 1 2000 + 1 . nBp:i:10
R#0#chr1 1499 1501 departure a#1#k 0 100 100 1500 + 1 1500 + 1 . nBp:i:10
R#0#chr1 1749 1801 departure a#2#l 0 5 0 1750 + 1 1800 + 1 .
R#0#chr1 1849 1901 departure a#2#l 0 5 5 1850 + 1 1900 + 1 .
R#0#chr1 0 200 walk b#1#k 0 0 7 0 5 1,2
R#0#chr1 1600 1700 abridged a#2#m 0 0 7 0 5 1,2
R#0#chr1 1200 1300 walk a#2#l 0 0 7 0 5 1,2
R#0#chr1 1250 1350 walk a#2#l 0 0 7 0 5 1,2
R#0#chr1 1400 1600 walk a#1#l 0 0 7 0 5 1,2
ROWS
python3 -I "$here/gapSpans.py" <"$tmp/walks" >"$tmp/spans.tsv"
check 'the reference left out at a gap, less what is read elsewhere' \
  "$(printf '%s\n' 'chr1 700 900 a 2' 'chr1 1000 1200 a 2' 'chr1 1350 1600 a 2' \
    'chr1 1700 1750 a 2' 'chr1 1800 2000 a 2' 'chr1 200 300 b 1' 'chr1 500 500 c 0' | tabs)" \
  "$(cat "$tmp/spans.tsv")"

# a deletion that ends 1 bp short of b's gap, one that ends at it, one inside it and an
# insertion at its end; insertions at c's point and 1 bp past it; a deletion of a's own gap,
# which its other copy has too, and one longer than the gap
long() { printf "%$1s" '' | tr ' ' A; }
tabs >"$tmp/at.vcf" <<VCF
#CHROM POS ID REF ALT QUAL FILTER INFO FORMAT a b c
chr1 100 >1>2 $(long 100) A . . . GT 0|0 1 0
chr1 101 >1>2 $(long 100) A . . . GT 0|1 1 0
chr1 220 >1>2 $(long 50) A . . . GT 1|0 1 0
chr1 300 >1>2 A $(long 60) . . . GT 0|1 1 0
chr1 500 >3>4 A $(long 60) . . . GT 0|1 0 1
chr1 501 >3>4 A $(long 60) . . . GT 0|0 0 1
chr1 600 >5>6 $(long 400) A . . . GT 0|1 1 0
chr1 700 >5>6 $(long 201) A . . . GT 1|1 0 0
chr2 700 >7>8 $(long 201) A . . . GT 1|1 0 0
VCF
check 'no genotype where a record touches the gap of a walk' \
  "$(printf '%s\n' '100 0|0 1 0' '101 0|1 . 0' '220 1|0 . 0' '300 0|1 . 0' '500 0|1 0 .' '501 0|0 0 1' \
    '600 0|. 1 0' '700 1|. 0 0' '700 1|1 0 0')" \
  "$(mask "$tmp/none.tsv" "$tmp/spans.tsv" <"$tmp/at.vcf" 2>/dev/null | rows)"

# alleles of two snarls that start at one base, joined under both names and split again
tabs >"$tmp/joined.vcf" <<'VCF'
#CHROM POS ID REF ALT QUAL FILTER INFO FORMAT a b c
chr1 99 >0>1_1;>1>9_3;chr1_99_0 TACGT T . . . GT 0|1 1|0 1
VCF
check 'nor in a record that names the snarl second' '99 0|. 1|0 .' \
  "$(mask "$tmp/gaps.tsv" "$tmp/none.tsv" <"$tmp/joined.vcf" 2>/dev/null | rows)"

# a gap at a snarl the list lacks; one nobody carries; the reference's own
left() {
  printf '%s\n' '#CHROM POS ID REF ALT QUAL FILTER INFO FORMAT a' "$1" | tabs |
    { mask "$tmp/gaps.tsv" "$tmp/none.tsv" >/dev/null; } 2>&1
  echo "exit $?"
}
check 'a gap that is left stops the build' \
  "$(printf '%s\n' 'chr1:500 >20>22 still has a gap in its allele' 'exit 1')" \
  "$(left "chr1 500 >20>22 A A${gap}C . . . GT 0|1")"
none='0 genotypes at a gap taken away, 0 records left with no carrier dropped'
check 'unless nobody carries it' "$(printf '%s\n' "$none" 'reference gap: 0' 'exit 0')" \
  "$(left "chr1 500 >20>22 A A${gap}C . . . GT 0|0")"
check 'a record over a gap of the reference is left out and counted' "$(printf '%s\n' "$none" 'reference gap: 1' 'exit 0')" \
  "$(left "chr1 500 >20>22 A${gap}C ATTTT${gap}C . . . GT 0|1")"

# alleles less what they share: a loss whose site is longer, a gain whose site spans a gap of the
# reference, one that is as short as it can be, and an inversion, which stays
check 'an allele is no longer than its change' \
  "$(printf '%s\n' '10 ACGT A' '13 G GTT' '20 CAAAA C' '30 AC GT' | tr ' ' '\t')" \
  "$(tabs <<VCF | python3 -I "$here/trimAlleles.py" | cut -f2,4,5
chr1 10 >1>2 ACGTTTTTTTTT ATTTTTTTT . . . GT 0|1
chr1 11 >1>2 CTG${gap}C CTGTT${gap}C . . . GT 0|1
chr1 20 >1>2 CAAAA C . . . GT 0|1
chr1 30 >1>2 AC GT . . SVTYPE=INV GT 0|1
VCF
  )"

# the callset leaves a sample out
cut -f1-9,11- "$tmp/wave.vcf" >"$tmp/without.vcf"
check 'a sample the callset leaves out' '101 0|1:5 .:5' \
  "$(mask "$tmp/gaps.tsv" "$tmp/none.tsv" <"$tmp/without.vcf" 2>/dev/null | rows | head -1)"
check 'empty lists change nothing' "$(cat "$tmp/wave.vcf")" \
  "$(mask "$tmp/none.tsv" "$tmp/none.tsv" <"$tmp/wave.vcf" 2>/dev/null)"
exit $fail
