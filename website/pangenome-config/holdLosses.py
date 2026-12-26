"""Hold each loss to the walks of the haplotypes that have it.

vcfwave aligns a snarl's two alleles anew, so it can put a deletion on a stretch that the
haplotype has, where the graph put it on another copy: 8 fly haplotypes were given a 15 kb one at
chrX:20.19 Mb that they walk 99% of. A haplotype keeps a loss of 50 bp or more where

- its walks step on 5% of the stretch or less, on any of its contigs (LOST), and
- one run of a contig has the reference on both sides of it, the same way round, with no gap in
  the assembly and no contig that the graph lacks between the two.

Else, in this order:

- **Right after all**: in a repeat, taking out a stretch a few bases to either side can leave the
  very same sequence. Where the walk has a loss of the same length in the same site (the snarl the
  record's ID names) and the reference with the one taken out is the reference with the other taken
  out, the record is right where it is
- **Moved**: where the two differ, the loss is written where the walk has it, with MOVED, and the
  haplotype is `0` in the record it had. It joins the record that states the same change there
  (collapseSiteAlleles.py)
- **Reference**: it is `0` where one run steps on 95% of the stretch or more
- **Not known**: it is `.` in every record that touches the stretch and that it does not carry, as
  another record of the same loss would call it reference. So is the shorter of two losses of a
  haplotype that overlap, as no base is lost twice

A record nobody carries any more is dropped.

Usage: holdLosses.py <x.walks.gz> <prefix of its sequence names> <segments.py's prefix>
         < one-allele-per-record.vcf > held.vcf
"""

import bisect
import collections
import os
import re
import sys

# python3 -I leaves a script's own folder out
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from segments import Segments
from walkRuns import Runs

LEAST = 50
LOST = 0.95
MARGIN = 50
HEADER = (
    '##INFO=<ID=MOVED,Number=0,Type=Flag,Description="A loss written where the haplotypes\' walks have'
    ' it: vcfwave had one of its length in the same site on a stretch they walk">\n'
)


def stretch(f):
    """What REF has and ALT has not, less the bases both share at either end, 0-based"""
    ref, alt = f[3].upper(), f[4].upper()
    shared = min(len(ref), len(alt))
    head = 0
    while head < shared and ref[head] == alt[head]:
        head += 1
    tail = 0
    while tail < shared - head and ref[-1 - tail] == alt[-1 - tail]:
        tail += 1
    start = int(f[1]) - 1
    return start + head, start + len(ref) - tail


def is_loss(f):
    return len(f[3]) - len(f[4]) >= LEAST and 'SVTYPE=INV' not in f[7].split(';')


def carriers(f, names):
    for column, cell in enumerate(f[9:], 9):
        for copy, allele in enumerate(re.split('[|/]', cell.split(':')[0])):
            if allele not in ('0', '.'):
                yield column, copy, f'{names[column]}#{copy}'


def recall(cell, copy, call):
    """A genotype with one copy's allele replaced"""
    genotype, *rest = cell.split(':')
    parts = re.split('([|/])', genotype)
    parts[2 * copy] = call
    return ':'.join([''.join(parts), *rest])


class Places:
    """The records in order of place, to find those that touch a stretch"""

    def __init__(self, records):
        self.records = sorted(records, key=lambda f: int(f[1]))
        self.starts = [int(f[1]) - 1 for f in self.records]
        self.longest = max((len(f[3]) for f in self.records), default=0)

    def not_known(self, column, copy, start, end):
        """A haplotype is `.` where it was `0`"""
        i = bisect.bisect_left(self.starts, start - self.longest)
        while i < len(self.records) and self.starts[i] <= end:
            f = self.records[i]
            i += 1
            if int(f[1]) - 1 + len(f[3]) >= start:
                alleles = re.split('[|/]', f[column].split(':')[0])
                if copy < len(alleles) and alleles[copy] == '0':
                    f[column] = recall(f[column], copy, '.')


def loses(runs, haplotype, start, end):
    """Whether the haplotype's walks skip the stretch"""
    return runs.joined(haplotype, start, end) and runs.stepped(haplotype, start, end) <= (1 - LOST) * (end - start)


def has(runs, haplotype, start, end):
    return runs.walked(haplotype, start, end) >= LOST * (end - start)


