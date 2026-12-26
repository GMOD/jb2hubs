"""Take back a loss of sequence that the haplotype has as sequence of its own.

A graph need not put a haplotype's copy of a stretch on the reference's. It can leave the copy as
sequence of the haplotype's own, in place of the stretch, turned round there, or set down beside
it. The haplotype then skips the stretch, and was given its loss, with a gain of the same bases:

- 446 HPRC haplotypes had a deletion and an insertion at chr11:49.71 Mb that are one inversion
- 82 of the 391 that skip GSTM1 have it 20 bp further on

For each loss of LEAST bp or more this takes the haplotype's own runs within the length of the
loss, on its contig, from its walk and the graph's segments. Of those, the run that holds most of
the lost WORD-mers, and as many more as it takes to hold HAS of them, give the outer anchors: where
the haplotype is on the reference before the first and after the last of the places. Then:

- **An inversion**: what stands in place holds HAS of the stretch or more turned round and less
  than BOTH_WAYS of it the same way round. The haplotype gets one SVTYPE=INV record over the
  stretch, whose ALT is its own sequence. From LACKS to HAS it is `.` in the loss and in the gains
  that hold it
- **In line** is the share of the lost bases that the haplotype has as far from either outer
  anchor as the reference has them, give or take 2% of the loss, or 100 bp. At HAS or more the
  haplotype has the stretch where the reference has it. It is reference in the loss and in the
  gain that is the copy, where the two are of one length. Where they are not, it is `.` in both
- From LACKS to HAS it is `.` in both, and under LACKS both stay: a transposon that is gone from
  here and new further on is a loss and a gain

A gain that the callset gives the haplotype near the loss counts as well, where its walk has none
there: the callset can take it from another of the haplotype's contigs.

A haplotype that is `.` in a record is so in every other that touches the stretch, as
holdLosses.py has it.

Usage: ownCopies.py <x.walks.gz> <prefix of its sequence names> <segments.py's prefix>
         < held.vcf > own.vcf
"""

import bisect
import collections
import os
import re
import sys

# python3 -I leaves a script's own folder out
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from holdLosses import Places, carriers, is_loss, recall, stretch
from segments import COMPLEMENT, Segments
from walkRuns import Runs

LEAST = 1000
WORD = 25
HAS = 0.8
LACKS = 0.4
BOTH_WAYS = 0.5
SAME_SIZE = 0.05
INFO = {
    'INV': '##INFO=<ID=INV,Number=0,Type=Flag,Description="Inversion detected">\n',
    'SVTYPE': '##INFO=<ID=SVTYPE,Number=1,Type=String,Description="INV where vcfwave flags an inversion">\n',
}


def words(bases):
    return {bases[i : i + WORD] for i in range(len(bases) - WORD + 1)}


def turned(bases):
    return bases.translate(COMPLEMENT)[::-1]


def held(reference, own):
    """How much of the reference lies in WORD-mers that are in `own`"""
    bases = upto = 0
    for i in range(len(reference) - WORD + 1):
        if reference[i : i + WORD] in own:
            bases += i + WORD - max(i, upto)
            upto = i + WORD
    return bases / len(reference)


