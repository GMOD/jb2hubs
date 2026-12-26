#!/bin/bash
#
# svStates.test.sh
#
# Tests for the steps svStates.sh gives every sidecar build: the sidecar it
# writes reads back by region under its haplotypes line, and PUBLISH=0 uploads
# nothing.
# Run: ./svStates.test.sh
#

set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
# shellcheck source=../../lib/common.sh
source "$here/../../lib/common.sh"
# shellcheck source=svStates.sh
source "$here/svStates.sh"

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

printf 'A#1\nA#2\nB#1\n' >"$tmp/haplotypes.txt"
printf 'chr1\t100\t200\tdel\t1:-1700\t110\t.\nchr2\t300\t301\tins\t1:+6400\t011\t.\n' |
  write_sv_states "$tmp/haplotypes.txt" "$tmp/x.tsv.gz" >"$tmp/log.txt"

check "the first line names the haplotypes" "#haplotypes	A#1,A#2,B#1" \
  "$(gzip -dc "$tmp/x.tsv.gz" | head -1)"
check "a region reads its row back" "chr2	300	301	ins	1:+6400	011	." \
  "$(tabix "$tmp/x.tsv.gz" chr2:301-301)"
check "the log counts rows and haplotypes" "2 records over 3 haplotypes" \
  "$(grep -o '[0-9]* records over [0-9]* haplotypes' "$tmp/log.txt")"
check "no partial file is left" "" "$(ls "$tmp"/*.part 2>/dev/null)"

check "a haplotype with no loss at a row passes, and is logged" "B#1 at chr1:100: 0" \
  "$(assert_no_loss "$tmp/x.tsv.gz" chr1 100 B#1 | grep -o 'B#1 at.*')"
check "a gain is no loss" "A#2 at chr2:300: +6400" \
  "$(assert_no_loss "$tmp/x.tsv.gz" chr2 300 A#2 | grep -o 'A#2 at.*')"
check "a haplotype with a loss there fails" "failed" \
  "$(assert_no_loss "$tmp/x.tsv.gz" chr1 100 A#1 >/dev/null 2>&1 || echo failed)"
check "a row that is not there fails" "failed" \
  "$(assert_no_loss "$tmp/x.tsv.gz" chr1 101 A#1 >/dev/null 2>&1 || echo failed)"
check "a haplotype that is not there fails" "failed" \
  "$(assert_no_loss "$tmp/x.tsv.gz" chr1 100 C#1 >/dev/null 2>&1 || echo failed)"

printf 'S\t1\tACGT\tLN:i:4\tSN:Z:R\tSO:i:0\tSR:i:0\nS\t2\tAC\tSN:Z:Q\tSO:i:7\tSR:i:1\nL\t1\t+\t2\t+\t0M\n' >"$tmp/x.rgfa"
check "an rGFA's segments are read with their places" "1 4 0 0,2 2 7 1" \
  "$(rgfa_segments <"$tmp/x.rgfa" | tr '\t' ' ' | paste -sd,)"
check "a GFA with no rGFA tags is refused" "failed" \
  "$(printf 'S\t1\tACGT\n' | rgfa_segments >/dev/null 2>&1 || echo failed)"
printf '>a x\nACNNNNN\nNNNNNGT\n>b\nNNNNNNNNN\n' >"$tmp/x.fa"
check "a run of 10 N is a gap across lines, and one of 9 is not" "P#a 2 12" \
  "$("$here/fastaGaps.py" --prefix P# "$tmp/x.fa" | tr '\t' ' ')"

printf '1\n3\n' >"$tmp/lines"
check "a call that names no loss is none, and the rest stand" "=,.,-1200,." \
  "$(printf '=\n-2000\n-1200\n=\n' | no_call_at "$tmp/lines" | paste -sd,)"
: >"$tmp/lines"
check "no line named leaves every call" "=,-2000" "$(printf '=\n-2000\n' | no_call_at "$tmp/lines" | paste -sd,)"

own=$'chr1\t100\t>1>2\t=\t-2000\nchr1\t900\t>2>3\t-1200\t=\nchr2\t100\t>4>5\t=\t='
listed() { printf '# strain\n%s\n' "$1" >"$tmp/listed.tsv" && no_call_listed "$tmp/listed.tsv" A B <<<"$own" 2>/dev/null; }
check "a listed loss is no call of its own strain and bubble" "=. .= ==" \
  "$(listed $'B\tchr1\t100\t2100\nA\tchr1\t900\t2100' | cut -f4,5 | tr -d '\t' | paste -sd' ')"
check "a listed loss at no bubble fails" "failed" "$(listed $'A\tchr1\t101\t2100' >/dev/null || echo failed)"
check "a listed loss of no strain fails" "failed" "$(listed $'C\tchr1\t100\t2100' >/dev/null || echo failed)"

# a contig that has the 5 kb at 10,000 of 20 kb: in one go; right beside, as the
# next 5 kb; at another place; and on the other strand
in_line() {
  (cd "$here" && python3 -B -c '
import sys
from inLineLosses import in_line
paf = "".join("\t".join(["s", sys.argv[2], a, b, strand, "s", "20000", c, d, bases, bases, "60", "cg:Z:" + cigar]) + "\n"
              for a, b, strand, c, d, bases, cigar in (row.split() for row in sys.argv[3:]))
print(in_line(paf, (10000, 15000), int(sys.argv[1]), 20000, int(sys.argv[2])))' "$@")
}
check "a loss the contig matches in one go is none" "True" \
  "$(in_line 5000 20000 "0 20000 + 0 20000 20000 20000M")"
check "so is one it has 300 bp from its place, of 20 kb read" "True" \
  "$(in_line 5000 20000 "0 10000 + 0 10000 10000 10000M" "10300 15300 + 10000 15000 5000 5000M")"
check "one it lacks is a loss" "False" \
  "$(in_line 5000 15000 "0 15000 + 0 20000 15000 10000M5000D5000M")"
check "so is one whose sequence lies at another place" "False" \
  "$(in_line 5000 20000 "0 15000 + 0 20000 15000 10000M5000D5000M" "15000 20000 + 10000 15000 5000 5000M")"
check "and one the contig has turned round" "False" \
  "$(in_line 5000 20000 "0 10000 + 0 10000 10000 10000M" "10000 15000 - 10000 15000 5000 5000M" "15000 20000 + 15000 20000 5000 5000M")"
check "what a contig matches from its far end counts too" "True" \
  "$(in_line 5000 26000 "0 8000 + 0 8000 8000 8000M" "14000 26000 + 8000 20000 12000 12000M")"

rclone_copy_with_indexes() {
  echo "rclone called" >&2
  echo 1
}
PUBLISH=0 publish_built "$tmp" "jbrowse-data:jbrowse.org/pangenome/x/sv-states" x \
  >"$tmp/publish.txt" 2>&1
check "PUBLISH=0 uploads nothing" "" "$(grep 'rclone called' "$tmp/publish.txt")"

cloudfront_invalidate() { echo "invalidate $1"; }
check "a changed upload invalidates its own files" "invalidate /pangenome/x/sv-states/x*" \
  "$(publish_built "$tmp" "jbrowse-data:jbrowse.org/pangenome/x/sv-states" x 2>/dev/null | grep invalidate)"

exit $fail
