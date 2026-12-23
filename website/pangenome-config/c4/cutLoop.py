#!/usr/bin/env python3
"""Cuts chosen haplotypes out of the pggb graph of C4, and stops unless each goes round the repeat as often as it has copies.

usage: cutLoop.py <graph.gfa.gz> <out.gfa>
The graph is pggb's, at its defaults, of GRCh38 and 23 HPRC haplotypes over chr6:31,961,036-32,067,074, each path the
sequence of its assembly. A graph of a few haplotypes built afresh may not merge the copies, so cut one of many.
"""
import gzip, sys
from collections import Counter
COPIES = {'HG00438#2': 1, 'GRCh38#0': 2, 'HG04157#1': 3}
FLANK = 6000  # bp kept either side of the copies
bases, paths, links = {}, {}, []
for line in gzip.open(sys.argv[1], 'rt'):
    c = line.rstrip('\n').split('\t')
    if c[0] == 'S': bases[c[1]] = c[2]
    if c[0] == 'P': paths['#'.join(c[1].split('#')[:2])] = c[2].split(',')
    if c[0] == 'L': links.append(c)
repeat = {n for h in COPIES for n, times in Counter(s[:-1] for s in paths[h]).items() if times > 1}
keep = {}
for h, copies in COPIES.items():
    steps, bp = paths[h], Counter()
    for node, times in Counter(s[:-1] for s in steps).items(): bp[times] += len(bases[node])
    round_ = {t: n for t, n in bp.items() if t > 1 and n >= 1000}
    # the 6.4 kb insertion is passed less often than the rest where some copies lack it
    if copies == 1: assert not round_, f'{h}: goes round {round_}, has 1 copy'
    else: assert max(round_) == copies and round_[copies] > 26000, f'{h}: {round_}, has {copies} copies'
    print(h, copies, 'copies,', bp[copies], 'bp passed that often')
    at = [i for i, s in enumerate(steps) if s[:-1] in repeat]; a, b = at[0], at[-1]
    for step in (-1, 1):
        x = 0
        while x < FLANK and 0 < a and step < 0: a -= 1; x += len(bases[steps[a][:-1]])
        while x < FLANK and b < len(steps) - 1 and step > 0: b += 1; x += len(bases[steps[b][:-1]])
    keep[h] = steps[a:b + 1]
used = {s[:-1] for st in keep.values() for s in st}; joins = {p for st in keep.values() for p in zip(st, st[1:])}
turn = {'+': '-', '-': '+'}; back = lambda a: a[:-1] + turn[a[-1]]
with open(sys.argv[2], 'w') as f:
    f.write('H\tVN:Z:1.0\n')
    for n in bases:
        if n in used: f.write(f'S\t{n}\t{bases[n]}\n')
    for c in links:
        a, b = c[1] + c[2], c[3] + c[4]
        if (a, b) in joins or (back(b), back(a)) in joins: f.write('\t'.join(c) + '\n')
    for h, st in keep.items(): f.write(f'P\t{h}#chr6\t{",".join(st)}\t*\n')
