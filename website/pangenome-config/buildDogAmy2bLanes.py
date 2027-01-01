#!/usr/bin/env python3
"""The lanes the dog page opens at AMY2B: one chromosome of six animals, each row joined to the row above.

usage: buildDogAmy2bLanes.py <windows dir>      needs minimap2 and miniprot; downloads what <windows dir> lacks

Writes dog-canfam4/amy2b.paf, a gene and a repeat BED for each assembly, which name their sequences alike, the tracks that read them in dog-canfam4.json, and
the page's rows, ../src/pangenome/pangenomeAmy2bRows.ts. Run oxfmt on the last two after it.

Each row is one assembly over the 14.85 kb repeat that holds AMY2B, with 20 kb either side, which leaves
a row's label clear of its first gene. The PAF joins each row to
the next: flank to flank, copy i to copy i, and the upper row's last copy also to every further copy of the lower row.
That last rule is a way to draw it, not a finding: the copies match each other about equally.

It stops on a copy that is not whole, copies that are not side by side, a gap in the sequence, or a copy without the gene's ten
coding exons, since each would draw a copy number the assembly does not have. A copy whose reading frame breaks is drawn as broken.
"""
import json, os, sys
from copyLanes import align, flip, gene_line, genbank_length, models, paf_line, protein, ribbons, window

WINDOWS = sys.argv[1]
HERE = os.path.dirname(os.path.abspath(__file__)); OUT = f'{HERE}/dog-canfam4'
UNIT_START, UNIT_BP, FLANK = 47375677, 14850, 20000  # canFam4 chr6, 0-based; from here every copy aligns whole
BAR_GAP = 120                                        # bp off each end of a copy's bar, so that neighbours do not touch
ROWS = [  # assembly, haplotype, sequence as the config names it, as its source does, the stretch read (0-based), label
    ('canFam4', 'canFam4', 'chr6', 'chr6', 47310000, 47462000, 'Reference dog'),
    ('MexicanWolf.1', 'MexicanWolf#1', 'chr8', 'CM106978.1', 30605600, 30739177, 'Mexican wolf'),
    ('Basenji_China.1', 'Basenji_China#1', 'chr6', 'CM023368.1', 46866014, 47015324, 'Basenji'),
    ('Beagle_D2023-6-2.1', 'Beagle_D2023-6-2#1', 'chr6', 'CM093805.1', 47803936, 47968104, 'Beagle'),
    ('Labrador_ROS1.1', 'Labrador_ROS1#1', 'chr6', 'CM025105.1', 47173731, 47353004, 'Labrador'),
    ('Alfie.1', 'Alfie#1', 'chr6', 'CM199626.1', 47720211, 47929006, 'Labrador named Alfie'),
]
CANFAM4_CHR6_BP = 78113029
class Row:
    def __init__(self, assembly, haplotype, seq, source, start, end, label):
        self.assembly, self.haplotype, self.seq, self.label, self.start = assembly, haplotype, seq, label, start
        self.size = CANFAM4_CHR6_BP if assembly == 'canFam4' else genbank_length(WINDOWS, source, f'{OUT}/{assembly}.chrom.sizes', seq)
        self.pansn = 'canFam4#0' if assembly == 'canFam4' else haplotype
        self.bases = window(WINDOWS, 'canFam4', source, start, end)
        many = ('-N', '60', '-p', '0.02', '--mask-level', '0.9')
        hits = [h for h in align(unit, self.bases, *many) if h['bp'] >= 0.9 * UNIT_BP]
        self.reversed = hits[0]['strand'] == '-'
        assert all((h['strand'] == '-') == self.reversed for h in hits), f'{assembly}: copies on both strands'
        if self.reversed:                                # work in canFam4's direction; `place` turns back
            self.bases = flip(self.bases); hits = [h for h in align(unit, self.bases, *many) if h['bp'] >= 0.9 * UNIT_BP]
        self.copies = sorted(h['t'] for h in hits)
        for h in hits: assert h['q'][1] - h['q'][0] >= 0.99 * UNIT_BP, f'{assembly}: a copy is not whole'
        for (_, a), (b, _) in zip(self.copies, self.copies[1:]): assert 0 <= b - a < 20, f'{assembly}: copies apart by {b - a}'
        self.span = (self.copies[0][0] - FLANK, self.copies[-1][1] + FLANK)
        assert 'N' * 10 not in self.bases[slice(*self.span)], f'{assembly}: a gap here can hide copies'
    def place(self, a, b):
        return (self.start + len(self.bases) - b, self.start + len(self.bases) - a) if self.reversed else (self.start + a, self.start + b)
    def genes(self):
        found = list(models(self.bases, {'AMY2B': protein(WINDOWS, 'XP_038397108.1')}))
        for a, b in self.copies:
            here = [m for m in found if m['exons'][0][0] >= a and m['exons'][-1][1] <= b]
            assert len(here) == 1 and len(here[0]['exons']) == 10, f"{self.assembly}: {len(here)} genes in a copy, exons {[len(m['exons']) for m in here]}"
            yield sorted(self.place(*e) for e in here[0]['exons']), here[0]['broken']

