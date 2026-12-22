#!/usr/bin/env python3
"""The lanes the dog page opens at AMY2B: one chromosome of six animals, each row joined to the row above.

usage: buildDogAmy2bLanes.py <windows dir>      needs minimap2; downloads what <windows dir> lacks

Writes dog-canfam4/amy2b.paf, a gene and a repeat BED for each assembly, which name their sequences alike, the tracks that read them in dog-canfam4.json, and
the page's rows, ../src/pangenome/pangenomeAmy2bRows.ts. Run oxfmt on the last two after it.

Each row is one assembly over the 14.85 kb repeat that holds AMY2B, with 20 kb either side, which leaves
a row's label clear of its first gene. The PAF joins each row to
the next: flank to flank, copy i to copy i, and the upper row's last copy also to every further copy of the lower row.
That last rule is a way to draw it, not a finding: the copies match each other about equally.

It stops on a copy that is not whole, copies that are not side by side, a gap in the sequence, or a missing exon, since
each would draw a copy number the assembly does not have.
"""
import json, os, re, subprocess, sys, tempfile, time, urllib.request
from itertools import groupby

WINDOWS = sys.argv[1]
HERE = os.path.dirname(os.path.abspath(__file__)); OUT = f'{HERE}/dog-canfam4'
UNIT_START, UNIT_BP, FLANK = 47375677, 14850, 20000  # canFam4 chr6, 0-based; from here every copy aligns whole
BAR_GAP = 120                                        # bp off each end of a copy's bar, so that neighbours do not touch
SPLIT_BP = 500                                       # an indel this long splits a ribbon; shorter ones are left in it
EXONS = list(zip([47381288,47382467,47382699,47384387,47384580,47385455,47385972,47386579,47387804,47388273],
                 [47381516,47382593,47382818,47384487,47384703,47385589,47386203,47386777,47387951,47388484]))  # XM_038541180.1
ROWS = [  # assembly, haplotype, sequence as the config names it, as its source does, the stretch read (0-based), label
    ('canFam4', 'canFam4', 'chr6', 'chr6', 47310000, 47462000, 'Reference dog'),
    ('MexicanWolf.1', 'MexicanWolf#1', 'chr8', 'CM106978.1', 30605600, 30739177, 'Mexican wolf'),
    ('Basenji_China.1', 'Basenji_China#1', 'chr6', 'CM023368.1', 46866014, 47015324, 'Basenji'),
    ('Beagle_D2023-6-2.1', 'Beagle_D2023-6-2#1', 'chr6', 'CM093805.1', 47803936, 47968104, 'Beagle'),
    ('Labrador_ROS1.1', 'Labrador_ROS1#1', 'chr6', 'CM025105.1', 47173731, 47353004, 'Labrador'),
    ('Alfie.1', 'Alfie#1', 'chr6', 'CM199626.1', 47720211, 47929006, 'Labrador named Alfie'),
]
CANFAM4_CHR6_BP = 78113029
flip = lambda s: s[::-1].translate(str.maketrans('ACGTN', 'TGCAN'))

def window(seq, start, end):
    """The stretch of `seq`, canFam4's from UCSC and the rest from GenBank, kept in <windows dir>"""
    path = f'{WINDOWS}/{seq}_{start}_{end}.txt'
    if not os.path.exists(path):
        url = (f'https://api.genome.ucsc.edu/getData/sequence?genome=canFam4;chrom={seq};start={start};end={end}' if seq.startswith('chr') else
               f'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=nuccore&id={seq}&seq_start={start + 1}&seq_stop={end}&rettype=fasta&retmode=text')
        body = urllib.request.urlopen(url, timeout=60).read().decode()
        dna = json.loads(body)['dna'] if seq.startswith('chr') else ''.join(body.split('\n')[1:])
        open(path, 'w').write(dna.upper())
    dna = open(path).read()
    assert len(dna) == end - start and not set(dna) - set('ACGTN'), f'{path}: not the {end - start} bases asked for'
    return dna

