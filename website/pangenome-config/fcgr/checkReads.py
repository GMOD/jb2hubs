#!/usr/bin/env python3
"""Asks each haplotype's reads about its row of haplotypes.tsv, and writes reads.tsv.

usage: checkReads.py <cache dir> [part/parts]      needs samtools; run countHaplotypes.py first. Downloads about 1.2 GB
and keeps 60 MB. With a part it only fills the cache for that share of the haplotypes.

For every haplotype, from HPRC's own assembly checks, over FCGR2A to FCGR2B and 10 kb either side:
- errors: what Flagger calls on HiFi reads and on ONT reads, and what NucFlag calls. NucFlag's HET is no error: it marks
  a second base in the reads, and is in its own column, second_base_bp. HPRC checked every haplotype but HG002's two.
- hifi_placed, ont_placed: the share of the stretch where 4 or more reads place with mapping quality 10 or more.

For the haplotypes without FCGR3A or without FCGR3B, NA18940#1 with its mixed gene among them, from the reads HPRC aligned to the person's two assembled haplotypes:
- ont_across: ONT reads, each one molecule, that run without a break from the last FCGR3A to the last exon of FCGR2B, or
  from exon 3 of FCGR2A to the first FCGR3B. That is across the place where the missing gene would be.
- sites: at each FCGR3 gene's four telling bases, the HiFi reads with the assembly's base, of those there. A gene left out
  of the assembly would put its reads on the one that is there, with the other gene's bases.
- depth: HiFi depth from FCGR2A to FCGR2B over the depth in the 20 kb either side. Reads of a gene left out would raise it.
"""
import csv, io, json, os, re, struct, subprocess, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from countHaplotypes import HERE, HPRC, TABLE, cached, fetch, index, reference, web
from fcgrGenes import MIXED, PIECES, SITES, findGenes, placeOf

OUT = f'{HERE}/reads.tsv'; QC = 'assembly_qc'; AROUND, LEAST_MAPQ, BREAK_BP = 10000, 10, 1000; UNCHECKED = 'not checked by HPRC'
CALLS = {'flagger_hifi': 'flagger/flagger_hifi_v0.1.csv', 'flagger_ont': 'flagger/flagger_ont_v0.1.1.csv', 'nucflag': 'nucflag/nucflag_pre_release_v0.2.index.csv'}
PLACED = {'hifi_placed': 'flagger/flagger_hifi_mappable_regions_v0.1.csv', 'ont_placed': 'flagger/flagger_ont_mappable_regions_v0.1.1.csv'}
BAMS = {'hifi': 'flagger/flagger_hifi_processing_metadata_v0.1.csv', 'ont': 'flagger/flagger_ont_processing_metadata_v0.1.csv'}
COLUMNS = ['haplotype', 'sequence', 'start', 'end', 'errors', 'second_base_bp', 'hifi_placed', 'ont_placed', 'ont_across', 'sites', 'depth']


def spans(row):
    """The stretch each sequence of the row is asked about: its genes and AROUND either side"""
    names, at = ([part.split('; ') for part in row[k].split(' | ')] for k in ('genes', 'at')); out = []
    for seq, size, places in zip(row['sequence'].split(','), row['end'].split(','), at if len(at) == len(row['sequence'].split(',')) else []):
        p = [tuple(map(int, x.split('-'))) for x in places]; out.append((seq, max(0, min(p)[0] - AROUND), min(int(size), max(b for _, b in p) + AROUND)))
    return out


def lines(cache, who, kind, url, places):
    """The lines of one of HPRC's bed files that touch the places; only these are kept"""
    def read():
        text = fetch(url).decode(); seen = [l.split('\t') for l in text.splitlines() if l.count('\t') >= 2]
        assert any(l[0].startswith(f'{who}#') for l in seen), f'{url} is not of {who}'
        return ''.join('\t'.join(l[:4]) + '\n' for l in seen for s, a, b in places if l[0] == f'{who}#{s}' and int(l[1]) < b and int(l[2]) > a)
    for l in cached(cache, f"{who.replace('#', '.')}.{kind}.bed", read).splitlines():
        c = l.split('\t')
        for s, a, b in places:
            if c[0] == f'{who}#{s}': yield s, max(a, int(c[1])), min(b, int(c[2])), c[3] if len(c) > 3 else ''