def in_line(reference, own, start, end):
    """How much of reference[start:end] is in `own` as far from its start or its end"""
    near = max(100, (end - start) // 50)
    at = collections.defaultdict(list)
    for i in range(len(own) - WORD + 1):
        at[own[i : i + WORD]].append(i)
    longer = len(own) - len(reference)
    bases = upto = 0
    for i in range(start, end - WORD + 1):
        places = at.get(reference[i : i + WORD])
        for want in (i, i + longer) if places else ():
            j = bisect.bisect_left(places, want - near)
            if j < len(places) and places[j] <= want + near:
                bases += i + WORD - max(i, upto)
                upto = i + WORD
                break
    return bases / (end - start)


def gain_in_line(lost, start, end, at, gained):
    """in_line() by the two records alone: the loss, and a gain of these bases at a place"""
    near = max(100, (end - start) // 50)
    # the copy lies the way between the two nearer the outer side of the loss than the reference has
    # it, or as far from the outer side of the gain, less what it is longer
    shift = start - at if at < end else end - at
    longer = len(gained) - (end - start)
    places = collections.defaultdict(list)
    for i in range(len(gained) - WORD + 1):
        places[gained[i : i + WORD]].append(i)
    bases = upto = 0
    for i in range(end - start - WORD + 1):
        if any(min(abs(p - i - shift), abs(p - i - shift - longer)) <= near for p in places.get(lost[i : i + WORD], ())):
            bases += i + WORD - max(i, upto)
            upto = i + WORD
    # it holds no more than it is long
    return min(bases, len(gained)) / (end - start)


def main():
    walks, prefix, segments = sys.argv[1:4]
    names, header, records = [], [], []
    for line in sys.stdin:
        if line.startswith('#'):
            header.append(line)
            names = line.rstrip('\n').split('\t')
        else:
            records.append(line.rstrip('\n').split('\t'))
    for name, text in INFO.items():
        if not any(line.startswith(f'##INFO=<ID={name},') for line in header):
            header.insert(-1, text)
    # what each haplotype carries, by place
    of = collections.defaultdict(list)
    wanted = collections.defaultdict(set)
    where = {}
    for k, f in enumerate(records):
        if 'SVTYPE=INV' in f[7].split(';'):
            continue
        where[k] = stretch(f)
        start, end = where[k]
        long = is_loss(f) and end - start >= LEAST
        for column, copy, haplotype in carriers(f, names):
            of[column, copy, haplotype].append(k)
            if long:
                wanted[max(1, start - 2 * (end - start)), end + 2 * (end - start)].add(haplotype)
    runs = Runs(walks, prefix + records[0][0], wanted, Segments(segments)) if wanted else None
    count = collections.Counter()
    inversions, told, unknown, pairs = {}, {}, [], {}

    def judge(haplotype, start, end):
        """What the haplotype has of the stretch: a verdict, the places its copy takes up, and the
        bp the copy is long"""
        near = runs.beside(haplotype, start, end, enough=LACKS)
        if not near:
            return 'lost', None, 0
        first, _, reference, _ = runs.bases(haplotype, start, end)
        lost = reference[start - first :][: end - start]
        question = lost, tuple(near)
        if question not in told:
            told[question] = weigh(haplotype, start, end, lost, near)
        return told[question]

    def weigh(haplotype, start, end, lost, near):
        in_place = [bases for _, bases, inside in near if inside]
        same = held(lost, set().union(*map(words, in_place)))
        back = held(lost, set().union(*(words(turned(b)) for b in in_place)))
        if back >= HAS and same < BOTH_WAYS:
            return 'inversion', (start, end), sum(map(len, in_place))
        if back >= LACKS and back > same:
            return 'not told', (start, end), sum(map(len, in_place))
        by_run = sorted(((held(lost, words(bases)), at, bases) for at, bases, _ in near), key=lambda x: -x[0])
        left, right, have, size, places = start, end, set(), 0, []
        for share, at, bases in by_run:
            if share < 0.05:
                break
            left, right = min(left, at), max(right, at)
            have |= words(bases)
            size += len(bases)
            places.append(at)
            if held(lost, have) >= HAS:
                break
        if held(lost, have) < LACKS:
            return 'lost', None, 0
        between = runs.bases(haplotype, max(1, left), right)
        if between is None:
            return 'not told', places, size
        first, _, reference, own = between
        share = in_line(reference, own, start - first, end - first)
        verdict = 'lost' if share < LACKS else 'not told' if share < HAS else 'has it'
        return verdict, places, size

    # in order of place, whoever carries it, so that a tile is read once for all who are in it
    for mine in of.values():
        mine.sort(key=lambda k: where[k][0])
    long = [k for k in where if is_loss(records[k]) and where[k][1] - where[k][0] >= LEAST]
    for k in sorted(long, key=lambda k: where[k][0]):
        for column, copy, haplotype in list(carriers(records[k], names)):
            f, mine = records[k], of[column, copy, haplotype]
            start, end = where[k]
            verdict, places, size = judge(haplotype, start, end)
            if verdict == 'lost':
                near = bisect.bisect_left(mine, 2 * start - end, key=lambda j: where[j][0])
                for j in mine[near : bisect.bisect_right(mine, 2 * end - start, key=lambda j: where[j][0])]:
                    a, gained = where[j][0], records[j][4].upper().encode()
                    if len(gained) - len(records[j][3]) < LACKS * (end - start):
                        continue
                    if (k, j) not in pairs:
                        pairs[k, j] = gain_in_line(f[3].upper().encode()[start + 1 - int(f[1]) :][: end - start], start, end, a, gained[1:])
                    if pairs[k, j] >= LACKS:
                        verdict, places = 'not told' if pairs[k, j] < HAS else 'has it', [a]
            count[verdict] += 1
            if verdict == 'lost':
                continue
            if verdict == 'inversion':
                # from side to side as the walk has it, which takes in the changes vcfwave wrote inside
                first, last, reference, own = runs.bases(haplotype, start, end)
                inversions.setdefault((first + 1, reference[1:-1], own[1:-1]), [f, set()])[1].add((column, copy))
                inside = [j for j in mine if where[j][0] >= first and where[j][1] <= last]
                call = '0'
            else:
                # the gains that are the copy: vcfwave can anchor one a little off the place
                beside = [
                    j
                    for j in mine
                    if len(records[j][4]) - len(records[j][3]) >= 50
                    and any(abs(where[j][0] - at) <= max(100, end - start) for at in places)
                    and max(
                        held(records[k][3].upper().encode(), words(way(records[j][4].upper().encode())))
                        for way in (bytes, turned)
                    )
                    >= LACKS
                ]
                gained = sum(len(records[j][4]) - len(records[j][3]) for j in beside)
                loss = len(f[3]) - len(f[4])
                call = '0' if verdict == 'has it' and abs(gained - loss) <= SAME_SIZE * loss else '.'
                inside = [k, *beside]
                count['  one for one' if call == '0' else '  not one for one, or not told'] += 1
            for j in inside:
                records[j][column] = recall(records[j][column], copy, '0')
            if call == '.':
                unknown += [(column, copy, *where[j]) for j in inside]
    out = [f for f in records if any(True for _ in carriers(f, names))]
    for (start, ref, alt), (f, who) in inversions.items():
        g = list(f)
        g[1], g[3], g[4] = str(start + 1), ref.decode(), alt.decode()
        g[7] = ';'.join([kv for kv in f[7].split(';') if kv.startswith('CONFLICT=')] + ['INV', 'SVTYPE=INV'])
        g[8] = 'GT'
        for i in range(9, len(g)):
            g[i] = ''.join('0' if a not in ('.', '|', '/') else a for a in re.split('([|/])', g[i].split(':')[0]))
        for column, copy in who:
            g[column] = recall(g[column], copy, '1')
        out.append(g)
    places = Places(out)
    for column, copy, start, end in unknown:
        places.not_known(column, copy, start, end)
    sys.stdout.writelines(header)
    for f in places.records:
        sys.stdout.write('\t'.join(f) + '\n')
    for name, n in (
        ('own copies looked for', sum(count[v] for v in ('lost', 'inversion', 'has it', 'not told'))),
        ('own copies turned round in place', count['inversion']),
        ('own copies in line, now reference', count['  one for one']),
        ('own copies not told', count['  not one for one, or not told']),
    ):
        print(f'{name}: {n}', file=sys.stderr)


if __name__ == '__main__':
    main()
