#!/bin/bash
#
# checkLosses.test.sh
#
# The scripts that hold a loss to its haplotype's walks, on a graph made up here
# (walksFixture.py): checkLosses.mjs must pass a true table and fail one planted
# fault of each kind, and holdLosses.py and ownCopies.py must take each fault
# away and keep every true loss.
# Run: ./checkLosses.test.sh
#
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export PYTHONDONTWRITEBYTECODE=1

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

# One sample a case, each with one contig or two over
#   A 3000, L 1500, B 3000, M 1600, C 3000, N-run 60, D 3000, P 1500, Q 1500, F 3000,
#   a stretch of 1200 twice, E 3000
python3 - "$here" "$tmp" <<'EOPY'
import sys

here, tmp = sys.argv[1:3]
sys.path.insert(0, here)
from walksFixture import Graph, bases, turned

g = Graph(tmp)
size = {'A': 3000, 'L': 1500, 'B1': 20, 'B2': 2980, 'M': 1600, 'C': 3000, 'D': 3000, 'P': 1500, 'Q': 1500, 'F': 3000, 'T1': 1200, 'E': 3000}
whole = {n: bases(n, k) for n, k in size.items()}
whole['gap'] = 'N' * 60
whole['T2'] = whole['T1']
order, at = [], 0
starts = {}
# steps of 100 bp, as a graph has
for n in ('A', 'L', 'B1', 'B2', 'M', 'C', 'gap', 'D', 'P', 'Q', 'F', 'T1', 'T2', 'E'):
    starts[n] = at
    parts = [whole[n][i : i + 100] for i in range(0, len(whole[n]), 100)]
    names = [f'{n}.{i}' for i in range(len(parts))]
    for name, b in zip(names, parts):
        g.node(name, b)
    order.append(names)
    at += len(whole[n])
part = dict(zip(starts, order))
g.reference([n for names in order for n in names])
g.node('turnedM', turned(whole['M']))
g.node('ownL', whole['L'])
g.node('new', bases('new', 1500))
back = lambda names: ['-' + n for n in reversed(names)]
line = lambda *names: [s for n in names for s in part[n]]
end = line('F', 'T1', 'T2', 'E')
rest = line('gap', 'D', 'P', 'Q') + end
P = part

walks = {
    # losses that hold
    'true': [line('A', 'B1', 'B2', 'M', 'C') + rest],
    'spanned': [line('A', 'B1', 'B2', 'M', 'C') + rest],
    # a transposon gone from here and new 2 kb further on
    'moved': [line('A', 'B1', 'B2')[:50] + ['ownL'] + line('A', 'B1', 'B2')[50:] + line('M', 'C') + rest],
    'elsewhere': [line('A') + line('B1', 'B2')[:20] + ['ownL'] + line('B1', 'B2')[20:] + line('M', 'C') + rest],
    'reference': [line('A', 'L', 'B1', 'B2', 'M', 'C') + rest],
    # one fault each
    'has': [line('A', 'L', 'B1', 'B2', 'M', 'C') + rest],
    'gap': [line('A'), ('gap', 100), line('B1', 'B2', 'M', 'C') + rest],
    'missing': [line('A'), ('missing', 700), line('B1', 'B2', 'M', 'C') + rest],
    'turn': [line('A') + back(line('B1', 'B2')) + line('M', 'C') + rest],
    'other': [line('A', 'B1', 'B2', 'M', 'C') + rest],
    'inverted': [line('A', 'L', 'B1', 'B2') + ['turnedM'] + line('C') + rest],
    'beside': [line('A', 'B1') + ['ownL'] + line('B2', 'M', 'C') + rest],
    # loses Q, said to lose P
    'shifted': [line('A', 'L', 'B1', 'B2', 'M', 'C', 'gap', 'D', 'P') + end],
    'overgap': [line('A', 'L', 'B1', 'B2', 'M')[:-1] + line('D', 'P', 'Q') + end],
    'twice': [line('A', 'B1', 'B2', 'M', 'C') + rest],
    # loses the second of two copies, said to lose the first: the same bases are left
    'eitherway': [line('A', 'L', 'B1', 'B2', 'M', 'C', 'gap', 'D', 'P', 'Q', 'F', 'T1', 'E')],
}
del walks['moved']
for name, parts in walks.items():
    g.walk(f'{name}#1#c1', parts)
# a second contig that has the stretch, and one that spans it and jumps it
g.walk('other#1#c2', [line('L')])
g.walk('spanned#1#c2', [line('A')[10:] + line('B1', 'B2')[:9]])
g.write()

ref = g.sequence
samples = list(walks)
loss = lambda n: (starts[n], len(whole[n]))


def record(at, lost, gained, who, snarl='>1>9'):
    """At the base before `at`: `lost` bp of the reference go, `gained` come"""
    genotypes = ['1' if s in who else '0' for s in samples]
    return at, '\t'.join(['chr1', str(at), snarl, ref[at - 1 : at + lost], ref[at - 1] + gained, '.', '.', '.', 'GT', *genotypes])


