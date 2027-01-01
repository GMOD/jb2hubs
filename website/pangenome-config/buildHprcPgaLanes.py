#!/usr/bin/env python3
"""The lanes the human page opens at PGA: one chromosome of each of five genomes, each row joined to the row above.

usage: buildHprcPgaLanes.py <windows dir>      needs minimap2 and miniprot; downloads what <windows dir> lacks

Writes hprc-grch38/pga-NA19043.paf, a gene and a repeat BED for each assembly, the tracks that read them in hprc-grch38.json, and
the page's rows, ../src/pangenome/pangenomePgaRows.ts. Run oxfmt on the rows after it.

PGA sits in a repeat of 18.8 kb. The repeat stops 2.2 kb past the last gene, so every row's last copy is 14 kb: the
whole gene, without the 5 kb that lead to a next copy. A copy starts 1.7 kb before its gene, where GRCh38's repeat does.
The genes are read from each assembly's own sequence by the protein of PGA5.
The PAF joins each row to the next: flank to flank, copy i to copy i, and the upper row's last copy also to every
further copy of the lower row. That last rule is a way to draw it, not a finding.

Counted so, the 462 haplotypes of the graph have 1 to 7 copies, 9, 111, 119, 172, 33, 16 and 2 of them, every copy a
whole gene (2026-12-23). The members of each of the walks' rows all have the number their row's changes add up to.

HG02602#1 stood for six copies until 2026-12-25. Its HiFi reads thin from 25 deep to 2 over them and NucFlag calls an error
there; NA19043#2's place uniquely over every base of its six.

It stops on a gene that is not whole, copies that are not side by side, or a gap in the sequence, since each would draw
what the assembly does not have.
"""
import json, os, sys
from copyLanes import gene_line, genbank_length, models, paf_line, protein, ribbons, window

WINDOWS = sys.argv[1]
HERE = os.path.dirname(os.path.abspath(__file__)); OUT = f'{HERE}/hprc-grch38'
HG38_CHR11_BP, UNIT_BP = 135086622, 18830
BEFORE, AFTER = 1712, 2201                           # bp of the repeat before a gene's start codon and after the last one's stop
LEFT, RIGHT = 23000, 14000                           # bp drawn either side: the left has room for a row's label
BAR_GAP = 200                                        # bp off the end of a copy's bar, so that neighbours do not touch
PROTEIN = 'NP_055039.1'                              # pepsin A-5
ROWS = [  # assembly, haplotype, sequence, the stretch read (0-based), copies; the reference first, then by number of copies
    ('hg38', 'GRCh38', 'chr11', 61175000, 61275000, 3),
    ('NA20799.1', 'NA20799#1', 'CM098692.1', 61635000, 61700000, 1),
    ('HG00128.1', 'HG00128#1', 'CM090085.1', 60448000, 60533000, 2),
    ('HG00097.1', 'HG00097#1', 'CM094067.1', 60005000, 60126000, 4),
    ('NA19043.2', 'NA19043#2', 'CM087076.1', 60035000, 60200000, 6),
]
# The page before this one reads these, with pga.paf and pga-loop.svg, from the config both share: drop them all once
# the page with NA19043 has been live for a deploy
OLD = {'HG02602.1_pga_genes', 'HG02602.1_pga_units', 'hprc_pga_copies'}
who = lambda r: 'Reference genome' if r.assembly == 'hg38' else r.haplotype.split('#')[0]

class Row:
    reversed = False
    def __init__(self, assembly, haplotype, seq, start, end, copies):
        self.assembly, self.haplotype, self.seq, self.start = assembly, haplotype, seq, start
        self.size = HG38_CHR11_BP if assembly == 'hg38' else genbank_length(WINDOWS, seq, f'{OUT}/{assembly}.chrom.sizes', seq)
        self.pansn = 'GRCh38#0' if assembly == 'hg38' else haplotype
        self.bases = window(WINDOWS, 'hg38', seq, start, end)
        self.models = sorted(models(self.bases, {'PGA': protein(WINDOWS, PROTEIN)}), key=lambda m: m['exons'][0])
        assert len(self.models) == copies, f'{assembly}: {len(self.models)} genes, not {copies}'
        assert all(m['strand'] == '+' and not m['broken'] and len(m['exons']) == 9 for m in self.models), f'{assembly}: a gene is not whole'
        starts = [m['exons'][0][0] - BEFORE for m in self.models]
        for a, b in zip(starts, starts[1:]): assert abs(b - a - UNIT_BP) < 250, f'{assembly}: copies {b - a} bp apart'
        self.copies = list(zip(starts, starts[1:] + [self.models[-1]['exons'][-1][1] + AFTER]))
        self.span = (starts[0] - LEFT, self.copies[-1][1] + RIGHT)
        assert self.span[0] >= 0 and self.span[1] <= len(self.bases), f'{assembly}: its flank runs out of the stretch read'
        assert 'N' * 10 not in self.bases[slice(*self.span)], f'{assembly}: a gap here can hide copies'
    def place(self, a, b):
        return self.start + a, self.start + b
    def genes(self):
        # GRCh38's are named by RefSeq; another genome's copies are not told apart
        for i, m in enumerate(self.models): yield f'PGA{i + 3}' if self.assembly == 'hg38' else 'PGA', [self.place(*e) for e in m['exons']]

