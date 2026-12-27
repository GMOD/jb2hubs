"""Take the losses and gains out of a callset that the haplotypes' own contigs do not bear out.

A graph can have a haplotype skip a stretch of the reference and set the haplotype's own copy of it
down near by, and vcfwave writes that as a loss and a gain. Format v6 had GSTM1 lost in 390
haplotypes so, and 84 of them have it. Three things are done to a callset of one allele a record:

- **An allele is cut to its own change.** `bcftools norm -m -any` leaves each on its site's whole
  REF, so 108 bp less at chr13:111,697,177 were 85,370 bp for 85,262. An inversion stays as it is
- **No record over a gap of the reference**, 10 N or more in what the change takes out
- **No genotype for a haplotype in a loss or a gain that is not its own**, in two ways:
  1. The list of moved copies names it (gfa-to-tabix docs/moved-copies.md). A record names its
     bubble of the graph, in its ID. Where the skip on the list or the copy lies in that bubble, the
     haplotype keeps a genotype only if its walk has another change there, on no line, of as many
     bases. Where in the bubble vcfwave put it says nothing, as it shifts a change along a repeat
  2. It is LEAST bp or more, as the list's are, and the walk says otherwise. The haplotype's contigs
     walk all of the lost stretch, but for less than a change that the callset states: turned round,
     or on another contig, or beside a loss of its own that a merge joined to this one. Or the
     callset gives it a loss and a gain at once in one bubble, each at least HALF of the other, and
     the walk leaves out, or has of its own, not HALF as much there: an inversion, or an array
     written anew

A record that merges several alleles (NumCollapsed) takes changes within PCTSIZE of its size, as
collapseSiteAlleles.py does. Records that nobody carries any more go. A genotype is only ever taken
away. AC, AF, AN and NS are stale until `bcftools +fill-tags`.

Usage: movedCopyAlleles.py LIST.bed.gz RUNS [WHY.tsv] < one-sequence.vcf > held.vcf
  RUNS     of movedCopies/runs.cpp for the sequence, asked for the nodes in the IDs
  WHY.tsv  gets a line a genotype taken away: POS and ID as read, haplotype, reason
"""

import bisect
import collections
import gzip
import re
import sys

SOME = 50
LEAST = 1000
PCTSIZE = 0.95
# of a loss and a gain at once, what the walk has to leave out or have of its own in the bubble. Of
# human's changes of 1 kb and more over 98% have nine tenths of it, and most others next to nothing
HALF = 0.5
BUBBLE = re.compile('[<>]([0-9]+)[<>]([0-9]+)')
GAP = re.compile('[Nn]{10}')

Change = collections.namedtuple('Change', 'start end own')


def haplotype_of(path):
    return '#'.join(path.split('#')[:2])


def joined(spans):
    """Spans in order with those that touch made one, and what lies in two"""
    whole, twice = [], []
    for start, end in sorted(spans):
        if whole and start <= whole[-1][1]:
            twice.append((start, min(end, whole[-1][1])))
            whole[-1][1] = max(whole[-1][1], end)
        else:
            whole.append([start, end])
    return whole, twice


def cut_to_change(pos, ref, alt):
    """POS, REF and ALT without what the two share, but for the base a change is anchored on. What
    they share at the end goes first, so a change in a repeat stands as far left as it can"""
    a, b = ref.upper(), alt.upper()
    shared = min(len(a), len(b)) - 1
    tail = 0
    while tail < shared and a[-1 - tail] == b[-1 - tail]:
        tail += 1
    head = 0
    while head < shared - tail and a[head] == b[head] and a[head + 1] == b[head + 1]:
        head += 1
    return pos + head, ref[head : len(ref) - tail], alt[head : len(alt) - tail]


