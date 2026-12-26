"""Hold each loss to the contig of the haplotype that has it.

A graph can leave a stretch out of a haplotype's walk at one place and set the same bases down as
its own at another, a few bases or several kb away: the haplotype then has a loss and a gain that
its assembly does not. And vcfwave, which aligns a snarl's two alleles anew, can put a deletion on
a stretch the haplotype has. So each loss of LEAST bp or more is asked of the haplotype's own
sequence (lineUp.py). It stays where the contig bears it out. The haplotype is `0` where it has the
stretch, and `.` where that cannot be told.

A haplotype's losses near each other are asked about together, the longest first, and each with
those that stay made to the reference already. So no base is lost twice, and of a repeat no more
is lost than the contig is short. Where one does not stay, the haplotype's gains near it are asked
the same way, and one that its contig does not bear out goes with the loss.

A haplotype that is `.` in a record is so in every other that touches the stretch and that it does
not carry, as another record of the same loss would call it reference. A record nobody carries any
more is dropped.

Usage: holdLosses.py <x.walks.gz> <prefix of its sequence names> <segments.py's prefix> [log]
         < one-allele-per-record.vcf > held.vcf
The log has a line for each haplotype's loss, and for each gain asked about: what was asked, the
answer, lineUp.mjs' three shares and the part of the contig that was read.
"""

import bisect
import collections
import os
import re
import sys

# python3 -I leaves a script's own folder out
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from lineUp import Contigs, around, reach
from segments import COMPLEMENT

LEAST = 50


def change(f):
    """The stretch of the reference that a record replaces, 0-based, and what it puts there, less
    the bases REF and ALT share at either end"""
    ref, alt = f[3].upper(), f[4].upper()
    shared = min(len(ref), len(alt))
    head = 0
    while head < shared and ref[head] == alt[head]:
        head += 1
    tail = 0
    while tail < shared - head and ref[-1 - tail] == alt[-1 - tail]:
        tail += 1
    start = int(f[1]) - 1
    return start + head, start + len(ref) - tail, alt[head : len(alt) - tail].encode()


def longer(f):
    """How many bases the record adds, below 0 for a loss, and 0 for an inversion"""
    return 0 if 'SVTYPE=INV' in f[7].split(';') else len(f[4]) - len(f[3])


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


def together(changes, where):
    """A haplotype's losses, cut where the next is out of reach of all before it"""
    out, upto = [], None
    for k in sorted(changes, key=lambda k: where[k]):
        far = reach(*where[k])
        if upto is None or where[k][0] - far > upto:
            out.append([])
            upto = 0
        out[-1].append(k)
        upto = max(upto, where[k][1] + far)
    return out


def overlap(one, other):
    return one[0] < other[1] and other[0] < one[1]


def ask(contigs, haplotype, losses, gains, where, windows, note):
    """Which of a haplotype's losses near each other, and of the gains near one that does not stay,
    get another call: {record: '0' or '.'}"""

    def longest_first(records):
        return sorted(records, key=lambda k: (-abs(where[k][1] - where[k][0] - len(where[k][2])), k))

    taken, calls = [], {}
    for k in longest_first(losses):
        if any(overlap(where[k], other) for other in taken):
            answer, contigs.why = 'overlaps a longer loss', None
        else:
            answer = contigs.verdict(haplotype, *where[k], windows[k], taken)
        note(haplotype, k, answer, contigs.why)
        if answer == 'it is so':
            taken.append(where[k])
        else:
            calls[k] = '0' if answer == 'it has the stretch' else '.'
        if answer == 'turned round':
            # so that the turned copy is no gain either
            start, end, _ = where[k]
            taken.append((start, end, contigs.runs(start).reference(start, end).translate(COMPLEMENT)[::-1]))
    failed = [(where[k][0] - reach(*where[k]), where[k][1] + reach(*where[k]), call) for k, call in calls.items()]
    for k in longest_first(gains) if failed else ():
        near = {call for low, high, call in failed if low <= where[k][0] <= high}
        if near:
            answer = contigs.verdict(haplotype, *where[k], windows[k], taken)
            note(haplotype, k, answer, contigs.why)
            if answer == 'it is so':
                taken.append(where[k])
            else:
                calls[k] = '0' if near == {'0'} else '.'
    return calls


def main():
    walks, prefix, segments = sys.argv[1:4]
    log = open(sys.argv[4], 'w') if len(sys.argv) > 4 else None
    names, records = [], []
    for line in sys.stdin:
        if line.startswith('#'):
            names = line.rstrip('\n').split('\t')
            sys.stdout.write(line)
        else:
            records.append(line.rstrip('\n').split('\t'))
    if not records:
        return
    contigs = Contigs(walks, prefix + records[0][0], segments)
    where = {k: change(f) for k, f in enumerate(records) if abs(longer(f)) >= LEAST}
    of = collections.defaultdict(lambda: ([], []))
    for k in where:
        gain = longer(records[k]) > 0
        for who in carriers(records[k], names):
            of[who][gain].append(k)
    asked, count = [], collections.Counter()
    for who, (losses, gains) in of.items():
        gains.sort(key=lambda k: where[k])
        starts = [where[k][0] for k in gains]
        for group in together(losses, where):
            low = min(where[k][0] - reach(*where[k]) for k in group)
            high = max(where[k][1] + reach(*where[k]) for k in group)
            near = gains[bisect.bisect_left(starts, low) : bisect.bisect_right(starts, high)]
            windows = {k: around(where[k], [where[j] for j in group]) for k in (*group, *near)}
            asked.append((low, who, group, near, windows))
            for k, window in windows.items():
                contigs.want(where[k][0], window, [who[2]])

    def note(haplotype, k, answer, why):
        count[longer(records[k]) > 0, answer] += 1
        if log:
            f = records[k]
            better, has, turned, path, *place, free = why or ('', '', '', '', '', '', '')
            print(*f[:3], longer(f), *where[k][:2], haplotype, answer, better, has, turned, path, *place, free or '.', sep='\t', file=log)

    unknown = []
    for _, (column, copy, haplotype), losses, gains, windows in sorted(asked, key=lambda a: a[0]):
        for k, call in ask(contigs, haplotype, losses, gains, where, windows, note).items():
            records[k][column] = recall(records[k][column], copy, call)
            if call == '.':
                unknown.append((column, copy, *where[k][:2]))
    places = Places(f for k, f in enumerate(records) if k not in where or any(True for _ in carriers(f, names)))
    for column, copy, start, end in unknown:
        places.not_known(column, copy, start, end)
    for f in places.records:
        sys.stdout.write('\t'.join(f) + '\n')
    for (gain, answer), n in sorted(count.items()):
        print(f'{"gains near one of those" if gain else "losses"}, {answer}: {n}', file=sys.stderr)


if __name__ == '__main__':
    main()
