#!/bin/bash
#
# movedCopyAlleles.test.sh
#
# Tests for movedCopyAlleles.py on made-up walks, and for the check of its shell
# step that a list is of the walk file's graph.
# Run: ./movedCopyAlleles.test.sh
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
tabs() { tr ' ' '\t'; }
long() { printf "%$1s" '' | tr ' ' "${2:-C}"; }

# Three bubbles of the graph: 100 to 5,000, 6,100 to 6,200 and 7,100 to 9,900. a skips the 2 kb
# from 1,000 to 3,000 and has them at 6,150, and lacks 600 bp from 3,500 on. b skips the 2 kb and
# has no copy. c has 2 kb more at 6,150 and nothing less. d turns round from 7,200 to 9,200, on
# two contigs. e
# skips that on one contig and walks it on another. f lacks 1,500 bp further on, and g has 98 bp
# of its own where it turns round, and h 1,900. i walks 7,200 to 9,200 twice.
# j lacks 300 bp there and has 400 of its own. The bubble from 950 to 2,000 has half of a's skip
tabs >"$tmp/runs" <<'RUNS'
node 1 0 100
node 9 5000 5100
node 10 6000 6100
node 19 6200 6300
node 20 7000 7100
node 29 9900 10000
node 30 850 950
node 31 2000 2100
>a#1#k
0 1000 0 1000 +
1000 1500 3000 3500 +
1500 3550 4100 6150 +
5550 9400 6150 10000 +
>b#1#k
0 1000 0 1000 +
1000 8000 3000 10000 +
>c#1#k
0 6150 0 6150 +
8150 12000 6150 10000 +
>d#1#k
0 7200 0 7200 +
7200 9200 7200 9200 -
9200 10000 9200 10000 +
>d#1#l
0 200 7000 7200 +
200 2200 7200 9200 -
2200 2300 9200 9300 +
>e#1#k
0 7200 0 7200 +
7200 8000 9200 10000 +
>e#1#l
500 3500 7000 10000 +
>f#1#k
0 7300 0 7300 +
7300 8500 8800 10000 +
>g#1#k
0 7200 0 7200 +
7200 9200 7200 9200 -
9298 10098 9200 10000 +
>h#1#k
0 7200 0 7200 +
7200 9200 7200 9200 -
11100 11900 9200 10000 +
>i#1#k
0 9200 0 9200 +
9200 12000 7200 10000 +
>j#1#k
0 7300 0 7300 +
7300 8200 7600 8500 +
8600 10100 8500 10000 +
RUNS
gzip >"$tmp/list.gz" <<LIST
# Stretches
# graph:Z:one reference:Z:R
$(echo 'chr1 1000 6151 1000-3000 6150-6151 a#1' | tr ' ' '\t')
LIST
hold() {
  { printf '%s\n' '#CHROM POS ID REF ALT QUAL FILTER INFO FORMAT a b c d e f g h' "$@" | tabs; } |
    python3 -I "$here/movedCopyAlleles.py" "$tmp/list.gz" "$tmp/runs" 2>"$tmp/said" |
    grep -v '^#' | cut -f2,10- | tr '\t' ' '
}
loss() { echo "chr1 $1 $2 A$(long "$3") A . . ${4:-.} GT"; }
gain() { echo "chr1 $1 $2 A A$(long "$3") . . ${4:-.} GT"; }

check 'a loss on the list, shifted along a repeat, and one that is on no line' \
  '801 .|0 1|0 0|0 0|0 0|0 0|0 0|0 0|0' \
  "$(hold "$(loss 801 '>1>9_1' 2000) 1|0 1|0 0|0 0|0 0|0 0|0 0|0 0|0")"
check 'its copy, and a gain of another haplotype' \
  '6121 .|0 0|0 1|0 0|0 0|0 0|0 0|0 0|0' \
  "$(hold "$(gain 6121 '>10>19' 2000) 1|0 0|0 1|0 0|0 0|0 0|0 0|0 0|0")"
check 'another change of its own in that bubble stays' \
  '3501 1|0 0|0 0|0 0|0 0|0 0|0 0|0 0|0' \
  "$(hold "$(loss 3501 '>1>9_2' 600) 1|0 0|0 0|0 0|0 0|0 0|0 0|0 0|0")"
check 'one that its walk has not is taken away' \
  '3501 .|0 0|0 0|1 0|0 0|0 0|0 0|0 0|0' \
  "$(hold "$(loss 3501 '>1>9_2' 620) 1|0 0|0 0|1 0|0 0|0 0|0 0|0 0|0")"
check 'unless a merge can have made the difference' \
  '3501 1|0 0|0 0|1 0|0 0|0 0|0 0|0 0|0' \
  "$(hold "$(loss 3501 '>1>9_2' 620 NumCollapsed=2) 1|0 0|0 0|1 0|0 0|0 0|0 0|0 0|0")"
check 'a merged loss is the one on the list too' \
  '801 .|0 1|0 0|0 0|0 0|0 0|0 0|0 0|0' \
  "$(hold "$(loss 801 '>1>9_1' 2050 NumCollapsed=2) 1|0 1|0 0|0 0|0 0|0 0|0 0|0 0|0")"
