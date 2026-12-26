#!/bin/bash
#
# checkLosses.test.sh
#
# The scripts that hold a loss to its haplotype's contig, on a graph made up here
# (walksFixture.py): holdLosses.py must take one planted fault of each kind away
# and keep every true loss, and checkLosses.py, which aligns the contigs from the
# assemblies, must pass a true table and fail each fault.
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
#   a stretch of 1200 twice, E 3000, a repeat of 12 units of 300, G 3000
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
whole['G'] = bases('G', 3000)
unit = bases('unit', 300)
units = [f'U{i}' for i in range(12)]
for i, u in enumerate(units):
    # no two units are the same: each has three bases of its own
    whole[u] = ''.join('ACGT'['ACGT'.index(b) - 1] if k in (20 + i, 120 + 2 * i, 220 + 3 * i) else b for k, b in enumerate(unit))
order, at = [], 0
starts = {}
# steps of 100 bp, as a graph has
for n in ('A', 'L', 'B1', 'B2', 'M', 'C', 'gap', 'D', 'P', 'Q', 'F', 'T1', 'T2', 'E', *units, 'G'):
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
g.node('ownU', ''.join(whole[u] for u in units[5:8]))
back = lambda names: ['-' + n for n in reversed(names)]
line = lambda *names: [s for n in names for s in part[n]]
tail = line(*units, 'G')
end = line('F', 'T1', 'T2', 'E') + tail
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
    'eitherway': [line('A', 'L', 'B1', 'B2', 'M', 'C', 'gap', 'D', 'P', 'Q', 'F', 'T1', 'E') + tail],
    # one unit of the repeat short, the eighth, and said to lack the second
    'oneunit': [line('A', 'L', 'B1', 'B2', 'M', 'C') + line('gap', 'D', 'P', 'Q', 'F', 'T1', 'T2', 'E', *units[:7], *units[8:], 'G')],
    'twounits': [line('A', 'L', 'B1', 'B2', 'M', 'C') + line('gap', 'D', 'P', 'Q', 'F', 'T1', 'T2', 'E', *units[:7], *units[8:], 'G')],
    # three units left out here and three of its own set down there: the contig has all twelve
    'phase': [line('A', 'L', 'B1', 'B2', 'M', 'C', 'gap', 'D', 'P', 'Q', 'F', 'T1', 'T2', 'E', *units[:2], *units[5:8]) + ['ownU'] + line(*units[8:], 'G')],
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


L, M = loss('L'), loss('M')
held = [
    record(*L, '', {'true', 'spanned', 'elsewhere'}),
    record(starts['B2'] + 1900, 0, whole['L'], {'elsewhere'}),
    record(starts['T1'], 1200, '', {'eitherway'}),
    record(starts['U1'], 300, '', {'oneunit'}),
]
planted = {
    'has': [record(*L, '', {'has'})],
    'gap': [record(*L, '', {'gap'})],
    'missing': [record(*L, '', {'missing'})],
    'turn': [record(*L, '', {'turn'})],
    'other': [record(*L, '', {'other'})],
    'inverted': [record(M[0], M[1], '', {'inverted'}), record(M[0] - 1, 0, turned(whole['M']), {'inverted'})],
    'beside': [record(*L, '', {'beside'}), record(starts['B2'], 0, whole['L'], {'beside'})],
    'shifted': [record(starts['P'], 1500, '', {'shifted'})],
    'phase': [record(starts['U2'], 900, '', {'phase'}), record(starts['U8'], 0, ''.join(whole[u] for u in units[5:8]), {'phase'})],
    'twice': [record(*L, '', {'twice'}), record(L[0] + 40, L[1] - 40, '', {'twice'})],
    # one unit short, and said to lack two
    'twounits': [record(starts['U1'], 300, '', {'twounits'}), record(starts['U9'], 300, '', {'twounits'})],
}
head = ['##fileformat=VCFv4.2', '##FORMAT=<ID=GT,Number=1,Type=String,Description="Genotype">', f'##contig=<ID=chr1,length={len(ref)}>', '\t'.join(['#CHROM', 'POS', 'ID', 'REF', 'ALT', 'QUAL', 'FILTER', 'INFO', 'FORMAT', *samples])]


def table(name, records):
    with open(f'{tmp}/{name}.vcf', 'w') as f:
        f.write('\n'.join([*head, *(text for _, text in sorted(records))]) + '\n')


table('true', held)
for name, records in planted.items():
    table(f'plant.{name}', records)
table('all', held + [r for records in planted.values() for r in records])
with open(f'{tmp}/assemblies.tsv', 'w') as f:
    for name in samples:
        print(f'{name}#1\t{tmp}/{name}.fa', file=f)
