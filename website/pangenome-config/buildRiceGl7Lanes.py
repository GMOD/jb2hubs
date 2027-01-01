#!/usr/bin/env python3
"""The lanes the rice page opens at GL7: chromosome 7 of four varieties, each row joined to the row above.

usage: buildRiceGl7Lanes.py <windows dir>      needs minimap2; downloads what <windows dir> lacks

Writes rice-agis1/gl7.paf, a gene and a repeat BED for each assembly, the tracks that read them in rice-agis1.json, and
the page's rows, ../src/pangenome/pangenomeGl7Rows.ts. Run oxfmt on the rows after it.

GL7 sits in a repeat of 17.2 kb that starts at the last base of its stop codon, so every copy has the whole coding
sequence and only the leftmost has GL7's own 3' end. The genes drawn are the coding exons.
The PAF joins each row to the next: flank to flank, copy i to copy i, and the upper row's last copy also to every
further copy of the lower row. That last rule is a way to draw it, not a finding: a variety's copies are the same.

It stops on a copy that is not whole, copies that are not side by side, a gap in the sequence, or a copy whose coding
sequence is not one open frame as long as the reference's, since each would draw what the assembly does not have.
"""
import json, os, sys
from copyLanes import align, exons_at, flip, gene_line, genbank_length, paf_line, ribbons, window

WINDOWS = sys.argv[1]
HERE = os.path.dirname(os.path.abspath(__file__)); OUT = f'{HERE}/rice-agis1'
REFERENCE, REF_CHR7_BP = 'GCF_034140825.1', 29936421
UNIT_START, UNIT_BP = 24889305, 17225                # AGIS-1.0 chr7, 0-based: its one copy of the repeat
LEFT, RIGHT = 19000, 12000                           # bp drawn either side: room for a row's label, and as far as AGIS-1.0 and FNA align
BAR_GAP = 240                                        # bp off the end of a copy's bar, so that neighbours do not touch; the gene starts the copy
# XM_015791791.3's coding exons, the stop codon first: the gene is on the minus strand
EXONS = [(24889307, 24890083), (24890668, 24890786), (24890886, 24892566), (24892698, 24892766), (24893815, 24893996)]
ROWS = [  # assembly, haplotype, sequence as GenBank names it, the stretch read (0-based), label
    (REFERENCE, 'Nipponbare', 'chr7', 24868000, 24928000, 'Reference genome'),
    ('FNA.1', 'FNA#1', 'CM135776.1', 26160000, 26237000, 'FNA'),
    ('SL177.1', 'SL177#1', 'CM124684.1', 24903000, 24997000, 'SL177'),
    ('SL039.1', 'SL039#1', 'CM124696.1', 24703000, 24814000, 'SL039'),
]
CODON = {a + b + c: 'FFLLSSSSYY**CC*WLLLLPPPPHHQQRRRRIIIMTTTTNNKKSSRRVVVVAAAADDEEGGGG'['TCAG'.index(a) * 16 + 'TCAG'.index(b) * 4 + 'TCAG'.index(c)]
         for a in 'TCAG' for b in 'TCAG' for c in 'TCAG'}

class Row:
    reversed = False
    def __init__(self, assembly, haplotype, source, start, end, label):
        self.assembly, self.haplotype, self.seq, self.label, self.start = assembly, haplotype, 'chr7', label, start
        self.size = REF_CHR7_BP if assembly == REFERENCE else genbank_length(WINDOWS, source, f'{OUT}/{assembly}.chrom.sizes', 'chr7')
        self.pansn = 'Nipponbare#1' if assembly == REFERENCE else haplotype
        self.bases = window(WINDOWS, REFERENCE, source, start, end)
        many = ('-N', '60', '-p', '0.02', '--mask-level', '0.9')
        whole = lambda piece: sorted(h['t'] for h in align(piece, self.bases, *many) if h['q'][1] - h['q'][0] >= 0.99 * len(piece) and h['match'] >= 0.93 * h['bp'] and h['strand'] == '+')
        starts, ends = whole(unit[:5000]), whole(unit[-3000:])
        assert len(starts) == len(ends) > 0, f'{assembly}: {len(starts)} copies start and {len(ends)} end'
        self.copies = [(s[0], e[1]) for s, e in zip(starts, ends)]
        for a, b in self.copies: assert abs(b - a - UNIT_BP) < 250, f'{assembly}: a copy of {b - a} bp'
        for (_, a), (b, _) in zip(self.copies, self.copies[1:]): assert abs(b - a) < 30, f'{assembly}: copies apart by {b - a}'
        self.copies = [(a, self.copies[i + 1][0] if i + 1 < len(self.copies) else b) for i, (a, b) in enumerate(self.copies)]
        self.span = (self.copies[0][0] - LEFT, self.copies[-1][1] + RIGHT)
        assert self.span[0] >= 0 and self.span[1] <= len(self.bases), f'{assembly}: its flank runs out of the stretch read'
        assert 'N' * 10 not in self.bases[slice(*self.span)], f'{assembly}: a gap here can hide copies'
    def place(self, a, b):
        return self.start + a, self.start + b
    def genes(self):
        g0 = EXONS[0][0]; gene = ref[g0 - ROWS[0][3]:EXONS[-1][1] - ROWS[0][3]]
        for a, b in self.copies:
            exons = exons_at(g0, EXONS, gene, self.bases[a:b])
            assert None not in exons, f'{self.assembly}: an exon is missing'
            assert protein(''.join(self.bases[a + x:a + y] for x, y in exons)), f'{self.assembly}: a copy does not read as GL7'
            yield [self.place(a + x, a + y) for x, y in exons]

