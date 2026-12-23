#!/usr/bin/env python3
"""Cuts two genomes out of a pggb graph, one with a gene and one without, and adds a path for each gene, so a figure can
mark where it lies. Stops unless the gene is wholly on DNA the other genome never passes.

usage: cutRoutes.py <graph.gfa.gz> <out.gfa> <with> <without> <from>-<to> <gene>=<from>-<to>...

Offsets are 0-based in the first genome's path. <from>-<to> is how much of it to keep; the other is cut where it leaves
those nodes. The first gene is the one that differs, the rest are genes both have.
"""
import gzip, sys
graph, out, WITH, WITHOUT, keep, *genes = sys.argv[1:]
span = lambda s: tuple(int(x) for x in s.split('-'))
bases, paths, links = {}, {}, []
for line in gzip.open(graph, 'rt'):
    c = line.rstrip('\n').split('\t')
    if c[0] == 'S': bases[c[1]] = c[2]
    if c[0] == 'P': paths[c[1].split('#')[0]] = c[1], c[2].split(',')
    if c[0] == 'L': links.append(c)
def steps(name, a, b):
    at, got = 0, []
    for s in paths[name][1]:
        n = len(bases[s[:-1]])
        if at < b and at + n > a: got.append(s)
        at += n
    return got
bp = lambda st: sum(len(bases[s[:-1]]) for s in st)
first = steps(WITH, *span(keep)); kept = {s[:-1] for s in first}
at = [i for i, s in enumerate(paths[WITHOUT][1]) if s[:-1] in kept]; second = paths[WITHOUT][1][at[0]:at[-1] + 1]
other = {s[:-1] for s in paths[WITHOUT][1]}
walks = {paths[WITH][0]: first, paths[WITHOUT][0]: second}
for i, g in enumerate(genes):
    name, where = g.split('='); walks[name] = st = steps(WITH, *span(where)); shared = bp([s for s in st if s[:-1] in other]) / bp(st)
    assert shared < 0.02 if i == 0 else shared > 0.9, f'{name}: {shared:.0%} of it is on the route of {WITHOUT}'
    print(name, f'{shared:.0%} on the route of {WITHOUT}')
print(WITH, bp(first), 'bp', WITHOUT, bp(second), 'bp')
used = {s[:-1] for st in walks.values() for s in st}; joins = {p for st in walks.values() for p in zip(st, st[1:])}
with open(out, 'w') as f:
    f.write('H\tVN:Z:1.0\n')
    for n in bases:
        if n in used: f.write(f'S\t{n}\t{bases[n]}\n')
    for c in links:
        if (c[1] + c[2], c[3] + c[4]) in joins: f.write('\t'.join(c) + '\n')
    for n, st in walks.items(): f.write(f'P\t{n}\t{",".join(st)}\t*\n')
