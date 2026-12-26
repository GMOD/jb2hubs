#!/usr/bin/env python3
"""Reads the sequence of every C4, SMN, CYP2D6, CYP2D7, RHD and RHCE gene in the haplotype gene files, and fails on a wrong name.

usage: checkHprcGeneNames.py [genes dir]      needs samtools and tabix; about 5 min, all of it range requests

With no dir it reads the published files. It shares no code with pangenomeGeneNames.ts, which gives the names. SMN is
held to c.840, C4 to the residues of exon 26, and RHD and RHCE, and
CYP2D6 and CYP2D7, to which of GRCh38's two coding sequences has fewer differences. `SMN`, `C4`, `RHD/RHCE` and
`CYP2D6/CYP2D7` say the copy was not told apart, so they are counted and never wrong.
"""
import collections, concurrent.futures, csv, io, itertools, json, os, re, subprocess, sys, tempfile, time, urllib.request

DIR = sys.argv[1] if len(sys.argv) > 1 else 'https://jbrowse.org/pangenome/hprc-grch38/genes'
INDEX = 'https://raw.githubusercontent.com/human-pangenomics/hprc_intermediate_assembly/main/data_tables/assemblies_release2_v1.0.index.csv'
GENES = {'SMN1', 'SMN2', 'SMN', 'C4A', 'C4B', 'C4', 'RHD', 'RHCE', 'RHD/RHCE', 'CYP2D6', 'CYP2D7', 'CYP2D6/CYP2D7'}
PAIRS = [('RHD', 'RHCE'), ('CYP2D6', 'CYP2D7')]
AMINO = dict(zip(map(''.join, itertools.product('TCAG', repeat=3)), 'FFLLSSSSYY**CC*WLLLLPPPPHHQQRRRRIIIMTTTTNNKKSSRRVVVVAAAADDEEGGGG'))
CACHE = tempfile.mkdtemp()

def get(url):
    return urllib.request.urlopen(url, timeout=120).read()

def flip(s):
    return s[::-1].translate(str.maketrans('ACGTN', 'TGCAN'))

def genes(assembly):
    file = f'{DIR}/{assembly}.genes.bed.gz'
    raw = get(file) if file.startswith('http') else open(file, 'rb').read()
    text = subprocess.run(['gzip', '-dc'], input=raw, capture_output=True, check=True).stdout.decode()
    return [f for f in (line.split('\t') for line in text.splitlines()) if f[3] in GENES]

def coding(f, bases):
    start, first, last = int(f[1]), int(f[6]), int(f[7])
    blocks = [(start + int(s), start + int(s) + int(n)) for n, s in zip(f[10].strip(',').split(','), f[11].strip(',').split(','))]
    exons = [bases[max(a, first) - start:min(b, last) - start] for a, b in blocks if max(a, first) < min(b, last)]
    return [flip(e) for e in exons[::-1]] if f[5] == '-' else exons

def grch38(f):
    return json.loads(get(f'https://api.genome.ucsc.edu/getData/sequence?genome=hg38;chrom={f[0]};start={f[1]};end={f[2]}'))['dna'].upper()

def read(f, bases):
    own = flip(bases) if f[5] == '-' else bases
    if f[3].startswith('SMN'):
        found = ['SMN1' if b == 'C' else 'SMN2' for b in re.findall('GGTTT([CT])AGACAAAATCAAAAAGAA', own)]
    elif f[3].startswith('C4'):
        frames = [''.join(AMINO.get(own[i:i + 3], 'X') for i in range(o, len(own) - 2, 3)) for o in range(3)]
        found = ['C4A' if six == 'PCPVLD' else 'C4B' for p in frames for six in re.findall('D(PCPVLD|LSPVIH)RS', p)]
    else:
        exons = coding(f, bases); away = {}
        for gene, ref in ((g, REFERENCE[g]) for pair in PAIRS if f[3].split('/')[0] in pair for g in pair):
            pairs = [(a, b) for a, b in zip(exons, ref) if len(a) == len(b)]
            away[gene] = sum(x != y for a, b in pairs for x, y in zip(a, b))
        found = [g for g, n in away.items() if n == min(away.values())]
    return found[0] if len(found) == 1 else 'unread'

def faidx(url, region, tries=4):
    """The region's FASTA; one of thousands of range requests fails now and then"""
    for wait in range(1, tries + 1):
        got = subprocess.run(['samtools', 'faidx', url, region], capture_output=True, text=True, cwd=CACHE)
        if got.returncode == 0:
            return got.stdout
        time.sleep(5 * wait)
    raise RuntimeError(f'samtools faidx {url} {region} failed {tries} times: {got.stderr.strip()[-300:]}')

def check(assembly):
    out = []
    for f in genes(assembly):
        url = re.sub('^s3://([^/]+)/', r'https://s3-us-west-2.amazonaws.com/\1/', FASTA[assembly])
        region = f"{assembly.replace('.', '#')}#{f[0]}:{int(f[1]) + 1}-{f[2]}"
        fasta = faidx(url, region)
        bases = ''.join(fasta.split('\n')[1:]).upper()
        assert len(bases) == int(f[2]) - int(f[1]), f'{assembly} {region}: {len(bases)} bases'
        out.append((assembly, f, read(f, bases)))
    return out

FASTA = {f"{r['sample_id']}.{r['haplotype']}": r['assembly'] for r in csv.DictReader(io.StringIO(get(INDEX).decode()))}
here = os.path.dirname(os.path.abspath(__file__))
tracks = json.load(open(f'{here}/hprc-grch38.json'))['tracks']
assemblies = sorted(t['assemblyNames'][0] for t in tracks if re.search('_(cat|liftoff)_genes$', t['trackId']))
REFERENCE = {f[3]: coding(f, grch38(f)) for f in genes('GRCh38') if any(f[3] in pair for pair in PAIRS)}
with concurrent.futures.ThreadPoolExecutor(16) as pool:
    rows = [r for rs in pool.map(check, assemblies) for r in rs]
counts = collections.Counter((f[3], found) for _, f, found in rows)
wrong = [(a, f, found) for a, f, found in rows if f[3] not in ('SMN', 'C4', 'RHD/RHCE', 'CYP2D6/CYP2D7') and found != f[3]]
for (name, found), n in sorted(counts.items()):
    print(f'{n:5} named {name}, by sequence {found}')
for a, f, found in wrong:
    print(f'WRONG {a} {f[0]}:{f[1]}-{f[2]} is named {f[3]}, by sequence {found}')
print(f'{len(rows)} genes of {len(assemblies)} haplotypes, {len(wrong)} wrong')
sys.exit(bool(wrong) or len(assemblies) < 400 or {n for n, _ in counts} & {'SMN1', 'C4A', 'RHD', 'CYP2D6'} != {'SMN1', 'C4A', 'RHD', 'CYP2D6'})