class Walks:
    """What runs.cpp prints: where nodes are, and of each haplotype the reference that it walks and
    its changes, each as the reference left out and the bases of its own. `more` has what each of
    its contigs has beyond the reference walked once, as (start, end, bases): its own bases, those
    where it turns round or steps back too, and what it walks once more"""

    def __init__(self, lines):
        self.nodes = {}
        self.changes = collections.defaultdict(set)
        self.more = collections.defaultdict(list)
        self.walked = collections.defaultdict(list)
        haplotype, runs = None, []
        for line in lines:
            if line.startswith('node\t'):
                _, node, start, end = line.split('\t')
                self.nodes[node] = int(start), int(end)
            elif line.startswith('>'):
                self.contig(haplotype, runs)
                haplotype, runs = haplotype_of(line[1:].rstrip('\n')), []
            else:
                *numbers, strand = line.rstrip('\n').split('\t')
                runs.append((*map(int, numbers), strand))
        self.contig(haplotype, runs)
        self.changes = {h: sorted(changes) for h, changes in self.changes.items()}
        self.walked = {h: joined(spans)[0] for h, spans in self.walked.items()}

    def contig(self, haplotype, runs):
        """`runs` has where each starts and ends on the contig and on the reference, and its strand"""
        if not runs:
            return
        more = []
        for (_, left, *before), (right, _, *after) in zip(runs, runs[1:]):
            leaves = before[1] if before[2] == '+' else before[0]
            rejoins = after[0] if after[2] == '+' else after[1]
            change = Change(*sorted((leaves, rejoins)), right - left)
            more.append(change)
            if before[2] == after[2] and (leaves <= rejoins if after[2] == '+' else leaves >= rejoins):
                self.changes[haplotype].add(change)
        spans = [(start, end) for _, _, start, end, _ in runs]
        more += [(start, end, None) for start, end in joined(spans)[1]]
        self.more[haplotype].append(more)
        self.walked[haplotype] += spans

    def bubbles(self, record_id):
        """The reference inside each bubble that an ID names"""
        out = set()
        for ends in BUBBLE.findall(record_id):
            if all(node in self.nodes for node in ends):
                first, last = sorted(self.nodes[node] for node in ends)
                out.add((first[1], last[0]))
        return out

    def changes_in(self, haplotype, bubbles):
        changes = self.changes.get(haplotype, [])
        found = set()
        for low, high in bubbles:
            for change in changes[bisect.bisect_left(changes, (low,)) :]:
                if change.start > high:
                    break
                if change.end <= high:
                    found.add(change)
        return found

    @staticmethod
    def within(spans, start, end):
        """Bases of a stretch in sorted spans"""
        first = max(bisect.bisect_right(spans, [start, float('inf')]) - 1, 0)
        out = 0
        for low, high in spans[first:]:
            if low >= end:
                break
            out += max(0, min(high, end) - max(low, start))
        return out

    def left_out(self, haplotype, start, end):
        """Bases of a stretch that no contig of the haplotype walks"""
        return end - start - self.within(self.walked.get(haplotype, []), start, end)

    def of_its_own(self, haplotype, bubbles):
        """Bases that one contig of it has in bubbles beyond the reference walked once"""

        def bases(more, low, high):
            for start, end, own in more:
                if own is None:
                    yield max(0, min(end, high) - max(start, low))
                elif low <= start and end <= high:
                    yield own

        return max((sum(sum(bases(more, *bubble)) for bubble in bubbles) for more in self.more[haplotype]), default=0)


def read_list(path, chrom):
    """Of each haplotype the stretches it is on a line for, each with the places of the copies"""
    lines = collections.defaultdict(list)
    with gzip.open(path, 'rt') as rows:
        for row in rows:
            if row.startswith('#'):
                continue
            name, _, _, stretch, copies, haplotypes = row.rstrip('\n').split('\t')
            if name == chrom:
                spans = [tuple(map(int, span.split('-'))) for span in (stretch, *copies.split(' '))]
                for haplotype in haplotypes.split(' '):
                    lines[haplotype].append((spans[0], spans[1:]))
    return lines


def on_a_line(change, lines):
    """Whether it is the skip of a line, or sequence of its own at one of the copies"""

    def inside(span):
        return span[0] <= change.start and change.end <= span[1]

    return any(
        (change.end - change.start >= LEAST and inside(stretch)) or (change.own >= SOME and any(map(inside, copies)))
        for stretch, copies in lines
    )


