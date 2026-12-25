"""List the reference each haplotype leaves out at the gaps in its assembly.

A walk stops at a gap and goes on past it, and the reference between is not read there. A
walk file (gfa-to-tabix --walks --gaps) marks the `departure` across one with nBp:i:, its
count of N. Megabases can lie between, where a contig is put together in another order than
the reference, and some of them be read elsewhere: along the reference, in a `walk` or
`abridged` row, or across a change, in a `departure` with none of its sequence missing.
What is read is not left out.

Prints chromosome, start, end, sample and haplotype, 0-based, a gap with no reference
between its sides as a point.

Usage: bgzip -dc x.walks.gz | grep -v '^#' | gapSpans.py, or the rows named above alone
"""

import collections
import sys

gaps = collections.defaultdict(set)
read = collections.defaultdict(list)
for line in sys.stdin:
    f = line.rstrip('\n').split('\t')
    of = f[0].split('#')[-1], *f[4].split('#')[:2]
    if f[3] in ('walk', 'abridged'):
        read[of].append((int(f[1]), int(f[2])))
    elif f[3] == 'departure':
        span = tuple(sorted((int(f[8]), int(f[11]))))
        if any(tag.startswith('nBp:i:') and tag != 'nBp:i:0' for tag in f[13:]):
            gaps[of].add(span)
        elif f[7] == '0':
            read[of].append(span)
for of, spans in sorted(gaps.items()):
    held = sorted(read[of])
    for start, end in sorted(spans):
        if start == end:
            left = [] if any(a < start < b for a, b in held) else [(start, end)]
        else:
            left, at = [], start
            for a, b in held:
                if a >= end:
                    break
                if b > at:
                    if a > at:
                        left.append((at, a))
                    at = b
            if at < end:
                left.append((at, end))
        for a, b in left:
            print(of[0], a, b, *of[1:], sep='\t')
