#!/usr/bin/env python3
"""Holds the FCGR counter to haplotypes with a known answer, and the committed tables to each other. Needs minimap2.

run: ./fcgr.test.py

Every check here is also run with its fault planted, and has to fail then: a check that passes a broken counter proves
nothing. The haplotypes are cut from GRCh38's own bases (GRCh38.fcgr.txt.gz), so nothing is downloaded.
"""
import copy, gzip, json, re, unittest
from pathlib import Path
from unittest import mock
import comparePublished, fcgrGenes, pickRows
from comparePublished import HERE, read, tally
from fcgrGenes import BACK, FUSED, MIXED, REGION, SITES, Reference, Unclear, findGenes, flip, nameFcgr3, siteCodons

REF = Reference(gzip.decompress(Path(f'{HERE}/GRCh38.fcgr.txt.gz').read_bytes()).decode().strip())
UNIT = (161582000, 161663803)        # FCGR2C to FCGR3B, cut between two places in the first exons of FCGR2C and FCGR2B that are alike
A_GENE, B_GENE = (161541758, 161549818), (161623195, 161631176)
A_EXON3, B_EXON3 = (161548420, 161548678), (161629777, 161630035)
ref = lambda a, b: REF.at(a, b); lo, hi = REGION
swapped = lambda place, base: ref(lo, place) + base + ref(place + 1, hi)
NORMAL = ['FCGR2A', 'HSPA6', 'FCGR3A', 'FCGR2C', 'HSPA7', 'FCGR3B', 'FCGR2B']
CASES = {                            # what the haplotype is -> its bases, its genes
    'GRCh38': (REF.bases, NORMAL),
    'GRCh38 on the other strand': (flip(REF.bases), NORMAL[::-1]),
    'a copy short, without FCGR3B': (ref(lo, UNIT[0]) + ref(UNIT[1], hi), ['FCGR2A', 'HSPA6', 'FCGR3A', 'FCGR2B']),
    'a copy more, with two FCGR3B': (ref(lo, UNIT[1]) + ref(UNIT[0], hi), NORMAL[:6] + NORMAL[3:]),
    'a copy short, without FCGR3A': (ref(lo, 161517974) + ref(161599629, hi), [FUSED, 'HSPA7', 'FCGR3B', 'FCGR2B']),
    'a copy more, with two FCGR3A': (ref(lo, 161599629) + ref(161517974, hi), NORMAL[:3] + [BACK] + NORMAL[1:]),
    'full length, without FCGR3A': (ref(lo, A_GENE[0]) + ref(*B_GENE) + ref(A_GENE[1], hi), ['FCGR2A', 'HSPA6', 'FCGR3B', 'FCGR2C', 'HSPA7', 'FCGR3B', 'FCGR2B']),
    'full length, without FCGR3B': (ref(lo, B_GENE[0]) + ref(*A_GENE) + ref(B_GENE[1], hi), ['FCGR2A', 'HSPA6', 'FCGR3A', 'FCGR2C', 'HSPA7', 'FCGR3A', 'FCGR2B']),
    'FCGR3B without its stop': (swapped(SITES['c.700'][1], flip('C')), NORMAL[:5] + [MIXED, 'FCGR2B']),
    "FCGR3B with FCGR3A's exon 3": (ref(lo, B_EXON3[0]) + ref(*A_EXON3) + ref(B_EXON3[1], hi), NORMAL),
}


def wrong(cases=CASES):
    """The cases the counter gets wrong, a refusal among them"""
    out = []
    for name, (bases, want) in cases.items():
        try: got = [g['name'] for g in findGenes(REF, bases)[0]]
        except Unclear as e: got = str(e)
        if got != want: out.append(name)
    return out


