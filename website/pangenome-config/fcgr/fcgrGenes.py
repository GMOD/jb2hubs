"""Finds and names the FCGR2, FCGR3 and HSPA6/7 genes in a stretch of sequence, from its bases alone. Needs minimap2.

A gene is looked for twice, in two ways that share no code, and the two have to agree:
- whole: each of GRCh38's seven genes laid along the stretch by minimap2, 70% or more of it. The best fit gives the place.
- telling pieces: the exons whose bases tell one gene from its copy, searched for over the whole stretch, both strands,
  by exact 16-mers and then base by base. Each has to lie in a whole gene, and each whole gene has to hold its own.

FCGR3A or FCGR3B is told by the four amino acids that differ between them (Nagelkerke 2019, PMC6786274, Figure 4):
residue 147 Gly or Asp, 158 Tyr or His, 203 Phe or Ser, 234 Arg or stop. siteCodons() reads them off GRCh38. A gene that
has some of each is "FCGR3, mixed". Exon 3 tells FCGR3B's alleles NA1, NA2 and SH apart, never the gene: FCGR3A has
NA1's base at some of its sites and NA2's at others, and 15 FCGR3B genes of this panel have FCGR3A's at all six.

FCGR2C is FCGR2B up to exon 6 and FCGR2A from there on, so an FCGR2 gene is named from both ends: exon 3 is FCGR2A's or
FCGR2B's and C's, the last exon is FCGR2B's or FCGR2A's and C's, and residue 273, Leu or Pro, tells FCGR2A's from FCGR2C's.
The rest of the last exon, which codes for nothing, has to say the same of FCGR2A and of a fusion. In one FCGR2C, HG03098#1's
first, it is FCGR2A's; that gene codes for FCGR2C to its end and keeps the name. Two fusions are named, head first:
FCGR2A/FCGR2C, left where a copy with FCGR3A was lost, and FCGR2C/FCGR2A, left where one was gained. Exon 3 does not tell FCGR2C from FCGR2B.
"""
import re, subprocess, tempfile
from pathlib import Path

REGION = (161475456, 161708654)      # GRCh38 chr1, 0-based like every place here: FCGR2A to FCGR2B, 30 kb either side
GENES = {                            # RefSeq's, by family, but FCGR2C to its stop codon, where RefSeq runs on to 161601220
    'FCGR2A': ('FCGR2', 161505456, 161519829, '+'), 'FCGR2C': ('FCGR2', 161581339, 161599803, '+'), 'FCGR2B': ('FCGR2', 161663142, 161678654, '+'),
    'HSPA6': ('HSPA', 161524539, 161526894, '+'), 'HSPA7': ('HSPA', 161606171, 161608550, '+'),     # HSPA7 with all that is like HSPA6
    'FCGR3A': ('FCGR3', 161541758, 161549818, '-'), 'FCGR3B': ('FCGR3', 161623195, 161631176, '-'),
}
HSPA7 = (161606290, 161608217)       # the part that is written out and drawn, inside RefSeq's
SITES = {                            # FCGR3's four: the base in FCGR3A and in FCGR3B, and the coding strand's base in each
    'c.440': (161544837, 161626281, 'G', 'A'), 'c.472': (161544805, 161626249, 'T', 'C'),
    'c.608': (161543168, 161624608, 'T', 'C'), 'c.700': (161543076, 161624516, 'C', 'T'),
}
C818 = (161518014, 161599669, 'T', 'C')                      # in FCGR2A and in FCGR2C
CDS = {                              # the coding exons of each FCGR3, in the gene's order
    'FCGR3A': [(161549696, 161549736), (161549010, 161549031), (161548420, 161548678), (161544700, 161544958), (161543011, 161543199)],
    'FCGR3B': [(161631054, 161631094), (161630367, 161630388), (161629777, 161630035), (161626144, 161626402), (161624451, 161624639)],
}                                    # FCGR3B's last runs on past its stop to where FCGR3A's ends
EXON3 = {'c.108': (161548632, 161629989), 'c.114': (161548626, 161629983), 'c.194': (161548546, 161629903), 'c.233': (161548507, 161629864), 'c.244': (161548496, 161629853), 'c.316': (161548424, 161629781)}  # 1-based
ALLELES = {'GCACGG': 'NA1', 'CTGCAA': 'NA2', 'CTGAAA': 'SH'}
PIECES = {                           # the telling pieces: the same stretch of each gene that has it
    'exon4': {'FCGR3A': (161544700, 161544958), 'FCGR3B': (161626144, 161626402)},
    'exon5': {'FCGR3A': (161543011, 161543199), 'FCGR3B': (161624451, 161624639)},
    'head': {'FCGR2A': (161506333, 161506591), 'FCGR2C': (161589561, 161589819), 'FCGR2B': (161671391, 161671649)},
    'tail': {'FCGR2A': (161517974, 161518148), 'FCGR2C': (161599629, 161599803)},
    'tailB': {'FCGR2B': (161677475, 161677649)},
    'hspa': {'HSPA6': (161524929, 161525329), 'HSPA7': (161606561, 161606961)},
}
HOLDS = {'FCGR3': ('exon4', 'exon5'), 'FCGR2': ('head', 'tail'), 'HSPA': ('hspa',)}
WHOLE, PIECE_BP, SEED, UNLIKE = 0.7, 500, 16, 0.08
MIXED, FUSED, BACK = 'FCGR3, mixed', 'FCGR2A/FCGR2C', 'FCGR2C/FCGR2A'    # a fusion by its two ends, head first
COMPLEMENT = str.maketrans('ACGTN', 'TGCAN')
flip = lambda s: s[::-1].translate(COMPLEMENT)


