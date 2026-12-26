#!/usr/bin/env python3
"""Counts haplotypes.tsv by haplotype, by person and by population, writes counts.json, and holds the people to published counts.

usage: comparePublished.py      run oxfmt on counts.json after it

published.tsv has what each paper counted, and where in it. All of them counted FCGR3B per person, by PRT or MLPA, never by
sequence. How near HPRC has to be was settled before looking: the share of people with fewer than two FCGR3B, and with more
than two, may differ from the paper's by no more than chance would (Fisher's exact test, two-sided, p 0.05 or more).
With this few people a side, near is weak evidence: the interval printed beside each share says how weak.
A person is counted if both haplotypes are. HPRC chose its people for diversity, so a share of them is no population's.
Not in the table, since it gives means alone: Machado 2012 (PMC3370267), 2.29 FCGR3B a person in 103 Africans, where HPRC has 1.8.
"""
import csv, json, math, os
from collections import Counter, defaultdict
from pathlib import Path

GROUPS = {'African': 'ACB ASL ASW ESN GWD LWK MKK MSL YRI', 'American': 'CLM MXL PEL PUR', 'East Asian': 'CDX CHB CHS JPT KHV', 'European': 'FIN GBR IBS TSI', 'South Asian': 'BEB GIH ITU PJL STU'}
HERE = os.path.dirname(os.path.abspath(__file__)); OUT = f'{HERE}/counts.json'
read = lambda name: list(csv.DictReader(Path(f'{HERE}/{name}').read_text().splitlines(), delimiter='\t'))


def copies(row, gene): return row['genes'].split(' | ')[0].split('; ').count(gene)


def wilson(k, n, z=1.96):
    p = k / n; mid = p + z * z / 2 / n; half = z * math.sqrt(p * (1 - p) / n + z * z / 4 / n / n); return [round((mid + s * half) / (1 + z * z / n), 3) for s in (-1, 1)]


def fisher(a, n, b, m):
    """Two-sided: a of n against b of m"""
    k = a + b; ways = {i: math.comb(n, i) * math.comb(m, k - i) for i in range(max(0, k - m), min(n, k) + 1)}
    return sum(w for w in ways.values() if w <= ways[a]) / sum(ways.values())


def tally(rows):
    """Everything the page could say, from the table alone"""
    fine = [r for r in rows if r['state'] == 'counted']; shape = lambda r: f"{copies(r, 'FCGR3A')} FCGR3A, {copies(r, 'FCGR3B')} FCGR3B"
    people = defaultdict(list); population = {r['haplotype'].split('#')[0]: r['population'] for r in rows}
    for r in fine: people[r['haplotype'].split('#')[0]].append(r)
    whole = {who: (sum(copies(r, 'FCGR3A') for r in v), sum(copies(r, 'FCGR3B') for r in v)) for who, v in people.items() if len(v) == 2}
    def share(names):
        them = [who for who in whole if population.get(who) in names]; haps = [r for r in fine if population.get(r['haplotype'].split('#')[0]) in names]
        return dict(people=len(them), fewer_than_two_FCGR3B=sum(whole[w][1] < 2 for w in them), more_than_two_FCGR3B=sum(whole[w][1] > 2 for w in them), mean_FCGR3B=round(sum(whole[w][1] for w in them) / max(1, len(them)), 2),
                    haplotypes=len(haps), haplotypes_without_FCGR3B=sum(not copies(r, 'FCGR3B') for r in haps), haplotypes_without_FCGR3A=sum(not copies(r, 'FCGR3A') for r in haps))
    return dict(haplotypes=len(rows), counted=len(fine), not_counted={r['haplotype']: r['state'] for r in rows if r['state'] != 'counted'},
                without_FCGR3B=[r['haplotype'] for r in fine if not copies(r, 'FCGR3B')], without_FCGR3A=[r['haplotype'] for r in fine if not copies(r, 'FCGR3A')],
                extra_FCGR3B=sum(copies(r, 'FCGR3B') > 1 for r in fine), extra_FCGR3A=sum(copies(r, 'FCGR3A') > 1 for r in fine),
                by_genes=dict(Counter(shape(r) for r in fine).most_common()), by_order=dict(Counter(r['genes'] for r in fine).most_common()),
                people=len(whole), people_FCGR3B=dict(sorted(Counter(str(b) for _, b in whole.values()).items())), people_FCGR3A=dict(sorted(Counter(str(a) for a, _ in whole.values()).items())),
                groups={g: share(names.split()) for g, names in GROUPS.items()}, populations={p: share([p]) for names in GROUPS.values() for p in names.split()})


def main():
    told = tally(read('haplotypes.tsv')); against = []
    for p in read('published.tsv'):
        here = [told['populations'][x] for x in p['hprc_populations'].split()]; n = sum(h['people'] for h in here)
        for kind in ('fewer_than_two', 'more_than_two'):
            if p[kind] == '.' or not n: continue
            k, a, m = sum(h[f'{kind}_FCGR3B'] for h in here), int(p[kind]), int(p['n']); chance = fisher(k, n, a, m)
            against.append(dict(dataset=p['dataset'], people=p['people'], kind=kind, theirs=f'{a}/{m}', theirs_share=round(a / m, 3), hprc=f'{k}/{n}', hprc_populations=p['hprc_populations'], hprc_share=round(k / n, 3), hprc_interval=wilson(k, n), p=round(chance, 3), near=chance >= 0.05))
    told['against_published'] = against; Path(OUT).write_text(json.dumps(told, indent=2) + '\n')
    print(told['counted'], 'of', told['haplotypes'], 'haplotypes counted;', len(told['without_FCGR3B']), 'without FCGR3B,', len(told['without_FCGR3A']), 'without FCGR3A,', told['extra_FCGR3B'], 'with more than one FCGR3B,', told['extra_FCGR3A'], 'with more than one FCGR3A')
    print(told['by_genes']); print(told['people'], 'people, by FCGR3B', told['people_FCGR3B'], 'by FCGR3A', told['people_FCGR3A'])
    for g, s in {**told['groups'], **told['populations']}.items(): print(f"  {g:12}", s)
    for a in against: print('  near' if a['near'] else '  FAR ', a['dataset'], '|', a['people'], '|', a['kind'], a['theirs'], a['theirs_share'], '| HPRC', a['hprc_populations'], a['hprc'], a['hprc_share'], a['hprc_interval'], 'p', a['p'])


if __name__ == '__main__': main()