def faults(rows, counts):
    """What is wrong with the committed table and counts, each said"""
    out = []
    for r in rows:
        if r['state'] != 'counted': continue
        who = r['haplotype']; genes = r['genes'].split('; '); at = [tuple(map(int, x.split('-'))) for x in r['at'].split('; ')]; at = at if r['strand'] == '+' else at[::-1]
        named = [x.split(':') for x in r['fcgr3'].split('; ')]
        for name, bases in named:
            if nameFcgr3(bases) != name: out.append(f'{who}: {name} with the bases {bases}')
        if [g for g in genes if g.startswith('FCGR3')] != [n for n, _ in named]: out.append(f'{who}: its FCGR3 genes are not those its bases name')
        if [g for g in genes if g.startswith('FCGR2')] != [n for n, b in (x.split(':') for x in r['fcgr2'].split('; ')) if {'FCGR2A': 'T', BACK: 'T', 'FCGR2C': 'C', FUSED: 'C', 'FCGR2B': '.'}[n] == b]: out.append(f'{who}: an FCGR2 gene its base does not name')
        if len(genes) != len(at): out.append(f'{who}: {len(genes)} genes in {len(at)} places')
        if ['HSPA' if g[0] == 'H' else g[:5] for g in genes] != ['FCGR2', 'HSPA', 'FCGR3'] * (len(genes) // 3) + ['FCGR2'] or genes[-1] != 'FCGR2B' or genes[0] not in ('FCGR2A', FUSED): out.append(f'{who}: genes out of order, {genes}')
        if any(b[0] - a[1] > 45000 for a, b in zip(at, at[1:])): out.append(f'{who}: room for a gene that is not listed')
        if r['gap_bp'] != '0' or MIXED in genes: out.append(f'{who}: counted, with a gap or a mixed gene')
    told = tally(rows)
    out += [f'counts.json says {counts.get(k)} for {k}, the table {v}' for k, v in told.items() if counts.get(k) != v]
    return out


class FromBases(unittest.TestCase):
    def test_the_sites_are_the_four_residues_of_the_review(self):
        self.assertEqual(siteCodons(REF), {'c.440': (147, 'GGC', 'GAC'), 'c.472': (158, 'TAC', 'CAC'), 'c.608': (203, 'TTT', 'TCT'), 'c.700': (234, 'CGA', 'TGA')})

    def test_every_case(self): self.assertEqual(wrong(), [])

    def test_fails_when_FCGR3A_and_FCGR3B_are_swapped(self):
        with mock.patch.object(fcgrGenes, 'nameFcgr3', lambda four: {'FCGR3A': 'FCGR3B', 'FCGR3B': 'FCGR3A'}.get(nameFcgr3(four), MIXED)): self.assertIn('GRCh38', wrong())

    def test_fails_when_a_mixed_gene_is_named_by_most_of_its_sites(self):
        most = lambda four: 'FCGR3A' if sum(b == s[2] for b, s in zip(four, SITES.values())) > 2 else 'FCGR3B'
        with mock.patch.object(fcgrGenes, 'nameFcgr3', most): self.assertEqual(wrong(), ['FCGR3B without its stop'])

    def test_fails_when_exon_3_names_the_gene(self):
        tell = fcgrGenes.tell
        def by_exon3(*a):
            told = tell(*a)
            if 'exon3' in told: a[2]['name'] = 'FCGR3A' if told['exon3'] == 'GCGCGA' else 'FCGR3B'
            return told
        with mock.patch.object(fcgrGenes, 'tell', by_exon3): self.assertIn("FCGR3B with FCGR3A's exon 3", wrong())

    def test_fails_when_the_gene_is_named_by_its_place(self):
        def by_place(ref_, bases, **k):
            genes, loose = fcgrGenes.findGenes(ref_, bases, **k); threes = [g for g in genes if g['family'] == 'FCGR3']
            for g in threes: g['name'] = 'FCGR3A' if g is threes[0] else 'FCGR3B'
            return genes, loose
        with mock.patch.dict(globals(), findGenes=by_place): self.assertTrue({'full length, without FCGR3A', 'full length, without FCGR3B'} <= set(wrong()))

    def test_refuses_when_a_gene_is_left_out(self):
        lay = fcgrGenes.alignGenes
        for family in ('FCGR2', 'FCGR3', 'HSPA'):
            def short(*a):
                hits = list(lay(*a)); last = max(h['start'] for h in hits if h['family'] == family and h['whole']); return [h for h in hits if h['family'] != family or h['end'] < last]
            with mock.patch.object(fcgrGenes, 'alignGenes', short): self.assertRaisesRegex(Unclear, 'in no whole gene', findGenes, REF, REF.bases)

    def test_refuses_when_a_telling_exon_is_not_found(self):
        look = fcgrGenes.tellingPieces
        with mock.patch.object(fcgrGenes, 'tellingPieces', lambda *a: look(*a)[:-1]): self.assertRaisesRegex(Unclear, 'without its', findGenes, REF, REF.bases)


class Table(unittest.TestCase):
    def setUp(self): self.rows, self.counts = read('haplotypes.tsv'), json.loads(Path(f'{HERE}/counts.json').read_text())

    def row(self, fits): return next(r for r in self.rows if r['state'] == 'counted' and fits(r))

    def test_the_table_and_its_counts_agree(self): self.assertEqual(faults(self.rows, self.counts), [])

    def test_at_most_four_are_not_counted_each_with_a_reason(self):
        self.assertEqual(len(self.rows), 462); out = [r for r in self.rows if r['state'] != 'counted']; self.assertLessEqual(len(out), 4); self.assertTrue(all(len(r['state']) > 5 for r in out))

    def test_real_FCGR3B_with_FCGR3As_exon_3_keep_their_name(self):
        n = sum(x == 'FCGR3B:ACCT' and e == 'GCGCGA' for r in self.rows for x, e in zip(r['fcgr3'].split('; '), r['exon3'].split())); self.assertGreaterEqual(n, 15)

    def test_fails_when_names_are_swapped(self):
        r = self.row(lambda r: 'FCGR3A' in r['genes'] and 'FCGR3B' in r['genes'])
        for k in ('genes', 'fcgr3'): r[k] = re.sub('FCGR3[AB]', lambda m: {'FCGR3A': 'FCGR3B', 'FCGR3B': 'FCGR3A'}[m[0]], r[k])
        self.assertTrue(any('with the bases' in f for f in faults(self.rows, self.counts)))

    def test_fails_when_a_fused_FCGR2A_is_called_whole(self):
        r = self.row(lambda r: FUSED in r['genes'])
        for k in ('genes', 'fcgr2'): r[k] = r[k].replace(FUSED, 'FCGR2A')
        self.assertTrue(any('its base does not name' in f for f in faults(self.rows, self.counts)))

    def test_fails_when_a_mixed_gene_is_counted(self):
        r = next(r for r in self.rows if MIXED in r['genes']); r['state'] = 'counted'; self.assertTrue(any('a mixed gene' in f for f in faults(self.rows, self.counts)))

    def test_fails_when_a_full_length_haplotype_is_given_the_FCGR3A_it_lacks(self):
        r = self.row(lambda r: 'FCGR3A' not in r['genes'] and r['genes'].count('FCGR3B') == 2); r['genes'] = r['genes'].replace('FCGR3B', 'FCGR3A', 1)
        self.assertTrue(any('not those its bases name' in f for f in faults(self.rows, self.counts)))

    def test_fails_when_a_gene_or_a_whole_copy_is_left_out(self):
        def drop(r, which):
            for k in ('genes', 'at'): r[k] = '; '.join(x for i, x in enumerate(r[k].split('; ')) if i not in which)
        kept = copy.deepcopy(self.rows); r = self.row(lambda r: len(r['genes'].split('; ')) == 7); drop(r, [4]); self.assertTrue(any('out of order' in f for f in faults(self.rows, self.counts)))
        self.rows = kept; r = self.row(lambda r: len(r['genes'].split('; ')) == 7); drop(r, [3, 4, 5]); r['fcgr3'] = r['fcgr3'].split('; ')[0]; self.assertTrue(any('room for a gene' in f for f in faults(self.rows, self.counts)))

    def test_fails_when_a_count_is_off_by_one(self):
        for key in ('counted', 'extra_FCGR3B', 'extra_FCGR3A', 'people'):
            off = copy.deepcopy(self.counts); off[key] += 1; self.assertEqual(len(faults(self.rows, off)), 1, key)
        off = copy.deepcopy(self.counts); off['groups']['African']['haplotypes_without_FCGR3B'] -= 1; self.assertEqual(len(faults(self.rows, off)), 1)
        off = copy.deepcopy(self.counts); off['without_FCGR3B'].pop(); self.assertEqual(len(faults(self.rows, off)), 1)

    def test_the_rows_are_the_ones_the_rule_picks(self):
        reads = read('reads.tsv'); want = {n: c['best'][0][1] for n, c in pickRows.pick(self.rows, reads).items()}; self.assertEqual({r['group']: r['haplotype'] for r in read('rows.tsv')}, want)
        for r in reads: r['errors'] = 'flagger_hifi Err' if r['haplotype'] in want.values() else r['errors']
        self.assertFalse(set(want.values()) & {c['best'][0][1] for c in pickRows.pick(self.rows, reads).values()}, 'a row with an error called was picked')


    def test_the_page_says_how_many_haplotypes_have_each_rows_genes(self):
        page = Path(f'{HERE}/../../src/pangenome/pangenomeLoci.ts').read_text()
        said = re.search(r"Of (\d+) copies counted in this pangenome, (\d+) have the reference's genes; (\d+), (\d+) and (\d+) have", page)
        sets = [r['genes'] for r in self.rows if r['state'] == 'counted']; by = {r['group']: r['genes'] for r in read('rows.tsv')}
        want = [len(sets), *(sets.count(g) for g in ('; '.join(NORMAL), *(by[k] for k in ('no FCGR3A', 'no FCGR3B', 'two FCGR3B'))))]
        self.assertEqual([int(n) for n in said.groups()], want)


if __name__ == '__main__': unittest.main()