check 'a bubble that the list does not touch, named second as well' \
  "$(printf '%s\n' '801 .|0 1|0 0|0 0|0 0|0 0|0 0|0 0|0' '7301 1|0 0|0 0|0 0|0 0|0 1|0 0|0 0|0')" \
  "$(hold "$(loss 801 '>20>29_1;>1>9' 2000) 1|0 1|0 0|0 0|0 0|0 0|0 0|0 0|0" \
    "$(loss 7301 '>20>29' 900) 1|0 0|0 0|0 0|0 0|0 1|0 0|0 0|0")"

check 'nor one that ends inside the skip' '801 1|0 0|0 0|0 0|0 0|0 0|0 0|0 0|0' \
  "$(hold "$(loss 801 '>30>31' 999) 1|0 0|0 0|0 0|0 0|0 0|0 0|0 0|0")"

check 'a loss of what the walk has turned round, or another contig has' \
  '7201 0|0 0|0 0|0 .|0 .|0 1|0 .|0 0|0' \
  "$(hold "$(loss 7201 '>20>29_1' 2000) 0|0 0|0 0|0 1|0 1|0 1|0 1|0 0|0")"
inversion="$(loss 7201 '>20>29_1' 2000) 0|0 0|0 0|0 1|0 0|0 0|0 1|0 1|0"
check 'and its gain, though the walk has a little of its own there, but not one that is its own' \
  '9201 0|0 0|0 0|0 .|0 0|0 0|0 .|0 1|0' \
  "$(hold "$inversion" "$(gain 9201 '>20>29_2' 2000) 0|0 0|0 0|0 1|0 0|0 0|0 1|0 1|0")"
check 'a gain with no loss beside it is left as the caller has it' \
  '9201 0|0 0|0 0|0 1|0 0|0 0|0 0|0 0|0' \
  "$(hold "$(gain 9201 '>20>29_2' 2000) 0|0 0|0 0|0 1|0 0|0 0|0 0|0 0|0")"
check 'under 1 kb such a loss is left as the caller has it' \
  '7201 0|0 0|0 0|0 1|0 0|0 0|0 0|0 0|0' \
  "$(hold "$(loss 7201 '>20>29_1' 900) 0|0 0|0 0|0 1|0 0|0 0|0 0|0 0|0")"
check 'a loss that the walk bears out stays' \
  '7301 0|0 0|0 0|0 .|0 0|0 1|0 0|0 0|0' \
  "$(hold "$(loss 7301 '>20>29_1' 1500) 0|0 0|0 0|0 1|0 0|0 1|0 0|0 0|0")"

alleles() { grep -v '^#' | awk '{ print $2, length($4), length($5) }'; }
trimmed() {
  printf '%s\n' "#CHROM POS ID REF ALT QUAL FILTER INFO FORMAT ${sample:-f}" "$@" | tabs |
    python3 -I "$here/movedCopyAlleles.py" "$tmp/list.gz" "$tmp/runs" 2>"$tmp/said" | alleles
}
check 'a gain that is the reference walked once more stays' '9201 1 2001' \
  "$(sample=i trimmed "$(loss 7201 '>20>29' 2000) 1|0" "$(gain 9201 '>20>29' 2000) 1|0")"
check 'nor does a loss stay at a place that the walk passes beside its own' '' \
  "$(trimmed "$(loss 8901 '>20>29' 1000 NumCollapsed=2) 1|0")"
check 'a loss with no gain beside it stays where the walk leaves out some of it' '7201 2001 1' \
  "$(sample=j trimmed "$(loss 7201 '>20>29_1' 2000) 1|0")"
check 'neither side of an array told as a loss and a gain at once' '' \
  "$(sample=j trimmed "$(loss 7201 '>20>29_1' 2000) 1|0" "$(gain 9201 '>20>29_2' 2100) 1|0")"
check 'an allele is cut to its change' '7103 61 1' \
  "$(trimmed "chr1 7101 >20>29 AGT$(long 60)GATTACA AGTGATTACA . . . GT 1|0")"
check 'an inversion is left as it is' '7101 8 9' \
  "$(trimmed "chr1 7101 >20>29 AGTGATTA AGTTAATTA . . INV;SVTYPE=INV GT 1|0")"
check 'in order again' "$(printf '%s\n' '7102 61 1' '7105 61 1')" \
  "$(trimmed "chr1 7101 >20>29 AGTGT$(long 60) AGTGT . . . GT 1|0" \
    "chr1 7102 >20>29 A$(long 60) A . . . GT 1|0")"
gap=$(long 12 N)
check 'no record over a gap of the reference, unless both alleles have it' '7101 61 1' \
  "$(trimmed "chr1 7101 >20>29 A$(long 60)$gap A . . . GT 1|0" \
    "chr1 7101 >20>29 A$(long 60)T$gap AT$gap . . . GT 1|0")"
check 'a record that nobody carries goes' '' "$(trimmed "$(loss 7301 '>20>29' 60) 0|0")"
check 'a haploid genotype and a missing one' \
  '801 . 1 . .|1 0 ./. 0 0' \
  "$(hold "$(loss 801 '>1>9_1' 2000) 1 1 . .|1 0 ./. 0 0")"

printf '#walks\tformat:i:8\tgraph:Z:two\n' >"$tmp/walks.idx"
check 'a list of another graph is refused' \
  "$(printf '%s\n' "$tmp/list.gz is of graph:Z:one, and $tmp/walks of graph:Z:two" 'exit 1')" \
  "$("$here/movedCopyAlleles.sh" none "$tmp/list.gz" "$tmp/walks" "$tmp/out" 2>&1; echo "exit $?")"
exit $fail
