"""What the lanes of a gene's copies share: buildDogAmy2bLanes.py and buildHprcC4Lanes.py read sequence, align it and join rows alike."""
import json, os, re, subprocess, tempfile, time, urllib.request
from itertools import groupby

SPLIT_BP = 500                                       # an indel this long splits a ribbon; shorter ones are left in it
flip = lambda s: s[::-1].translate(str.maketrans('ACGTN', 'TGCAN'))


def window(windows, genome, seq, start, end):
    """The stretch of `seq`, a chromosome of UCSC's `genome` or a GenBank accession, kept in <windows>"""
    path = f'{windows}/{seq}_{start}_{end}.txt'
    if not os.path.exists(path):
        url = (f'https://api.genome.ucsc.edu/getData/sequence?genome={genome};chrom={seq};start={start};end={end}' if seq.startswith('chr') else
               f'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=nuccore&id={seq}&seq_start={start + 1}&seq_stop={end}&rettype=fasta&retmode=text')
        body = urllib.request.urlopen(url, timeout=60).read().decode()
        dna = json.loads(body)['dna'] if seq.startswith('chr') else ''.join(body.split('\n')[1:])
        open(path, 'w').write(dna.upper())
    dna = open(path).read()
    assert len(dna) == end - start and not set(dna) - set('ACGTN'), f'{path}: not the {end - start} bases asked for'
    return dna

def genbank_length(windows, source, chrom_sizes, seq):
    """The sequence's length in the config, held to GenBank's: the config's name for it can be another"""
    path = f'{windows}/{source}.json'
    if not os.path.exists(path):
        url = f'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=nuccore&retmode=json&id={source}'
        open(path, 'wb').write(urllib.request.urlopen(url, timeout=60).read())
        time.sleep(0.5)                              # GenBank takes three requests a second
    result = json.load(open(path))['result']; genbank = result[result['uids'][0]]['slen']
    sizes = dict(l.split() for l in open(chrom_sizes))
    assert int(sizes[seq]) == genbank, f'{chrom_sizes}: {seq} is {sizes[seq]} bp and {source} {genbank}'
    return genbank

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

def exons_at(gene_start, exons, gene, bases):
    """Where each of `exons` lies in `bases`, by the best alignment of `gene` to it, an exon missing a base at either end as None"""
    h = max(align(gene, bases), key=lambda h: h['match']); assert h['strand'] == '+'
    at, q, t = {}, h['q'][0], h['t'][0]
    for n, o in h['cigar']:
        if o in '=X': at.update((q + i, t + i) for i in range(n))
        q += n * (o != 'D'); t += n * (o != 'I')
    ends = [(at.get(s - gene_start), at.get(e - 1 - gene_start)) for s, e in exons]
    return [None if None in (x, y) else (x, y + 1) for x, y in ends]

def cut(h):
    """An alignment's stretches, cut where one side alone runs SPLIT_BP or more: where in each sequence, matches, length"""
    q, t = h['q'][0], h['t'][0]
    for long, ops in groupby(h['cigar'], key=lambda x: x[1] in 'ID' and x[0] >= SPLIT_BP):
        ops = list(ops); dq = sum(n for n, o in ops if o != 'D'); dt = sum(n for n, o in ops if o != 'I')
        if not long: yield (q, q + dq), (t, t + dt), sum(n for n, o in ops if o == '='), sum(n for n, _ in ops)
        q += dq; t += dt

def protein(windows, accession):
    path = f'{windows}/{accession}.faa'
    if not os.path.exists(path):
        open(path, 'wb').write(urllib.request.urlopen(f'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=protein&id={accession}&rettype=fasta&retmode=text', timeout=60).read())
        time.sleep(0.5)
    return ''.join(open(path).read().split('\n')[1:])

def models(bases, proteins):
    """The genes these `bases` hold, each read by miniprot from its protein and this sequence alone: coding exons, strand, and
    whether the reading frame breaks or stops early"""
    with tempfile.TemporaryDirectory() as d:
        open(f'{d}/g.fa', 'w').write(f'>g\n{bases}\n')
        open(f'{d}/p.fa', 'w').write(''.join(f'>{n}\n{p}\n' for n, p in proteins.items()))
        gff = subprocess.run(['miniprot', '--outs=0.8', '--outc=0.8', '-N', '50', '-p', '0.5', '--gff', f'{d}/g.fa', f'{d}/p.fa'], capture_output=True, text=True, check=True).stdout
    for block in re.split(r'\n(?=[^\n]*\tmRNA\t)', '\n' + gff)[1:]:
        rows = [l.split('\t') for l in block.split('\n') if '\tCDS\t' in l]; about = block.split('\n')[0].split('\t')[8]
        if float(re.search(r'Identity=([\d.]+)', about).group(1)) < 0.9: continue
        yield dict(gene=re.search(r'Target=(\S+)', about).group(1), broken=bool(re.search(r'Frameshift=|StopCodon=', about)), strand=rows[0][6],
                   exons=sorted((int(c[3]) - 1, int(c[4])) for c in rows))

def ribbons(upper, lower, a, b):
    """The colinear alignment of upper[a] to lower[b], cut at long indels"""
    h = max(align(upper.bases[slice(*a)], lower.bases[slice(*b)]), key=lambda h: h['match']); assert h['strand'] == '+'
    for q, t, m, n in cut(h): yield (a[0] + q[0], a[0] + q[1]), (b[0] + t[0], b[0] + t[1]), m, n

def paf_line(u, l, q, t, match, bp, what):
    return '\t'.join(map(str, [f'{u.pansn}#{u.seq}', u.size, *u.place(*q), '+-'[u.reversed != l.reversed], f'{l.pansn}#{l.seq}', l.size, *l.place(*t), match, bp, 60, f'rp:Z:{what}'])) + '\n'

def gene_line(seq, exons, name, strand, *more):
    s, e = exons[0][0], exons[-1][1]
    return '\t'.join(map(str, [seq, s, e, name, 0, strand, s, e, 0, len(exons), ','.join(str(b - a) for a, b in exons), ','.join(str(a - s) for a, _ in exons), *more])) + '\n'