def align(query, target, *extra):
    with tempfile.TemporaryDirectory() as d:
        for n, s in (('q', query), ('t', target)):
            open(f'{d}/{n}.fa', 'w').write(f'>{n}\n{s}\n')
        run = subprocess.run(['minimap2', '-x', 'asm20', '-c', '--eqx', *extra, f'{d}/t.fa', f'{d}/q.fa'],
                             capture_output=True, text=True, check=True)
    for line in run.stdout.splitlines():
        c = line.split('\t')
        yield dict(q=(int(c[2]), int(c[3])), strand=c[4], t=(int(c[7]), int(c[8])), match=int(c[9]), bp=int(c[10]),
                   cigar=[(int(n), o) for n, o in re.findall(r'(\d+)([=XID])', re.search(r'cg:Z:(\S+)', line).group(1))])

class Row:
    def __init__(self, assembly, haplotype, seq, source, start, end, label):
        self.assembly, self.haplotype, self.seq, self.label, self.start = assembly, haplotype, seq, label, start
        self.size = CANFAM4_CHR6_BP if assembly == 'canFam4' else self.length(source)
        self.pansn = 'canFam4#0' if assembly == 'canFam4' else haplotype
        self.bases = window(source, start, end)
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
    def length(self, source):
        """The sequence's length in the config, held to GenBank's: the config's name for it is another"""
        path = f'{WINDOWS}/{source}.json'
        if not os.path.exists(path):
            url = f'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=nuccore&retmode=json&id={source}'
            open(path, 'wb').write(urllib.request.urlopen(url, timeout=60).read())
            time.sleep(0.5)                              # GenBank takes three requests a second
        result = json.load(open(path))['result']; genbank = result[result['uids'][0]]['slen']
        sizes = dict(l.split() for l in open(f'{OUT}/{self.assembly}.chrom.sizes'))
        assert int(sizes[self.seq]) == genbank, f'{self.assembly}: {self.seq} is {sizes[self.seq]} bp and {source} {genbank}'
        return genbank
    def place(self, a, b):
        return (self.start + len(self.bases) - b, self.start + len(self.bases) - a) if self.reversed else (self.start + a, self.start + b)
    def genes(self):
        g0 = EXONS[0][0]; gene = ref[g0 - ROWS[0][4]:EXONS[-1][1] - ROWS[0][4]]
        for a, b in self.copies:
            h = max(align(gene, self.bases[a:b]), key=lambda h: h['match']); assert h['strand'] == '+'
            at, q, t = {}, h['q'][0], a + h['t'][0]
            for n, o in h['cigar']:
                if o in '=X': at.update((q + i, t + i) for i in range(n))
                q += n * (o != 'D'); t += n * (o != 'I')
            exons = [(at.get(s - g0), at.get(e - 1 - g0)) for s, e in EXONS]
            assert all(x is not None and y is not None for x, y in exons), f'{self.assembly}: an exon is missing'
            yield sorted(self.place(x, y + 1) for x, y in exons)

def ribbons(upper, lower, a, b):
    """The colinear alignment of upper[a] to lower[b], cut where one side alone runs SPLIT_BP or more"""
    h = max(align(upper.bases[slice(*a)], lower.bases[slice(*b)]), key=lambda h: h['match']); assert h['strand'] == '+'
    q, t = a[0] + h['q'][0], b[0] + h['t'][0]
    for long, ops in groupby(h['cigar'], key=lambda x: x[1] in 'ID' and x[0] >= SPLIT_BP):
        ops = list(ops); dq = sum(n for n, o in ops if o != 'D'); dt = sum(n for n, o in ops if o != 'I')
        if not long: yield (q, q + dq), (t, t + dt), sum(n for n, o in ops if o == '='), sum(n for n, _ in ops)
        q += dq; t += dt

ref = window('chr6', *ROWS[0][4:6]); unit = ref[UNIT_START - ROWS[0][4]:UNIT_START - ROWS[0][4] + UNIT_BP]
rows = [Row(*r) for r in ROWS]; out = lambda n: open(f'{OUT}/{n}', 'w')
with out('amy2b.paf') as f:
    for u, l in zip(rows, rows[1:]):
        last = len(u.copies) - 1
        pairs = [((u.span[0], u.copies[0][0]), (l.span[0], l.copies[0][0]), 'flank'), ((u.copies[-1][1], u.span[1]), (l.copies[-1][1], l.span[1]), 'flank')]
        pairs += [(u.copies[min(i, last)], c, 'repeat') for i, c in enumerate(l.copies)]
        for a, b, what in pairs:
            for q, t, m, n in ribbons(u, l, a, b):
                f.write('\t'.join(map(str, [f'{u.pansn}#{u.seq}', u.size, *u.place(*q), '+-'[u.reversed != l.reversed], f'{l.pansn}#{l.seq}', l.size, *l.place(*t), m, n, 60, f'rp:Z:{what}'])) + '\n')
