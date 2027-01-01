#!/usr/bin/env python3
"""The lanes a page opens at a gene some genomes have and others lack, each row joined to the row above: RPM1, HPA1,
PSTOL1 and SUB1A.

usage: buildPresenceLanes.py <rpm1|hpa1|pstol1|sub1a> <windows dir>      needs minimap2 and miniprot; downloads what <windows dir> lacks

Writes <locus>.paf, a gene and a stretch BED for each assembly, the tracks that read them in the config, and the page's
rows, ../src/pangenome/pangenome<Locus>Rows.ts. Run oxfmt on the rows after it.

A gene is drawn where miniprot aligns its protein to that genome's own sequence, not where the reference's coordinates
would put it, and is named broken where that alignment meets a frameshift or an early stop. The stretch is what the rows
with the gene have between two places that align to a row without it.

It stops where a row does not read as ROWS says, where a row's sequence has a gap, or where the DNA on either side of
the gene does not align from one row to the next, since each would draw what the assembly does not have.
"""
import gzip, json, os, sys
from copyLanes import align, cut, gene_line, genbank_length, models, paf_line, protein, window

LOCUS, WINDOWS = sys.argv[1:]
HERE = os.path.dirname(os.path.abspath(__file__))
LOCI = {
    'rpm1': dict(
        out='arabidopsis-tair10', reference='GCF_000001735.4', genome=None, gene='RPM1', seq='Chr3', min_bp=300, rows_name='Rpm1',
        proteins=dict(AT3G07030='NP_001327441.1', RPM1='NP_187360.1', NSN1='NP_187361.1'), track='RPM1 and the genes beside it in four Arabidopsis lines',
        # assembly, haplotype, PanSN, source (None: read from rpm1/windows.fa.gz), start, end, label, state
        rows=[('GCF_000001735.4', 'TAIR10', 'TAIR10#1', None, 0, 0, 'Reference', 'has'), ('Angit-1.1', 'Angit-1#1', 'Angit-1#1', None, 0, 0, 'Angit-1', 'has'),
              ('KBS-Mac-74.1', 'KBS-Mac-74#1', 'KBS-Mac-74#1', None, 0, 0, 'KBS-Mac-74', 'no'), ('Elh-2.1', 'Elh-2#1', 'Elh-2#1', None, 0, 0, 'Elh-2', 'no')]),
    'hpa1': dict(
        out='arabidopsis-tair10', reference='GCF_000001735.4', genome=None, gene='HPA1', exons=7, seq='Chr5', min_bp=300, rows_name='Hpa1',
        proteins=dict(AT5G10320='NP_196594.2', HPA1='NP_568226.1', AT5G10340='NP_196596.1', AT5G10350='NP_196597.1'), track='HPA1 and the genes beside it in four Arabidopsis lines',
        rows=[('GCF_000001735.4', 'TAIR10', 'TAIR10#1', None, 0, 0, 'Reference', 'has'), ('KBS-Mac-74.1', 'KBS-Mac-74#1', 'KBS-Mac-74#1', None, 0, 0, 'KBS-Mac-74', 'has'),
              ('Elh-2.1', 'Elh-2#1', 'Elh-2#1', None, 0, 0, 'Elh-2', 'no'), ('Qar-8a.1', 'Qar-8a#1', 'Qar-8a#1', None, 0, 0, 'Qar-8a', 'no')]),
    'pstol1': dict(
        out='rice-agis1', reference='GCF_034140825.1', genome='GCF_034140825.1', gene='PSTOL1', seq='chr12', reference_bp=23931887, min_bp=1500, rows_name='Pstol1',
        proteins=dict(PSTOL1='BAK26566.1'), track='PSTOL1 and the stretch of DNA that holds it in four rice genomes',
        rows=[('GCF_034140825.1', 'Nipponbare', 'Nipponbare#1', 'chr12', 15836422, 15901428, 'Reference', 'no'), ('PI653432.1', 'PI653432#1', 'PI653432#1', 'CM147562.1', 15035000, 15227178, 'PI653432', 'has'),
              ('SL084.1', 'SL084#1', 'SL084#1', 'CM124533.1', 14850242, 15043000, 'SL084', 'has'), ('SL120.1', 'SL120#1', 'SL120#1', 'CM124509.1', 15081590, 15260000, 'SL120', 'broken')]),
    'sub1a': dict(
        out='rice-agis1', reference='GCF_034140825.1', genome='GCF_034140825.1', gene='SUB1A', seq='chr9', reference_bp=27474823, min_bp=1500, rows_name='Sub1a',
        proteins=dict(SUB1C='BAT07270.1', SUB1B='BAT07272.1', SUB1A='AAZ06207.1'), track='SUB1A and the genes beside it in four rice genomes',
        rows=[('GCF_034140825.1', 'Nipponbare', 'Nipponbare#1', 'chr9', 10701500, 10773500, 'Reference', 'no'), ('IR64.1', 'IR64#1', 'IR64#1', 'CM146211.1', 7509000, 7648000, 'IR64', 'has'),
              ('Kasalath.1', 'Kasalath#1', 'Kasalath#1', 'CM146179.1', 6859500, 7005500, 'Kasalath', 'has'), ('SL084.1', 'SL084#1', 'SL084#1', 'CM124530.1', 7329000, 7384700, 'SL084', 'no')]),
}
L = LOCI[LOCUS]; OUT = f'{HERE}/{L["out"]}'; GENE = L['gene']