L, M, Q, C = loss('L'), loss('M'), loss('Q'), starts['C']
either = record(starts['T1'], 1200, '', {'eitherway'})
held = [record(*L, '', {'true', 'spanned', 'elsewhere'}), record(starts['B2'] + 1900, 0, whole['L'], {'elsewhere'}), either]
planted = {
    'has it': [record(*L, '', {'has'})],
    'a gap': [record(*L, '', {'gap'})],
    'missing contig': [record(*L, '', {'missing'})],
    'a turn': [record(*L, '', {'turn'})],
    'another contig has it': [record(*L, '', {'other'})],
    'an inversion as two': [record(M[0], M[1], '', {'inverted'}), record(M[0] - 1, 0, turned(whole['M']), {'inverted'})],
    'a copy beside it': [record(*L, '', {'beside'}), record(starts['B2'], 0, whole['L'], {'beside'})],
    # its site runs from D to F, so what its walk loses there is inside it
    'merged off its place': [record(starts['P'], 1500, '', {'shifted'}, f">{g.ids[part['D'][-1]]}>{g.ids[part['F'][0]]}")],
    'a gap in the reference': [record(starts['C'], 3060, '', {'overgap'})],
    'a loss in two records': [record(*L, '', {'twice'}), record(L[0] + 40, L[1] - 40, '', {'twice'})],
}
head = ['##fileformat=VCFv4.2', f'##contig=<ID=chr1,length={len(ref)}>', '\t'.join(['#CHROM', 'POS', 'ID', 'REF', 'ALT', 'QUAL', 'FILTER', 'INFO', 'FORMAT', *samples])]


def table(name, records):
    with open(f'{tmp}/{name}.vcf', 'w') as f:
        f.write('\n'.join([*head, *(text for _, text in sorted(records))]) + '\n')


table('true', held)
for n, (name, records) in enumerate(planted.items()):
    table(f'plant{n}', held + records)
    print(f'plant{n}\t{name}', file=open(f'{tmp}/plants.tsv', 'a'))
table('all', held + [r for name, records in planted.items() for r in records])
EOPY

audit() {
  bgzip -f "$tmp/$1.vcf" && tabix -f -p vcf "$tmp/$1.vcf.gz" &&
    node "$here/checkLosses.mjs" "$tmp/$1.vcf.gz" "$tmp/x.walks.gz" 'R#0#' "$tmp/seg" --jobs 1 >"$tmp/$1.out" 2>&1
  echo "$? $(sed -n 's/^  \([a-z ]*\): .*, as \([a-z]*\)#1 .*/\1 \2/p' "$tmp/$1.out" | tr '\n' ';')"
}
grep '^S' "$tmp/x.gfa" | python3 -I "$here/segments.py" "$tmp/seg" 2>/dev/null
check "true losses pass: one that a second row spans and jumps, and one the walk has in the other copy" "0 " "$(audit true)"
check "$(head -1 "$tmp/true.out")" "4 genotypes of a loss of 1000 bp or more held to the walks, 0 fail" "$(head -1 "$tmp/true.out")"
expect=(
  'has it has;'
  'not joined gap;'
  'not joined missing;'
  'not joined turn;'
  'has it other;'
  'turned round inverted;'
  'in line beside;'
  'has it shifted;'
  'reference gap overgap;'
  'lost twice twice;'
)
while IFS=$'\t' read -r plant name; do
  check "the check fails $name" "1 ${expect[${plant#plant}]}" "$(audit "$plant")"
done <"$tmp/plants.tsv"

# The builder's own steps on all of it at once
python3 -I "$here/holdLosses.py" "$tmp/x.walks.gz" 'R#0#' "$tmp/seg" <"$tmp/all.vcf" >"$tmp/held.vcf" 2>"$tmp/held.txt" || cat "$tmp/held.txt"
python3 -I "$here/ownCopies.py" "$tmp/x.walks.gz" 'R#0#' "$tmp/seg" <"$tmp/held.vcf" >"$tmp/own.vcf" 2>"$tmp/own.txt" || cat "$tmp/own.txt"
# <change of length> <INV> <who carries it> at a place, and what the others have there
at() {
  grep -v '^##' "$tmp/$1.vcf" | awk -F'\t' -v pos="$2" -v call="$3" '
    NR == 1 { for (i = 10; i <= NF; i++) name[i] = $i; next }
    $2 == pos { printf "%s%d", sep, length($5) - length($4); if ($8 ~ /INV/) printf " INV"; if ($8 ~ /MOVED/) printf " MOVED"; for (i = 10; i <= NF; i++) if ($i == call) printf " %s", name[i]; sep = "; " }'
}
check "a loss is kept where the walks bear it out" "-1500 twice; -1500 true spanned elsewhere" "$(at own 3000 1)"
check "and of two that overlap the longer one" "" "$(at own 3040 1)"
check "a gap, missing contig, a turn and another contig's copy leave it unknown" "-1500 gap missing turn other twice" "$(at own 3000 . | sed 's/.*; //')"
check "and one that has the stretch is reference" "-1500 reference has inverted beside shifted overgap eitherway" "$(at own 3000 0 | sed 's/.*; //')"
check "a transposon new further on stays a gain" "1500 elsewhere" "$(at own 6420 1)"
check "a loss vcfwave put off its place moves to where the walk has it" "-1500 MOVED shifted" "$(at own 16660 1)$(at own 15160 1)"
check "a loss of either of two copies stays where it is" "-1200 eitherway" "$(at own 21160 1)"
check "a stretch turned round is one inversion" "0 INV inverted" "$(at own 7501 1)"
check "a copy beside its place is no loss and no gain" "" "$(grep -v '^#' "$tmp/own.vcf" | awk -F'\t' '{ print $20 }' | grep 1)"
counted() { sed -n "s/^$1: //p" "$tmp/held.txt" "$tmp/own.txt"; }
check "each step says what it took away" "1 1 0" "$(counted 'own copies turned round in place') $(counted 'own copies in line, now reference') $(counted 'own copies not told')"
exit $fail
