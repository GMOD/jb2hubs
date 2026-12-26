#!/bin/bash
#
# checkCalls.test.sh
#
# checkCalls.py holds the losses of any caller's VCF to the assemblies. Here are
# the assemblies of 16 haplotypes made up from one reference, and a VCF with a
# loss of each: true ones, and one fault of each kind that it has to find.
# Run: ./checkCalls.test.sh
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

python3 - "$tmp" <<'EOPY'
import random
import sys

tmp = sys.argv[1]


def bases(seed, n):
    r = random.Random(seed)
    return ''.join(r.choice('ACGT') for _ in range(n))


def turned(s):
    return s[::-1].translate(str.maketrans('ACGT', 'TGCA'))


def changed(s, every):
    """Every so many bases another one"""
    return ''.join('ACGT'['ACGT'.index(b) - 1] if i % every == every // 2 else b for i, b in enumerate(s))


size = {'A': 14000, 'L': 1500, 'B': 3000, 'M': 1600, 'C': 3000, 'P': 1500, 'Q': 1500, 'F': 3000, 'T1': 1200, 'E': 3000}
part = {name: bases(name, n) for name, n in size.items()}
part['T2'] = part['T1']
unit = bases('unit', 300)
units = [f'U{i}' for i in range(12)]
for i, u in enumerate(units):
    # each unit of the repeat has three bases of its own
    part[u] = ''.join('ACGT'['ACGT'.index(b) - 1] if k in (20 + i, 120 + 2 * i, 220 + 3 * i) else b for k, b in enumerate(unit))
part['G'] = bases('G', 14000)
order = ['A', 'L', 'B', 'M', 'C', 'P', 'Q', 'F', 'T1', 'T2', 'E', *units, 'G']
at, starts = 0, {}
for name in order:
    starts[name] = at
    at += len(part[name])
ref = ''.join(part[n] for n in order)
# a second sequence: a repeat longer than the window, in which one unit in six has a base of its own
monomer = bases('R', 170)
repeat = ''.join(changed(monomer, 171 + i) if i % 6 == 0 else monomer for i in range(140))
chr2 = bases('H', 3000) + repeat + bases('I', 3000)


def without(*names, **put):
    """The reference with some parts left out, or something else in their place"""
    return ''.join('' if n in names else put.get(n, part[n]) for n in order)


L, M = part['L'], part['M']
of = {
    # losses that hold
    'true': without('L'),
    'reverse': turned(without('L')),
    # a transposon gone from here and new 2 kb further on
    'elsewhere': without('L', B=part['B'][:2000] + L + part['B'][2000:]),
    # the second of two copies gone, and said to have lost the first
    'eitherway': without('T2'),
    # the eighth unit of the repeat gone, and said to have lost the second
    'oneunit': without('U7'),
    'symbolic': without('L'),
    'wide': without('L'),
    # faults
    'has': ref,
    'changed': without(L=changed(L, 10)),
    'beside': without('L', B=part['B'][:20] + L + part['B'][20:]),
    'shifted': without('Q'),
    # three units gone here and three more there
    'phase': without('U2', 'U3', 'U4', U7=part['U7'] + part['U5'] + part['U6'] + part['U7']),
    'inverted': without(M=turned(M)),
    'gap': without(L='N' * 100),
    # two units of a repeat that goes on past the window
    'endless': chr2[:3000] + chr2[3340:],
    # one unit gone, and said to have lost two
    'twounits': without('U7'),
}
loss = {name: [('L', len(L))] for name in of}
loss.update(eitherway=[('T1', 1200)], oneunit=[('U1', 300)], shifted=[('P', 1500)], phase=[('U2', 900)], inverted=[('M', 1600)], endless=[], twounits=[('U1', 300), ('U9', 300)])
rows = []
for name in of:
    for start, n in loss[name]:
        pos = starts[start]
        ref_allele, alt, info = ref[pos - 1 : pos + n], ref[pos - 1], 'SVTYPE=DEL'
        if name == 'symbolic':
            ref_allele, alt, info = ref[pos - 1], '<DEL>', f'SVTYPE=DEL;END={pos + n}'
        if name == 'wide':
            ref_allele, alt = ref[pos - 1 : pos + n + 400], ref[pos - 1] + ref[pos + n : pos + n + 400]
        rows.append((pos, '\t'.join(['chr1', str(pos), f'{name}.{start}', ref_allele, alt, '.', 'PASS', info, 'GT', *('0|1' if s == name else '0|0' for s in of)])))
rows.append((1 << 30, '\t'.join(['chr2', '14900', 'endless', chr2[14899:15240], chr2[14899], '.', 'PASS', 'SVTYPE=DEL', 'GT', *('0|1' if s == 'endless' else '0|0' for s in of)])))
rows.append((5000, '\t'.join(['chr1', '5000', 'failed', ref[4999:5200], ref[4999], '.', 'TRIM', '.', 'GT', *('0|1' for _ in of)])))
with open(f'{tmp}/calls.vcf', 'w') as f:
    f.write('\n'.join(['##fileformat=VCFv4.2', '\t'.join(['#CHROM', 'POS', 'ID', 'REF', 'ALT', 'QUAL', 'FILTER', 'INFO', 'FORMAT', *of]), *(r for _, r in sorted(rows))]) + '\n')
with open(f'{tmp}/ref.fa', 'w') as f:
    f.write(f'>chr1\n{ref}\n>chr2\n{chr2}\n')
for name, sequence in of.items():
    with open(f'{tmp}/{name}.fa', 'w') as f:
        f.write(f'>{name}#2#c1\n{sequence}\n')
    with open(f'{tmp}/{name}.tsv', 'w') as f:
        f.write(f'{name}\t2\t{tmp}/{name}.fa\t{tmp}/{name}.paf\n')
# the same true loss as PAV writes it, which says where on the contig it is
with open(f'{tmp}/said.vcf', 'w') as f:
    head = ['##fileformat=VCFv4.2', '\t'.join(['#CHROM', 'POS', 'ID', 'REF', 'ALT', 'QUAL', 'FILTER', 'INFO', 'FORMAT', 'reverse'])]
    pos, end = starts['L'], len(of['reverse'])
    info = f'SVTYPE=DEL;HAP=h1,h2;QRY_REGION=other:5-5,reverse#2#c1:{end - pos + 1}-{end - pos + 1};QRY_STRAND=+,-'
    f.write('\n'.join([*head, '\t'.join(['chr1', str(pos), 'said', ref[pos - 1 : pos + 1500], ref[pos - 1], '.', 'PASS', info, 'GT', '1|1'])]) + '\n')
with open(f'{tmp}/said.tsv', 'w') as f:
    f.write(f'reverse\t2\t{tmp}/reverse.fa\n')
print(*of, sep='\n', file=open(f'{tmp}/names', 'w'))
EOPY
while read -r name; do
  minimap2 -t 1 -cx asm5 "$tmp/ref.fa" "$tmp/$name.fa" 2>/dev/null >"$tmp/$name.paf"
done <"$tmp/names"
# <exit> <answer>;...| <minimap2's answer>;...
ask() {
  python3 -I "$here/checkCalls.py" "$tmp/${2:-calls}.vcf" "$tmp/ref.fa" "$tmp/$1.tsv" --take 90 --out "$tmp/out.tsv" >"$tmp/out.txt" 2>&1
  echo "$? $(cut -f8 "$tmp/out.tsv" | tr '\n' ';')| $(cut -f12 "$tmp/out.tsv" | tr '\n' ';')"
}
for name in true reverse elsewhere eitherway oneunit symbolic wide; do
  check "$name is borne out" "0 it is so;| it is so;" "$(ask $name)"
  [ $name = wide ] && check "and drawn wider than it is" "  drawn 50 bp or more wider than they are: 1" "$(tail -1 "$tmp/out.txt")"
done
for name in has changed beside shifted phase; do
  check "$name is of sequence the assembly has" "1 it has the stretch;| it has the stretch;" "$(ask $name)"
done
check "a stretch turned round is told" "0 turned round;| turned round;" "$(ask inverted)"
check "and a gap in the contig" "0 the contig has a gap there;| .;" "$(ask gap)"
check "in a repeat that goes on past the window it cannot be told" "0 it cannot be told in the window;| it cannot be told in the window;" "$(ask endless)"
check "one unit short and said to lack two: one is so" "1 it is so;it has the stretch;| it is so;it has the stretch;" "$(ask twounits)"
check "a caller that says where on the contig needs no PAF" "0 it is so;| it is so;" "$(ask said said)"
cat "$tmp"/{true,has,beside,gap}.tsv >"$tmp/four.tsv"
check "several haplotypes at once" "4 losses of 4 taken at random, 1 borne out by the assemblies" "$(ask four >/dev/null && head -1 "$tmp/out.txt")"
check "the same seed takes the same losses" "$(ask four && cut -f5 "$tmp/out.tsv")" "$(ask four && cut -f5 "$tmp/out.tsv")"
grep '^#' "$tmp/calls.vcf" >"$tmp/none.vcf"
check "a VCF with no loss fails" "1" "$(ask true none | cut -c1)"
check "and so does one with only records that did not pass" "1" "$( (grep '^#' "$tmp/calls.vcf" && grep failed "$tmp/calls.vcf") >"$tmp/fails.vcf" && ask true fails | cut -c1)"
sed 's/^true/nobody/' "$tmp/true.tsv" >"$tmp/nobody.tsv"
check "and a sample the VCF lacks" "1" "$(ask nobody | cut -c1)"
exit $fail
