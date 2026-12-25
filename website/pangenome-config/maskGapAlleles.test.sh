#!/bin/bash
#
# maskGapAlleles.test.sh
#
# Tests for gapAlleles.py and maskGapAlleles.py on synthetic snarls.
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
mask() { python3 -I "$here/maskGapAlleles.py" "$@"; }
mask "$tmp/gaps.tsv" <"$tmp/wave.vcf" >"$tmp/masked.vcf" 2>"$tmp/said"
check 'they have no genotype in any record of the snarl' \
  "$(printf '%s\n' '101 >1>9_2 0|.:5 0|1:5 .:5' '102 >1>9 1|.:5 0|0:5 .:5' \
    '103 >1>90 0|1 0|0 1' '300 >12>15_4 0|1 0|0 0')" \
  "$(grep -v '^#' "$tmp/masked.vcf" | cut -f2,3,10- | tr '\t' ' ')"
check 'what it says it did' \
  '6 genotypes at a gap taken away, 1 records left with no carrier dropped' \
  "$(cat "$tmp/said")"

# alleles of two snarls that start at one base, joined under both names and split again
tabs >"$tmp/joined.vcf" <<'VCF'
#CHROM POS ID REF ALT QUAL FILTER INFO FORMAT a b c
chr1 99 >0>1_1;>1>9_3;chr1_99_0 TACGT T . . . GT 0|1 1|0 1
VCF
check 'nor in a record that names the snarl second' '99 0|. 1|0 .' \
  "$(mask "$tmp/gaps.tsv" <"$tmp/joined.vcf" 2>/dev/null | grep -v '^#' | cut -f2,10- | tr '\t' ' ')"

# a gap at a snarl the list lacks; one nobody carries; the reference's own, in both
left() {
  printf '%s\n' '#CHROM POS ID REF ALT QUAL FILTER INFO FORMAT a' "$1" | tabs |
    { mask "$tmp/gaps.tsv" >/dev/null; } 2>&1
  echo "exit $?"
}
check 'a gap that is left stops the build' \
  "$(printf '%s\n' 'chr1:500 >20>22 still has a gap in its allele' 'exit 1')" \
  "$(left "chr1 500 >20>22 A A${gap}C . . . GT 0|1")"
none='0 genotypes at a gap taken away, 0 records left with no carrier dropped'
check 'unless nobody carries it' "$(printf '%s\n' "$none" 'exit 0')" \
  "$(left "chr1 500 >20>22 A A${gap}C . . . GT 0|0")"
check 'or the reference has it too' "$(printf '%s\n' "$none" 'exit 0')" \
  "$(left "chr1 500 >20>22 A${gap}C ATTTT${gap}C . . . GT 0|1")"

# the callset leaves a sample out
cut -f1-9,11- "$tmp/wave.vcf" >"$tmp/without.vcf"
check 'a sample the callset leaves out' '101 0|1:5 .:5' \
  "$(mask "$tmp/gaps.tsv" <"$tmp/without.vcf" 2>/dev/null | grep -v '^#' | head -1 | cut -f2,10- | tr '\t' ' ')"
: >"$tmp/none.tsv"
check 'an empty list changes nothing' "$(cat "$tmp/wave.vcf")" \
  "$(mask "$tmp/none.tsv" <"$tmp/wave.vcf" 2>/dev/null)"
exit $fail
