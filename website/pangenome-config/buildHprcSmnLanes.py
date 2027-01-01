#!/usr/bin/env python3
"""The lanes the human page opens at SMN: GRCh38 and one haplotype of each common arrangement of SMN1 and SMN2.

usage: buildHprcSmnLanes.py <windows dir>      needs minimap2; downloads what <windows dir> lacks

Writes hprc-grch38/smn.paf, a gene BED for each assembly and an assembly check BED for each haplotype, the tracks that
read them in hprc-grch38.json, and the page's rows, ../src/pangenome/pangenomeSmnRows.ts. Run oxfmt on the rows after it.

Each row is one assembly from MARVELD2 to BDP1, which have one copy each on every row, with 30 kb either side.
An SMN gene is SMN1 or SMN2 by one base of exon 7, C or T. CAT's names are not used: it calls 59 genes SMN2 that are SMN1.
smn/haplotypes.tsv has the genes of every haplotype whose region is on one sequence, read from the sequence by
smn/countHaplotypes.py. The counts are its rows with no gap. This reads the four it draws again, and stops where the two
disagree.

The assembly check is HPRC's: green where HiFi reads place uniquely and neither Flagger nor NucFlag calls an error,
gray where reads do not place uniquely, orange where one of them calls an error.

The PAF joins each row to the next. The region is repeats that match each other many times over, so each stretch is
joined once, to its longest match, and a match under 75 kb is left out. That is a way to draw it, not a finding.

It stops on an SMN gene it cannot name, an exon 7 outside the genes it draws, a gap in the sequence, a flanking gene
without exactly one whole copy or not joined to itself, and an error called over a gene.
"""
import csv, json, os, re, sys, urllib.request
from copyLanes import align, flip, gene_line, genbank_length, window

WINDOWS = sys.argv[1]
HERE = os.path.dirname(os.path.abspath(__file__)); OUT = f'{HERE}/hprc-grch38'
HG38_CHR5_BP = 181538259
EXON7 = re.compile('GGTTT([CT])AGACAAAATCAAAAAGAAGGAAGG')
NAMES = {'C': 'SMN1', 'T': 'SMN2', '': 'SMN, no exon 7'}
GENES = {'SMN': (70925086, 70953015), 'MARVELD2': (69415115, 69444330), 'BDP1': (71455650, 71567820)}  # GRCh38 chr5, 0-based; SMN by SMN1
FLANK = 30000
ROWS = [  # assembly, haplotype, sequence, the stretch read (0-based), what the row is called
    ('hg38', 'GRCh38', 'chr5', 69385115, 71597820, 'Reference genome'),
    ('HG00099.1', 'HG00099#1', 'CM087318.1', 69959599, 71327709, 'SMN1 alone'),
    ('HG02984.1', 'HG02984#1', 'CM098790.1', 70568813, 72364243, 'SMN2 and SMN1'),
    ('HG02486.2', 'HG02486#2', 'CM088218.1', 71956546, 73948795, 'SMN1 twice'),
    ('HG00733.1', 'HG00733#1', 'CM099629.1', 69674004, 71739285, 'SMN1 and an SMN gene without exon 7'),
]
COUNTED = [r for r in csv.DictReader(open(f'{HERE}/smn/haplotypes.tsv'), delimiter='\t') if r['gap_bp'] == '0']  # a gap can hide a gene
kinds = lambda genes: sorted(g[:-1] for g in genes.split())          # SMN1, SMN2 or SMNx, which has no exon 7, less its direction
S3 = 'https://s3-us-west-2.amazonaws.com/human-pangenomics/submissions'
QC = f'{S3}/ca366a13-5bad-487b-8a57-97344e9aa0e4--HPRC_RELEASE_2_SUPPLEMENTARY_ASSEMBLY_QC'
NUCFLAG = f'{S3}/5E9D3123-C9D3-47D4-8BB7-D82FF0DC84EA--HPRC_R2_QC_NUCFLAG'
READS = {  # how HPRC names each: its HiFi reads, its ONT reads, the assembly
    'HG00099.1': ('hifi_DC', 'R941', 'hap1'), 'HG02984.1': ('hifi', 'R941', 'pat'),
    'HG02486.2': ('hifi_DC', 'R941', 'mat'), 'HG00733.1': ('hifi', 'R941', 'pat'),
}
SPLIT_BP, LEAST_BP, BIN_BP = 5000, 75000, 100        # an indel that cuts a match in two, the least match drawn, the grain a stretch is taken at