def as_well(runs, haplotype, start, end, in_place=b''):
    """The walk's own losses near a stretch that leave the haplotype's bases as taking out the
    stretch would, with `in_place` in its place, and those of the same length that do not"""
    size = end - start
    same, other = [], []
    for a, b, bp in runs.losses(haplotype, start - size, end + size, LEAST):
        if b - a - bp != size - len(in_place) or not loses(runs, haplotype, a, b):
            continue
        there = runs.bases(haplotype, a, b)
        if there is None or there[0] != a - 1 or there[1] != b + 1:
            continue
        own = there[3][1:-1]
        left, right = max(0, min(a, start) - MARGIN), max(b, end) + MARGIN
        reference = runs.reference(left, right)
        stated = reference[: start - left] + in_place + reference[end - left :]
        walked = reference[: a - left] + own + reference[b - left :]
        (same if stated == walked else other).append((a, b, own))
    return same, other


def bears_out(runs, haplotype, start, end):
    return loses(runs, haplotype, start, end) or bool(as_well(runs, haplotype, start, end)[0])


def main():
    walks, prefix, segments = sys.argv[1:4]
    names, records, wanted = [], [], collections.defaultdict(set)
    for line in sys.stdin:
        if line.startswith('#'):
            if line.startswith('#CHROM'):
                names = line.rstrip('\n').split('\t')
                sys.stdout.write(HEADER)
            sys.stdout.write(line)
            continue
        f = line.rstrip('\n').split('\t')
        where = stretch(f) if is_loss(f) else None
        records.append((f, where))
        if where:
            # as far each side as the loss is long, where the walk may have it
            size = where[1] - where[0]
            wanted[max(1, where[0] - size), where[1] + size].update(h for _, _, h in carriers(f, names))
    if not records:
        return
    runs = Runs(walks, prefix + records[0][0][0], wanted, Segments(segments))
    held, failed = collections.defaultdict(list), []
    count = collections.Counter()
    # the walk's own losses, each once for a haplotype
    written, unknown = {}, []
    free = lambda haplotype, a, b: all(a >= end or b <= start for start, end in held[haplotype])
    # the longest first, as a haplotype can't lose a base twice: of two losses that overlap, which
    # the callset has from two of its snarls, the shorter is not known
    for f, where in sorted((r for r in records if r[1]), key=lambda r: r[1][0] - r[1][1]):
        for column, copy, haplotype in list(carriers(f, names)):
            if not loses(runs, haplotype, *where):
                failed.append((f, where, column, copy, haplotype))
            elif free(haplotype, *where):
                held[haplotype].append(where)
                count['right'] += 1
            else:
                f[column] = recall(f[column], copy, '0')
                unknown.append((column, copy, *where))
                count['twice'] += 1
    for f, where, column, copy, haplotype in failed:
        start, end = where
        in_place = f[4][start + 1 - int(f[1]) :][: end - start + len(f[4]) - len(f[3])].upper().encode()
        same, other = as_well(runs, haplotype, start, end, in_place)
        if same and free(haplotype, start, end):
            held[haplotype].append(where)
            count['equal'] += 1
            continue
        f[column] = recall(f[column], copy, '0')
        low, high = runs.site(f[2])
        moves = [m for m in same + other if m[0] >= low and m[1] <= high and free(haplotype, *m[:2])]
        if moves:
            a, b, own = min(moves, key=lambda m: abs(m[0] - start))
            before = runs.reference(a - 1, b)
            written.setdefault((a - 1, before, before[:1] + own), [f, set()])[1].add((column, copy))
            held[haplotype].append((a, b))
            count['moved'] += 1
        elif has(runs, haplotype, start, end):
            count['reference'] += 1
        else:
            unknown.append((column, copy, start, end))
            count['not known'] += 1
    out = []
    for f, where in records:
        if not where or any(True for _ in carriers(f, names)):
            out.append(f)
    for (first, ref, alt), (f, who) in written.items():
        g = list(f)
        g[1], g[3], g[4] = str(first + 1), ref.decode(), alt.decode()
        g[7] = ';'.join([kv for kv in f[7].split(';') if kv.startswith('CONFLICT=')] + ['MOVED'])
        g[8] = 'GT'
        for column in range(9, len(g)):
            alleles = re.split('([|/])', g[column].split(':')[0])
            g[column] = ''.join('0' if a not in ('.', '|', '/') else a for a in alleles)
        for column, copy in who:
            g[column] = recall(g[column], copy, '1')
        out.append(g)
    places = Places(out)
    for column, copy, start, end in unknown:
        places.not_known(column, copy, start, end)
    for f in places.records:
        sys.stdout.write('\t'.join(f) + '\n')
    for name, n in (
        ('losses right as they stood', count['right']),
        ('losses right after all', count['equal']),
        ('losses moved', count['moved']),
        ('losses of reference the haplotype walks', count['reference']),
        ('losses not known', count['not known'] + count['twice']),
        ('losses that overlap a longer one', count['twice']),
    ):
        print(f'{name}: {n}', file=sys.stderr)


if __name__ == '__main__':
    main()
