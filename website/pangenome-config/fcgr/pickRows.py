#!/usr/bin/env python3
"""Picks the haplotypes to draw, one for each group, by a written rule over haplotypes.tsv and reads.tsv, and writes rows.tsv.

usage: pickRows.py

The rule, the same for every group:
1. The haplotype is counted, and neither Flagger nor NucFlag calls an error over its stretch.
2. HiFi reads and ONT reads both place over the whole of it.
3. Its genes are in its group's most common order.
4. Of those, the one whose genes are spaced nearest that order's median: least total distance between where each gene starts,
   counted from the first, and the median start. Of two alike, the first by name.
"""
import statistics
from collections import Counter
from comparePublished import HERE, copies, read

GROUPS = {   # what the row shows: how many FCGR3A and FCGR3B
    'no FCGR3B': lambda a, b: b == 0, 'two FCGR3B': lambda a, b: a == 1 and b == 2, 'no FCGR3A': lambda a, b: a == 0,
}


def starts(row):
    p = [tuple(map(int, x.split('-'))) for x in row['at'].split('; ')]
    return [a - p[0][0] for a, _ in p] if row['strand'] == '+' else [p[0][1] - b for _, b in p]


def pick(rows, reads):
    """group -> its haplotypes that pass, best first: (distance from the median, haplotype), with the order and how many share it"""
    asked = {r['haplotype']: r for r in reads}; out = {}
    for name, fits in GROUPS.items():
        group = [r for r in rows if r['state'] == 'counted' and fits(copies(r, 'FCGR3A'), copies(r, 'FCGR3B'))]
        order, n = Counter(r['genes'] for r in group).most_common(1)[0]; common = [r for r in group if r['genes'] == order]
        middle = [statistics.median(v) for v in zip(*map(starts, common))]
        passed = [r for r in common if asked[r['haplotype']]['errors'] == '.' and all(float(asked[r['haplotype']][k]) == 1 for k in ('hifi_placed', 'ont_placed'))]
        out[name] = dict(group=len(group), order=order, common=n, best=sorted((round(sum(abs(a - m) for a, m in zip(starts(r), middle))), r['haplotype']) for r in passed))
    return out


if __name__ == '__main__':
    chosen = pick(read('haplotypes.tsv'), read('reads.tsv')); by = {r['haplotype']: r for r in read('haplotypes.tsv')}
    with open(f'{HERE}/rows.tsv', 'w') as f:
        f.write('group\thaplotype\tsequence\tstrand\tgenes\tat\tfrom_median_bp\tpassed\tin_order\tin_group\n')
        for name, c in chosen.items():
            far, who = c['best'][0]; r = by[who]; f.write('\t'.join(map(str, [name, who, r['sequence'], r['strand'], r['genes'], r['at'], far, len(c['best']), c['common'], c['group']])) + '\n')
            print(name, '|', c['group'], 'haplotypes,', c['common'], 'in the common order,', len(c['best']), 'pass |', c['best'][:5])
