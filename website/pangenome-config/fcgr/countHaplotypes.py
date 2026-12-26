#!/usr/bin/env python3
"""Finds, names and counts the FCGR genes of every HPRC release 2 haplotype from its own bases, and writes haplotypes.tsv.

usage: countHaplotypes.py <cache dir> [part/parts]      needs samtools and minimap2; downloads what <cache dir> lacks,
about 1.6 GB, and keeps 500 MB of it. With a part, say 1/3, it only fills the cache for that share of the haplotypes.

A row is one haplotype. Its stretch is where HPRC's alignment to GRCh38 puts chr1:161,475,457-161,708,654, which is FCGR2A
to FCGR2B with 30 kb either side. The alignment says where to look and nothing else: fcgrGenes.py reads the genes there.
- genes: in GRCh38's order, each with its strand if it is not GRCh38's. at: where each lies on the sequence, 0-based.
- fcgr3: each FCGR3 gene with its coding strand's bases at c.440, c.472, c.608 and c.700. GTTC is FCGR3A, ACCT FCGR3B.
- exon3: each one's six bases that tell FCGR3B's alleles, and never the gene (NA1 GCACGG, NA2 CTGCAA, SH CTGAAA).
- fcgr2: each FCGR2 gene with its coding strand's base at c.818, T in FCGR2A and C in FCGR2C; FCGR2B has no such place.
- state: counted, or why not. A gap or a split can hide a gene, so such a row counts nowhere.
"""
import csv, gzip, json, os, re, subprocess, sys, urllib.request
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from fcgrGenes import GENES, MIXED, REGION, Reference, Unclear, findGenes, siteCodons

HERE = os.path.dirname(os.path.abspath(__file__)); TABLE = f'{HERE}/haplotypes.tsv'
HPRC = 'https://raw.githubusercontent.com/human-pangenomics/hprc_intermediate_assembly/main/data_tables'
COLUMNS = ['haplotype', 'population', 'sequence', 'start', 'end', 'strand', 'gap_bp', 'genes', 'at', 'fcgr3', 'exon3', 'fcgr2', 'state']
EDGE_BP, PIECE_BP = 2000, 5000       # how near the region's edge an alignment has to come, the least of a second sequence that counts
RESIDUES = {'c.440': (147, 'GGC', 'GAC'), 'c.472': (158, 'TAC', 'CAC'), 'c.608': (203, 'TTT', 'TCT'), 'c.700': (234, 'CGA', 'TGA')}
web = lambda s3: re.sub(r'^s3://([^/]+)/', r'https://s3-us-west-2.amazonaws.com/\1/', s3)


def fetch(url):
    for attempt in range(4):
        try: return urllib.request.urlopen(url, timeout=120).read()
        except urllib.error.HTTPError: raise
        except OSError:
            if attempt == 3: raise


def cached(cache, name, make):
    path = f'{cache}/{name}'
    if not os.path.exists(path):
        body = make(); part = f'{path}.{os.getpid()}'; Path(part).write_text(body); os.replace(part, path)
    return Path(path).read_text()


def reference(cache):
    url = f'https://api.genome.ucsc.edu/getData/sequence?genome=hg38;chrom=chr1;start={REGION[0]};end={REGION[1]}'
    return Reference(cached(cache, 'GRCh38.fa', lambda: f">q\n{json.loads(fetch(url))['dna'].upper()}\n").split('\n')[1])


def populations(cache):
    """Each person's 1000 Genomes population, as HPRC gives it; '.' for the few with none"""
    text = cached(cache, 'hprc_release2_sample_metadata.csv', lambda: fetch(f'{HPRC}/sample/hprc_release2_sample_metadata.csv').decode())
    return {r['sample_id']: r['population_abbreviation'].replace('N/A', '.') for r in csv.DictReader(text.splitlines())}


def index(cache, path, column='location'):
    """One of HPRC's data tables: haplotype -> the file it names"""
    text = cached(cache, os.path.basename(path), lambda: fetch(f'{HPRC}/{path}').decode())
    return {f"{r['sample_id']}#{r['haplotype']}": web(r[column]) for r in csv.DictReader(text.splitlines())}


def liftRegion(chain):
    """Where a chain file puts REGION: for each sequence, the part of it there and the part of REGION that part has"""
    lo, hi = REGION; out = {}; head = None
    for line in chain.splitlines():
        c = line.split()
        if not c: continue
        if c[0] == 'chain':
            t, tsize, ta, q, qsize, qstrand, qa, qb = c[2], int(c[3]), int(c[5]), c[7], int(c[8]), c[9], int(c[10]), int(c[11])
            turned = qstrand == '-'; span = (qsize - qb, qsize - qa) if turned else (qa, qb)
            head = q == 'chr1' and span[0] < hi and span[1] > lo; tat, qat = ta, qa
            continue
        if not head: continue
        n = int(c[0]); a, b = (qsize - qat - n, qsize - qat) if turned else (qat, qat + n); x, y = max(a, lo), min(b, hi)
        if x < y:
            s = tat + (b - y if turned else x - a); p = out.setdefault((t, turned), dict(size=tsize, start=s, end=s, over=[x, y], bp=0))
            p.update(start=min(p['start'], s), end=max(p['end'], s + y - x), over=[min(p['over'][0], x), max(p['over'][1], y)], bp=p['bp'] + y - x)
        if len(c) == 3: tat += n + int(c[1]); qat += n + int(c[2])
    return [dict(sequence=t, turned=turned, **p) for (t, turned), p in out.items() if p['bp'] >= PIECE_BP]


