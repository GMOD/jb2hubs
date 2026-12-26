"""Hold the losses in a VCF to the assemblies they were called from, whoever made the calls.

Takes TAKE losses at random, a third each of 50 to 199 bp, 200 to 999 bp and more, and of each one
haplotype that has it, at random. Cuts that haplotype's contig round the place out of its assembly,
from 10 kb before the loss to 10 kb after it or ten times its length where that is more, and asks
twice whether the contig is nearer to the reference with the loss than to the reference as it is:
of lineUp.py, whose answers it counts, and of minimap2, which it names where the two differ. Both
ends of the window are free, as nothing says that they lie in sequence that is there only once: in a
repeat that goes on past them the answer is that it cannot be told. The
haplotype's longer losses in that window are asked before, and those that hold are made to the
reference first. So a loss that the contig makes up for beside it is none, neither is the second of
two where the contig is short by one, and the place in a repeat where a caller puts a gap does not
matter.

Usage: checkCalls.py <calls.vcf[.gz]> <reference.fa> <haplotypes.tsv> [--take N] [--seed N]
         [--any-filter] [--out losses.tsv] [--indexes FOLDER]
  the FASTA files   each a path or an address that samtools faidx reads, with its .fai, and its .gzi
                    where it is compressed. Only the windows are read. --indexes keeps the indexes
                    of those at an address for the next time
  haplotypes.tsv    one line each: the sample's name in the VCF, which allele of its genotype this
                    is (1, 2 ...), its assembly's FASTA and, where the caller does not say where on a
                    contig a loss is, a PAF of the assembly on the reference (minimap2 -cx asm5).
                    PAV says so, in QRY_REGION and QRY_STRAND
  --any-filter      takes the records whose FILTER is not PASS as well

Prints how many losses have each answer and how many are drawn wider than they are, with 50 bp or
more that REF and ALT share: an allele that was split from its site can keep the site's whole REF.
Exits 1 where the assemblies have more than MOST of the losses' sequence, or there is nothing to
ask about.
"""

import argparse
import bisect
import collections
import gzip
import hashlib
import os
import random
import re
import subprocess
import sys
import tempfile

# python3 -I leaves a script's own folder out
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from lineUp import LEAST, NOT_TOLD, LineUp, around, change, longer, overlap

SIZES = (LEAST, 200, 1000, float('inf'))
MOST = 0.02
# N in a row that are a gap
GAP = 10
TURNED = 0.4
NOISE = 0.25
# minimap2 is not asked over a longer window, where it takes minutes and many GB
SECOND_UP_TO = 700_000
COMPLEMENT = bytes.maketrans(b'ACGTNacgtn', b'TGCANtgcan')
HAS_IT = 'it has the stretch'

Loss = collections.namedtuple('Loss', 'chrom change id wide place')


def run(*args, **more):
    done = subprocess.run(args, capture_output=True, **more)
    if done.returncode:
        raise SystemExit(f'{" ".join(args)}: {done.stderr.decode().strip()}')
    return done.stdout


def turned(bases):
    return bases.translate(COMPLEMENT)[::-1]


def opened(path):
    return gzip.open(path, 'rt') if path.endswith('.gz') else open(path)


class Fasta:
    def __init__(self, path, indexes):
        self.path, self.folder = path, None
        if '://' in path:
            # samtools leaves the indexes of a file at an address in the folder it runs in
            self.folder = os.path.join(indexes, hashlib.md5(path.encode()).hexdigest())
            os.makedirs(self.folder, exist_ok=True)
        else:
            self.path = os.path.abspath(path)
            if not os.path.exists(path + '.fai'):
                run('samtools', 'faidx', path)

    def cut(self, name, start, end):
        start = max(0, start)
        return b''.join(run('samtools', 'faidx', self.path, f'{name}:{start + 1}-{end}', cwd=self.folder).split(b'\n')[1:]).upper()


