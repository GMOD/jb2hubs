#!/usr/bin/env python3
"""Cuts chosen haplotypes out of the pggb graph of AMY2B, and stops unless each goes round the repeat as often as it has copies.

usage: amy2b_loop.py <graph.gfa.gz> <out.gfa>
A graph of a few haplotypes built afresh may not merge the copies (three built alone did not), so cut one of all of them.
"""
import gzip, sys
from collections import Counter
COPIES = {'MexicanWolf#1': 1, 'Basenji_China#1': 2, 'Alfie#1': 6}
bases, paths, links = {}, {}, []
for line in gzip.open(sys.argv[1], 'rt'):
    c = line.rstrip('\n').split('\t')
    if c[0] == 'S': bases[c[1]] = c[2]
    if c[0] == 'P': paths['#'.join(c[1].split('#')[:2])] = (c[1], c[2].split(','))
    if c[0] == 'L': links.append(c)
for name, copies in COPIES.items():
    bp = Counter()
    for node, times in Counter(s[:-1] for s in paths[name][1]).items(): bp[times] += len(bases[node])
    round_ = {t: n for t, n in bp.items() if t > 1 and n >= 100}
    if copies == 1: assert not round_, f'{name}: goes round {round_}, has 1 copy'
    else: assert list(round_) == [copies] and 14000 < round_[copies] < 15500, f'{name}: {round_}, has {copies} copies'
    print(name, copies, 'copies,', bp.get(copies), 'bp passed that often')
def trim(steps, flank=3000):  # to 3 kb either side of the 9 kb the graph was built with, so the loop fills the drawing
    for _ in range(2):
        bp = 0
        while bp + len(bases[steps[0][:-1]]) <= 9000 - flank: bp += len(bases[steps[0][:-1]]); steps = steps[1:]
        steps = steps[::-1]
    return steps
keep = {n: (paths[n][0], trim(paths[n][1])) for n in COPIES}; steps = {tuple(p) for _, s in keep.values() for p in zip(s, s[1:])}; used = {x[:-1] for _, s in keep.values() for x in s}
turn = {'+': '-', '-': '+'}; back = lambda a: a[:-1] + turn[a[-1]]
with open(sys.argv[2], 'w') as f:
    f.write('H\tVN:Z:1.0\n')
    for n in bases:
        if n in used: f.write(f'S\t{n}\t{bases[n]}\n')
    for c in links:
        a, b = c[1] + c[2], c[3] + c[4]
        if (a, b) in steps or (back(b), back(a)) in steps: f.write('\t'.join(c) + '\n')
    for name, s in keep.values(): f.write(f'P\t{name}\t{",".join(s)}\t*\n')
