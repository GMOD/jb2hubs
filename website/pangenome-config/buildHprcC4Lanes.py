#!/usr/bin/env python3
"""The lanes the human page opens at C4: one chromosome of each of five genomes, each row joined to the row above.

usage: buildHprcC4Lanes.py <windows dir>      needs minimap2; downloads what <windows dir> lacks

Writes hprc-grch38/c4.paf, a gene and a repeat BED for each assembly, the tracks that read them in hprc-grch38.json, and
the page's rows, ../src/pangenome/pangenomeC4Rows.ts. Run oxfmt on the rows after it.

C4 sits in a repeat of 32.7 kb, or 26.4 kb where its copy lacks a 6.4 kb viral insertion (HERV-K) in an intron. Each row
is one assembly over its copies, with 19 kb either side, which leaves a row's label clear of its first gene.
A copy is C4A or C4B by the six amino acids of exon 26 that tell them apart, PCPVLD or LSPVIH. NA18879#1, whose one copy
is C4A there and reads as every C4B here does near residue 1207, is left out.
The PAF joins each row to the next: flank to flank, copy i to copy i, and the upper row's last copy also to every
further copy of the lower row. That last rule is a way to draw it, not a finding.

It stops on a copy that is neither length, copies that are not side by side, a gap in the sequence, a missing exon, or a
copy that is not exactly one of C4A and C4B, since each would draw what the assembly does not have.
"""
import json, os, re, sys, urllib.request
from copyLanes import align, exons_at, gene_line, genbank_length, paf_line, ribbons, window

WINDOWS = sys.argv[1]
HERE = os.path.dirname(os.path.abspath(__file__)); OUT = f'{HERE}/hprc-grch38'
UNIT_START, UNIT_BP, FLANK = 31980531, 32738, 19000  # GRCh38 chr6, 0-based: C4A's copy of the repeat
HERV = (4152, 4152 + 6367)                           # the insertion within it; a short copy lacks exactly this
BAR_GAP = 200                                        # bp off each end of a copy's bar, so that neighbours do not touch
GENE = 'NM_007293.3'                                 # C4A, 41 exons
CODON = {a + b + c: 'FFLLSSSSYY**CC*WLLLLPPPPHHQQRRRRIIIMTTTTNNKKSSRRVVVVAAAADDEEGGGG'['TCAG'.index(a) * 16 + 'TCAG'.index(b) * 4 + 'TCAG'.index(c)]
         for a in 'TCAG' for b in 'TCAG' for c in 'TCAG'}
KINDS = {'PCPVLD': 'C4A', 'LSPVIH': 'C4B'}
ROWS = [  # assembly, haplotype, sequence, the stretch read (0-based); the reference first, then by number of copies
    ('hg38', 'GRCh38', 'chr6', 31961035, 32067074),
    ('HG00438.2', 'HG00438#2', 'CM089191.1', 31889585, 31962884),
    ('HG01258.1', 'HG01258#1', 'CM088113.1', 31982653, 32082324),
    ('HG04157.1', 'HG04157#1', 'CM088414.1', 32003639, 32129679),
    ('HG02027.1', 'HG02027#1', 'JBHDTX010000002.1', 5170984, 5303391),
]
HG38_CHR6_BP = 170805979