class Unclear(Exception):
    """The two searches disagree, or a gene has no name"""


class Reference:
    """GRCh38's bases over REGION"""
    def __init__(self, bases):
        assert len(bases) == REGION[1] - REGION[0], f'{len(bases)} bases of GRCh38'
        self.bases = bases

    def at(self, start, end, strand='+'):
        b = self.bases[start - REGION[0]:end - REGION[0]]
        return b if strand == '+' else flip(b)


def siteCodons(ref):
    """What the four sites code for, read off GRCh38: site -> (residue, FCGR3A's codon, FCGR3B's)"""
    out = {}
    for name, (a, b, *_) in SITES.items():
        codons = []
        for gene, place in (('FCGR3A', a), ('FCGR3B', b)):
            order = [p for s, e in CDS[gene] for p in range(e - 1, s - 1, -1)]; i = order.index(place)
            assert i + 1 == int(name[2:]), f'{name} is c.{i + 1} in {gene}'
            codons.append(''.join(ref.at(p, p + 1, '-') for p in order[i - i % 3:i - i % 3 + 3]))
        out[name] = (i // 3 + 1, *codons)
    return out


def tellingPieces(ref, bases):
    """Every telling piece in the bases: [kind, start, end, strand, {gene: bases unlike it}], by exact seeds, then base by base"""
    found = []
    for strand, text in (('+', bases), ('-', flip(bases))):
        for kind, by in PIECES.items():
            near = {}
            for gene, (a, b) in by.items():
                want = ref.at(a, b, GENES[gene][3]); starts = {}
                for i in range(0, len(want) - SEED + 1, 6):
                    at = text.find(want[i:i + SEED])
                    while at >= 0:
                        starts[at - i] = starts.get(at - i, 0) + 1; at = text.find(want[i:i + SEED], at + 1)
                for s, seeds in starts.items():
                    if seeds > 1 and 0 <= s and s + len(want) <= len(text):
                        unlike = sum(x != y for x, y in zip(want, text[s:s + len(want)]))
                        if unlike <= UNLIKE * len(want): near.setdefault(s, {})[gene] = unlike
            size = b - a
            for s, unlike in near.items():
                start = s if strand == '+' else len(bases) - s - size
                found.append(dict(kind='tail' if kind == 'tailB' else kind, start=start, end=start + size, strand=strand, unlike=unlike, text=text[s:s + size]))
    return sorted(found, key=lambda p: p['start'])


def alignGenes(ref, bases):
    """GRCh38's seven genes laid along the bases: every match of PIECE_BP or more, with a map from the gene's places to these"""
    with tempfile.TemporaryDirectory() as d:
        Path(f'{d}/q.fa').write_text(''.join(f'>{g}\n{ref.at(a, b)}\n' for g, (_, a, b, _) in GENES.items())); Path(f'{d}/t.fa').write_text(f'>t\n{bases}\n')
        run = subprocess.run(['minimap2', '-t', '1', '-cx', 'asm20', '-N', '100', '-p', '0.1', f'{d}/t.fa', f'{d}/q.fa'], capture_output=True, text=True, check=True)
    for c in (l.split('\t') for l in run.stdout.splitlines()):
        q0, q1, t0, t1 = int(c[2]), int(c[3]), int(c[7]), int(c[8])
        if q1 - q0 >= PIECE_BP:
            tags = {t[:2]: t[5:] for t in c[12:]}; family, a, _, own = GENES[c[0]]
            yield dict(gene=c[0], family=family, start=t0, end=t1, turned=c[4] == '-', strand=own if c[4] == '+' else '+-'['-+'.index(own)], whole=q1 - q0 >= WHOLE * int(c[1]),
                       score=int(tags['AS']), first=a, q=(q0, q1), length=int(c[1]), cigar=tags['cg'])


def placeOf(hit, place):
    """Where a place of the gene lies in the bases, or None where the match leaves it out"""
    want = place - hit['first']
    if hit['turned']: want = hit['length'] - 1 - want
    q = hit['q'][0] if not hit['turned'] else hit['length'] - hit['q'][1]; t = hit['start']
    # minimap2 writes a match on the other strand along the target, so the gene is walked backwards
    for n, op in re.findall(r'(\d+)([MID])', hit['cigar']):
        n = int(n)
        if op == 'M':
            if q <= want < q + n: return t + want - q
            q += n; t += n
        elif op == 'I': q += n
        else: t += n
    return None


def nameFcgr3(four):
    """four: the coding strand's bases at SITES, in order"""
    called = ''.join('A' if b == a else 'B' if b == c else '?' for b, (_, _, a, c) in zip(four, SITES.values()))
    if '?' in called: raise Unclear(f'an FCGR3 gene with the bases {four}')
    return 'FCGR3A' if called == 'AAAA' else 'FCGR3B' if called == 'BBBB' else MIXED


def nameFcgr2(head, tail, c818, like):
    """head: A or B, exon 3's kind. tail: A or B, the last exon's. like: over the rest of the last exon, its bases that are FCGR2A's and FCGR2C's where those differ"""
    if head == 'B' and tail == 'B': return 'FCGR2B'
    if head == 'B' and tail == 'A' and c818 == 'C': return 'FCGR2C'
    if head == 'A' and tail == 'A' and c818 == 'T' and like[0] >= like[1]: return 'FCGR2A'
    if head == 'A' and tail == 'A' and c818 == 'C' and like[1] > like[0]: return FUSED
    if head == 'B' and tail == 'A' and c818 == 'T' and like[0] > like[1]: return BACK
    raise Unclear(f'an FCGR2 gene with head {head}, tail {tail}, {c818} at c.818 and {like} of the last exon')


def nearest(unlike, one, other):
    a, b = (min((unlike[g] for g in group if g in unlike), default=999) for group in (one, other))
    if a == b: raise Unclear(f'a telling piece as near {one} as {other}')
    return a < b


def tailLikeness(ref, bases, hit):
    """Of the last exon's bases past the coding part where FCGR2A and FCGR2C differ, how many here are each one's"""
    start = C818[0] if hit['gene'] == 'FCGR2A' else C818[1]; at = placeOf(hit, start)
    if at is None: return (0, 0)
    a, c = ref.at(C818[0] + 1, C818[0] + 1600), ref.at(C818[1] + 1, C818[1] + 1600); here = bases[at + 1:at + 1600] if hit['strand'] == '+' else flip(bases[at - 1599:at])
    tally = [0, 0]                    # a 21-mer of one that the other lacks, seen or not here
    for i in range(0, 1579):
        x, y = a[i:i + 21], c[i:i + 21]
        tally[0] += x not in c and x in here; tally[1] += y not in a and y in here
    return tuple(tally)


def findGenes(ref, bases, open_ends=False):
    """The genes along the bases, in order, and the telling pieces in no whole gene. Raises Unclear unless the two searches agree.
    open_ends: the stretch ends inside the locus, so it may cut a gene; its pieces are given back and not named."""
    hits = list(alignGenes(ref, bases)); pieces = tellingPieces(ref, bases); genes = []
    for h in sorted((h for h in hits if h['whole']), key=lambda h: -h['score']):
        if not any(g['family'] == h['family'] and g['start'] < h['end'] and h['start'] < g['end'] for g in genes): genes.append(h)
    genes.sort(key=lambda g: g['start'])
    for a, b in zip(genes, genes[1:]):
        if a['end'] > b['start']: raise Unclear(f"{a['gene']} and {b['gene']} overlap at {b['start']}")
    placed = []
    for g in genes:
        own = {}
        for p in pieces:
            if g['start'] <= p['start'] and p['end'] <= g['end'] and p['strand'] == g['strand']:
                if p['kind'] not in HOLDS[g['family']] or p['kind'] in own: raise Unclear(f"a second or foreign {p['kind']} in {g['gene']} at {p['start']}")
                own[p['kind']] = p; placed.append(p)
        missing = [k for k in HOLDS[g['family']] if k not in own]
        if missing: raise Unclear(f"{g['gene']} at {g['start']} without its {' and '.join(missing)}")
        g['told'] = tell(ref, bases, g, own)
        if g['name'] == 'HSPA7':
            ends = [placeOf(g, p) for p in (HSPA7[0], HSPA7[1] - 1)]
            if None not in ends: g['start'], g['end'] = min(ends), max(ends) + 1
    loose = [p for p in pieces if p not in placed]
    for p in loose:
        inside = [h for h in hits if h['family'] == next(f for f, k in HOLDS.items() if p['kind'] in k) and h['start'] <= p['start'] and p['end'] <= h['end']]
        if not (open_ends and any(h['start'] < 200 or h['end'] > len(bases) - 200 for h in inside)): raise Unclear(f"{p['kind']} at {p['start']}, in no whole gene")
    return genes, loose


def tell(ref, bases, g, own):
    """The gene's name from its telling pieces, with the bases that gave it; both searches have to read the same ones"""
    def base(place):
        at = placeOf(g, place)
        return '-' if at is None else bases[at] if g['strand'] == '+' else bases[at].translate(COMPLEMENT)
    if g['family'] == 'FCGR3':
        copy = g['gene'] == 'FCGR3B'; read = []
        for site in SITES.values():
            kind = 'exon4' if site[0] >= 161544700 else 'exon5'; _, end = PIECES[kind]['FCGR3A']; read.append(own[kind]['text'][end - 1 - site[0]])
        aligned = [base(s[copy]) for s in SITES.values()]
        if read != aligned: raise Unclear(f"FCGR3 at {g['start']} reads {read} by its exons and {aligned} by its alignment")
        six = ''.join(base(s[copy] - 1) for s in EXON3.values()); g['name'] = nameFcgr3(read)
        return dict(bases=''.join(read), exon3=six, allele=ALLELES.get(six, 'other') if g['name'] == 'FCGR3B' else '.')
    if g['family'] == 'FCGR2':
        head = 'A' if nearest(own['head']['unlike'], ['FCGR2A'], ['FCGR2B', 'FCGR2C']) else 'B'; tail = 'B' if 'FCGR2B' in own['tail']['unlike'] else 'A'
        c818 = own['tail']['text'][C818[0] - PIECES['tail']['FCGR2A'][0]] if tail == 'A' else '.'; like = tailLikeness(ref, bases, g) if tail == 'A' else (0, 0)
        if tail == 'A' and c818 != base(C818[0] if g['gene'] == 'FCGR2A' else C818[1]): raise Unclear(f"FCGR2 at {g['start']} reads c.818 two ways")
        g['name'] = nameFcgr2(head, tail, c818, like); fits = {'FCGR2A': 'A', FUSED: 'A', 'FCGR2C': 'C', BACK: 'C', 'FCGR2B': 'B'}[g['name']]
        if g['gene'][-1] != fits: raise Unclear(f"{g['name']} at {g['start']} by its ends, {g['gene']} by its whole length")
        return dict(c818=c818, like=like)
    g['name'] = 'HSPA6' if nearest(own['hspa']['unlike'], ['HSPA6'], ['HSPA7']) else 'HSPA7'
    if g['name'] != g['gene']: raise Unclear(f"{g['name']} at {g['start']} by its telling piece, {g['gene']} by its whole length")
    return dict(unlike=own['hspa']['unlike'])
