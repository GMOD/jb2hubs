"""Hold losses of a finished variant table to the assemblies, with an aligner that knows no graph.

Takes TAKE losses at random, a third each of 50 to 199 bp, 200 to 999 bp and more, and of each one
haplotype that has it, at random. Aligns that haplotype's contig round the place, read from its
assembly, to the reference with minimap2, and asks whether the contig is short there by as much as
the table says. The walk file says no more than which part of which contig that is.

A loss is borne out where no more than ALIGNED of its bases have a partner on the contig. In a
repeat an aligner can put the gap at another of the units. So it is borne out as well where the
contig is short by the loss or more and by as much as the table says, over as far as the reference
is like itself one loss further on, with all that the table gives the haplotype there, losses and
gains. And an aligner can write
one contig in several ways, with a loss here and a gain there or with neither. So the two are
aligned with a band of several widths, and an alignment counts only where it leaves about as few
bases over as the best.

Prints how many losses the contigs do not bear out and why, and exits 1 where they are more than
MOST of those taken.

Usage: checkLosses.py <table.vcf.gz> <x.walks.gz> <prefix of its sequence names>
         <segments.py's prefix> <reference.fa> <assemblies.tsv> [--take N] [--seed N] [--jobs N]
         [--only chrom:pos:haplotype,...] [--out losses.tsv]
  assemblies.tsv   haplotype as the walks name it (sample#1), its FASTA: a path or an address that
                   samtools faidx reads
"""

import argparse
import collections
import concurrent.futures
import os
import random
import re
import subprocess
import sys
import tempfile

# python3 -I leaves a script's own folder out
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from holdLosses import LEAST, change, longer
from lineUp import reach
from segments import COMPLEMENT, Segments
from walkRuns import Runs

SIZES = (LEAST, 200, 1000, float('inf'))
NEAR = 0.2
ALIGNED = 0.4
# how many more bases an alignment with the loss may leave over than the best, as a share of the loss
WORSE = 0.8
MOST = 0.02
# what an alignment shifts by without a change of length that matters here
SLACK = 10


def run(*args, **more):
    return subprocess.run(args, check=True, capture_output=True, text=True, **more).stdout


def fasta(path, where):
    """The bases of `name:from-to`, 1-based and closed. The name can hold a colon or a #"""
    folder = os.environ.get('FASTA_INDEXES')
    out = run('samtools', 'faidx', path, where, **({'cwd': folder} if folder and '://' in path else {}))
    return ''.join(out.split('\n')[1:]).upper()


