#!/usr/bin/env python3
"""The lanes the human page opens at FCGR: GRCh38 and three haplotypes, each with the FCGR genes it has.

usage: buildHprcFcgrLanes.py <windows dir>      needs minimap2; downloads what <windows dir> lacks

Writes hprc-grch38/fcgr.paf, a gene file for each assembly, the tracks that read them in hprc-grch38.json, and the page's
rows, ../src/pangenome/pangenomeFcgrRows.ts. Run oxfmt on the config and the rows after it.

fcgr/rows.tsv says which haplotypes, picked by rule, and fcgr/haplotypes.tsv which genes each has and where. GRCh38's are
RefSeq's. This reads the four it draws again, from sequence downloaded apart from the count's, and stops where they disagree.
A row runs from its first gene to its last with FLANK either side. Its label is made from its genes and GRCh38's.
A gene's exons are those of GRCh38's, placed by aligning the two genes. They say where the DNA matches an exon, not that the gene
works, so none is marked as coding. A fused gene has FCGR2A's.
The gene files are GFF3, so that a fused gene can have a transcript whose name says it is one, which a hover shows. A page is
too narrow to print FCGR2A/FCGR2C beside the gene after it, so the picture prints FCGR2A/2C, and a hover the name.

The PAF joins every row to GRCh38. A row is laid along GRCh38 whole, cut where one of the two has 500 bp or more that the
other lacks. What a row has more of is then laid along GRCh38 by itself, so a gene that is there twice is joined twice.

It stops on a gap in the sequence, a gene the sequence does not have where the table says, a stretch of a row left unjoined,
and a gene joined to another of GRCh38's than its own.
"""
import csv, gzip, json, os, sys, urllib.request
from collections import Counter
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.append(f'{HERE}/fcgr')
from copyLanes import SPLIT_BP, align, cut, exons_at, genbank_length, paf_line, window
from fcgrGenes import GENES, HSPA7, Reference, findGenes

WINDOWS = sys.argv[1]; OUT = f'{HERE}/hprc-grch38'
HG38_CHR1_BP, FLANK = 248956422, 10000
ORDER = ['no FCGR3A', 'no FCGR3B', 'two FCGR3B']     # rows.tsv's groups, top to bottom; GRCh38 goes under the first
COLORS = {'FCGR3A': '#e8590c', 'FCGR3B': '#12306b'}; OTHER, BAND = '#8d959d', '#b99a4a'
NUMBER = {2: 'two', 3: 'three'}
MODELS = {'FCGR2A': 'NM_001136219.3', 'FCGR2C': 'NR_047648.1', 'FCGR2B': 'NM_001394477.1', 'FCGR3A': 'NM_000569.8', 'FCGR3B': 'NM_001244753.2'}    # HSPA6 and HSPA7 are one exon
table = lambda name: list(csv.DictReader(open(f'{HERE}/fcgr/{name}'), delimiter='\t'))
KNOWN = sorted((HSPA7 if n == 'HSPA7' else (a, b)) + (n, s) for n, (_, a, b, s) in GENES.items())
def exon_table():
    """Each gene's exons on GRCh38, inside the gene as the count has it: its FCGR2C stops at the stop codon"""
    path = f'{WINDOWS}/fcgr-genes.json'
    if not os.path.exists(path):
        open(path, 'wb').write(urllib.request.urlopen(f'https://api.genome.ucsc.edu/getData/track?genome=hg38;track=ncbiRefSeqCurated;chrom=chr1;start={KNOWN[0][0]};end={KNOWN[-1][1]}', timeout=60).read())
    models = {x['name']: list(zip(*([int(n) for n in x[k].strip(',').split(',')] for k in ('exonStarts', 'exonEnds')))) for x in json.load(open(path))['ncbiRefSeqCurated']}
    return {g: [(max(a, GENES[g][1]), min(b, GENES[g][2])) for a, b in models[name]] for g, name in MODELS.items()}

REFERENCE, EXONS = Reference(gzip.open(f'{HERE}/fcgr/GRCh38.fcgr.txt.gz', 'rt').read().strip()), exon_table()


