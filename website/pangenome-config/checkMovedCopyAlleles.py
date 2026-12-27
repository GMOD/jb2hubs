"""Account for every difference between a callset and the same one after movedCopyAlleles.sh.

It shares no code with the filter, and reads no runs: what it holds the filter to are the list, the
skips that the list was made from (skips.cpp) and the reference's bases. Each genotype taken away has
to be of one of these kinds, or it is left over:

  1  on the list     the haplotype is on a line within a bubble's length (NEAR) of the record
  3a walked          a loss of 1 kb or more of which skips.cpp has the haplotype skip less than half
  3b no more of it   a gain of 1 kb or more whose words are the reference's own near by, either way

and each record that is gone, of one of these:

  3c gap             10 N or more in what it takes out of the reference
  4  nobody          each of its genotypes is of a kind above, or nobody had it before

What is left has to be the same record, cut or not to what REF and ALT don't share, with no
other genotype changed and none made. It prints also who is on the list and keeps a loss of half of
the stretch or more there: another change of the haplotype's own, by the filter.

Usage: checkMovedCopyAlleles.py BEFORE.vcf.gz AFTER.vcf.gz LIST.bed.gz REFERENCE.fa SKIPS SEQUENCE
  REFERENCE.fa  with its .fai, its names with or without `chr`
  SKIPS         the folder of skips.cpp's files
Exits 1 where something is left over.
"""

import collections
import gzip
import os
import re
import subprocess
import sys

NEAR = 100_000
WORD = 21
TURN = str.maketrans('ACGTN', 'TGCAN')
before, after, list_path, reference, skips_path, sequence = sys.argv[1:]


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
skipped = collections.defaultdict(list)
skips_file = f'{skips_path}/{sequence}.tsv'
if os.path.exists(skips_file):
    with open(skips_file) as lines:
        for line in lines:
            start, end, path, _ = line.split('\t', 3)
            skipped['#'.join(path.split('#')[:2])].append((int(start), int(end)))

with open(reference + '.fai') as lines:
    called = {line.split('\t')[0] for line in lines}
name = sequence if sequence in called else sequence.removeprefix('chr')
words_of = {}


def near_by(start, end):
    """The words of the reference round a place, both ways round"""
    key = start // NEAR
    if key not in words_of:
        region = f'{name}:{max(1, (key - 1) * NEAR)}-{(key + 2) * NEAR}'
        text = subprocess.run(['samtools', 'faidx', reference, region], capture_output=True, text=True, check=True).stdout
        bases = ''.join(text.split('\n')[1:]).upper()
        words_of.clear()
        words_of[key] = {b[i : i + WORD] for b in (bases, bases.translate(TURN)[::-1]) for i in range(len(b) - WORD + 1)}
    return words_of[key]


def kind(h, start, out, put):
    end = start + len(out)
    if any(low - NEAR <= end and start <= high + NEAR for low, high, *_ in on_line[h]):
        return '1 on the list'
    lost = len(out) - len(put)
    if lost >= 1000:
        gone = max((min(end, high) - max(start, low) for low, high in skipped[h]), default=0)
        if gone < len(out) / 2:
            return '3a walked'
    if lost <= -1000:
        its = [put[i : i + WORD] for i in range(len(put) - WORD + 1)]
        if sum(word in near_by(start, end) for word in its) >= len(its) / 2:
            return '3b no more of it'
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
for f in source:
    count['records before'] += 1
    start, out, put = cut(f)
    kept = now[f[2], start, out, put]
    old = list(genotypes(names, f))
    if kept:
        new = [allele for _, allele in genotypes(names, kept.pop(0))]
        count['alleles cut'] += len(f[3]) - 1 != len(out)
    elif re.search('N{10}', out):
        count['record gone: 3c gap'] += 1
        count['  genotypes in them'] += sum(a == '1' for _, a in old)
        continue
    else:
        new = ['.' if a == '1' else a for _, a in old]
        count[f'record gone: 4 {"nobody has it now" if any(a == "1" for _, a in old) else "nobody had it before"}'] += 1
    for (h, was), is_now in zip(old, new):
        if was != is_now:
            why = kind(h, start, out, put) if (was, is_now) == ('1', '.') else None
            count[f'genotype {was} to {is_now}: {why}'] += 1
            if why is None:
                wrong.append(f'{f[1]} {f[2]}: {h} goes from {was} to {is_now}, for no reason here')
        elif was == '1' and len(out) - len(put) >= 1000:
            for *_, low, high in on_line[h]:
                if min(start + len(out), high) - max(start, low) >= (high - low) / 2:
                    stays[start, len(out), len(put), f'{low}-{high}'] += 1
wrong += [f'{key[1]} {key[0]}: a record that was not there before' for key, left in now.items() if left]
for what, n in sorted(count.items()):
    print(sequence, what, n, sep='\t')
for what, n in stays.most_common():
    print(sequence, 'on the list and keeps a loss there', n, *what, sep='\t')
for line in wrong[:20]:
    print(sequence, 'LEFT OVER', line, sep='\t')
print(sequence, 'left over', len(wrong), sep='\t')
sys.exit(bool(wrong))
