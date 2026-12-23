#!/usr/bin/env python3
"""Cuts chosen haplotypes out of a pggb graph, and stops unless each goes round the repeat as often as it has copies.

usage: cutLoop.py <graph.gfa.gz> <out.gfa> <repeat bp> <haplotype>=<copies>...

Each path of the graph is the sequence of its assembly. A graph of a few haplotypes built afresh may not merge the copies,
so cut one of many. amy2b/ and c4/ have older cutters of their own, C4's for copies of two lengths.
"""
import gzip, sys
from collections import Counter
REPEAT = int(sys.argv[3]); COPIES = {h: int(n) for h, n in (a.split('=') for a in sys.argv[4:])}
FLANK = 6000  # bp kept either side of the copies
bases, paths, links = {}, {}, []
for line in gzip.open(sys.argv[1], 'rt'):
    c = line.rstrip('\n').split('\t')
    if c[0] == 'S': bases[c[1]] = c[2]
    if c[0] == 'P': paths['#'.join(c[1].split('#')[:2])] = c[1], c[2].split(',')
    if c[0] == 'L': links.append(c)
trips = {h: Counter(s[:-1] for s in paths[h][1]) for h in COPIES}
repeat = {n for t in trips.values() for n, times in t.items() if times > 1}
keep = {}
for h, copies in COPIES.items():
    steps, bp = paths[h][1], Counter()
    for node, times in trips[h].items(): bp[times] += len(bases[node])
    assert all(s[-1] == '+' for s in steps), f'{h}: a stretch is turned'
    # one copy is one trip, and passes nearly all of the repeat once; more copies pass nearly all of it that often
    once = sum(len(bases[n]) for n in repeat if trips[h][n] == copies)
    assert abs(once - REPEAT) < 0.03 * REPEAT, f'{h}: passes {once} bp {copies} times, of {REPEAT}'
    assert sum(n for times, n in bp.items() if times not in (1, copies)) < 0.01 * REPEAT, f'{h}: {bp}, has {copies} copies'
    print(h, copies, 'copies,', once, 'bp of the repeat passed that often')
    at = [i for i, s in enumerate(steps) if s[:-1] in repeat]; a, b = at[0], at[-1]
    for step in (-1, 1):
        x = 0
        while x < FLANK and 0 < a and step < 0: a -= 1; x += len(bases[steps[a][:-1]])
        while x < FLANK and b < len(steps) - 1 and step > 0: b += 1; x += len(bases[steps[b][:-1]])
    keep[h] = steps[a:b + 1]
used = {s[:-1] for st in keep.values() for s in st}; joins = {p for st in keep.values() for p in zip(st, st[1:])}
with open(sys.argv[2], 'w') as f:
    f.write('H\tVN:Z:1.0\n')
    for n in bases:
        if n in used: f.write(f'S\t{n}\t{bases[n]}\n')
    for c in links:
        if (c[1] + c[2], c[3] + c[4]) in joins: f.write('\t'.join(c) + '\n')
    for h, st in keep.items(): f.write(f'P\t{paths[h][0]}\t{",".join(st)}\t*\n')