def cutIndex(url, wanted, sequences, path):
    """A BAM's index cut down to one sequence, read from the web only as far as that: whole, the ONT ones are 30 MB each"""
    if os.path.exists(path): return
    with urllib.request.urlopen(url, timeout=120) as body:
        f = io.BufferedReader(body, 1 << 20); need = lambda n: f.read(n) if n else b''
        out = [need(4)]; assert out[0] == b'BAI\1', url
        n = struct.unpack('<i', need(4))[0]; assert n == sequences, f'{url}: {n} sequences, {sequences} in the BAM'; out.append(struct.pack('<i', n))
        for i in range(wanted + 1):
            one = [need(4)]
            for _ in range(struct.unpack('<i', one[0])[0]):
                head = need(8); one += [head, need(16 * struct.unpack('<Ii', head)[1])]
            head = need(4); one += [head, need(8 * struct.unpack('<i', head)[0])]
            out += one if i == wanted else [struct.pack('<ii', 0, 0)]
        out += [struct.pack('<ii', 0, 0)] * (n - wanted - 1)
    Path(path).write_bytes(b''.join(out))


def sliceReads(cache, who, kind, record, seq, a, b):
    """The reads over a place, as a small BAM of its own"""
    name = f"{who.replace('#', '.')}.{kind}"; path = f'{cache}/{name}.bam'
    if not os.path.exists(path):
        bam = web(record['bam']); header = subprocess.run(['samtools', 'view', '-H', bam], capture_output=True, text=True, cwd=cache, check=True).stdout
        names = re.findall(r'^@SQ\t.*?SN:(\S+)', header, re.M); cutIndex(web(record['bai']), names.index(f'{who}#{seq}'), len(names), f'{cache}/{name}.bai')
        subprocess.run(['samtools', 'view', '-b', '-X', '-F', '0x900', '-o', f'{path}.part', bam, f'{cache}/{name}.bai', f'{who}#{seq}:{a + 1}-{b}'], cwd=cache, check=True)
        os.replace(f'{path}.part', path); subprocess.run(['samtools', 'index', path], check=True)
    return path


def across(bam, a, b):
    """The reads whose one alignment holds a to b with no break of BREAK_BP inside"""
    n = 0
    for c in (l.split('\t', 9) for l in subprocess.run(['samtools', 'view', '-q', str(LEAST_MAPQ), bam], capture_output=True, text=True, check=True).stdout.splitlines()):
        ops = [(int(k), o) for k, o in re.findall(r'(\d+)([MIDNSHP=X])', c[5])]; start = int(c[3]) - 1; end = start + sum(k for k, o in ops if o in 'MDN=X'); at = start; broken = False
        for k, o in ops:
            broken |= o in 'ID' and k >= BREAK_BP and a < at < b
            if o in 'MDN=X': at += k
        n += start <= a and end >= b and not broken
    return n


def sites(bam, name, places):
    """At each place, the reads with the base given, of all there"""
    out = []
    for at, base in places:
        run = subprocess.run(['samtools', 'mpileup', '-Q', '0', '-q', '0', '-A', '-B', '-r', f'{name}:{at + 1}-{at + 1}', bam], capture_output=True, text=True, check=True).stdout.split('\t')
        reads = re.sub(r'\^.|\$', '', run[4]) if len(run) > 4 else ''
        while (m := re.search(r'[+-](\d+)', reads)): reads = reads[:m.start()] + reads[m.end() + int(m[1]):]
        out.append(f'{reads.upper().count(base)}/{len(reads)}')
    return ' '.join(out)


def depth(bam, name, a, b):
    run = subprocess.run(['samtools', 'depth', '-a', '-r', f'{name}:{a + 1}-{b}', bam], capture_output=True, text=True, check=True).stdout.splitlines()
    return sum(int(l.rsplit('\t', 1)[1]) for l in run) / (b - a)