class Row:
    def __init__(self, assembly, haplotype, seq, start, end, called):
        self.assembly, self.haplotype, self.seq, self.start, self.end, self.called = assembly, haplotype, seq, start, end, called
        self.size = HG38_CHR5_BP if assembly == 'hg38' else genbank_length(WINDOWS, seq, f'{OUT}/{assembly}.chrom.sizes', seq)
        self.pansn = f'{"GRCh38#0" if assembly == "hg38" else haplotype}#{seq}'
        self.bases = window(WINDOWS, 'hg38', seq, start, end)    # stops on a gap

    def find_genes(self, dna):
        """Each gene the row holds: where, its name, its strand"""
        smn = []
        for h in align(dna['SMN'], self.bases, '-N', '50', '-p', '0.5'):
            # the gene without exon 7 aligns in two, its first 23 kb and its last 1 kb
            if h['bp'] >= 0.7 * len(dna['SMN']) and h['match'] >= 0.98 * h['bp']: smn.append((*h['t'], h['strand']))
        for a, b, strand in sorted(smn):
            here = self.bases[a:b]; base = EXON7.findall(here if strand == '+' else flip(here))
            assert len(base) < 2, f'{self.assembly}: an SMN gene with {len(base)} exons 7'
            yield a, b, NAMES[''.join(base)], strand
        for name in ('MARVELD2', 'BDP1'):
            whole = [h for h in align(dna[name], self.bases, '-N', '50', '-p', '0.5') if h['bp'] >= 0.95 * len(dna[name])]
            assert len(whole) == 1 and whole[0]['strand'] == '+', f'{self.assembly}: {len(whole)} whole copies of {name}'
            yield *whole[0]['t'], name, '+'

    def read_genes(self, dna):
        self.genes = sorted(self.find_genes(dna)); self.smn = [g for g in self.genes if g[2].startswith('SMN')]
        ends = [g for g in self.genes if not g[2].startswith('SMN')]; self.edges = {g[2]: g for g in ends}
        assert self.genes[0] == self.edges['MARVELD2'] and self.genes[-1] == self.edges['BDP1'], f'{self.assembly}: {self.genes}'
        assert abs(self.genes[0][0] - FLANK) < 100 and abs(len(self.bases) - self.genes[-1][1] - FLANK) < 100, f'{self.assembly}: its stretch is not the two genes and {FLANK} bp'
        assert all(a[1] < b[0] for a, b in zip(self.genes, self.genes[1:])), f'{self.assembly}: genes overlap'
        inside = sum(g[2] != NAMES[''] for g in self.smn); whole = len(EXON7.findall(self.bases)) + len(EXON7.findall(flip(self.bases)))
        assert inside == whole, f'{self.assembly}: {whole} exons 7 on the row and {inside} in the genes drawn'


def called(row, source, url):
    """HPRC's intervals on the row, in the row's own positions"""
    path = f'{WINDOWS}/{row.assembly}.{source}.bed'
    if not os.path.exists(path):
        open(path, 'wb').write(urllib.request.urlopen(url, timeout=60).read())
    lines = [l.split('\t') for l in open(path).read().split('\n') if '\t' in l]
    # a chromosome no error is called on is in no error file, but its reads are placed somewhere
    named = [l[0] for l in lines]; assert any(n == row.pansn if source == 'mappable' else n.startswith(f'{row.haplotype}#') for n in named), f'{path} is not of {row.pansn}'
    return [(max(int(l[1]), row.start) - row.start, min(int(l[2]), row.end) - row.start, l[3] if len(l) > 3 else '')
            for l in lines if l[0] == row.pansn and int(l[1]) < row.end and int(l[2]) > row.start]

def assembly_check(row):
    """The whole row as stretches the reads support, cannot be placed on, or show an error in"""
    who, hap = row.haplotype.split('#'); hifi, ont, asm = READS[row.assembly]; flagger = f'{QC}/{who}/hprc_r2/assembly_qc/hmm_flagger/v1.2.0'
    tail = 'minimap2_2.28.corrected.downsample_1.0'; model = 'hmm_flagger_v1.2.0_prediction.conservative.canonical.no_Hap'
    placed = called(row, 'mappable', f'{flagger}_hifi/{who}.{hifi}_{tail}.mapq_ge_10.cov_ge_4.mappable.hap{hap}.bed')
    errors = (called(row, 'flagger-hifi', f'{flagger}_hifi/{who}.{hifi}_{tail}.{model}.hap{hap}.bed') +
              called(row, 'flagger-ont', f'{flagger}_ont/{who}.{ont}_{tail}.{model}.hap{hap}.bed') +
              [c for c in called(row, 'nucflag', f'{NUCFLAG}/{who}/hprc_r2/assembly_qc/nucflag/v0.3.3_hifi/{who}_{asm}_hprc_r2_v1.0.1.nucflag.bed') if c[2] != 'HET'])
    for a, b, name, _ in row.genes: assert not any(x < b and y > a for x, y, _ in errors), f'{row.assembly}: an error is called over {name}'
    cuts = sorted({0, len(row.bases), *(p for a, b, _ in placed + errors for p in (a, b))}); within = lambda a, spans: any(x <= a < y for x, y, _ in spans)
    out = []
    for a, b in zip(cuts, cuts[1:]):
        says = 'possible error' if within(a, errors) else 'reads agree' if within(a, placed) else 'reads cannot be placed'
        if out and out[-1][2] == says: out[-1][1] = b
        else: out.append([a, b, says])
    return out


