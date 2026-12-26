#!/usr/bin/env python3
"""Counts the SMN genes of every haplotype in haplotypes.tsv from its own sequence, and writes them back to it.

usage: countHaplotypes.py <cache dir>      needs samtools and minimap2; downloads what <cache dir> lacks, about 900 MB

A row is a stretch of one assembly from MARVELD2 to BDP1, 30 kb either side. This reads its sequence and nothing else:
CAT's annotation leaves out 7 whole SMN genes in 7 of these haplotypes, and calls 59 SMN1 genes SMN2.
- A gene is GRCh38's SMN1 laid along the stretch, 70% or more of it. Exon 7's base names it: C is SMN1, T is SMN2, and
  SMNx has no exon 7. Its direction is told by MARVELD2's, so + is the way GRCh38's point.
- exon7 is searched for apart from the genes, over the whole stretch, both strands. Each one has to lie in a gene, or in a
  piece of one, which exon7_in_piece lists and nothing counts (NA18959#1, 11 kb of an SMN2 beside a whole one).
- gap_bp is the N in the stretch. A gap can hide a gene, so such a row counts nowhere.
"""
import csv, json, os, re, subprocess, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor

CACHE = sys.argv[1]
TABLE = os.path.dirname(os.path.abspath(__file__)) + '/haplotypes.tsv'
INDEX = 'https://raw.githubusercontent.com/human-pangenomics/hprc_intermediate_assembly/main/data_tables/assemblies_release2_v1.0.index.csv'
GENES = {'SMN': (70925086, 70953015), 'MARVELD2': (69415115, 69444330)}   # GRCh38 chr5, 0-based; SMN by SMN1
EXON7 = re.compile('(?=(GGTTT([CT])AGACAAAATCAAAAAGAAGGAAGG))'); EXON7_BP = 30
NAMES = {'C': 'SMN1', 'T': 'SMN2', '': 'SMNx'}
COLUMNS = ['haplotype', 'sequence', 'start', 'end', 'gap_bp', 'genes', 'exon7', 'exon7_in_piece']
flip = lambda s: s[::-1].translate(str.maketrans('ACGTN', 'TGCAN'))

def cached(name, make):
    path = f'{CACHE}/{name}'
    if not os.path.exists(path):
        body = make()
        open(path, 'w').write(body)
    return open(path).read()

def gene(name):
    a, b = GENES[name]; url = f'https://api.genome.ucsc.edu/getData/sequence?genome=hg38;chrom=chr5;start={a};end={b}'
    return cached(f'{name}.fa', lambda: f">{name}\n{json.loads(urllib.request.urlopen(url, timeout=60).read())['dna'].upper()}\n").split('\n')[1]

def stretch(row, url):
    """The row's sequence, whole"""
    want = int(row['end']) - int(row['start']); name = f"{row['haplotype'].replace('#', '.')}.fa"
    def read():
        run = subprocess.run(['samtools', 'faidx', url, f"{row['haplotype']}#{row['sequence']}:{int(row['start']) + 1}-{row['end']}"], capture_output=True, text=True, cwd=CACHE, check=True)
        return '>q\n' + ''.join(run.stdout.split('\n')[1:]).upper() + '\n'
    bases = cached(name, read).split('\n')[1]; assert len(bases) == want, f"{row['haplotype']}: {len(bases)} bases of {want}"
    return bases, f'{CACHE}/{name}'

def hits(name, target):
    run = subprocess.run(['minimap2', '-t', '1', '-cx', 'asm20', '-N', '50', '-p', '0.3', target, f'{CACHE}/{name}.fa'], capture_output=True, text=True, check=True)
    for c in (l.split('\t') for l in run.stdout.splitlines()): yield dict(start=int(c[7]), end=int(c[8]), strand=c[4], bp=int(c[10]))

def count(row, url):
    who = row['haplotype']; bases, path = stretch(row, url); at = int(row['start'])
    sevens = sorted([(m.start(), '+', m[2]) for m in EXON7.finditer(bases)] + [(len(bases) - m.start() - EXON7_BP, '-', m[2]) for m in EXON7.finditer(flip(bases))])
    end = max(hits('MARVELD2', path), key=lambda h: h['bp']); assert end['bp'] >= 0.5 * len(MARVELD2), f'{who}: no MARVELD2'
    turned = end['strand'] == '-'; way = lambda s: s if not turned else '+-'['-+'.index(s)]
    found = [h for h in hits('SMN', path) if h['bp'] >= 2000]; whole = sorted((h for h in found if h['bp'] >= 0.7 * len(SMN)), key=lambda h: h['start'])
    assert all(a['end'] <= b['start'] for a, b in zip(whole, whole[1:])), f'{who}: SMN genes overlap'
    inside = lambda h: [s for s in sevens if h['start'] <= s[0] and s[0] + EXON7_BP <= h['end'] and s[1] == h['strand']]
    genes, placed = [], []
    for h in whole:
        own = inside(h); assert len(own) < 2, f'{who}: an SMN gene with {len(own)} exons 7'
        genes.append(NAMES[own[0][2] if own else ''] + way(h['strand'])); placed += own
    loose = [s for s in sevens if s not in placed]
    for s in loose: assert any(s in inside(h) for h in found), f'{who}: an exon 7 at {at + s[0]} in no SMN gene and no piece of one'
    said = lambda v: ' '.join(f'{NAMES[b]}{way(s)}@{at + p}' for p, s, b in (v[::-1] if turned else v)) or '.'
    return {**{k: row[k] for k in COLUMNS[:4]}, 'gap_bp': bases.count('N'), 'genes': ' '.join(genes[::-1] if turned else genes), 'exon7': said(placed), 'exon7_in_piece': said(loose)}

os.makedirs(CACHE, exist_ok=True); SMN, MARVELD2 = gene('SMN'), gene('MARVELD2')
assembly = {f"{r['sample_id']}#{r['haplotype']}": re.sub(r'^s3://([^/]+)/', r'https://s3-us-west-2.amazonaws.com/\1/', r['assembly']) for r in csv.DictReader(cached('assemblies.csv', lambda: urllib.request.urlopen(INDEX, timeout=60).read().decode()).splitlines())}
rows = list(csv.DictReader(open(TABLE), delimiter='\t'))
with ThreadPoolExecutor(12) as pool: counted = list(pool.map(lambda r: count(r, assembly[r['haplotype']]), rows))
with open(TABLE, 'w') as f:
    f.write('\t'.join(COLUMNS) + '\n')
    for r in counted: f.write('\t'.join(str(r[k]) for k in COLUMNS) + '\n')
print(len(counted), 'haplotypes,', sum(r['gap_bp'] == 0 for r in counted), 'with no gap')