class Held:
    def __init__(self, walks, lines):
        self.walks, self.lines = walks, lines
        self.listed = {h: {c for c in walks.changes.get(h, []) if on_a_line(c, its)} for h, its in lines.items()}
        # what the callset gives a haplotype in a bubble in changes of LEAST or more: [lost, gained]
        self.given = collections.defaultdict(lambda: [0, 0])

    def give(self, haplotype, bubbles, lost):
        if abs(lost) >= LEAST:
            for bubble in bubbles:
                self.given[haplotype, bubble][lost < 0] += abs(lost)

    def why_not(self, haplotype, bubbles, start, end, own, merged):
        """Why the haplotype has not the change that a record says it has, or None"""
        lost = end - start - own
        if haplotype in self.listed:
            here = self.walks.changes_in(haplotype, bubbles)
            listed = here & self.listed[haplotype]
            if listed and (self.fits(listed, lost, merged) or not self.fits(here - listed, lost, merged)):
                return 'on the list'
        if lost >= LEAST and self.walks.left_out(haplotype, start, end) < SOME:
            return 'walks what is lost'
        if abs(lost) >= LEAST and any(self.given[haplotype, b][lost > 0] >= HALF * abs(lost) for b in bubbles):
            its = (
                sum(self.walks.left_out(haplotype, *bubble) for bubble in bubbles)
                if lost > 0
                else self.walks.of_its_own(haplotype, bubbles)
            )
            if its < HALF * abs(lost):
                return 'lost and gained at once'
        return None

    @staticmethod
    def fits(changes, lost, merged):
        for change in changes:
            net = change.end - change.start - change.own
            if net == lost or (merged and net * lost > 0 and min(abs(net), abs(lost)) >= PCTSIZE * max(abs(net), abs(lost))):
                return True
        return False


def carriers(names, f):
    """The columns with a carrier, with the alleles as the even parts and their separators as the
    odd ones, and which of the parts carry"""
    for column, call in enumerate(f[9:], 9):
        if '1' in call:
            parts = re.split('([|/])', call)
            yield column, parts, [i for i in range(0, len(parts), 2) if parts[i] == '1'], names[column - 9]


def main():
    list_path, runs_path, *why_path = sys.argv[1:]
    why = open(why_path[0], 'w') if why_path else None
    names = None
    count = collections.Counter()
    read = []
    for line in sys.stdin:
        if line.startswith('#'):
            if line.startswith('#CHROM'):
                names = line.rstrip('\n').split('\t')[9:]
            sys.stdout.write(line)
            continue
        f = line.rstrip('\n').split('\t')
        pos, info = f[1], f[7].split(';')
        inverted = 'SVTYPE=INV' in info
        if not inverted and len(f[3]) != len(f[4]):
            now = cut_to_change(int(pos), f[3], f[4])
            count['alleles cut to their change'] += now[1:] != (f[3], f[4])
            f[1], f[3], f[4] = str(now[0]), now[1], now[2]
        if GAP.search(f[3]):
            count['records over a gap of the reference'] += 1
        else:
            read.append((int(f[1]), pos, f, inverted, any(tag.startswith('NumCollapsed=') for tag in info)))
    if not read:
        return
    with open(runs_path) as runs:
        held = Held(Walks(runs), read_list(list_path, read[0][2][0]))
    bubbles_of = {}
    for _, _, f, inverted, _ in read:
        bubbles_of[f[2]] = held.walks.bubbles(f[2])
        if not inverted and abs(len(f[3]) - len(f[4])) >= LEAST:
            for _, _, those, name in carriers(names, f):
                for i in those:
                    held.give(f'{name}#{i // 2 + 1}', bubbles_of[f[2]], len(f[3]) - len(f[4]))
    # a stable sort, as a cut can move a record to the right
    read.sort(key=lambda record: record[0])
    for start, pos, f, inverted, merged in read:
        carried = False
        for column, parts, those, name in carriers(names, f):
            for i in those:
                haplotype = f'{name}#{i // 2 + 1}'
                reason = None
                if not inverted:
                    end = start + len(f[3]) - 1
                    reason = held.why_not(haplotype, bubbles_of[f[2]], start, end, len(f[4]) - 1, merged)
                if reason:
                    parts[i] = '.'
                    count[f'genotypes: {reason}'] += 1
                    if why:
                        print(f[0], pos, f[2], haplotype, reason, sep='\t', file=why)
                carried = carried or not reason
            f[column] = ''.join(parts)
        if carried:
            print(*f, sep='\t')
        else:
            count['records that nobody carries'] += 1
    for what, n in sorted(count.items()):
        print(what, n, sep='\t', file=sys.stderr)


if __name__ == '__main__':
    main()
