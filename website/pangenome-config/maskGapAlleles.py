"""Take away the genotypes a gap in an assembly gives a haplotype.

A haplotype is `.` in a record that touches the reference it leaves out at a gap, as its
walks have it (gapSpans.py). A gap can lie on a run of N of the reference's, between two
snarls, so that no allele of either has it and only the walk shows it: dog Cairn_CA611 was
given an 81 kb deletion at chr16:14.68 Mb.

It is `.` as well in every record of a snarl where its allele has the N (gapAlleles.py).
vcfwave cuts one allele of a snarl into several records, so the deletion a gap seems to be
can be in a record with no N in it, beside the one that has them. Alleles of neighbouring
snarls that start at one base are joined into one record, whose ID names each. Which allele
came from which is not stated, so a haplotype listed at any of them is `.`, though now and
then the allele is a real one of the other snarl.

A record nobody carries any more is dropped. Exits 1 at an allele that somebody still
carries with more N in it than REF has.

A record whose REF has 10 N or more in a row is left out: it spans the reference's own gap, whose
length is not known, so neither is the change's. GRCh38's 50 kb gap at chr2:97.44 Mb was a
deletion in all 462 haplotypes. The last line on stderr is `reference gap: <records>`.

Usage: maskGapAlleles.py gaps.tsv spans.tsv < one-allele-per-record.vcf, in order
  gaps.tsv   snarl, sample, copy in its genotype from 0 (gapAlleles.py)
  spans.tsv  chromosome, start, end, sample, haplotype, 0-based (gapSpans.py)
"""

import collections
import re
import sys

masked = collections.defaultdict(set)
for line in open(sys.argv[1]):
    snarl, sample, copy = line.rstrip('\n').split('\t')
    masked[snarl].add((sample, int(copy)))
spans = collections.defaultdict(list)
for line in open(sys.argv[2]):
    chrom, start, end, sample, haplotype = line.rstrip('\n').split('\t')
    # haplotype 1 is the first copy of a genotype, and 0 the only one
    spans[chrom].append((int(start), int(end), sample, max(int(haplotype) - 1, 0)))


def listed_at(record_id):
    """Who has a gap in an allele of a snarl the ID names, less vcfwave's `_<n>`"""
    return {who for name in record_id.split(';') for who in masked.get(re.sub(r'_\d+$', '', name), ())}


def gap_bases(allele):
    return sum(map(len, re.findall('[Nn]{10,}', allele)))


column = {}
calls = dropped = over_gap = 0
now, ahead, near = None, [], []
for line in sys.stdin:
    if line.startswith('#'):
        if line.startswith('#CHROM'):
            column = {name: at for at, name in enumerate(line.rstrip('\n').split('\t')) if at > 8}
        sys.stdout.write(line)
        continue
    f = line.rstrip('\n').split('\t')
    if gap_bases(f[3]):
        over_gap += 1
        continue
    # the reference past the base a change of length is anchored on, 0-based
    start, end = int(f[1]), int(f[1]) + len(f[3]) - 1
    if f[0] != now:
        now, ahead, near = f[0], sorted(spans.get(f[0], []), reverse=True), []
    while ahead and ahead[-1][0] <= end:
        near.append(ahead.pop())
    near = [span for span in near if span[1] >= start]
    here = listed_at(f[2]) | {span[2:] for span in near if span[0] <= end}
    for sample, copy in here:
        # a second reference's column can be left out of the callset
        at = column.get(sample)
        if at:
            call, *rest = f[at].split(':')
            # alleles are the even parts, their separators the odd ones
            parts = re.split('([|/])', call)
            allele = 2 * copy if len(parts) > 1 else 0
            calls += parts[allele] != '.'
            parts[allele] = '.'
            f[at] = ':'.join([''.join(parts), *rest])
    gap_left = gap_bases(f[4])
    if here or gap_left:
        carried = any(re.search('[1-9]', call.split(':')[0]) for call in f[9:])
        if here and not carried:
            dropped += 1
            continue
        if gap_left and carried:
            sys.exit(f'{f[0]}:{f[1]} {f[2]} still has a gap in its allele')
        line = '\t'.join(f) + '\n'
    sys.stdout.write(line)
print(f'{calls} genotypes at a gap taken away, {dropped} records left with no carrier dropped', file=sys.stderr)
print(f'reference gap: {over_gap}', file=sys.stderr)