ref = window(WINDOWS, 'canFam4', 'chr6', *ROWS[0][4:6]); unit = ref[UNIT_START - ROWS[0][4]:UNIT_START - ROWS[0][4] + UNIT_BP]
rows = [Row(*r) for r in ROWS]; out = lambda n: open(f'{OUT}/{n}', 'w')
with out('amy2b.paf') as f:
    for u, l in zip(rows, rows[1:]):
        last = len(u.copies) - 1
        pairs = [((u.span[0], u.copies[0][0]), (l.span[0], l.copies[0][0]), 'flank'), ((u.copies[-1][1], u.span[1]), (l.copies[-1][1], l.span[1]), 'flank')]
        pairs += [(u.copies[min(i, last)], c, 'repeat') for i, c in enumerate(l.copies)]
        for a, b, what in pairs:
            for q, t, m, n in ribbons(u, l, a, b):
                f.write(paf_line(u, l, q, t, m, n, what))
genes = {r.assembly: list(r.genes()) for r in rows}
for r in rows:
    with out(f'{r.assembly}.amy2b-genes.bed') as g, out(f'{r.assembly}.amy2b-units.bed') as w:
        for e, broken in genes[r.assembly]: g.write(gene_line(r.seq, e, 'AMY2B (broken)' if broken else 'AMY2B', '-+'[r.reversed]))
        for i, (a, b) in enumerate(r.copies): w.write('\t'.join(map(str, [r.seq, *r.place(a + BAR_GAP, b - BAR_GAP), f'copy {i + 1}'])) + '\n')

names = [r.assembly for r in rows]
label = lambda r: f"{r.label}: {len(r.copies)} cop{'y' if len(r.copies) == 1 else 'ies'}"
bed = lambda kind, what, r: dict(type='FeatureTrack', trackId=f'{r.assembly}_amy2b_{kind}', name=f'{what} ({r.haplotype})', assemblyNames=[r.assembly], adapter=dict(type='BedAdapter', uri=f'{r.assembly}.amy2b-{kind}.bed'))
tracks = [bed(k, w, r) for r in rows for k, w in (('genes', "AMY2B, from its protein aligned to this genome's own sequence"), ('units', 'Copies of the repeat that holds AMY2B'))]
tracks.append(dict(type='SyntenyTrack', trackId='dog_amy2b_copies', name='AMY2B copies on one chromosome of each animal', assemblyNames=names,
    adapter=dict(type='PAFAdapter', uri='amy2b.paf', assemblyNames=names, assemblyNameToPanSN={r.assembly: r.pansn for r in rows}, attributeColumns=['rp']),
    displays=[dict(type='MultiWaySyntenyDisplay', displayId='dog_amy2b_copies-MultiWaySyntenyDisplay',
        rows=dict(labels={rows[0].assembly: label(rows[0])},
            # a row is aligned to the row above alone, so the display cannot place those under the second by itself
            spans={r.assembly: f"{r.seq}:{r.place(*r.span)[0] + 1}-{r.place(*r.span)[1]}{'[rev]' if r.reversed else ''}" for r in rows}),
        laneGeneTracks=['{assembly}_amy2b_genes'], laneTracks=[dict(name='', tracks=['{assembly}_amy2b_units'], height=8, marks=[dict(mark='rect', encoding=dict(color=dict(value='#e08a1e')))])],
        encoding=dict(color=dict(field='name', scale=dict(type='ordinal', domain=['AMY2B', 'AMY2B (broken)'], range=['#222222', '#c0143c']))), axis=dict(show=False), labels=dict(lanes=dict(placement='overlay')),
        ribbons=dict(encoding=dict(opacity=1, color=dict(field='rp', scale=dict(type='ordinal', domain=['repeat', 'flank'], range=['#fbdfb4', '#ebebeb'], names=['Matches the row above: the AMY2B repeat', 'Matches the row above: either side of it']))), mark=dict(interpolate='linear')))]))
config = json.load(open(f'{HERE}/dog-canfam4.json'))
config['tracks'] = [t for t in config['tracks'] if 'amy2b' not in t['trackId']] + tracks
json.dump(config, open(f'{HERE}/dog-canfam4.json', 'w'), indent=2)
with open(f'{HERE}/../src/pangenome/pangenomeAmy2bRows.ts', 'w') as f:
    f.write("// Generated by pangenome-config/buildDogAmy2bLanes.py. Do not edit; rerun it.\n\nimport type { LocusRow } from './pangenomeLocusLanes.ts'\n\nexport const AMY2B_ROWS: LocusRow[] = ")
    json.dump([dict(order=i, name=r.haplotype, label=label(r), contig=r.seq, start=r.place(*r.span)[0], end=r.place(*r.span)[1], direction='+-'[r.reversed], genes=' '.join('AMY2B (broken)' if b else 'AMY2B' for _, b in genes[r.assembly])) for i, r in enumerate(rows)], f, indent=2)
    f.write('\n')
for r in rows: print(r.assembly, r.seq, 'reversed' if r.reversed else 'forward', len(r.copies), 'copies', [r.place(*c) for c in r.copies])