class Aligned:
    """Where contigs lie on a reference, from the lines of a PAF: for each contig and way round the
    pieces with no gap in them, as (start and end on the reference, start on the contig)"""

    def __init__(self, lines):
        self.of = collections.defaultdict(lambda: collections.defaultdict(list))
        for line in lines:
            f = line.rstrip('\n').split('\t')
            if len(f) < 12 or 'tp:A:S' in f[12:]:
                continue
            cigar = next((t[5:] for t in f[12:] if t.startswith('cg:Z:')), None)
            if cigar is None:
                raise SystemExit('the PAF has an alignment with no cg:Z tag: make it with minimap2 -c')
            along = f[4] == '+'
            at, on = int(f[7]), int(f[2] if along else f[3])
            for n, kind in re.findall('([0-9]+)([=XMIDN])', cigar):
                n = int(n)
                if kind in '=XM':
                    self.of[f[5]][f[0], along].append((at, at + n, on))
                at += 0 if kind == 'I' else n
                on += (0 if kind in 'DN' else n) * (1 if along else -1)
        for contigs in self.of.values():
            for pieces in contigs.values():
                pieces.sort()

    @staticmethod
    def base(pieces, at, along, before):
        """The aligned base at a place or next to it, before it or after, as (reference, contig)"""
        i = bisect.bisect_right(pieces, (at, float('inf'), 0)) - 1
        if i < 0 or pieces[i][1] <= at:
            i += 0 if before else 1
            if not 0 <= i < len(pieces):
                return None
            at = pieces[i][1] - 1 if before else pieces[i][0]
        start, _, on = pieces[i]
        return at, on + (at - start) if along else on - 1 - (at - start)

    def sides(self, chrom, start, end):
        """The contigs with aligned bases on both sides of a stretch, one way round, as (contig,
        whether it runs along, its pieces, the base before the stretch, the base after it)"""
        for (name, along), pieces in self.of[chrom].items():
            left, right = self.base(pieces, start - 1, along, True), self.base(pieces, end, along, False)
            if left and right and (right[1] > left[1]) == along:
                yield name, along, pieces, left, right


def losses_of(line, any_filter):
    """What a VCF line says is lost, as (number of the allele, Loss without a place)"""
    f = line.rstrip('\n').split('\t')
    if not any_filter and f[6] not in ('PASS', '.'):
        return f, []
    out = []
    for n, alt in enumerate(f[4].split(','), 1):
        end = re.search('(?:^|;)END=([0-9]+)', f[7])
        if alt.startswith('<DEL') and end:
            this = int(f[1]), int(end[1]), b''
        elif re.fullmatch('[ACGTNacgtn]+', alt) and longer([*f[:4], alt, *f[5:8]]) <= -LEAST:
            this = change([*f[:4], alt])
        else:
            continue
        if this[1] - this[0] - len(this[2]) >= LEAST:
            out.append((n, Loss(f[0], this, f[2], len(f[3]) - 1 - (this[1] - this[0]) >= LEAST, None)))
    return f, out


def said(info, copy):
    """Where on a contig the caller says that a haplotype has the loss, as (contig, place, along)"""
    tags = dict(t.split('=', 1) for t in info.split(';') if '=' in t)
    for region, strand in ('QRY_REGION', 'QRY_STRAND'), ('TIG_REGION', 'TIG_STRAND'):
        if region in tags:
            names = tags.get('HAP', '').split(',')
            i = names.index(f'h{copy}') if f'h{copy}' in names else 0
            places = tags[region].split(',')
            if i < len(places):
                name, _, span = places[i].rpartition(':')
                return name, int(span.split('-')[0]) - 1, tags.get(strand, '+').split(',')[i] != '-'
    return None