def stretches(cache, who, chains):
    """The haplotype's stretch, or its several where it is split, in GRCh38's order. A sequence that ends inside is read to its end."""
    name = who.replace('#', '.')
    found = json.loads(cached(cache, f'{name}.lift.json', lambda: json.dumps(liftRegion(gzip.decompress(fetch(chains[who])).decode()))))
    for p in found:
        low, high = p['over'][0] - REGION[0] > EDGE_BP, REGION[1] - p['over'][1] > EDGE_BP
        if p['turned']: low, high = high, low
        p['open'] = low or high; p['start'], p['end'] = 0 if low else p['start'], p['size'] if high else p['end']
    return sorted(found, key=lambda p: p['over'])


def basesOf(cache, who, place, assembly):
    """The stretch's bases, read from the assembly with its own index"""
    name = who.replace('#', '.'); part = f"{name}.{place['sequence']}.fa"
    def read():
        for end in ('fai', 'gzi'):
            if not os.path.exists(f'{cache}/{name}.{end}'):
                body = fetch(f'{assembly}.{end}'); Path(f'{cache}/{name}.{end}').write_bytes(body)
        where = f"{who}#{place['sequence']}:{place['start'] + 1}-{place['end']}"
        run = subprocess.run(['samtools', 'faidx', '--fai-idx', f'{cache}/{name}.fai', '--gzi-idx', f'{cache}/{name}.gzi', assembly, where], capture_output=True, text=True, cwd=cache, check=True)
        return f'>{where}\n' + ''.join(run.stdout.split('\n')[1:]).upper() + '\n'
    bases = cached(cache, part, read).split('\n')[1]; want = place['end'] - place['start']
    assert len(bases) == want, f'{who}: {len(bases)} bases of {want}'
    return bases


def count(ref, who, places, reads):
    """The haplotype's row. places and reads: its stretches and their bases"""
    row = dict(haplotype=who, sequence=','.join(p['sequence'] for p in places), start=','.join(str(p['start']) for p in places), end=','.join(str(p['end']) for p in places),
               strand=','.join('+-'[p['turned']] for p in places), gap_bp=sum(b.count('N') for b in reads))
    why, genes, at, fcgr3, exon3, fcgr2 = [], [], [], [], [], []
    if len(places) != 1 or places[0]['open']: why.append(f"the stretch is split over {len(places)} sequences" if len(places) > 1 else 'the sequence ends inside the stretch')
    if row['gap_bp']: why.append(f"a gap of {row['gap_bp']} bp")
    for p, bases in zip(places, reads):
        try: found, _ = findGenes(ref, bases, open_ends=bool(why))
        except Unclear as e: why.append(str(e)); continue
        for g in found[::-1] if p['turned'] else found:
            strand = g['strand'] if not p['turned'] else '+-'['-+'.index(g['strand'])]
            genes.append(g['name'] + ('' if strand == GENES[g['gene']][3] else ' turned')); at.append(f"{p['start'] + g['start']}-{p['start'] + g['end']}")
            if g['family'] == 'FCGR3': fcgr3.append(f"{g['name']}:{g['told']['bases']}"); exon3.append(g['told']['exon3'])
            if g['family'] == 'FCGR2': fcgr2.append(f"{g['name']}:{g['told']['c818']}")
        genes.append('|'); at.append('|')
    if any(g.startswith(MIXED) for g in genes): why.append(f'{MIXED}: neither FCGR3A nor FCGR3B')
    said = lambda v: '; '.join(v).strip('; |').replace('; |; ', ' | ') or '.'
    return dict(row, genes=said(genes), at=said(at), fcgr3='; '.join(fcgr3) or '.', exon3=' '.join(exon3) or '.', fcgr2='; '.join(fcgr2) or '.', state='; '.join(why) or 'counted')


def rowOf(asked):
    cache, ref, who, chains, assembly, population = asked; places = stretches(cache, who, chains)
    return dict(count(ref, who, places, [basesOf(cache, who, p, assembly[who]) for p in places]), population=population[who.split('#')[0]])


def main(cache, part='1/1'):
    os.makedirs(cache, exist_ok=True); ref = reference(cache); assert siteCodons(ref) == RESIDUES, siteCodons(ref)
    assembly = index(cache, 'assemblies_release2_v1.0.index.csv', 'assembly'); chains = index(cache, 'annotation/chains/chains_to_grch38_mc_hprc_r2_v1.0.index.csv')
    population = populations(cache); everyone = sorted(chains); i, n = map(int, part.split('/'))
    with ProcessPoolExecutor(3 if n == 1 else 1) as pool: rows = list(pool.map(rowOf, [(cache, ref, who, chains, assembly, population) for who in everyone[i - 1::n]]))
    if n > 1: return print(part, 'read')
    with open(TABLE, 'w') as f:
        f.write('\t'.join(COLUMNS) + '\n')
        for r in rows: f.write('\t'.join(str(r[k]) for k in COLUMNS) + '\n')
    out = [r for r in rows if r['state'] != 'counted']; print(len(rows), 'haplotypes,', len(rows) - len(out), 'counted')
    for r in out: print(' ', r['haplotype'], r['state'])


if __name__ == '__main__': main(*sys.argv[1:])
