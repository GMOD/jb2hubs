"""Account for every difference between a callset and the same one after movedCopyAlleles.sh.

It shares no code with the filter, and reads no runs: what it holds the filter to are the list, the
skips that the list was made from (skips.cpp), the spans of the walk file's rows and the callset
itself. Each genotype taken away has to be of one of these kinds, or it is left over:

  1  on the list     the haplotype is on a line within a bubble's length (NEAR) of the record
  3a walked          a loss of 1 kb or more of which the rows of the haplotype's walks span at least
                     half more often than they skip it
  3b both at once    a loss or gain of 1 kb or more in a bubble where the callset gives the
                     haplotype at least half as much of the other

and each record that is gone, of one of these:

  3c gap             10 N or more in what it takes out of the reference
  4  nobody          each of its genotypes is of a kind above, or nobody had it before

What is left has to be the same record, cut or not to what REF and ALT don't share, with no
other genotype changed and none made. It prints also who is on the list and keeps a loss of half of
the stretch or more there: another change of the haplotype's own, by the filter.

Usage: checkMovedCopyAlleles.py BEFORE.vcf.gz AFTER.vcf.gz LIST.bed.gz SKIPS SPANS SEQUENCE
  SKIPS      the folder of skips.cpp's files
  SPANS      a folder of the same names, with start, end and path of each row of the walk file:
             bgzip -dc GRAPH.walks.gz | awk -F'\\t' '$4 == "walk" || $4 == "abridged" {
               sub(/.*#/, "", $1); print $2 "\\t" $3 "\\t" $5 > "SPANS/" $1 ".tsv" }'
Exits 1 where something is left over.
"""

import collections
import gzip
import os
import re
import subprocess
import sys

NEAR = 100_000
BUBBLE = re.compile('[<>][0-9]+[<>][0-9]+')
before, after, list_path, skips_path, spans_path, sequence = sys.argv[1:]


def rows(path):
    done = subprocess.Popen(['bcftools', 'view', '--no-version', '-r', sequence, path], stdout=subprocess.PIPE, text=True)
    for line in done.stdout:
        if line.startswith('#CHROM'):
            yield line.rstrip('\n').split('\t')
        elif not line.startswith('#'):
            yield line.rstrip('\n').split('\t')
    if done.wait():
        sys.exit(f'bcftools could not read {path}')


def cut(f):
    """The change as (first base it touches, 0-based, bases taken out, bases put in)"""
    ref, alt = f[3].upper(), f[4].upper()
    if 'SVTYPE=INV' in f[7]:
        return int(f[1]), ref[1:], alt[1:]
    # the base before the change is in both, so it is never taken for a part of one
    end = len(os.path.commonprefix([ref[:0:-1], alt[:0:-1]]))
    ref, alt = ref[: len(ref) - end], alt[: len(alt) - end]
    begin = max(len(os.path.commonprefix([ref, alt])), 1)
    return int(f[1]) - 1 + begin, ref[begin:], alt[begin:]


def genotypes(names, f):
    for name, call in zip(names, f[9:]):
        for i, allele in enumerate(re.split('[|/]', call.split(':')[0]), 1):
            yield f'{name}#{i}', allele


on_line = collections.defaultdict(list)
with gzip.open(list_path, 'rt') as lines:
    for line in lines:
        if not line.startswith('#'):
            chrom, start, end, stretch, _, haplotypes = line.rstrip('\n').split('\t')
            if chrom == sequence:
                for h in haplotypes.split(' '):
                    on_line[h].append((int(start), int(end), *map(int, stretch.split('-'))))


def of_haplotypes(folder):
    """The rows of a sequence as (start, end) of each haplotype"""
    out = collections.defaultdict(list)
    path = f'{folder}/{sequence}.tsv'
    if os.path.exists(path):
        with open(path) as lines:
            for line in lines:
                start, end, contig = line.rstrip('\n').split('\t', 3)[:3]
                out['#'.join(contig.split('#')[:2])].append((int(start), int(end)))
    return out


skipped, spanned = of_haplotypes(skips_path), of_haplotypes(spans_path)


def bases(start, end, spans):
    return sum(max(0, min(end, high) - max(start, low)) for low, high in spans)


def kind(h, start, out, put):
    end = start + len(out)
    if any(low - NEAR <= end and start <= high + NEAR for low, high, *_ in on_line[h]):
        return '1 on the list'
    if len(out) - len(put) >= 1000:
        # a row spans a skip inside it. One from row to row is spanned by none
        inside = [skip for skip in skipped[h] if any(low <= skip[0] and skip[1] <= high for low, high in spanned[h])]
        if bases(start, end, spanned[h]) - bases(start, end, inside) >= len(out) / 2:
            return '3a walked'
    return None


