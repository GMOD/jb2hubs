#!/usr/bin/env python3
"""Cuts two genomes out of a pggb graph, one with a gene and one without, and writes the genes' exons beside it, so a figure
can outline them on the DNA. Stops unless the gene is wholly on DNA the other genome never passes.

usage: cutRoutes.py <graph.gfa.gz> <out dir> <with> <without> <from>-<to> <proteins dir> <gene>=<protein accession>...

Writes routes.gfa.gz and genes.bed. Offsets are 0-based in the first genome's path. <from>-<to> is how much of it to keep;
the other is cut where it leaves those nodes. The first gene is the one that differs, the rest are genes both have. Exons are
where miniprot aligns the protein to the first genome's own sequence, in bases from the start of its cut path.
"""
import gzip, io, sys
from copyLanes import flip, gene_line, models, protein
graph, out, WITH, WITHOUT, keep, PROTEINS, *genes = sys.argv[1:]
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
spelled = ''.join(bases[s[:-1]] if s[-1] == '+' else flip(bases[s[:-1]]) for s in first).upper()
found = {m['gene']: m for m in models(spelled, {n: protein(PROTEINS, a) for n, a in (g.split('=') for g in genes)})}
def under(a, b):
    """The share of the first genome's bases a to b that the other passes too"""
    at = same = 0
    for s in first:
        n = len(bases[s[:-1]]); same += max(0, min(b, at + n) - max(a, at)) * (s[:-1] in other); at += n
    return same / (b - a)
with open(f'{out}/genes.bed', 'w') as f:
    for i, name in enumerate(g.split('=')[0] for g in genes):
        m = found[name]; shared = under(m['exons'][0][0], m['exons'][-1][1])
        assert shared < 0.02 if i == 0 else shared > 0.9, f'{name}: {shared:.0%} of it is on the route of {WITHOUT}'
        f.write(gene_line(paths[WITH][0], m['exons'], name, m['strand'])); print(name, len(m['exons']), 'exons,', f'{shared:.0%} on the route of {WITHOUT}')
print(WITH, bp(first), 'bp', WITHOUT, bp(second), 'bp')
used = {s[:-1] for st in walks.values() for s in st}; joins = {p for st in walks.values() for p in zip(st, st[1:])}
with gzip.GzipFile(f'{out}/routes.gfa.gz', 'wb', mtime=0) as z, io.TextIOWrapper(z) as f:
    f.write('H\tVN:Z:1.0\n')
    for n in bases:
        if n in used: f.write(f'S\t{n}\t{bases[n]}\n')
    for c in links:
        if (c[1] + c[2], c[3] + c[4]) in joins: f.write('\t'.join(c) + '\n')
    for n, st in walks.items(): f.write(f'P\t{n}\t{",".join(st)}\t*\n')