class Calls:
    """The losses of a VCF: which there are and who has them, and all that one haplotype has"""

    def __init__(self, path, haplotypes, any_filter):
        self.path, self.haplotypes, self.any_filter = path, haplotypes, any_filter
        self.columns = None

    def __iter__(self):
        """Each loss, and the haplotypes that have it"""
        with opened(self.path) as lines:
            for line in lines:
                if line.startswith('#'):
                    if line.startswith('#CHROM'):
                        names = line.rstrip('\n').split('\t')
                        missing = {sample for sample, _ in self.haplotypes} - set(names[9:])
                        if missing:
                            raise SystemExit(f'{self.path} has no sample {", ".join(sorted(missing))}')
                        self.columns = {(sample, copy): names.index(sample) for sample, copy in self.haplotypes}
                    continue
                f, losses = losses_of(line, self.any_filter)
                for n, loss in losses:
                    who = []
                    for (sample, copy), column in self.columns.items():
                        alleles = re.split('[|/]', f[column].split(':')[0])
                        if alleles[min(copy, len(alleles)) - 1] == str(n):
                            who.append((sample, copy))
                    if who:
                        yield loss, who, f[7]

    def take(self, count, seed):
        """Losses at random with one of those that have each, and that one's other losses near it"""
        of = collections.defaultdict(list)
        for loss, who, _ in self:
            size = loss.change[1] - loss.change[0] - len(loss.change[2])
            of[sum(size >= least for least in SIZES)].append((loss, who))
        choose = random.Random(seed)
        total = sum(map(len, of.values()))
        share = {k: count // len(of) + (i < count % len(of)) for i, k in enumerate(sorted(of))}
        picked = [x for k, n in share.items() for x in choose.sample(of[k], min(len(of[k]), n))]
        picked = [(loss, choose.choice(who)) for loss, who in picked]
        near = collections.defaultdict(list)
        for loss, one in picked:
            near[loss.chrom, one].append(loss)
        others = collections.defaultdict(list)
        for loss, who, info in self:
            for one in who:
                if (loss.chrom, one) in near:
                    others[loss.chrom, one].append(loss._replace(place=said(info, one[1])))
        out = []
        for loss, one in picked:
            all_it_has = others[loss.chrom, one]
            loss = next(x for x in all_it_has if x[:3] == loss[:3])
            out.append((loss, one, [x.change for x in all_it_has if x.change != loss.change]))
        return out, total


def paf(reference, contig, *options):
    with tempfile.TemporaryDirectory() as folder:
        for name, bases in ('r', reference), ('q', contig):
            with open(f'{folder}/{name}.fa', 'wb') as f:
                f.write(b'>%s\n%s\n' % (name.encode(), bases))
        return run('minimap2', '-t', '1', '-c', *options, '--eqx', f'{folder}/r.fa', f'{folder}/q.fa').decode().split('\n')


def lined_up(lines):
    """Of minimap2's alignments those that follow each other on both sequences and match the most:
    how many bases match, how much of the reference they span, what the contig has of its own in and
    between them, as (start, end) on it, and the alignments the other way round, as (start and end
    on the reference, and on the contig)"""
    same, back = [], []
    for line in lines:
        f = line.split('\t')
        if len(f) < 12:
            continue
        on, own = int(f[2]), []
        for n, kind in re.findall('([0-9]+)([=XIDM])', next(t for t in f[12:] if t.startswith('cg:Z:'))):
            if kind == 'I':
                own.append((on, on + int(n)))
            on += 0 if kind == 'D' else int(n)
        (same if f[4] == '+' else back).append((int(f[7]), int(f[8]), int(f[2]), int(f[3]), int(f[9]), own))
    best = []
    for a in sorted(same):
        score, before = a[4], None
        for k, (b, other, _) in enumerate(best):
            if all(b[i] < a[i] for i in range(4)):
                over = max(0, b[1] - a[0], b[3] - a[2])
                if over < min(a[1] - a[0], a[3] - a[2]) and other + a[4] - over > score:
                    score, before = other + a[4] - over, k
        best.append((a, score, before))
    if not best:
        return 0, 0, [], back
    k = max(range(len(best)), key=lambda k: best[k][1])
    matched, last, own = best[k][1], best[k][0][1], []
    while k is not None:
        a, _, before = best[k]
        first = a[0]
        own += a[5]
        if before is not None:
            own.append((best[before][0][3], max(a[2], best[before][0][3])))
        k = before
    return matched, last - first, own, back


def minimap2_says(reference, contig, this, taken):
    """Whether minimap2 leaves fewer bases of the two over with the loss than without it, with the
    band of several widths that leaves the fewest"""
    start, end, put = this
    whole, at, shift = b'', 0, 0
    for a, b, other in sorted(taken):
        whole += reference[at:a] + other
        at = b
        shift += len(other) - (b - a) if b <= start else 0
    whole += reference[at:]
    a, b = start + shift, end + shift
    touched = end - start + len(put)

    def left_over(one):
        bands = sorted({100, max(100, touched // 2), max(1000, 2 * touched), 20 * touched})
        ways = [lined_up(paf(one, contig, '-x', 'asm20', '-r', f'{wide},{wide}')) for wide in bands]
        matched, span, own, back = max(ways, key=lambda w: w[0])
        return span + len(contig) - 2 * matched, own, back

    def share(low, high, x, y):
        return max(0, min(high, y) - max(low, x))

    as_it_is, own, back = left_over(whole)
    with_it, _, _ = left_over(whole[:a] + put + whole[b:])
    # of the stretch, what lies turned round in what the contig has of its own
    round_it = [share(low, high, a, b) for low, high, on, to, *_ in back if sum(share(on, to, *o) for o in own) >= (to - on) / 2]
    if max(round_it, default=0) >= TURNED * (end - start):
        return 'turned round', 1
    nearer = (with_it + touched - as_it_is) / (2 * touched)
    # its alignments are not the best there are, so for a short loss the two can differ by anything
    clear = -NOISE <= nearer <= 1 + NOISE and abs(nearer - 0.5) > 0.1
    return (NOT_TOLD if not clear else 'it is so' if nearer < 0.5 else HAS_IT), nearer


class Check:
    def __init__(self, reference, files, indexes):
        self.reference = Fasta(reference, indexes)
        self.files = {one: (Fasta(path, indexes), paf) for one, (path, paf) in files.items()}
        self.alignments = {}
        self.line_up = LineUp()

    def place(self, loss, one):
        """Where on which contig the loss is, by the caller or by the PAF"""
        if loss.place:
            return loss.place
        _, path = self.files[one]
        if not path:
            raise SystemExit(f'{loss.id} does not say where on a contig it is (QRY_REGION), and {one[0]} has no PAF')
        if path not in self.alignments:
            with opened(path) as lines:
                self.alignments[path] = Aligned(lines)
        found = [(name, left[1], along) for name, along, _, left, _ in self.alignments[path].sides(loss.chrom, *loss.change[:2])]
        return found[0] if len(found) == 1 else None

    def ask(self, loss, one, others):
        """(answer, lineUp.mjs' three shares, minimap2's answer and share, the part of the contig)"""
        this = loss.change
        low, high = around(this, others)
        low = max(0, low)
        place = self.place(loss, one)
        if place is None:
            return 'no one contig goes through', None, None, ''
        name, at, along = place
        # more of the contig than of the reference, so that its two ends lie past the window's
        more = (high - low) // 4 + 2000
        before, after = this[0] - low + more, high - this[1] + more
        first = max(0, at - (before if along else after))
        contig = self.files[one][0].cut(name, first, at + (after if along else before))
        where = f'{name}:{first + 1}-{first + len(contig)}{"+" if along else "-"}'
        contig = contig if along else turned(contig)
        spare = 2 * (this[1] - this[0] + len(this[2])) + 50
        origin = max(0, low - spare)
        reference = self.reference.cut(loss.chrom, origin, high + spare)
        window = self.window(reference, contig, this[0] - origin, this[1] - origin, low - origin, high - origin)
        if isinstance(window, str):
            return window, None, None, where
        (near, near_on), (far, far_on), pieces = window
        contig = contig[near_on:far_on]
        near = max(0, near - spare)
        bases, begin = reference[near : far + spare], origin + near
        # the lines the contig takes along the reference, for lineUp.py
        lines = [(origin + x, on - near_on - (x - near)) for x, _, on in pieces]

        def longest_first(one):
            return one[0] - one[1] + len(one[2]), one[0]

        taken = []
        for other in sorted((o for o in others if longest_first(o) < longest_first(this)), key=longest_first):
            if other[0] <= begin or other[1] >= begin + len(bases) or any(overlap(other, t) for t in taken):
                continue
            if self.line_up.answer(bases, begin, contig, other, taken, '<>', lines)[0] == 'it is so':
                taken.append(other)
        if any(overlap(this, t) for t in taken):
            return 'it overlaps a longer loss', None, None, where
        answer, shares = self.line_up.answer(bases, begin, contig, this, taken, '<>', lines)
        moved = [(a - begin, b - begin, put) for a, b, put in (this, *taken)]
        other = minimap2_says(bases, contig, moved[0], moved[1:]) if len(bases) <= SECOND_UP_TO else None
        return answer, shares, other, where

    @staticmethod
    def window(reference, contig, start, end, low, high):
        """The two ends of what is lined up, each as (place on the reference, on the contig), and the
        aligned pieces between them, all in what was cut out"""
        sides = [s for s in Aligned(paf(reference, contig, '-x', 'asm10')).sides('r', start, end) if s[1]]
        if not sides:
            return 'the contig does not align on both sides'
        _, _, pieces, left, right = sides[0]
        gaps = [m.span() for m in re.finditer(b'N{%d,}' % GAP, contig)]
        if any(x < right[1] and y > left[1] for x, y in gaps):
            return 'the contig has a gap there'
        # up to the window's end, or to the gap that comes before it
        first = max((y for _, y in gaps if y <= left[1]), default=0)
        last = min((x for x, _ in gaps if x >= right[1]), default=len(contig))
        whole = [(x, y, on) for x, y, on in pieces if y > low and x < high and on + y - x > first and on < last]
        x, _, on = whole[0]
        skip = max(0, low - x, first - on)
        near = x + skip, on + skip
        x, y, on = whole[-1]
        keep = min(y - x, high - x, last - on)
        far = x + keep, on + keep
        return near, far, whole


def main():
    p = argparse.ArgumentParser()
    for name in 'calls', 'reference', 'haplotypes':
        p.add_argument(name)
    p.add_argument('--take', type=int, default=300)
    p.add_argument('--seed', type=int, default=7)
    p.add_argument('--any-filter', action='store_true')
    p.add_argument('--out')
    p.add_argument('--indexes')
    o = p.parse_args()
    files = {}
    for line in open(o.haplotypes):
        sample, copy, path, *more = line.rstrip('\n').split('\t')
        files[sample, int(copy)] = path, more[0] if more else None
    picked, total = Calls(o.calls, list(files), o.any_filter).take(o.take, o.seed)
    if not picked:
        raise SystemExit(f'{o.calls} has no loss of {LEAST} bp or more to ask about')
    count, differ, wide = collections.Counter(), collections.Counter(), 0
    with tempfile.TemporaryDirectory() as folder:
        check = Check(o.reference, files, os.path.abspath(o.indexes) if o.indexes else folder)
        out = open(o.out, 'w') if o.out else None
        for loss, one, others in sorted(picked):
            answer, shares, other, where = check.ask(loss, one, others)
            count[answer] += 1
            wide += loss.wide
            if other and {answer, other[0]} >= {'it is so', HAS_IT}:
                differ[answer, other[0]] += 1
            if out:
                size = loss.change[1] - loss.change[0] - len(loss.change[2])
                print(loss.chrom, *loss.change[:2], size, loss.id, *one, answer, *(shares or ('.', '.', '.')), *((other[0], round(other[1], 3)) if other else ('.', '.')), where, sep='\t', file=out, flush=True)
    print(f'{len(picked)} losses of {total} taken at random, {count["it is so"]} borne out by the assemblies')
    for answer, n in count.most_common():
        if answer != 'it is so':
            print(f'  {answer}: {n}')
    for (answer, other), n in differ.most_common():
        print(f'  where the answer is "{answer}", minimap2 says "{other}": {n}')
    print(f'  drawn 50 bp or more wider than they are: {wide}')
    sys.exit(count[HAS_IT] > MOST * len(picked))


if __name__ == '__main__':
    main()