def joined(u, l, i, k):
    """Copy i of the upper row and copy k of the lower, as far as both run"""
    (a, b), (c, d) = u.copies[i], l.copies[k]; last = min(b - a, d - c) if (b - a < 16000) != (d - c < 16000) else None
    return ((a, a + last), (c, c + last)) if last else ((a, b), (c, d))

rows = [Row(*r) for r in ROWS]; out = lambda n: open(f'{OUT}/{n}', 'w')
with out('pga-NA19043.paf') as f:
    for u, l in zip(rows, rows[1:]):
        shared = min(len(u.copies), len(l.copies))
        # a further copy comes first, so that it draws under the bands of the copies side by side
        pairs = [(*joined(u, l, -1, k), 'repeat') for k in range(shared, len(l.copies))]
        pairs += [((u.span[0], u.copies[0][0]), (l.span[0], l.copies[0][0]), 'flank'), ((u.copies[-1][1], u.span[1]), (l.copies[-1][1], l.span[1]), 'flank')]
        pairs += [(*joined(u, l, i, i), 'repeat') for i in range(shared)]
        for a, b, what in pairs:
            bands = list(ribbons(u, l, a, b)); assert sum(q[1] - q[0] for q, *_ in bands) > 0.9 * (a[1] - a[0]), f'{u.assembly} to {l.assembly}: {a} aligns in part'
            # a copy is one band: cut, it shows the 0.9 kb the last copy's gene has more of in an intron as a white sliver
            if what == 'repeat': bands = [(a, b, sum(x[2] for x in bands), sum(x[3] for x in bands))]
            for q, t, m, n in bands: f.write(paf_line(u, l, q, t, m, n, what))
for r in rows:
    with out(f'{r.assembly}.pga-genes.bed') as g, out(f'{r.assembly}.pga-units.bed') as w:
        for name, e in r.genes(): g.write(gene_line(r.seq, e, name, '.'))  # with no strand the name prints against its gene
        for i, (a, b) in enumerate(r.copies): w.write('\t'.join(map(str, [r.seq, *r.place(a, b - BAR_GAP), f'copy {i + 1}'])) + '\n')

names = [r.assembly for r in rows]
label = lambda r: f"{who(r)}: {len(r.copies)} cop{'y' if len(r.copies) == 1 else 'ies'}"
bed = lambda kind, what, r: dict(type='FeatureTrack', trackId=f'{r.assembly}_pga_{kind}', name=f'{what} ({r.haplotype})', assemblyNames=[r.assembly], adapter=dict(type='BedAdapter', uri=f'{r.assembly}.pga-{kind}.bed'))
tracks = [bed(k, w, r) for r in rows for k, w in (('genes', "PGA, from its protein aligned to this genome's own sequence"), ('units', 'Copies of the repeat that holds PGA'))]
tracks.append(dict(type='SyntenyTrack', trackId='hprc_pga_copies_NA19043', name='PGA copies on one chromosome of each of five genomes', assemblyNames=names,
    adapter=dict(type='PAFAdapter', uri='pga-NA19043.paf', assemblyNames=names, assemblyNameToPanSN={r.assembly: r.pansn for r in rows}, attributeColumns=['rp']),
    displays=[dict(type='MultiWaySyntenyDisplay', displayId='hprc_pga_copies_NA19043-MultiWaySyntenyDisplay',
        rows=dict(labels={rows[0].assembly: label(rows[0])},
            # a row is aligned to the row above alone, so the display cannot place those under the second by itself
            spans={r.assembly: f"{r.seq}:{r.place(*r.span)[0] + 1}-{r.place(*r.span)[1]}" for r in rows}),
        laneGeneTracks=['{assembly}_pga_genes'], laneTracks=[dict(name='', tracks=['{assembly}_pga_units'], height=8, marks=[dict(mark='rect', encoding=dict(color=dict(value='#e08a1e')))])],
        encoding=dict(color=dict(value='#1f5fa8')), axis=dict(show=False), labels=dict(lanes=dict(placement='overlay')),
        ribbons=dict(encoding=dict(opacity=1, color=dict(field='rp', scale=dict(type='ordinal', domain=['repeat', 'flank'], range=['#fbdfb4', '#ebebeb'], names=['Matches the row above: the PGA repeat', 'Matches the row above: either side of it']))), mark=dict(interpolate='linear')))]))
config = json.load(open(f'{HERE}/hprc-grch38.json'))
config['tracks'] = [t for t in config['tracks'] if '_pga_' not in t['trackId'] or t['trackId'] in OLD] + tracks
json.dump(config, open(f'{HERE}/hprc-grch38.json', 'w'), indent=2)
with open(f'{HERE}/../src/pangenome/pangenomePgaRows.ts', 'w') as f:
    f.write("// Generated by pangenome-config/buildHprcPgaLanes.py. Do not edit; rerun it.\n\nimport type { LocusRow } from './pangenomeLocusLanes.ts'\n\nexport const PGA_ROWS: LocusRow[] = ")
    json.dump([dict(order=i, name=r.haplotype, label=label(r), contig=r.seq, start=r.place(*r.span)[0], end=r.place(*r.span)[1], direction='+', genes=' '.join(n for n, _ in r.genes())) for i, r in enumerate(rows)], f, indent=2)
    f.write('\n')
for r in rows: print(r.assembly, len(r.copies), 'copies', [r.place(*c) for c in r.copies], r.span)
