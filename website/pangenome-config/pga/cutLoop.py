#!/usr/bin/env python3
"""Cuts three haplotypes out of the pggb graph of PGA, and stops unless each passes the gene as often as it has copies.

usage: cutLoop.py <graph.gfa.gz> <out.gfa>
The graph is pggb's (-s 2000 -l 10000 -p 90), of GRCh38 and 27 HPRC haplotypes from 20 kb before their first PGA gene's start codon to 20 kb past
the last one's stop, each path the sequence of its assembly. A graph of a few haplotypes built afresh may not merge the copies, so
cut one of many. The last copy stops 4.9 kb short of the others, so n copies pass that part n - 1 times and the gene n
times: each copy past the first adds one 18.8 kb unit. The gene is written as a path of its own, for the figure to mark.

Between two places every pass goes through, routes whose lengths differ by under FOLD bp are drawn as the commonest of them:
single bases, 0.4 kb more ahead of the first copy's gene and 0.9 kb more in an intron of the last one's. What is left is
where a last copy ends.
"""
import gzip, os, sys
from collections import Counter
COPIES = {'NA20799#1': 1, 'GRCh38#0': 3, 'NA19043#2': 6}
UNIT = 18830
GENE = 'NA20799#1', 19999                          # the path marked for the gene, and where its start codon is in it, 0-based
bed = open(f'{os.path.dirname(os.path.abspath(__file__))}/../hprc-grch38/NA20799.1.pga-genes.bed').read().split('\t')
EXONS = [(GENE[1] + int(s), GENE[1] + int(s) + int(n)) for n, s in zip(bed[10].split(','), bed[11].split(','))]
FLANK = 6000  # bp kept either side of the copies
FOLD = 1000
bases, paths, links = {}, {}, []
for line in gzip.open(sys.argv[1], 'rt'):
    c = line.rstrip('\n').split('\t')
    if c[0] == 'S': bases[c[1]] = c[2]
    if c[0] == 'P': paths['#'.join(c[1].split('#')[:2])] = c[1], c[2].split(',')
    if c[0] == 'L': links.append(c)
trips = {h: Counter(s[:-1] for s in paths[h][1]) for h in COPIES}
repeat = {n for t in trips.values() for n, times in t.items() if times > 1}
walks, repeated = {}, {}
for h, copies in COPIES.items():
    steps = paths[h][1]; assert all(s[-1] == '+' for s in steps), f'{h}: a stretch is turned'
    bp = Counter()
    for node, times in trips[h].items():
        if node in repeat: bp[times] += len(bases[node])
    print(h, copies, 'copies; bp of the repeat by times passed:', dict(sorted(bp.items())))
    assert max(t for t, n in bp.items() if n >= 100) == copies, f'{h}: passes a part more than {copies} times'
    repeated[copies] = sum(t * n for t, n in bp.items()); added = repeated[copies] - repeated[1]
    assert abs(added - (copies - 1) * UNIT) <= 0.02 * UNIT * copies, f'{h}: {added} bp more than one copy, for {copies}'
    at = [i for i, s in enumerate(steps) if s[:-1] in repeat]; a, b = at[0], at[-1]
    for step in (-1, 1):
        x = 0
        while x < FLANK and 0 < a and step < 0: a -= 1; x += len(bases[steps[a][:-1]])
        while x < FLANK and b < len(steps) - 1 and step > 0: b += 1; x += len(bases[steps[b][:-1]])
    walks[paths[h][0]] = steps[a:b + 1]
def within(a, b):
    at = 0
    for s in paths[GENE[0]][1]:
        n = len(bases[s[:-1]])
        if at < b and at + n > a: yield s, min(b, at + n) - max(a, at)
        at += n
gene = [s for s, _ in within(EXONS[0][0], EXONS[-1][1])]
# the exons, since an intron of the last copy's gene has 0.9 kb the others lack
for h, copies in COPIES.items():
    coding = [x for e in EXONS for x in within(*e)]; often = sum(n for s, n in coding if trips[h][s[:-1]] == copies) / sum(n for _, n in coding)
    print(h, f'passes {often:.1%} of the coding exons {copies} times')
    assert often > 0.95, h
walks['PGA'] = gene
# what every pass goes through, and outside the copies what every haplotype does
passed = {n for n in repeat if all(trips[h][n] == c for h, c in COPIES.items())}
def outside(steps):
    at = [i for i, s in enumerate(steps) if s[:-1] in passed]; return {s[:-1] for s in steps[:at[0]] + steps[at[-1] + 1:]}
fixed = passed | set.intersection(*(outside(walks[paths[h][0]]) for h in COPIES))
length = lambda route: sum(len(bases[s[:-1]]) for s in route)
def routes(steps):
    """A walk as its fixed places, each with the one before it and the route between them"""
    last, route = None, []
    for s in [*steps, None]:
        if s and s[:-1] not in fixed: route.append(s)
        else: yield last, tuple(route), s; last, route = s, []
taken = {}
for h in COPIES:
    for a, route, b in routes(walks[paths[h][0]]): taken.setdefault((a, b), Counter())[route] += 1
def folded(steps):
    for a, route, b in routes(steps):
        alike = [(n, r) for r, n in taken.get((a, b), {}).items() if abs(length(r) - length(route)) < FOLD]
        yield from max(alike)[1] if alike else route
        if b: yield b
for name, steps in walks.items():
    walks[name] = list(folded(steps)); lost = abs(length(steps) - length(walks[name])); copies = COPIES.get(name.rsplit('#', 1)[0], 1)
    assert lost < 2 * FOLD * copies, f'{name}: folding changed {lost} bp'
    assert name == 'PGA' or all(Counter(walks[name])[s] == copies for s in folded(gene)), f'{name}: the folded line does not pass the whole gene {copies} times'
used = {s[:-1] for st in walks.values() for s in st}; joins = {p for st in walks.values() for p in zip(st, st[1:])}
assert joins <= {(c[1] + c[2], c[3] + c[4]) for c in links}, 'the folded lines take a step the graph does not have'
print('every folded line passes the whole gene once a copy;', len(used), 'pieces of', len({s[:-1] for h in COPIES for s in paths[h][1]}))
with open(sys.argv[2], 'w') as f:
    f.write('H\tVN:Z:1.0\n')
    for n in bases:
        if n in used: f.write(f'S\t{n}\t{bases[n]}\n')
    for c in links:
        if (c[1] + c[2], c[3] + c[4]) in joins: f.write('\t'.join(c) + '\n')
    for n, st in walks.items(): f.write(f'P\t{n}\t{",".join(st)}\t*\n')