def stored(name):
    """A stretch kept beside this script, `>name sequence start size`, for assemblies GenBank does not have"""
    for rec in gzip.open(f'{HERE}/{LOCUS}/windows.fa.gz', 'rt').read().split('>')[1:]:
        head, dna = rec.split('\n', 1); n, seq, start, size = head.split()
        if n == name: return seq, int(start), int(size), dna.replace('\n', '')
    raise SystemExit(f'{LOCUS}/windows.fa.gz has no {name}')

class Row:
    reversed = False
    def __init__(self, assembly, haplotype, pansn, source, start, end, label, state):
        self.assembly, self.haplotype, self.pansn, self.name, self.state, self.seq = assembly, haplotype, pansn, label, state, L['seq']
        if source is None: self.seq, self.start, self.size, self.bases = stored(haplotype)
        else:
            self.start, self.bases = start, window(WINDOWS, L['genome'], source, start, end)
            self.size = L['reference_bp'] if assembly == L['reference'] else genbank_length(WINDOWS, source, f'{OUT}/{assembly}.chrom.sizes', self.seq)
        assert 'N' * 10 not in self.bases, f'{assembly}: a gap here can hide the gene'
        self.genes = list(models(self.bases, {n: protein(WINDOWS, a) for n, a in L['proteins'].items()}))
        found = [g for g in self.genes if g['gene'] == GENE]
        # more exons than the gene has (one unless LOCI says) means DNA has landed in it, fewer that a piece is gone
        for g in found: g['broken'] = g['broken'] or len(g['exons']) != L.get('exons', 1)
        read = 'no' if not found else 'broken' if found[0]['broken'] else 'has'
        assert len(found) < 2 and read == state, f'{assembly}: reads as {read} with {len(found)}, not {state}'
        self.gene = found[0] if found else None
    def place(self, a, b): return self.start + a, self.start + b

def chain(u, l, a, b):
    """The colinear alignments of u[a] to l[b], longest match first, as ribbons cut at long indels and of min_bp or more"""
    # two pieces may share a few bases at their ends
    after = lambda x, y: all(y[side][0] >= x[side][1] - 50 for side in 'qt')
    kept = []
    for h in sorted(align(u.bases[slice(*a)], l.bases[slice(*b)], '-N', '50', '-p', '0.05'), key=lambda h: -h['match']):
        same = sum(n for n, o in h['cigar'] if o == '='); differ = sum(n for n, o in h['cigar'] if o == 'X')
        if h['strand'] == '+' and h['match'] >= L['min_bp'] and same > 0.9 * (same + differ) and all(after(k, h) or after(h, k) for k in kept): kept.append(h)
    return sorted(((a[0] + q[0], a[0] + q[1]), (b[0] + t[0], b[0] + t[1]), m, n) for h in kept for q, t, m, n in cut(h) if min(q[1] - q[0], t[1] - t[0]) >= L['min_bp'])

whole = lambda r: (0, len(r.bases))
rows = [Row(*r) for r in L['rows']]
without = [r for r in rows if r.state == 'no'][-1]
for r in rows:
    r.stretch = None
    if r.gene:                                       # between the last ribbon before the gene and the first after it
        g = (r.gene['exons'][0][0], r.gene['exons'][-1][1]); bands = chain(r, without, whole(r), whole(without))
        before = [q for q, *_ in bands if q[1] <= g[0] + 5]; after = [q for q, *_ in bands if q[0] >= g[1] - 5]
        assert before and after and not any(q[0] < g[1] - 5 and q[1] > g[0] + 5 for q, *_ in bands), f'{r.assembly}: its gene aligns to a row without it'
        r.stretch = (max(q[1] for q in before), min(q[0] for q in after))