class Row:
    reversed = False
    def __init__(self, assembly, haplotype, seq, start, end):
        self.assembly, self.haplotype, self.seq, self.start = assembly, haplotype, seq, start
        self.size = HG38_CHR6_BP if assembly == 'hg38' else genbank_length(WINDOWS, seq, f'{OUT}/{assembly}.chrom.sizes', seq)
        self.pansn = 'GRCh38#0' if assembly == 'hg38' else haplotype
        self.bases = window(WINDOWS, 'hg38', seq, start, end)
        many = ('-N', '60', '-p', '0.02', '--mask-level', '0.9'); left = unit[:HERV[0]]; tail = unit[-2500:]
        whole = lambda piece: sorted(h['t'] for h in align(piece, self.bases, *many) if h['bp'] >= 0.97 * len(piece) and h['match'] >= 0.93 * h['bp'] and h['strand'] == '+')
        starts, ends = whole(left), whole(tail)          # the last copy's end has 120 bp more than the others'
        assert len(starts) == len(ends) > 0, f'{assembly}: {len(starts)} copies start and {len(ends)} end'
        self.copies = [(s[0], e[1]) for s, e in zip(starts, ends)]
        for (_, a), (b, _) in zip(self.copies, self.copies[1:]): assert abs(b - a) < 20, f'{assembly}: copies apart by {b - a}'
        self.copies = [(a, self.copies[i + 1][0] if i + 1 < len(self.copies) else b) for i, (a, b) in enumerate(self.copies)]
        self.herv = [self.insertion(a, b) for a, b in self.copies]
        self.span = (self.copies[0][0] - FLANK, self.copies[-1][1] + FLANK)
        assert self.span[0] >= 0 and self.span[1] <= len(self.bases), f'{assembly}: its flank runs out of the stretch read'
        assert 'N' * 10 not in self.bases[slice(*self.span)], f'{assembly}: a gap here can hide copies'
    def insertion(self, a, b):
        """Where the copy at a-b holds the insertion, or None, which its length has to agree with"""
        found = [h['t'] for h in align(unit[slice(*HERV)], self.bases[a:b]) if h['bp'] > 0.95 * (HERV[1] - HERV[0])]
        want = UNIT_BP if found else UNIT_BP - (HERV[1] - HERV[0])
        assert len(found) < 2 and abs(b - a - want) < 250, f'{self.assembly}: a copy of {b - a} bp with {len(found)} insertions'
        return (a + found[0][0], a + found[0][1]) if found else None
    def place(self, a, b):
        return self.start + a, self.start + b
    def genes(self):
        """Each copy's exons and which gene it is"""
        gene = ref[EXONS[0][0] - ROWS[0][3]:EXONS[-1][1] - ROWS[0][3]]
        for (a, b), herv in zip(self.copies, self.herv):
            cut = (EXONS[0][0], EXONS[-1][1])
            # a short copy is aligned by the gene without the insertion, which no exon is in
            if herv is None:
                x, y = (UNIT_START + h for h in HERV); assert not any(s < y and x < e for s, e in EXONS)
                known = [(s, e) if e <= x else (s - (y - x), e - (y - x)) for s, e in EXONS]; dna = gene[:x - cut[0]] + gene[y - cut[0]:]
            else: known, dna = EXONS, gene
            exons = exons_at(cut[0], known, dna, self.bases[a:b])
            assert None not in exons, f'{self.assembly}: an exon is missing'
            s, e = exons[25]; frames = [''.join(CODON[self.bases[a + i:a + i + 3]] for i in range(s + f, e - 2, 3)) for f in range(3)]
            kinds = [k for p in frames for six, k in KINDS.items() for _ in re.findall(six, p)]
            assert len(kinds) == 1, f'{self.assembly}: exon 26 reads {frames}, not one of C4A and C4B'
            yield [self.place(a + x, a + y) for x, y in exons], kinds[0]

def exon_table():
    path = f'{WINDOWS}/c4-genes.json'
    if not os.path.exists(path):
        open(path, 'wb').write(urllib.request.urlopen('https://api.genome.ucsc.edu/getData/track?genome=hg38;track=ncbiRefSeqCurated;chrom=chr6;start=31961035;end=32067074', timeout=60).read())
    g = [x for x in json.load(open(path))['ncbiRefSeqCurated'] if x['name'] == GENE]; assert len(g) == 1 and g[0]['exonCount'] == 41
    return list(zip(*([int(n) for n in g[0][k].strip(',').split(',')] for k in ('exonStarts', 'exonEnds'))))

def parts(row, i):
    """A copy as the stretches either side of the insertion and the insertion, a short copy's insertion as None"""
    a, b = row.copies[i]; h = row.herv[i] or (a + HERV[0], a + HERV[0])
    return (a, h[0]), row.herv[i], (h[1], b)

EXONS = exon_table()
ref = window(WINDOWS, 'hg38', 'chr6', *ROWS[0][3:5]); unit = ref[UNIT_START - ROWS[0][3]:UNIT_START - ROWS[0][3] + UNIT_BP]
rows = [Row(*r) for r in ROWS]; out = lambda n: open(f'{OUT}/{n}', 'w')
with out('c4.paf') as f:
    for u, l in zip(rows, rows[1:]):
        def drawn(a, b):
            bands = list(ribbons(u, l, a, b)); assert sum(q[1] - q[0] for q, *_ in bands) > 0.95 * (a[1] - a[0]), f'{u.assembly} to {l.assembly}: {a} aligns in part'
            return bands
        copy = lambda i, k: [(a, b, w) for a, b, w in zip(parts(u, i), parts(l, k), ('repeat', 'insertion', 'repeat')) if a and b]
        shared = min(len(u.copies), len(l.copies))
        # a further copy comes first, so that it draws under the bands of the copies side by side, and is one band but where
        # one row alone has the insertion, which is left white
        for k in range(shared, len(l.copies)):
            whole = [(u.copies[-1], l.copies[k], copy(-1, k))]
            if bool(u.herv[-1]) != bool(l.herv[k]): whole = [(a, b, [(a, b, w)]) for a, b, w in copy(-1, k)]
            for q, t, pieces in whole:
                bands = [x for a, b, _ in pieces for x in drawn(a, b)]
                f.write(paf_line(u, l, q, t, sum(x[2] for x in bands), sum(x[3] for x in bands), 'repeat'))
        pairs = [((u.span[0], u.copies[0][0]), (l.span[0], l.copies[0][0]), 'flank'), ((u.copies[-1][1], u.span[1]), (l.copies[-1][1], l.span[1]), 'flank')]
        for a, b, what in pairs + [x for i in range(shared) for x in copy(i, i)]:
            for q, t, m, n in drawn(a, b): f.write(paf_line(u, l, q, t, m, n, what))