def take(table, count, seed):
    """Losses of the table as (chrom, pos, ref length, alt length), `count` in all"""
    of = collections.defaultdict(list)
    rows = subprocess.Popen(['bcftools', 'query', '-i', 'COUNT(GT="alt")>0', '-f', '%CHROM\t%POS\t%REF\t%ALT\t%INFO\n', table], stdout=subprocess.PIPE, text=True)
    for line in rows.stdout:
        chrom, pos, ref, alt, info = line.rstrip('\n').split('\t')
        size = len(ref) - len(alt)
        if size >= LEAST and 'SVTYPE=INV' not in info.split(';'):
            of[sum(size >= least for least in SIZES)].append((chrom, int(pos), len(ref), len(alt)))
    if rows.wait() or not of:
        raise SystemExit(f'{table} has no loss to hold to the assemblies')
    choose = random.Random(seed)
    return sorted(x for k in sorted(of) for x in choose.sample(of[k], min(len(of[k]), count // len(of)))), choose


def carried(table, names, loss, choose, haplotype=None):
    """A haplotype that has the loss, the loss, and all it has near it, as change() gives them"""
    chrom, pos, ref, alt = loss
    far = reach(pos, pos + ref)
    rows = [r.split('\t') for r in run('tabix', table, f'{chrom}:{max(1, pos - far)}-{pos + ref + far}').split('\n') if r]
    has = collections.defaultdict(list)
    who = []
    for f in rows:
        size = longer(f)
        this = int(f[1]) == pos and len(f[3]) == ref and len(f[4]) == alt
        if abs(size) < LEAST:
            continue
        for column in range(9, len(f)):
            for copy, allele in enumerate(re.split('[|/]', f[column].split(':')[0])):
                if allele not in ('0', '.'):
                    name = f'{names[column]}#{copy}'
                    has[name].append(change(f))
                    if this:
                        who.append((name, change(f)))
    who = sorted(w for w in who if haplotype in (None, w[0]))
    if not who:
        raise SystemExit(f'nobody has {loss}: {len(rows)} records near, {[(f[1], len(f[3]), len(f[4])) for f in rows if int(f[1]) == pos]}')
    name, this = choose.choice(who)
    return name, this, has[name], len({w[0] for w in who})


def alignments(reference, contig, size):
    """What minimap2 finds with each width of its band, see parsed()"""
    with tempfile.TemporaryDirectory() as folder:
        for name, bases in ('r', reference), ('q', contig):
            with open(f'{folder}/{name}.fa', 'w') as f:
                f.write(f'>{name}\n{bases}\n')
        for wide in sorted({100, max(100, size // 2), max(1000, 2 * size), 20 * size}):
            yield parsed(run('minimap2', '-c', '-x', 'asm10', '-r', f'{wide},{wide}', '--eqx', f'{folder}/r.fa', f'{folder}/q.fa'))


def parsed(paf):
    """The alignments the same way round and those turned round, each as [start and end on the
    reference, start and end on the contig, matching bases, its gaps as (place on the reference,
    bases lost, gained, place on the contig)]"""
    same, turned = [], []
    for line in paf.split('\n'):
        f = line.split('\t')
        if len(f) < 12:
            continue
        at, on, gaps = int(f[7]), int(f[2]), []
        for n, kind in re.findall('([0-9]+)([=XIDM])', next(t for t in f[12:] if t.startswith('cg:Z:'))):
            n = int(n)
            if kind in 'ID':
                gaps.append((at, n if kind == 'D' else 0, n if kind == 'I' else 0, on))
            at += 0 if kind == 'I' else n
            on += 0 if kind == 'D' else n
        (same if f[4] == '+' else turned).append((int(f[7]), int(f[8]), int(f[2]), int(f[3]), int(f[9]), gaps))
    return sorted(same), turned


def gaps_of(found, reference, contig):
    """The alignments that follow each other on both sequences and match the most, as (start, end,
    the gaps in and between them, how many bases of the two are left over)"""
    best = []
    for a in found:
        score, before = a[4], None
        for k, (b, other, _) in enumerate(best):
            if b[0] < a[0] and b[1] < a[1] and b[2] < a[2] and b[3] < a[3]:
                over = max(0, b[1] - a[0], b[3] - a[2])
                if over < min(a[1] - a[0], a[3] - a[2]) and other + a[4] - over > score:
                    score, before = other + a[4] - over, k
        best.append((a, score, before))
    if not best:
        return None
    k = max(range(len(best)), key=lambda k: best[k][1])
    first, last, gaps, left = best[k][0][0], best[k][0][1], [], len(reference) + len(contig) - 2 * best[k][1]
    while k is not None:
        a, _, before = best[k]
        first = a[0]
        gaps += a[5]
        if before is not None:
            b = best[before][0]
            over = max(0, b[1] - a[0], b[3] - a[2])
            gaps.append((b[1], a[0] - b[1] + over, a[2] - b[3] + over, b[3]))
        k = before
    return first, last, gaps, left


def like_itself(reference, start, end):
    """How far to each side the loss could stand as well: as long as the reference there is what it
    is one loss further on, give or take a base in ten"""
    size = end - start

    def far(one, other, step):
        score = best = at = 0
        n = 0
        while 0 <= one + step * n < len(reference) and 0 <= other + step * n < len(reference):
            score += 1 if reference[one + step * n] == reference[other + step * n] else -4
            n += 1
            if score > best:
                best, at = score, n
            if score < best - 60:
                break
        return at

    return start - far(start - 1, start - 1 + size, -1), end + far(end, end - size, 1)


def within(at, n, low, high):
    """How many of n bases from a place on lie between two others"""
    return max(0, min(at + n, high) - max(at, low))


def judge(reference, contig, start, end, size, changes):
    """Whether the contig is short by the loss there. The places are on `reference`"""
    low, high = like_itself(reference, start, end)
    low, high = low - max(50, size // 10), high + max(50, size // 10)
    said = sum(b - a - len(put) for a, b, put in changes if a < high and b > low)
    near = max(SLACK, NEAR * size)
    ways = []
    for same, turned in alignments(reference, contig, size):
        got = gaps_of(same, reference, contig)
        if got is None or got[0] > start - min(100, start) or got[1] < end + min(100, len(reference) - end):
            continue
        gone = sum(within(at, n, start, end) for at, n, *_ in got[2])
        short = sum(within(at, n, low, high) for at, n, *_ in got[2]) - sum(n for at, _, n, _ in got[2] if low <= at <= high)
        # of the stretch, what lies turned round in what the contig has of its own
        back = max((within(a, b - a, start, end) for a, b, on, to, *_ in turned if sum(within(q, n, on, to) for _, _, n, q in got[2]) >= (to - on) / 2), default=0)
        if back >= ALIGNED * (end - start):
            return 'the contig has it turned round', short, said
        # a loss that a gain beside it makes up for leaves the contig no shorter, whatever the table says
        ways.append((got[3], short, gone, gone >= (1 - ALIGNED) * (end - start) or short >= size - near and abs(short - said) <= near))
    if not ways:
        return 'the contig does not align on both sides', 0, 0
    least, short, gone, _ = min(ways)
    if any(has and left <= least + WORSE * size for left, *_, has in ways):
        return 'borne out', short, said
    if gone < NEAR * (end - start):
        return 'the contig has the stretch', short, said
    return 'the contig has part of the stretch', short, said


def main():
    p = argparse.ArgumentParser()
    for name in 'table', 'walks', 'prefix', 'segments', 'reference', 'assemblies':
        p.add_argument(name)
    p.add_argument('--take', type=int, default=300)
    p.add_argument('--seed', type=int, default=7)
    p.add_argument('--jobs', type=int, default=4)
    p.add_argument('--only')
    p.add_argument('--out')
    o = p.parse_args()
    files = dict(line.rstrip('\n').split('\t') for line in open(o.assemblies))
    names = run('bcftools', 'view', '-h', o.table).rstrip('\n').split('\n')[-1].split('\t')
    asked = []
    if o.only:
        choose = random.Random(o.seed)
        for one in o.only.split(','):
            chrom, pos, ref, alt, haplotype = one.split(':')
            asked.append(((chrom, int(pos), int(ref), int(alt)), haplotype))
    else:
        losses, choose = take(o.table, o.take, o.seed)
        asked = [(loss, None) for loss in losses]
    picked = [(loss, *carried(o.table, names, loss, choose, haplotype)) for loss, haplotype in asked]
    segments = Segments(o.segments)
    work = []
    for chrom in sorted({p[0][0] for p in picked}):
        here = [p for p in picked if p[0][0] == chrom]
        wanted = collections.defaultdict(set)
        for _, name, (start, end, _), *_ in here:
            wanted[max(1, start - reach(start, end)), end + reach(start, end)].add(name)
        runs = Runs(o.walks, o.prefix + chrom, wanted, segments)
        for loss, name, this, changes, count in here:
            start, end, _ = this
            far = reach(start, end)
            through = runs.through(name, start, end)
            got = through and runs.bases(through[0], max(start - far, through[0].low + 1), min(end + far, through[0].high - 1))
            work.append((loss, name, this, changes, count, through[0].path if through else '', got or None))

    def one(job):
        (chrom, pos, *_), name, (start, end, put), changes, count, path, got = job
        size = end - start - len(put)
        if not got:
            return job, 'no contig goes through', 0, 0, ''
        first, last, _, own, _, _, a, b = got
        along = b >= a
        contig = fasta(files['#'.join(path.split('#')[:2])], f'{path}:{min(a, b) + 1}-{max(a, b) + 1}')
        contig = contig if along else contig.encode().translate(COMPLEMENT)[::-1].decode()
        if contig != own.decode():
            return job, 'the graph has other bases than the assembly', 0, 0, ''
        reference = fasta(o.reference, f'{chrom}:{first + 1}-{last}')
        near = [(x - first, y - first, z) for x, y, z in changes if x >= first and y <= last]
        return job, *judge(reference, contig, start - first, end - first, size, near), f'{path}:{min(a, b) + 1}-{max(a, b) + 1}{"+" if along else "-"}'

    with concurrent.futures.ThreadPoolExecutor(o.jobs) as pool:
        answers = list(pool.map(one, work))
    out = open(o.out, 'w') if o.out else None
    count = collections.Counter()
    for ((chrom, pos, *_), name, (start, end, put), _, carriers, *_), answer, short, said, place in answers:
        size = end - start - len(put)
        count[answer] += 1
        if out:
            print(chrom, start, end, size, name, carriers, answer, short, said, place, sep='\t', file=out)
    failed = len(answers) - count['borne out']
    print(f'{len(answers)} losses held to the assemblies, {failed} not borne out' + ''.join(f'; {a}: {n}' for a, n in count.most_common() if a != 'borne out'))
    sys.exit(failed > MOST * len(answers))


if __name__ == '__main__':
    main()