for name in samples:
    with open(f'{tmp}/{name}.fa', 'w') as f:
        for path, _ in g.walks:
            if path.split('#')[0] == name:
                print(f'>{path}\n{g.spelled(path)}', file=f)
with open(f'{tmp}/ref.fa', 'w') as f:
    print(f'>chr1\n{ref}', file=f)
EOPY
grep '^S' "$tmp/x.gfa" | python3 -I "$here/segments.py" "$tmp/seg" 2>/dev/null

# The builder's step on all of it at once
python3 -I "$here/holdLosses.py" "$tmp/x.walks.gz" 'R#0#' "$tmp/seg" "$tmp/log.tsv" <"$tmp/all.vcf" >"$tmp/held.vcf" 2>"$tmp/held.txt" || cat "$tmp/held.txt"
answers() { awk -F'\t' -v h="$1#0" '$7 == h { printf "%s%s %s", sep, $4, $8; sep = "; " }' "$tmp/log.tsv"; }
calls() {
  grep -v '^##' "$tmp/held.vcf" | awk -F'\t' -v h="$1" '
    NR == 1 { for (i = 10; i <= NF; i++) if ($i == h) at = i; next }
    $at == 1 { printf "%s%d", sep, length($5) - length($4); sep = " " }'
}
for true in true spanned elsewhere eitherway oneunit; do
  check "$true keeps its loss" "it is so" "$(answers $true | sed 's/^-[0-9]* //')"
done
check "a transposon gone from here and new 2 kb on is a loss and a gain" "-1500 1500" "$(calls elsewhere)"
check "a haplotype has no loss of what it has" "-1500 it has the stretch|" "$(answers has)|$(calls has)"
check "nor of what the callset has a little off its place" "-1500 it has the stretch|" "$(answers shifted)|$(calls shifted)"
check "nor of what the graph set down beside its place, and no gain" "|" "$(answers beside | grep -v 'it has the stretch')|$(calls beside)"
check "nor of units it has in another order, and no gain" "|" "$(answers phase | grep -v 'it has the stretch')|$(calls phase)"
check "past a gap it is not known" "-1500 no contig goes through|" "$(answers gap)|$(calls gap)"
check "nor past a contig the graph lacks" "-1500 no contig goes through|" "$(answers missing)|$(calls missing)"
check "nor where the contig turns" "-1500 no contig goes through|" "$(answers turn)|$(calls turn)"
check "nor where another contig has it" "-1500 another contig has it|" "$(answers other)|$(calls other)"
check "nor where it is turned round" "-1600 turned round|" "$(answers inverted | sed 's/;.*//')|$(calls inverted)"
check "of two losses that overlap the longer one stays" "-1500 it is so; -1460 overlaps a longer loss|-1500" "$(answers twice)|$(calls twice)"
check "a contig one unit short loses one, not two" "-300" "$(calls twounits)"
check "a haplotype that is not known at a loss is so in the other records there" ". . . . 0" "$(grep -v '^##' "$tmp/held.vcf" | awk -F'\t' '
  NR == 1 { for (i = 10; i <= NF; i++) at[$i] = i; next }
  $2 == 3000 { print $at["gap"], $at["missing"], $at["turn"], $at["other"], $at["has"]; exit }')"

audit() {
  bgzip -f "$tmp/$1.vcf" && tabix -f -p vcf "$tmp/$1.vcf.gz" &&
    python3 -I "$here/checkLosses.py" "$tmp/$1.vcf.gz" "$tmp/x.walks.gz" 'R#0#' "$tmp/seg" "$tmp/ref.fa" "$tmp/assemblies.tsv" --take 90 --out "$tmp/$1.tsv" >"$tmp/$1.out" 2>&1
  echo "$? $(awk -F'\t' '$7 != "borne out" { print $5 }' "$tmp/$1.tsv" | sort -u | tr '\n' ' ')"
}
cp "$tmp/held.vcf" "$tmp/after.vcf"
check "the check passes a table whose losses are true" "0 " "$(audit true)"
check "and the table that the step made of all these" "0 " "$(audit after)"
check "and fails a table with no loss" "1" "$(grep '^#' "$tmp/held.vcf" | bgzip >"$tmp/none.vcf.gz" && tabix -p vcf "$tmp/none.vcf.gz" &&
  python3 -I "$here/checkLosses.py" "$tmp/none.vcf.gz" "$tmp/x.walks.gz" 'R#0#' "$tmp/seg" "$tmp/ref.fa" "$tmp/assemblies.tsv" 2>/dev/null; echo $?)"
for plant in has gap missing turn inverted beside shifted phase; do
  check "it fails $plant" "1 $plant#0 " "$(audit "plant.$plant")"
done
exit $fail