def protein(plus):
    """The protein of coding bases given on the plus strand, or None unless it is one frame from M to a stop, 940 long as the reference's"""
    dna = flip(plus); p = ''.join(CODON[dna[i:i + 3]] for i in range(0, len(dna) - 2, 3))
    return p if len(dna) % 3 == 0 and len(p) == 941 and p[0] == 'M' and p.index('*') == 940 else None

ref = window(WINDOWS, REFERENCE, 'chr7', *ROWS[0][3:5]); unit = ref[UNIT_START - ROWS[0][3]:UNIT_START - ROWS[0][3] + UNIT_BP]
rows = [Row(*r) for r in ROWS]; out = lambda n: open(f'{OUT}/{n}', 'w')
with out('gl7.paf') as f:
    for u, l in zip(rows, rows[1:]):
        last = len(u.copies) - 1
        pairs = [((u.span[0], u.copies[0][0]), (l.span[0], l.copies[0][0]), 'flank'), ((u.copies[-1][1], u.span[1]), (l.copies[-1][1], l.span[1]), 'flank')]
        pairs += [(u.copies[min(i, last)], c, 'repeat') for i, c in enumerate(l.copies)]
        for a, b, what in pairs:
            bands = list(ribbons(u, l, a, b)); assert sum(q[1] - q[0] for q, *_ in bands) > 0.9 * (a[1] - a[0]), f'{u.assembly} to {l.assembly}: {a} aligns in part'
            for q, t, m, n in bands: f.write(paf_line(u, l, q, t, m, n, what))
genes = {r.assembly: list(r.genes()) for r in rows}
for r in rows:
    with out(f'{r.assembly}.gl7-genes.bed') as g, out(f'{r.assembly}.gl7-units.bed') as w:
        for e in genes[r.assembly]: g.write(gene_line(r.seq, e, 'GL7', '-'))
        for i, (a, b) in enumerate(r.copies): w.write('\t'.join(map(str, [r.seq, *r.place(a, b - BAR_GAP), f'copy {i + 1}'])) + '\n')

names = [r.assembly for r in rows]
label = lambda r: f"{r.label}: {len(r.copies)} cop{'y' if len(r.copies) == 1 else 'ies'}"
bed = lambda kind, what, r: dict(type='FeatureTrack', trackId=f'{r.assembly}_gl7_{kind}', name=f'{what} ({r.haplotype})', assemblyNames=[r.assembly], adapter=dict(type='BedAdapter', uri=f'{r.assembly}.gl7-{kind}.bed'))
tracks = [bed(k, w, r) for r in rows for k, w in (('genes', 'GL7, placed by aligning its coding exons'), ('units', 'Copies of the repeat that holds GL7'))]
tracks.append(dict(type='SyntenyTrack', trackId='rice_gl7_copies', name='GL7 copies in each of four rice genomes', assemblyNames=names,
    adapter=dict(type='PAFAdapter', uri='gl7.paf', assemblyNames=names, assemblyNameToPanSN={r.assembly: r.pansn for r in rows}, attributeColumns=['rp']),
    displays=[dict(type='MultiWaySyntenyDisplay', displayId='rice_gl7_copies-MultiWaySyntenyDisplay',
        rows=dict(labels={rows[0].assembly: label(rows[0])},
            # a row is aligned to the row above alone, so the display cannot place those under the second by itself
            spans={r.assembly: f"{r.seq}:{r.place(*r.span)[0] + 1}-{r.place(*r.span)[1]}" for r in rows}),
        laneGeneTracks=['{assembly}_gl7_genes'], laneTracks=[dict(name='', tracks=['{assembly}_gl7_units'], height=8, marks=[dict(mark='rect', encoding=dict(color=dict(value='#e08a1e')))])],
        encoding=dict(color=dict(value='#222')), axis=dict(show=False), labels=dict(lanes=dict(placement='overlay')),
        ribbons=dict(encoding=dict(opacity=1, color=dict(field='rp', scale=dict(type='ordinal', domain=['repeat', 'flank'], range=['#fbdfb4', '#ebebeb'], names=['Matches the row above: the GL7 repeat', 'Matches the row above: either side of it']))), mark=dict(interpolate='linear')))]))
config = json.load(open(f'{HERE}/rice-agis1.json'))
config['tracks'] = [t for t in config['tracks'] if '_gl7_' not in t['trackId']] + tracks
json.dump(config, open(f'{HERE}/rice-agis1.json', 'w'), indent=2)
with open(f'{HERE}/../src/pangenome/pangenomeGl7Rows.ts', 'w') as f:
    f.write("// Generated by pangenome-config/buildRiceGl7Lanes.py. Do not edit; rerun it.\n\nimport type { LocusRow } from './pangenomeLocusLanes.ts'\n\nexport const GL7_ROWS: LocusRow[] = ")
    json.dump([dict(order=i, name=r.haplotype, label=label(r), contig=r.seq, start=r.place(*r.span)[0], end=r.place(*r.span)[1], direction='+', genes=' '.join(['GL7'] * len(r.copies))) for i, r in enumerate(rows)], f, indent=2)
    f.write('\n')
for r in rows: print(r.assembly, len(r.copies), 'copies', [r.place(*c) for c in r.copies])