def pieces(h):
    """An alignment's stretches, cut where one side alone runs SPLIT_BP or more, each as its own start, end and steps"""
    q, t = (h['q'][0], h['t'][0]) if h['strand'] == '+' else (h['q'][1], h['t'][0]); step = 1 if h['strand'] == '+' else -1; steps = []
    for n, o in h['cigar']:
        if o in 'ID' and n >= SPLIT_BP:
            if steps: yield steps
            steps = []
        else: steps.append((q, t, n, o))
        q += step * n * (o != 'D'); t += n * (o != 'I')
    if steps: yield steps

def joined(upper, lower):
    """Ribbons from one row to the next, each stretch of either in one at most"""
    found = [(h['strand'], s) for h in align(upper.bases, lower.bases, '-N', '50', '-p', '0.1') for s in pieces(h)]
    def ends(strand, steps):
        (q0, t0, *_), (q, t, n, o) = steps[0], steps[-1]; step = 1 if strand == '+' else -1
        q1 = q + step * n * (o != 'D'); return (min(q0, q1), max(q0, q1)), (t0, t + n * (o != 'I'))
    def holds(strand, steps, slack=500):
        """Whether it joins a gene at either end of the rows, which every row has once, to itself"""
        (a, b), (c, d) = ends(strand, steps)
        return strand == '+' and any(a <= u[0] + slack and b >= u[1] - slack and c <= l[0] + slack and d >= l[1] - slack
                                     for u, l in ((upper.edges[n], lower.edges[n]) for n in upper.edges))
    found.sort(key=lambda f: (not holds(*f), -sum(n for *_, n, o in f[1] if o == '=')))
    used_q, used_t, out = set(), set(), []
    for strand, steps in found:
        step = 1 if strand == '+' else -1; run, runs = [], []
        for q, t, n, o in steps:
            while n:
                k = min(n, BIN_BP) if o in '=X' else n
                # going backwards the next base is the one before
                if (q if step > 0 else q - 1) // BIN_BP in used_q or t // BIN_BP in used_t: runs.append(run); run = []
                else: run.append((q, t, k, o))
                q += step * k * (o != 'D'); t += k * (o != 'I'); n -= k
        for run in runs + [run]:
            if not run: continue
            q, t = ends(strand, run)
            if q[1] - q[0] < LEAST_BP: continue
            used_q.update(range(q[0] // BIN_BP, q[1] // BIN_BP + 1)); used_t.update(range(t[0] // BIN_BP, t[1] // BIN_BP + 1))
            out.append((q, t, strand, sum(k for *_, k, o in run if o == '='), sum(k for *_, k, _ in run), holds(strand, run)))
    for name in upper.edges:
        u, l = upper.edges[name], lower.edges[name]
        assert any(q[0] <= u[0] + 500 and q[1] >= u[1] - 500 and t[0] <= l[0] + 500 and t[1] >= l[1] - 500 for q, t, *_ in out), f'{upper.assembly} to {lower.assembly}: {name} is not joined'
    return sorted(out)


rows = [Row(*r) for r in ROWS]; out = lambda n: open(f'{OUT}/{n}', 'w')
ref = rows[0]; dna = {n: ref.bases[a - ref.start:b - ref.start] for n, (a, b) in GENES.items()}
for r in rows: r.read_genes(dna)
with out('smn.paf') as f:
    for u, l in zip(rows, rows[1:]):
        for q, t, strand, match, bp, _ in joined(u, l):
            f.write('\t'.join(map(str, [u.pansn, u.size, u.start + q[0], u.start + q[1], strand, l.pansn, l.size, l.start + t[0], l.start + t[1], match, bp, 60])) + '\n')
for r in rows:
    with out(f'{r.assembly}.smn-genes.bed') as f:
        for a, b, name, strand in r.genes: f.write(gene_line(r.seq, [(r.start + a, r.start + b)], name, strand))
checks = {r.assembly: assembly_check(r) for r in rows[1:]}
for r in rows[1:]:
    with out(f'{r.assembly}.smn-check.bed') as f:
        for a, b, says in checks[r.assembly]: f.write('\t'.join(map(str, [r.seq, r.start + a, r.start + b, says])) + '\n')

names = [r.assembly for r in rows]
def label(r):
    if r.assembly == 'hg38': return r.called
    said = {c['haplotype']: c for c in COUNTED}[r.haplotype]; read = ' '.join(('SMNx' if n == NAMES[''] else n) + s for _, _, n, s in r.smn)
    assert (said['sequence'], said['genes']) == (r.seq, read), f'{r.assembly}: the table has {said} and its sequence {read}'
    return f"{r.called}: {sum(kinds(c['genes']) == kinds(read) for c in COUNTED)} of {len(COUNTED)} chromosomes"
bed = lambda kind, what, r: dict(type='FeatureTrack', trackId=f'{r.assembly}_smn_{kind}', name=f'{what} ({r.haplotype})', assemblyNames=[r.assembly], adapter=dict(type='BedAdapter', uri=f'{r.assembly}.smn-{kind}.bed'))
tracks = [bed('genes', 'SMN1 and SMN2, named by exon 7', r) for r in rows] + [bed('check', 'Whether reads support the assembly at SMN', r) for r in rows[1:]]
tracks.append(dict(type='SyntenyTrack', trackId='hprc_smn_copies', name='SMN1 and SMN2: GRCh38 and one haplotype of each common arrangement', assemblyNames=names,
    adapter=dict(type='PAFAdapter', uri='smn.paf', assemblyNames=names, assemblyNameToPanSN={r.assembly: r.pansn.rsplit('#', 1)[0] for r in rows}),
    displays=[dict(type='MultiWaySyntenyDisplay', displayId='hprc_smn_copies-MultiWaySyntenyDisplay',
        rows=dict(labels={rows[0].assembly: label(rows[0])},
            # a row is aligned to the row above alone, so the display cannot place those under the second by itself
            spans={r.assembly: f"{r.seq}:{r.start + 1}-{r.end}" for r in rows}),
        laneGeneTracks=['{assembly}_smn_genes'],
        laneTracks=[dict(name='', tracks=['{assembly}_smn_check'], height=8, marks=[dict(mark='rect', encoding=dict(color=dict(field='name', legend=dict(title='Do reads support the assembly?'),
            scale=dict(type='ordinal', domain=['reads agree', 'reads cannot be placed', 'possible error'], range=['#8fc79a', '#cfd3d7', '#f08c00']))))])],
        encoding=dict(color=dict(field='name', scale=dict(type='ordinal', domain=list(NAMES.values()), range=['#d6431f', '#1f6fd6', '#8a5cc4'], unknown='#9aa0a6'))), axis=dict(show=False),
        ribbons=dict(encoding=dict(color=dict(field='strand', scale=dict(domain=['1', '-1'], names=['Aligns in the same direction', 'Aligns in the opposite direction'], range=['tomato', 'cornflowerblue'])))))]))
config = json.load(open(f'{HERE}/hprc-grch38.json'))
config['tracks'] = [t for t in config['tracks'] if '_smn_' not in t['trackId']] + tracks
json.dump(config, open(f'{HERE}/hprc-grch38.json', 'w'), indent=2)
with open(f'{HERE}/../src/pangenome/pangenomeSmnRows.ts', 'w') as f:
    f.write("// Generated by pangenome-config/buildHprcSmnLanes.py. Do not edit; rerun it.\n\nimport type { LocusRow } from './pangenomeLocusLanes.ts'\n\nexport const SMN_ROWS: LocusRow[] = ")
    json.dump([dict(order=i, name=r.haplotype, label=label(r), contig=r.seq, start=r.start, end=r.end, direction='+', genes=', '.join(g[2] for g in r.smn)) for i, r in enumerate(rows)], f, indent=2)
    f.write('\n')
for r in rows:
    print(r.assembly, r.seq, [(n, s, r.start + a, b - a) for a, b, n, s in r.genes], {} if r is ref else {s: sum(b - a for a, b, x in checks[r.assembly] if x == s) for s in ('reads agree', 'reads cannot be placed', 'possible error')})