class Row:
    reversed = False
    def __init__(self, assembly, haplotype, seq, genes):
        self.assembly, self.haplotype, self.seq, self.genes = assembly, haplotype, seq, genes
        self.start, self.end = genes[0][0] - FLANK, genes[-1][1] + FLANK
        self.size = HG38_CHR1_BP if assembly == 'hg38' else genbank_length(WINDOWS, seq, f'{OUT}/{assembly}.chrom.sizes', seq)
        self.pansn = 'GRCh38#0' if assembly == 'hg38' else haplotype
        self.bases = window(WINDOWS, 'hg38', seq, self.start, self.end); assert 'N' not in self.bases, f'{assembly}: a gap here can hide a gene'
        found = [(self.start + g['start'], self.start + g['end'], g['name'], g['strand']) for g in findGenes(REFERENCE, self.bases)[0]]
        assert found == genes, f'{assembly}: its sequence has {found} and the table {genes}'
    def place(self, a, b): return self.start + a, self.start + b
    def exons(self, a, b, name):
        """Where the gene at a-b has the exons of GRCh38's"""
        model = name.split('/')[0]
        if model not in EXONS: return []
        _, x, y, _ = GENES[model]; found = exons_at(x, EXONS[model], REFERENCE.at(x, y), self.bases[a - self.start:b - self.start])
        assert None not in found, f'{self.assembly}: {name} at {a} lacks an exon'
        return [(a + s, a + e) for s, e in found]


def of(group):
    """The row of one of rows.tsv's groups, its genes as haplotypes.tsv has them"""
    who = {r['group']: r for r in table('rows.tsv')}[group]['haplotype']; r = {r['haplotype']: r for r in table('haplotypes.tsv')}[who]
    assert (r['state'], r['strand'], r['gap_bp']) == ('counted', '+', '0') and 'turned' not in r['genes'], f'{who}: {r}'
    strand = {n: s for *_, n, s in KNOWN}; names = r['genes'].split('; ')
    return Row(who.replace('#', '.'), who, r['sequence'], [(*map(int, at.split('-')), n, strand[n.split('/')[0]]) for n, at in zip(names, r['at'].split('; '), strict=True)])


def joined(row):
    """The row's stretches and GRCh38's that match them, first those in line, then what the row has more of"""
    line = max(align(row.bases, ref.bases, '--secondary=no'), key=lambda h: h['match']); assert line['strand'] == '+'
    out = list(cut(line)); ends = [(0, 0), *(q for q, *_ in out), (len(row.bases),) * 2]
    for (_, a), (b, _) in zip(ends, ends[1:]):
        if b - a >= SPLIT_BP:
            h = max(align(row.bases[a:b], ref.bases, '--secondary=no'), key=lambda h: h['match']); assert h['strand'] == '+'
            out += [((a + q[0], a + q[1]), *rest) for q, *rest in cut(h)]
    bare = len(row.bases) - sum(b - a for (a, b), *_ in out); assert abs(bare) < SPLIT_BP, f'{row.assembly}: {bare} bp of it are joined to nothing'
    for a, b, name, _ in row.genes:
        # a fused gene is held to one gene near its start and to the other near its end, where RefSeq's FCGR2C stops 1.7 kb sooner than FCGR2A
        for at, own in ((a + 100, name.split('/')[0]), (max(a + 100, b - 2000), name.split('/')[-1])):
            to = [n for q, t, *_ in out if q[0] <= at - row.start < q[1] for x, y, n, _ in ref.genes if x <= ref.start + t[0] + at - row.start - q[0] < y]
            assert to == [own], f'{row.assembly}: {name} at {at} is joined to {to}'
    return out


def label(row):
    """Which genes the row lacks of GRCh38's, or has more than once, in words, from the two lists of genes"""
    if row is ref: return 'Reference genome'
    have, want = (Counter(g[2] for g in r.genes) for r in (row, ref)); fused = [n for n in have if '/' in n]; half = {h for n in fused for h in n.split('/')}
    said = lambda names, last: f"{', '.join(names[:-1])} {last} {names[-1]}" if len(names) > 1 else names[0]
    gone = [n for n in want if not have[n] and n not in half]; more = {k: [n for n in want if have[n] == k] for k in NUMBER}
    says = ([f"no {said(gone, 'or')}"] if gone else []) + [f"{NUMBER[k]} each of {said(v, 'and')}" for k, v in more.items() if v] + [f"{' fused to '.join(n.split('/'))}" for n in fused]
    assert says and all(have[n] in (0, 1, *NUMBER) for n in have), f'{row.assembly}: {have}'
    says = ', and '.join(says); return f"{says[0].upper()}{says[1:]}{',' * (len(fused) > 0)} on one of {row.haplotype.split('#')[0]}'s two copies of chromosome 1"


