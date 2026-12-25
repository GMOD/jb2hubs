"""Take away the genotypes a gap in an assembly gives a haplotype.

vcfwave cuts one allele of a snarl into several records, so the deletion a gap seems to
be can be in a record with no N in it, beside the one that has them. So a haplotype
listed by gapAlleles.py is `.` in every record of that snarl, and a record nobody
carries any more is dropped.

Alleles of neighbouring snarls that start at one base are joined into one record, whose
ID names each snarl. Which allele came from which is not stated, so a haplotype listed
at any of them is `.`.

Exits 1 at an allele that somebody still carries with more N in it than REF has. REF can
have N too: the reference's own gap, where a deletion that spans it starts at the same
base.

Usage: maskGapAlleles.py gaps.tsv < one-allele-per-record.vcf
"""

import collections
import re
import sys

masked = collections.defaultdict(lambda: collections.defaultdict(set))
for line in open(sys.argv[1]):
    snarl, sample, copy = line.rstrip('\n').split('\t')
    masked[snarl][sample].add(int(copy))


def listed_at(record_id):
    """The copies of each sample with a gap at a snarl the ID names, less vcfwave's `_<n>`"""
    here = collections.defaultdict(set)
    for name in record_id.split(';'):
        for sample, copies in masked.get(re.sub(r'_\d+$', '', name), {}).items():
            here[sample] |= copies
    return here


def gap_bases(allele):
    return sum(map(len, re.findall('[Nn]{10,}', allele)))


column = {}
calls = dropped = 0
for line in sys.stdin:
    if line.startswith('#'):
        if line.startswith('#CHROM'):
            column = {name: at for at, name in enumerate(line.rstrip('\n').split('\t')) if at > 8}
        sys.stdout.write(line)
        continue
    f = line.rstrip('\n').split('\t')
    here = listed_at(f[2])
    for sample, copies in here.items():
        # a second reference's column can be left out of the callset
        at = column.get(sample)
        if at:
            call, *rest = f[at].split(':')
            # alleles are the even parts, their separators the odd ones
            parts = re.split('([|/])', call)
            for copy in copies:
                calls += parts[2 * copy] != '.'
                parts[2 * copy] = '.'
            f[at] = ':'.join([''.join(parts), *rest])
    gap_left = gap_bases(f[4]) > gap_bases(f[3])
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