out = lambda n: open(f'{OUT}/{n}', 'w')
with out(f'{LOCUS}.paf') as f:
    for u, l in zip(rows, rows[1:]):
        if u.stretch and l.stretch:
            bands = [(*b, what) for x, y, what in (((0, u.stretch[0]), (0, l.stretch[0]), 'flank'), (u.stretch, l.stretch, 'stretch'), ((u.stretch[1], len(u.bases)), (l.stretch[1], len(l.bases)), 'flank')) for b in chain(u, l, x, y)]
        else: bands = [(*b, 'flank') for b in chain(u, l, whole(u), whole(l))]
        flanks = [t for _, t, _, _, w in bands if w == 'flank']; size = len(l.bases)
        assert min(t[0] for t in flanks) < 0.1 * size and max(t[1] for t in flanks) > 0.9 * size, f'{u.assembly} to {l.assembly}: one side does not align'
        for q, t, m, n, what in bands: f.write(paf_line(u, l, q, t, m, n, what))
named = lambda g: g['gene'] + (' (broken)' if g['broken'] else '')
for r in rows:
    with out(f'{r.assembly}.{LOCUS}-genes.bed') as g, out(f'{r.assembly}.{LOCUS}-units.bed') as w:
        for m in sorted(r.genes, key=lambda m: m['exons']): g.write(gene_line(r.seq, [r.place(*e) for e in m['exons']], named(m), m['strand']))
        if r.stretch: w.write('\t'.join(map(str, [r.seq, *r.place(*r.stretch), 'stretch'])) + '\n')

names = [r.assembly for r in rows]
label = lambda r: f"{r.name}: " + dict(has=f'has {GENE}', no=f'no {GENE}', broken=f'broken {GENE}')[r.state]
bed = lambda kind, what, r: dict(type='FeatureTrack', trackId=f'{r.assembly}_{LOCUS}_{kind}', name=f'{what} ({r.haplotype})', assemblyNames=[r.assembly], adapter=dict(type='BedAdapter', uri=f'{r.assembly}.{LOCUS}-{kind}.bed'))
tracks = [bed(k, w, r) for r in rows for k, w in (('genes', "Genes, from proteins aligned to this genome's own sequence"), ('units', f'The stretch that holds {GENE}'))]
beside = [g for g in L['proteins'] if g != GENE]
TRACK = f'{L["out"].split("-")[0]}_{LOCUS}_rows'
tracks.append(dict(type='SyntenyTrack', trackId=TRACK, name=L['track'], assemblyNames=names,
    adapter=dict(type='PAFAdapter', uri=f'{LOCUS}.paf', assemblyNames=names, assemblyNameToPanSN={r.assembly: r.pansn for r in rows}, attributeColumns=['rp']),
    displays=[dict(type='MultiWaySyntenyDisplay', displayId=f'{TRACK}-MultiWaySyntenyDisplay',
        rows=dict(labels={rows[0].assembly: label(rows[0])},
            # a row is aligned to the row above alone, so the display cannot place those under the second by itself
            spans={r.assembly: f"{r.seq}:{r.start + 1}-{r.start + len(r.bases)}" for r in rows}),
        laneGeneTracks=['{assembly}_' + f'{LOCUS}_genes'], laneTracks=[dict(name='', tracks=['{assembly}_' + f'{LOCUS}_units'], height=8, marks=[dict(mark='rect', encoding=dict(color=dict(value='#e08a1e')))])],
        encoding=dict(color=dict(field='name', scale=dict(type='ordinal', domain=[GENE, f'{GENE} (broken)', *beside], range=['#1f5fa8', '#c0143c', *['#888888'] * len(beside)]))), axis=dict(show=False), labels=dict(lanes=dict(placement='overlay')),
        ribbons=dict(encoding=dict(opacity=1, color=dict(field='rp', scale=dict(type='ordinal', domain=['stretch', 'flank'], range=['#fbdfb4', '#ebebeb'], names=[f'Matches the row above: the stretch with {GENE}', 'Matches the row above: either side of it']))), mark=dict(interpolate='linear')))]))
path = f'{HERE}/{L["out"]}.json'; config = json.load(open(path))
config['tracks'] = [t for t in config['tracks'] if f'_{LOCUS}_' not in t['trackId']] + tracks
json.dump(config, open(path, 'w'), indent=2)
with open(f'{HERE}/../src/pangenome/pangenome{L["rows_name"]}Rows.ts', 'w') as f:
    f.write(f"// Generated by pangenome-config/buildPresenceLanes.py. Do not edit; rerun it.\n\nimport type {{ LocusRow }} from './pangenomeLocusLanes.ts'\n\nexport const {LOCUS.upper()}_ROWS: LocusRow[] = ")
    json.dump([dict(order=i, name=r.haplotype, label=label(r), contig=r.seq, start=r.start, end=r.start + len(r.bases), direction='+', genes=' '.join(named(g) for g in sorted(r.genes, key=lambda m: m['exons']))) for i, r in enumerate(rows)], f, indent=2)
    f.write('\n')
for r in rows: print(r.assembly, r.state, len(r.bases), [(named(g), g['strand'], len(g['exons'])) for g in r.genes], r.stretch and (r.stretch, r.stretch[1] - r.stretch[0]))