def gene_lines(row):
    """GFF3: each gene, its transcript, which says so where the gene is fused, and its exons"""
    yield '##gff-version 3\n'
    for i, (a, b, name, strand) in enumerate(row.genes, 1):
        line = lambda kind, a, b, about: '\t'.join(map(str, [row.seq, 'fcgrGenes.py', kind, a + 1, b, '.', strand, '.', about])) + '\n'
        yield line('gene', a, b, f'ID=gene{i};Name={name}'); exons = row.exons(a, b, name)
        if exons: yield line('transcript', a, b, f"ID=transcript{i};Parent=gene{i};Name=" + (f"A fusion: starts as {name.split('/')[0]}%2C ends as {name.split('/')[1]}" if '/' in name else name))
        yield from (line('exon', s, e, f'Parent=transcript{i}') for s, e in exons)


ref = Row('hg38', 'GRCh38', 'chr1', KNOWN); others = [of(g) for g in ORDER]; rows = [ref, *others]; out = lambda n: open(f'{OUT}/{n}', 'w')
with out('fcgr.paf') as f:
    for r in others:
        for q, t, match, bp in joined(r): f.write(paf_line(ref, r, t, q, match, bp, 'same'))
for r in rows:
    with out(f'{r.assembly}.fcgr-genes.gff3') as f: f.writelines(gene_lines(r))

names = [r.assembly for r in rows]
tracks = [dict(type='FeatureTrack', trackId=f'{r.assembly}_fcgr_genes', name=f'FCGR genes, named from the sequence ({r.haplotype})', assemblyNames=[r.assembly], adapter=dict(type='Gff3Adapter', uri=f'{r.assembly}.fcgr-genes.gff3')) for r in rows]
tracks.append(dict(type='SyntenyTrack', trackId='hprc_fcgr_copies', name='FCGR genes: GRCh38 and three haplotypes with other sets of them', assemblyNames=names,
    adapter=dict(type='PAFAdapter', uri='fcgr.paf', assemblyNames=names, assemblyNameToPanSN={r.assembly: r.pansn for r in rows}),
    displays=[dict(type='MultiWaySyntenyDisplay', displayId='hprc_fcgr_copies-MultiWaySyntenyDisplay',
        rows=dict(field='refName', labels={ref.assembly: label(ref)}),     # by refName each row is joined to GRCh38, which need not be on top
        laneGeneTracks=['{assembly}_fcgr_genes'],
        laneTracks=[dict(name='', tracks=[], height=4, marks=[dict(mark='rect')])],    # empty: room between a row's name and its genes
        encoding=dict(color=dict(field='name', scale=dict(type='ordinal', domain=list(COLORS), range=list(COLORS.values()), unknown=OTHER))), axis=dict(show=False), labels=dict(name=dict(field="jexl:replace(feature.name,'/FCGR','/')")),
        ribbons=dict(encoding=dict(opacity=0.25, color=dict(value=BAND)), mark=dict(interpolate='linear')))]))
config = json.load(open(f'{HERE}/hprc-grch38.json'))
config['tracks'] = [t for t in config['tracks'] if '_fcgr_' not in t['trackId']] + tracks
json.dump(config, open(f'{HERE}/hprc-grch38.json', 'w'), indent=2)
with open(f'{HERE}/../src/pangenome/pangenomeFcgrRows.ts', 'w') as f:
    f.write("// Generated by pangenome-config/buildHprcFcgrLanes.py. Do not edit; rerun it.\n\nimport type { LocusRow } from './pangenomeLocusLanes.ts'\n\nexport const FCGR_ROWS: LocusRow[] = ")
    json.dump([dict(order=i, name=r.haplotype, label=label(r), contig=r.seq, start=r.start, end=r.end, direction='+', genes=', '.join(g[2] for g in r.genes)) for i, r in enumerate(rows)], f, indent=2)
    f.write('\n')
for r in rows: print(r.assembly, r.seq, r.start, r.end, label(r), [g[2] for g in r.genes])
