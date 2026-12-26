#!/usr/bin/env python3
"""Reads the sequence of every KIR gene in the haplotype gene files, and fails on a wrong name.

usage: checkHprcKirNames.py [genes dir]      needs samtools; about 5 min, most of it range requests

With no dir it reads the published files. The names come from GENCODE's transcripts (pangenomeLocusGenes.ts). This holds
them to IPD-KIR's alleles, which that does not read: a copy is the gene with the allele, exons alone, that shares the
largest part of its 31-mers with the copy's own bases. KIR2DL5 is IPD-KIR's KIR2DL5A and KIR2DL5B.

IPD-KIR: Robinson et al., Nucleic Acids Research (2005) 331:D523-526, https://www.ebi.ac.uk/ipd/kir/
"""
import collections, concurrent.futures, csv, gzip, io, json, multiprocessing, os, re, subprocess, sys, tempfile, time, urllib.request

DIR = sys.argv[1] if len(sys.argv) > 1 else 'https://jbrowse.org/pangenome/hprc-grch38/genes'
INDEX = 'https://raw.githubusercontent.com/human-pangenomics/hprc_intermediate_assembly/main/data_tables/assemblies_release2_v1.0.index.csv'
ALLELES = 'https://raw.githubusercontent.com/ANHIG/IPDKIR/2160/kir_nuc.fasta'
K = 31
# Copies with the exons of two genes: the name given, and the gene whose allele is nearest
HYBRIDS = {
    ('HG002.2', 'KIR2DS3', 'KIR2DS2'), ('HG03804.1', 'KIR2DS3', 'KIR2DS2'), ('HG04187.2', 'KIR2DS2', 'KIR2DP1'),
    ('HG03470.1', 'KIR3DL2', 'KIR3DL1'), ('HG03540.2', 'KIR3DL2', 'KIR3DL1'), ('NA19468.2', 'KIR3DL2', 'KIR3DL1'),
}
# HG00272 has no walk in the graph file, so the locus step has no window to read and these keep CAT's names
UNREACHED = {('HG00272.2', 'KIR2DP1', 'KIR2DS2'), ('HG00272.2', 'KIR2DL3', 'KIR2DL2')}
# Genes GRCh38's chr19 lacks, which the files have only by the locus step
ADDED = {'KIR2DL2', 'KIR2DL5', 'KIR2DS1', 'KIR2DS2', 'KIR2DS3', 'KIR2DS5', 'KIR3DS1'}
CACHE = tempfile.mkdtemp()

def get(url):
    return urllib.request.urlopen(url, timeout=120).read()

def flip(s):
    return s[::-1].translate(str.maketrans('ACGTN', 'TGCAN'))

def words(s):
    return {s[i:i + K] for i in range(len(s) - K + 1)}

def alleles():
    """One allele of each protein (its first three digits), whole or nearly, as 31-mers by gene"""
    of = collections.defaultdict(list)
    for record in get(ALLELES).decode().split('>')[1:]:
        head, *lines = record.split('\n'); gene, number = re.search(r'(KIR\w+)\*(\d{3})', head).groups()
        of[re.sub('^KIR2DL5[AB]$', 'KIR2DL5', gene)].append((gene + number, ''.join(lines)))
    out = {}
    for gene, found in of.items():
        whole = max(len(s) for _, s in found); one = {}
        for name, s in sorted(found, key=lambda a: -len(a[1])):
            if len(s) >= 0.85 * whole: one.setdefault(name, words(s))
        out[gene] = list(one.values())
    return out

def faidx(url, region, tries=4):
    """The region's FASTA; one of thousands of range requests fails now and then"""
    for wait in range(1, tries + 1):
        got = subprocess.run(['samtools', 'faidx', url, region], capture_output=True, text=True, cwd=CACHE)
        if got.returncode == 0:
            return got.stdout
        time.sleep(5 * wait)
    raise RuntimeError(f'samtools faidx {url} {region} failed {tries} times: {got.stderr.strip()[-300:]}')

def check(assembly):
    file = f'{DIR}/{assembly}.genes.bed.gz'
    raw = get(file) if file.startswith('http') else open(file, 'rb').read()
    rows = [f for f in (line.split('\t') for line in gzip.decompress(raw).decode().splitlines()) if re.match('KIR[23]D[LSP]', f[3])]
    url = re.sub('^s3://([^/]+)/', r'https://s3-us-west-2.amazonaws.com/\1/', FASTA[assembly]); out = []
    for contig in sorted({f[0] for f in rows}):
        here = [f for f in rows if f[0] == contig]; start, end = min(int(f[1]) for f in here), max(int(f[2]) for f in here)
        region = f"{assembly.replace('.', '#')}#{contig}:{start + 1}-{end}"
        fasta = faidx(url, region)
        bases = ''.join(fasta.split('\n')[1:]).upper(); assert len(bases) == end - start, f'{assembly} {region}: {len(bases)} bases'
        for f in here:
            own = bases[int(f[1]) - start:int(f[2]) - start]; own = words(flip(own) if f[5] == '-' else own)
            near = {gene: max(len(a & own) / len(a) for a in found) for gene, found in OF.items()}
            out.append((assembly, f, max(near, key=near.get)))
    return out

FASTA = {f"{r['sample_id']}.{r['haplotype']}": r['assembly'] for r in csv.DictReader(io.StringIO(get(INDEX).decode()))}
here = os.path.dirname(os.path.abspath(__file__))
tracks = json.load(open(f'{here}/hprc-grch38.json'))['tracks']
assemblies = sorted(t['assemblyNames'][0] for t in tracks if re.search('_(cat|liftoff)_genes$', t['trackId']))
OF = alleles()
with concurrent.futures.ProcessPoolExecutor(8, multiprocessing.get_context('fork')) as pool:  # which shares OF
    rows = [r for rs in pool.map(check, assemblies) for r in rs]
counts = collections.Counter(f[3] for _, f, _ in rows)
odd = [(a, f, found) for a, f, found in rows if found != f[3]]
wrong = [(a, f, found) for a, f, found in odd if (a, f[3], found) not in HYBRIDS | UNREACHED]
print(', '.join(f'{name} {n}' for name, n in sorted(counts.items())))
for a, f, found in wrong:
    print(f'WRONG {a} {f[0]}:{f[1]}-{f[2]} is named {f[3]}, by sequence {found}')
print(f'{len(rows)} KIR genes of {len(assemblies)} haplotypes, {len(wrong)} wrong, {len(odd) - len(wrong)} known, as hybrids and HG00272; not found: {", ".join(sorted(ADDED - set(counts))) or "none"}')
sys.exit(bool(wrong) or len(assemblies) < 400 or not ADDED <= set(counts))