genes = {r.assembly: list(r.genes()) for r in rows}
for r in rows:
    with out(f'{r.assembly}.amy2b-genes.bed') as g, out(f'{r.assembly}.amy2b-units.bed') as w:
        for e in genes[r.assembly]:
            s = e[0][0]; g.write('\t'.join(map(str, [r.seq, s, e[-1][1], 'AMY2B', 0, '-+'[r.reversed], s, e[-1][1], 0, len(e), ','.join(str(b - a) for a, b in e), ','.join(str(a - s) for a, _ in e)])) + '\n')
        for i, (a, b) in enumerate(r.copies): w.write('\t'.join(map(str, [r.seq, *r.place(a + BAR_GAP, b - BAR_GAP), f'copy {i + 1}'])) + '\n')

names = [r.assembly for r in rows]
label = lambda r: f"{r.label}: {len(r.copies)} cop{'y' if len(r.copies) == 1 else 'ies'}"
bed = lambda kind, what, r: dict(type='FeatureTrack', trackId=f'{r.assembly}_amy2b_{kind}', name=f'{what} ({r.haplotype})', assemblyNames=[r.assembly], adapter=dict(type='BedAdapter', uri=f'{r.assembly}.amy2b-{kind}.bed'))
tracks = [bed(k, w, r) for r in rows for k, w in (('genes', 'AMY2B, placed by aligning its exons'), ('units', 'Copies of the repeat that holds AMY2B'))]
tracks.append(dict(type='SyntenyTrack', trackId='dog_amy2b_copies', name='AMY2B copies on one chromosome of each animal', assemblyNames=names,
    adapter=dict(type='PAFAdapter', uri='amy2b.paf', assemblyNames=names, assemblyNameToPanSN={r.assembly: r.pansn for r in rows}, attributeColumns=['rp']),
    displays=[dict(type='MultiWaySyntenyDisplay', displayId='dog_amy2b_copies-MultiWaySyntenyDisplay',
        rows=dict(labels={rows[0].assembly: label(rows[0])}),
        laneGeneTracks=['{assembly}_amy2b_genes'], laneTracks=[dict(name='', tracks=['{assembly}_amy2b_units'], height=8, marks=[dict(mark='rect', encoding=dict(color=dict(value='#e08a1e')))])],
        encoding=dict(color=dict(value='#222')), axis=dict(show=False), labels=dict(lanes=dict(placement='overlay')),
        ribbons=dict(encoding=dict(opacity=1, color=dict(field='rp', scale=dict(type='ordinal', domain=['repeat', 'flank'], range=['#fbdfb4', '#ebebeb'], names=['Matches the row above: the AMY2B repeat', 'Matches the row above: either side of it']))), mark=dict(interpolate='linear')))]))
config = json.load(open(f'{HERE}/dog-canfam4.json'))
config['tracks'] = [t for t in config['tracks'] if 'amy2b' not in t['trackId']] + tracks
json.dump(config, open(f'{HERE}/dog-canfam4.json', 'w'), indent=2)
with open(f'{HERE}/../src/pangenome/pangenomeAmy2bRows.ts', 'w') as f:
    f.write("// Generated by pangenome-config/buildDogAmy2bLanes.py. Do not edit; rerun it.\n\nimport type { LocusRow } from './pangenomeLocusLanes.ts'\n\nexport const AMY2B_ROWS: LocusRow[] = ")
    json.dump([dict(order=i, name=r.haplotype, label=label(r), contig=r.seq, start=r.place(*r.span)[0], end=r.place(*r.span)[1], direction='+-'[r.reversed], genes=' '.join(['AMY2B'] * len(r.copies))) for i, r in enumerate(rows)], f, indent=2)
    f.write('\n')
for r in rows: print(r.assembly, r.seq, 'reversed' if r.reversed else 'forward', len(r.copies), 'copies', [r.place(*c) for c in r.copies])