def askReads(cache, row, bams):
    """The three columns of a haplotype that lacks FCGR3A or FCGR3B"""
    who = row['haplotype']; seq = row['sequence']; start = int(row['start']); name = f'{who}#{seq}'; ref = reference(cache)
    bases = cached(cache, f"{who.replace('#', '.')}.{seq}.fa", None).split('\n')[1]; found = findGenes(ref, bases)[0]
    at = lambda g, p: start + placeOf(g, p); first, last = found[0], found[-1]; turned = row['strand'] == '-'
    if turned: first, last = last, first
    threes = [g for g in found if g['family'] == 'FCGR3']; threes = threes[::-1] if turned else threes
    if 'FCGR3B' not in row['genes']: ends = [threes[-1]['start'] + start, threes[-1]['end'] + start, at(last, PIECES['tailB']['FCGR2B'][0]), at(last, PIECES['tailB']['FCGR2B'][1] - 1)]
    else: ends = [at(first, PIECES['head']['FCGR2A' ][0]), at(first, PIECES['head']['FCGR2A'][1] - 1), threes[0]['start'] + start, threes[0]['end'] + start]
    a, b = min(g['start'] for g in found) + start, max(g['end'] for g in found) + start; lo, hi = max(start, a - 20000), min(int(row['end']), b + 20000)
    hifi, ont = (sliceReads(cache, who, k, bams[k][who.split('#')[0]], seq, lo, hi) for k in ('hifi', 'ont'))
    told = [sites(hifi, name, [(at(g, s[g['gene'] == 'FCGR3B']), bases[placeOf(g, s[g['gene'] == 'FCGR3B'])]) for s in SITES.values()]) for g in threes]
    flank = (depth(hifi, name, lo, a) + depth(hifi, name, b, hi)) / 2
    return dict(ont_across=across(ont, min(ends), max(ends)), sites='; '.join(told), depth=f'{depth(hifi, name, a, b) / flank:.2f}')


def main(cache, part='1/1'):
    rows = list(csv.DictReader(open(TABLE), delimiter='\t')); i, n = map(int, part.split('/'))
    files = {k: index(cache, f'{QC}/{v}') for k, v in {**CALLS, **PLACED}.items()}
    bams = {k: {r['sample_id']: r for r in csv.DictReader(cached(cache, os.path.basename(v), lambda: fetch(f'{HPRC}/{QC}/{v}').decode()).splitlines())} for k, v in BAMS.items()}
    def one(row):
        who = row['haplotype']; places = spans(row); size = sum(b - a for _, a, b in places); out = {k: row[k] for k in COLUMNS[:1]}
        out.update({k: ','.join(str(p[j]) for p in places) for j, k in enumerate(COLUMNS[1:4])})
        if any(who not in f for f in files.values()): return {**out, 'errors': UNCHECKED, **{k: '.' for k in COLUMNS[5:]}}
        told = [(k, *l) for k in CALLS for l in lines(cache, who, k, files[k][who], places)]
        out['errors'] = '; '.join(f'{k} {what} {s}:{a}-{b}' for k, s, a, b, what in told if what != 'HET') or '.'; out['second_base_bp'] = sum(b - a for _, _, a, b, what in told if what == 'HET')
        for k in PLACED: out[k] = f'{sum(b - a for _, a, b, _ in lines(cache, who, k, files[k][who], places)) / size:.3f}'
        lacks = (row['state'] == 'counted' or MIXED in row['genes']) and ('FCGR3A' not in row['genes'] or 'FCGR3B' not in row['genes'])
        return {**out, **(askReads(cache, row, bams) if lacks else dict(ont_across='.', sites='.', depth='.'))}
    with ThreadPoolExecutor(3 if n == 1 else 1) as pool: told = list(pool.map(one, rows[i - 1::n]))
    if n > 1: return print(part, 'read')
    with open(OUT, 'w') as f:
        f.write('\t'.join(COLUMNS) + '\n')
        for r in told: f.write('\t'.join(str(r[k]) for k in COLUMNS) + '\n')
    print(len(told), 'haplotypes,', sum(r['errors'] == '.' for r in told), 'with no error called,', sum(r['errors'] == UNCHECKED for r in told), UNCHECKED)


if __name__ == '__main__': main(*sys.argv[1:])