now = collections.defaultdict(list)
source = rows(after)
names = next(source, None)
names = names[9:] if names else []
last = 0
count = collections.Counter()
wrong = []
for f in source:
    count['records after'] += 1
    if int(f[1]) < last:
        wrong.append(f'{f[1]} {f[2]}: out of order')
    last = int(f[1])
    calls = [allele for _, allele in genotypes(names, f)]
    tags = dict(tag.split('=', 1) for tag in f[7].split(';') if '=' in tag)
    total, carried = sum(a != '.' for a in calls), calls.count('1')
    with_data = sum(bool(re.search('[01]', call)) for call in f[9:])
    said = int(tags['AC']), int(tags['AN']), int(tags['NS'])
    if said != (carried, total, with_data) or abs(float(tags['AF']) - carried / total) > 1e-5 or not carried:
        wrong.append(f'{f[1]} {f[2]}: AC, AN, NS and AF are {said} {tags["AF"]}, and its genotypes give {carried}, {total}, {with_data}')
    now[f[2], *cut(f)].append(f)
source = rows(before)
if next(source)[9:] != names:
    sys.exit('the two have not the same samples')
stays = collections.Counter()
# taken away for no reason above, as (the bubbles named, haplotype) with the changes and their places
at_once = collections.defaultdict(list)
for f in source:
    count['records before'] += 1
    start, out, put = cut(f)
    kept = now[f[2], start, out, put]
    old = list(genotypes(names, f))
    if kept:
        new = [allele for _, allele in genotypes(names, kept.pop(0))]
        count['alleles cut'] += len(f[3]) - 1 != len(out)
    # a gap that starts at POS has no base before it
    elif re.search('N{10}', f[3].upper()[0] + out if f[3][0] in 'Nn' else out):
        count['record gone: 3c gap'] += 1
        count['  genotypes in them'] += sum(a == '1' for _, a in old)
        continue
    else:
        new = ['.' if a == '1' else a for _, a in old]
        count[f'record gone: 4 {"nobody has it now" if any(a == "1" for _, a in old) else "nobody had it before"}'] += 1
    for (h, was), is_now in zip(old, new):
        if was != is_now:
            why = kind(h, start, out, put) if (was, is_now) == ('1', '.') else None
            if why:
                count[f'genotype 1 to .: {why}'] += 1
            else:
                lost = len(out) - len(put) if (was, is_now) == ('1', '.') and abs(len(out) - len(put)) >= 1000 else 0
                at_once[h].append((set(BUBBLE.findall(f[2])), lost, f'{f[1]} {f[2]}: {h} goes from {was} to {is_now}'))
        elif was == '1' and len(out) - len(put) >= 1000:
            for *_, low, high in on_line[h]:
                if min(start + len(out), high) - max(start, low) >= (high - low) / 2:
                    stays[start, len(out), len(put), f'{low}-{high}'] += 1
if at_once:
    # what the callset gave those haplotypes in those bubbles, lost and gained apart
    given = collections.defaultdict(lambda: [0, 0])
    asked = {(bubble, h) for h, those in at_once.items() for bubbles, _, _ in those for bubble in bubbles}
    named = {bubble for bubble, _ in asked}
    source = rows(before)
    next(source)
    for f in source:
        its = named.intersection(BUBBLE.findall(f[2]))
        if its:
            _, out, put = cut(f)
            lost = len(out) - len(put)
            for h, allele in genotypes(names, f):
                for bubble in its if allele == '1' else ():
                    if (bubble, h) in asked:
                        given[bubble, h][lost < 0] += abs(lost)
    for h, those in at_once.items():
        for bubbles, lost, where in those:
            if lost and any(given[bubble, h][lost > 0] >= abs(lost) / 2 for bubble in bubbles):
                count['genotype 1 to .: 3b both at once'] += 1
            else:
                wrong.append(f'{where}, for no reason here')
wrong += [f'{key[1]} {key[0]}: a record that was not there before' for key, left in now.items() if left]
for what, n in sorted(count.items()):
    print(sequence, what, n, sep='\t')
for what, n in stays.most_common():
    print(sequence, 'on the list and keeps a loss there', n, *what, sep='\t')
for line in wrong[:20]:
    print(sequence, 'LEFT OVER', line, sep='\t')
print(sequence, 'left over', len(wrong), sep='\t')
sys.exit(bool(wrong))