genes = {r.assembly: list(r.genes()) for r in rows}
for r in rows:
    with out(f'{r.assembly}.c4-genes.bed') as g, out(f'{r.assembly}.c4-units.bed') as w:
        for e, kind in genes[r.assembly]: g.write(gene_line(r.seq, e, kind, '.'))  # with no strand the name prints against its gene
        for (a, b), h in zip(r.copies, r.herv):
            bars = [(a + BAR_GAP, h[0], 'copy'), (*h, 'insertion'), (h[1], b - BAR_GAP, 'copy')] if h else [(a + BAR_GAP, b - BAR_GAP, 'copy')]
            for x, y, what in bars: w.write('\t'.join(map(str, [r.seq, *r.place(x, y), what])) + '\n')

names = [r.assembly for r in rows]
who = lambda r: 'Reference genome' if r.assembly == 'hg38' else r.haplotype.split('#')[0]
label = lambda r: f"{who(r)}: {len(r.copies)} cop{'y' if len(r.copies) == 1 else 'ies'}"
bed = lambda kind, what, r: dict(type='FeatureTrack', trackId=f'{r.assembly}_c4_{kind}', name=f'{what} ({r.haplotype})', assemblyNames=[r.assembly], adapter=dict(type='BedAdapter', uri=f'{r.assembly}.c4-{kind}.bed'))
tracks = [bed(k, w, r) for r in rows for k, w in (('genes', 'C4A and C4B, placed by aligning exons and named by exon 26'), ('units', 'Copies of the repeat that holds C4, and the insertion some have'))]
tracks.append(dict(type='SyntenyTrack', trackId='hprc_c4_copies', name='C4 copies on one chromosome of each of five genomes', assemblyNames=names,
    adapter=dict(type='PAFAdapter', uri='c4.paf', assemblyNames=names, assemblyNameToPanSN={r.assembly: r.pansn for r in rows}, attributeColumns=['rp']),
    displays=[dict(type='MultiWaySyntenyDisplay', displayId='hprc_c4_copies-MultiWaySyntenyDisplay',
        rows=dict(labels={rows[0].assembly: label(rows[0])},
            # a row is aligned to the row above alone, so the display cannot place those under the second by itself
            spans={r.assembly: f"{r.seq}:{r.place(*r.span)[0] + 1}-{r.place(*r.span)[1]}" for r in rows}),
        laneGeneTracks=['{assembly}_c4_genes'],
        laneTracks=[dict(name='', tracks=['{assembly}_c4_units'], height=8, marks=[dict(mark='rect', encoding=dict(color=dict(field='name', scale=dict(type='ordinal', domain=['copy', 'insertion'], range=['#e08a1e', '#7a3e06']))))])],
        encoding=dict(color=dict(field='name', scale=dict(type='ordinal', domain=['C4A', 'C4B'], range=['#1f5fa8', '#c0143c']))), axis=dict(show=False), labels=dict(lanes=dict(placement='overlay')),
        ribbons=dict(encoding=dict(opacity=1, color=dict(field='rp', scale=dict(type='ordinal', domain=['repeat', 'insertion', 'flank'], range=['#fbdfb4', '#d9b48c', '#ebebeb'], names=['Matches the row above: the C4 repeat', 'Matches the row above: the insertion', 'Matches the row above: either side of the copies']))), mark=dict(interpolate='linear')))]))
config = json.load(open(f'{HERE}/hprc-grch38.json'))
config['tracks'] = [t for t in config['tracks'] if '_c4_' not in t['trackId']] + tracks
json.dump(config, open(f'{HERE}/hprc-grch38.json', 'w'), indent=2)
with open(f'{HERE}/../src/pangenome/pangenomeC4Rows.ts', 'w') as f:
    f.write("// Generated by pangenome-config/buildHprcC4Lanes.py. Do not edit; rerun it.\n\nimport type { LocusRow } from './pangenomeLocusLanes.ts'\n\nexport const C4_ROWS: LocusRow[] = ")
    json.dump([dict(order=i, name=r.haplotype, label=label(r), contig=r.seq, start=r.place(*r.span)[0], end=r.place(*r.span)[1], direction='+', genes=' '.join(k for _, k in genes[r.assembly])) for i, r in enumerate(rows)], f, indent=2)
    f.write('\n')
for r in rows: print(r.assembly, r.seq, [(k, 'long' if h else 'short', b - a) for (_, k), h, (a, b) in zip(genes[r.assembly], r.herv, r.copies)])
