#!/usr/bin/env python3
"""Which haplotypes have, near by, a stretch of the reference that their graph has them skip.

A graph gives a haplotype one route. Of two like stretches side by side it can have the haplotype
skip the one and set the haplotype's own down beside the other, and what a haplotype has turned
round it sets down as sequence of its own. Read off the graph, that is a loss and a gain. Whether
the haplotype has the stretch is asked of its contig, in two steps.

First its pieces, what the graph gives it of its own near by. It has the stretch where they hold 80%
of it, 90% alike or more, either way round, and
- they stand in the stretch's own place, turned round
- or they have the words, of 31 bases, that the reference has in this stretch alone, about as often
  as its other words
- or, in a row of like units or where the units are too alike to be told apart, there are as many
  copies as in the reference.

Of whom that says nothing, the contig as it runs is asked (marks.cpp): the graph can have laid the
copy on the reference's own steps, all of it or a part, or far off. How often contig and reference
have the stretch is counted between the same two marks. A mark is a word that each has once near by,
at a base where the graph has the contig walk the reference. The outermost marks up to 100 kb outside
of the stretch are taken, and those at 200 or 500 kb where there are none. The haplotype has lost the
stretch where it has half a copy less than the reference, or fewer, and under 70% of the words that
the reference has in this stretch alone. One of 20 kb and more that is lost is counted once more
between marks at 500 kb, and isn't lost where the contig is less than half a copy short there.

A contig can skip several like stretches and have fewer pieces than that. Each of them is then as
short as all together. So of those left lost each piece pays for one: the one whose own words it has,
or, where they have next to none, the one nearest to it in size.

Neither lost nor moved is a stretch that stands in its own place, the same way round, with its size
changed, which the graph says as it is: 80% of it, or a part whose rest is nowhere else in the
contig. Whoever it can't be told of is named too.

usage: movedCopies.py settings WORK WALKS
       movedCopies.py stretches WORK     what lies round each stretch not in elsewhere.tsv yet
       movedCopies.py test WORK NAME [TURN]
                                         asks each haplotype, shared by processes with other NAMEs
       movedCopies.py fill WORK PART OF  reads what the graph lacks of contigs from assemblies.tsv
       movedCopies.py again WORK NAME    asks again those whose answer hangs on that
       movedCopies.py marks WORK NAME    counts between two marks for those left, the same way
       movedCopies.py fillmarks WORK PART OF
       movedCopies.py remark WORK NAME   the same two steps for that
       movedCopies.py pay WORK NAME      which of those left lost is paid for by a piece
       movedCopies.py list WORK          the list, as gfa-to-tabix's docs/moved-copies.md has it
       movedCopies.py check WORK LIST    that a list says what its readers take it to say

WORK is a folder that build.sh fills: settings.json, skips/ (skips.cpp), segments.* (segments.cpp),
reference.fa and elsewhere.tsv (elsewhere.cpp). The answers go to its tests/ and marks/. Needs
minimap2 and samtools.
"""

import bisect
import collections
import functools
import glob
import gzip
import itertools
import json
import os
import re
import subprocess
import sys
import tempfile
import time

import numpy as np

# near by: so far on the contig, or the stretch's own length
REACH = 50_000
# to count copies, pieces are read so much further
FAR = 500_000
# skips whose ends differ by no more are of one stretch
SAME_PLACE = 500
# a shorter piece or skip isn't looked at
SOME = 50
# pieces hold a stretch: so much of it, so alike
ENOUGH = 0.8
ALIKE = 0.9
# a stretch that needs fewer seeds
LONG = 20_000
# copies fewer than the reference that are one lost
FEWER = 0.5
# how alike a copy is that counts as one
LIKE = 0.75
# of the words that only a stretch has, how many are there where 80% of it is: one who has all of it
# shows nine tenths of them, the rest goes to single bases
OWN_THERE = 0.7
# where there are no marks: how often the reference has a stretch near by, or how much of it the
# contig, that could have it elsewhere
MORE = 1.2
PART = 0.2
# a piece is a copy where so much of it is the stretch, or where it holds so much of that
MADE = 0.5
HOLDS = 0.2
# the answers of those asked again with what the graph lacks
AGAIN = ".assemblies"
# and of those that a piece pays for
PAID = ".paid"
# stands for the bases where a contig ends
CONTIG_END = "."
LACKS = "the graph lacks a part that could hold it"
LEFT = "not asked"
NOTHING = "nothing like it"
NOWHERE = "nothing else like it near by"
IN_PLACE = "in its place, the same way round"
TOO_LONG = "a piece too long to count copies in"
# bases of a word, and of one that also finds a copy that is less alike
WORD = 31
SHORT = 16
# how alike two bases' surroundings are is kept in so many steps
STEPS = 200
# seconds for one alignment. Only arrays at centromeres need more, and what is there isn't told
TOO_SLOW = 240
# bases held at a time
AT_ONCE = 60_000_000
# skips given to marks.cpp at a time
MANY = 5000
TURN = str.maketrans("ACGTN", "TGCAN")
CODE = np.full(256, 4, np.uint8)
CODE[list(b"ACGT")] = range(4)

Departure = collections.namedtuple("Departure", "at own missing leaves along rejoins lands")


def haplotype_of(path):
    return "#".join(path.split("#")[:2])


def turned(bases):
    return bases.translate(TURN)[::-1]


def merged(spans, apart=0):
    out = []
    for a, b in sorted(map(tuple, spans)):
        if out and a <= out[-1][1] + apart:
            out[-1][1] = max(out[-1][1], b)
        elif b > a:
            out.append([a, b])
    return out


def covered(spans):
    return sum(b - a for a, b in merged(spans))


def common(spans, others):
    """The parts of `spans` inside `others`, which are merged"""
    starts = [a for a, _ in others]
    out = []
    for a, b in spans:
        k = max(bisect.bisect_right(starts, a) - 1, 0)
        while k < len(others) and others[k][0] < b:
            x, y = max(a, others[k][0]), min(b, others[k][1])
            if y > x:
                out.append((x, y))
            k += 1
    return out


def bases_of(fasta, regions):
    """Bases of (sequence, start, end) in a FASTA, a file or an address"""
    with tempfile.TemporaryDirectory() as folder:
        with open(f"{folder}/regions", "w") as out:
            out.writelines(f"{name}:{start + 1}-{end}\n" for name, start, end in regions)
        # samtools puts the index of an address into the folder that it runs in
        done = subprocess.run(
            ["samtools", "faidx", "-r", f"{folder}/regions", fasta], capture_output=True, text=True, check=True, cwd=folder
        )
    records = done.stdout.split(">")[1:]
    if len(records) != len(regions):
        raise OSError(f"{len(records)} of {len(regions)} stretches of {fasta}")
    return [r.split("\n", 1)[1].replace("\n", "").upper() for r in records]


class Skip:
    """A line of skips.cpp"""

    def __init__(self, chrom, line):
        start, end, self.path, at, own, strand, departures = line.rstrip("\n").split("\t")
        self.chrom, self.start, self.end = chrom, int(start), int(end)
        self.at, self.own, self.back = int(at), int(own), strand == "-"
        self.length = self.known = self.end - self.start
        self.haplotype = haplotype_of(self.path)
        self.departures = []
        for text in departures.split(","):
            at, own, missing, leaves, rejoins = text.split(":")
            self.departures.append(
                Departure(int(at), int(own), int(missing), int(leaves[:-1]), leaves[-1] == "+", int(rejoins[:-1]), rejoins[-1] == "+")
            )

    @property
    def key(self):
        return f"{self.path}:{self.at}:{self.start}-{self.end}"

    def near(self, look):
        """What the contig has of its own near the skip, as (start, end, the parts of the reference
        it passes), and the same of what it walks a second time and of the stretch itself where it
        walks that in another place. Then the reference near by that it skips, and whether anything
        of its own reaches further than looked"""
        limit = self.looks()[look]
        low, high = self.at - limit, self.at + self.own + limit
        wide = max(limit, self.looks()[1])
        pieces, skipped, cut = [], [], False
        for d in self.departures:
            passes = ((d.leaves, d.leaves), (d.rejoins, d.rejoins))
            if d.along == d.lands and (d.rejoins > d.leaves) == d.along:
                span = max(min(d.leaves, d.rejoins), self.start - wide), min(max(d.leaves, d.rejoins), self.end + wide)
                skipped += [span] if span[1] - span[0] >= SOME else []
            if self.is_at(d) and d.own > 2 * limit:
                pieces += [(d.at, d.at + limit, passes), (d.at + d.own - limit, d.at + d.own, passes)]
                cut = True
            elif d.own:
                start, end = max(d.at, low), min(d.at + d.own, high)
                cut |= end - start < d.own
                pieces.append((start, end, passes))
        walks = [
            (min(d.rejoins, e.leaves), max(d.rejoins, e.leaves), d.lands, d.at + d.own, e.at)
            for d, e in zip(self.departures, self.departures[1:])
        ]
        twice, past = [(self.start, self.end)], []
        for a, b, *_ in walks:
            twice += common([(a, b)], merged(past))
            past.append((a, b))
        for a, b, along, first, last in walks:
            for x, y in common([(a, b)], merged(twice)):
                start, end = sorted(min(first + (r - a if along else b - r), last) for r in (x, y))
                cut |= start < low or end > high
                pieces.append((max(start, low), min(end, high), ((x, y),)))
        return [p for p in pieces if p[1] - p[0] >= SOME], merged(skipped), cut

    def may_have(self, size):
        """Whether `near` can give so much, known at a glance: from its own, or by walking back"""
        return sum(d.own for d in self.departures) >= size or any(
            d.along != d.lands or (d.rejoins < d.leaves) == d.along for d in self.departures
        )

    def is_at(self, departure):
        """Whether a departure is this skip"""
        return departure.at == self.at and departure.own == self.own

    def looks(self):
        """How far to look: close by, then as far as a copy that starts near can reach, which is
        within REACH or the stretch's own length, and then along the pieces found, to count copies"""
        reach = max(REACH, self.length)
        return min(5 * self.length, reach), reach + self.length, reach + self.length + FAR


class Place:
    """A stretch: skips that start and end within 500 bp of each other"""

    def __init__(self, skip):
        self.chrom, self.start, self.end = skip.chrom, skip.start, skip.end
        self.skips = []

    def settle(self):
        """The ends most haplotypes have"""
        ends = collections.Counter((s.start, s.end) for s in self.skips)
        self.start, self.end = min(ends, key=lambda e: (-ends[e], e))
        self.name = f"{self.chrom}:{self.start}-{self.end}"
        return self

    def turn(self):
        """The long ones last, and those with much to align before them"""
        if self.end - self.start >= LONG:
            return 2
        return int(sum(b - a for s in self.skips for a, b, _ in s.near(0)[0]) > 3_000_000)


def grouped(skips):
    near, out = [], []
    for skip in sorted(skips, key=lambda s: (s.start, s.end, s.path, s.at)):
        near = [p for p in near if skip.start - p.start <= SAME_PLACE]
        place = next((p for p in near if abs(skip.end - p.end) <= SAME_PLACE), None)
        if place is None:
            place = Place(skip)
            near.append(place)
            out.append(place)
        place.skips.append(skip)
    return [p.settle() for p in out]


Piece = collections.namedtuple("Piece", "start end first last made holds copies turned", defaults=(0, 0, 0, 0))


def pieces_of(text):
    """The departures that marks.cpp gives"""
    out = []
    for piece in text.split(",") if text != "." else ():
        span, on, _, *shares = piece.split(":")
        out.append(Piece(*map(int, [*span.split("-"), *on.split("-")]), *map(float, shares)))
    return out


class Look:
    """A line of marks.cpp"""

    def __init__(self, line):
        self.key, *fields = line.rstrip("\n").split("\t")
        # only where a copy stands, of a skip that needs no marks
        self.is_place = len(fields) == 2
        self.marks, self.again, self.lacks, self.near, self.held, self.itself, self.pieces = False, False, [], 0, 0, [], []
        if len(fields) > 1:
            self.itself, self.pieces = map(pieces_of, fields[-2:])
        if len(fields) > 2:
            self.marks, self.again = fields[0] != "0", fields[1] == "again"
            self.near, self.held, self.reference, self.contig = map(float, fields[2:6])
            self.own, self.there, self.words = int(fields[6]), float(fields[7]), int(fields[8])
            self.lacks = [tuple(map(int, part.split("-"))) for part in fields[11].split(",") if part != "."]
            self.blanks = int(fields[12])

    def is_less(self, more=0):
        """Whether the contig has less of the stretch, had it so many more of its words. Of a large
        one that was lost nearer by only the amount counts"""
        copies = self.reference - self.contig - more / max(self.words, 1)
        return copies >= FEWER and (self.again or self.own < self.words / 10 or self.there + more / self.own < OWN_THERE)

    def is_in_place(self):
        """Whether the stretch stands in its own place with its size changed: 80% of it, or a part
        whose rest isn't elsewhere in the contig either"""
        for piece in self.itself:
            if piece.turned < 0.5 and piece.copies >= PART:
                others = self.contig - piece.copies - (self.reference - 1)
                return piece.copies >= ENOUGH or others <= (1 - piece.copies) / 2
        return False

    def judged(self):
        """Whether the haplotype has the stretch, or None where that can't be told, and why"""
        if self.is_place:
            return True, "a piece of its own pays for it, among several like skips"
        if self.is_in_place():
            return False, IN_PLACE
        if not self.marks:
            if self.lacks:
                return None, LACKS
            return (False, NOWHERE) if self.near < MORE and self.held < PART else (None, "no marks on both sides")
        if not self.is_less():
            return True, "as much of it between two marks" if self.reference - self.contig < FEWER else "its own words are between the marks"
        if self.lacks and not self.is_less(covered(self.lacks)):
            return None, LACKS
        return (None, "a gap in the assembly between the marks") if self.blanks else (False, "less of it between two marks")


class Work:
    def __init__(self, folder):
        self.folder = os.path.abspath(folder)
        with open(self.path("settings.json")) as file:
            self.settings = json.load(file)

    def path(self, name):
        return os.path.join(self.folder, name)

    def take(self, name):
        """Whether this process is the first to come to something"""
        try:
            os.close(os.open(self.path(f"taken/{name}"), os.O_CREAT | os.O_EXCL))
            return True
        except FileExistsError:
            return False

    def chroms(self):
        return sorted(name.removesuffix(".tsv") for name in os.listdir(self.path("skips")) if name.endswith(".tsv"))

    def places(self, chrom, others=False):
        """The stretches of a sequence, with each skip that has as much near by as 80% of it, or with
        all others"""
        holes = self.settings["gaps"].get(chrom, [])
        with open(self.path(f"skips/{chrom}.tsv")) as lines:
            skips = [Skip(chrom, line) for line in lines]
        # an N of the reference is neither there nor missing, and a skip of mostly N says nothing
        for skip in skips:
            skip.known -= sum(max(0, min(b, skip.end) - max(a, skip.start)) for a, b in holes)
        def holds(s):
            size = ENOUGH * s.known
            return s.may_have(size) and sum(b - a for a, b, _ in s.near(-1)[0]) >= size

        return grouped(s for s in skips if 2 * s.known > s.length and holds(s) != others)

    def reference(self, regions):
        return bases_of(self.path("reference.fa"), regions)

    def contigs(self, chrom, pieces):
        """The bases of pieces of contigs, each (path, start, end), given with the parts of the
        reference that it passes"""
        lines = [
            f"{path}\t{start}\t{end}\t" + ",".join(f"{max(a - 1, 0)}-{b + 1}" for a, b in passes)
            for (path, start, end), passes in pieces.items()
        ]
        done = subprocess.run(
            [self.path("bin/windows"), self.settings["walks"], self.path("segments"), f"{self.settings['reference']}#0#{chrom}"],
            input="".join(line + "\n" for line in lines),
            capture_output=True,
            text=True,
            check=True,
        )
        out = dict(zip(pieces, done.stdout.split("\n")))
        for path, start, end in out:
            for first, last, file, at in self.filled.get(path, ()) if "N" in out[path, start, end] else ():
                low, high = max(start, first), min(end, last)
                if low < high:
                    with open(file) as lines:
                        lines.seek(at + low - first)
                        part = lines.read(high - low)
                    bases = out[path, start, end]
                    out[path, start, end] = bases[: low - start] + part + bases[high - start :]
        return out

    @functools.cached_property
    def filled(self):
        """By contig, what `fill` read of it from the assemblies: start, end, and the file and the
        place in it where the bases are. All of them are too much to hold. A contig of which only
        the end is known has nothing"""
        out = collections.defaultdict(list)
        for path in glob.glob(self.path("parts/*.tsv")):
            at = 0
            with open(path) as lines:
                for line in lines:
                    contig, start, bases = line.rstrip("\n").split("\t")
                    first = at + len(line) - len(bases) - 1
                    its = out[contig]
                    if bases != CONTIG_END:
                        its.append((int(start), int(start) + len(bases), path, first))
                    at += len(line)
        return out

    def tests(self, chrom, kind=""):
        out = []
        for path in sorted(glob.glob(self.path(f"tests{kind}/{chrom}.*jsonl"))):
            with open(path) as lines:
                out += map(json.loads, lines)
        return out

    def answers(self, chrom):
        """By skip, what its pieces say, those that read the assemblies last"""
        return {t["skip"]: t for kind in ("", AGAIN) for t in self.tests(chrom, kind)}

    def looks(self, chrom, kinds=("", AGAIN, PAID)):
        """By skip, what marks.cpp says of it"""
        out = {}
        for kind in kinds:
            for path in sorted(glob.glob(self.path(f"marks{kind}/{chrom}.*tsv"))):
                with open(path) as lines:
                    out |= {look.key: look for look in map(Look, lines)}
        return out

    def elsewhere(self):
        """By stretch, the runs of its 31-mers that the reference has nowhere far from it"""
        if not os.path.exists(self.path("elsewhere.tsv")):
            return {}
        with open(self.path("elsewhere.tsv")) as lines:
            rows = [line.rstrip("\n").split("\t") for line in lines]
        return {name: runs for name, _, runs in rows}


def laid(target, queries, options):
    """minimap2's alignments of each query to the target: the query's name, whether it is turned
    round, and arrays of a column for each run without a gap: its start and end on the target and
    on the query, how many of its bases are alike and how many not, and the gap after"""
    with tempfile.TemporaryDirectory(dir="/dev/shm") as folder:
        with open(f"{folder}/t", "w") as file:
            file.write(f">t\n{target}\n")
        with open(f"{folder}/q", "w") as file:
            file.writelines(f">{name}\n{bases}\n" for name, bases in queries.items())
        done = subprocess.run(
            ["minimap2", "-c", "--eqx", "-t1", *options.split(), f"{folder}/t", f"{folder}/q"],
            capture_output=True,
            text=True,
            check=True,
            timeout=TOO_SLOW,
        )
    for line in done.stdout.splitlines():
        fields = line.split("\t")
        back = fields[4] == "-"
        cigar = next(f[5:] for f in fields[12:] if f.startswith("cg:Z:"))
        size = np.array(list(map(int, re.findall(r"\d+", cigar))))
        kind = np.frombuffer(re.sub(r"\d+", "", cigar).encode(), np.uint8)
        same, other, more, less = (np.concatenate([[0], np.cumsum(size * (kind == ord(k)))]) for k in "=XID")
        # the runs are what stands between the gaps
        gaps = np.flatnonzero((kind == ord("I")) | (kind == ord("D")))
        first, last = np.concatenate([[0], gaps + 1]), np.concatenate([gaps, [len(size)]])
        gap = np.concatenate([size[gaps], [0]])
        at = int(fields[7]) + same + other + less
        on = same + other + more
        x, y = int(fields[2]) + on[first], int(fields[2]) + on[last]
        if back:
            x, y = int(fields[3]) - on[last], int(fields[3]) - on[first]
        yield fields[0], back, np.array([at[first], at[last], x, y, same[last] - same[first], other[last] - other[first], gap])


def alignments(stretch, queries, seeds=None):
    """The alignments of each query to the stretch, each cut at gaps of 50 bp or more, as (turned
    round, share alike, blocks), a block being its start and end on the stretch and on the query.
    By these seeds an Alu isn't laid on every other Alu"""
    out = collections.defaultdict(list)
    # fewer seeds and fewer second places where there is much to align
    much = sum(map(len, queries.values())) > 1_000_000
    seeds = seeds or f"-k19 -w{29 if len(stretch) >= LONG else 19 if much else 10} -m100 -s200"
    scores = f"--rmq=yes -A2 -B4 -O6,24 -E2,1 -z400,200 -N{3 if much else 10} -p0.02"
    for name, back, runs in laid(stretch, queries, f"{seeds} {scores}"):
        cuts = np.concatenate([[0], np.flatnonzero(runs[6] >= SOME) + 1, [runs.shape[1]]])
        for first, last in itertools.pairwise(cuts):
            part = runs[:, first:last]
            alike = int(part[4].sum())
            other = int(part[5].sum() + part[6, :-1].sum())
            if alike:
                out[name].append((back, alike / (alike + other), [tuple(b) for b in part[:4].T.tolist() if b[1] > b[0]]))
    return out


class Held:
    """What some bases have of a stretch: how alike the best partner of each base of the stretch
    is, the same way round and turned round, and how many of the bases themselves are so alike, in
    steps of half a percent"""

    def __init__(self, found, size, start, end):
        self.on = np.zeros((2, end - start), np.uint8)
        used = np.zeros((2, size), np.uint8)
        for back, alike, blocks in found:
            step = round(alike * STEPS)
            for a, b, x, y in blocks:
                u, v = max(a, start), min(b, end)
                if v > u:
                    x, y = (x + b - v, y - (u - a)) if back else (x + u - a, y - (b - v))
                    for part in (self.on[int(back), u - start : v - start], used[int(back), x:y]):
                        np.maximum(part, step, out=part)
        count = lambda x: np.bincount(x, minlength=STEPS + 1)
        self.used = np.array([count(used[0]), count(used[1]), count(used.max(axis=0))])
        self.shares = {}

    def like(self, least):
        return int(self.used[2, round(least * STEPS) :].sum())

    def share(self, way, known):
        if way not in self.shares:
            self.shares[way] = together([self], way, known)[0]
        return self.shares[way]


def together(pieces, way, length):
    """How much of a stretch of `length` known bases pieces have together, of the stretch and of
    them each base counted once, and how alike its best 80% are. `way` is 0 for the same way round,
    1 for turned round and 2 for either"""
    if not pieces:
        return 0, 0
    ways = [way] if way < 2 else [0, 1]
    on = np.maximum.reduce([p.on[k] for p in pieces for k in ways])
    counts = [np.bincount(on, minlength=STEPS + 1), sum(p.used[way] for p in pieces)]
    # from the most alike down
    there = np.minimum(*(c[:0:-1].cumsum() for c in counts))
    best = np.minimum(there, ENOUGH * length)
    if not best[-1]:
        return 0, 0
    alike = (np.diff(best, prepend=0) * np.arange(STEPS, 0, -1)).sum() / STEPS / best[-1]
    return round(float(there[-1]) / length, 3), round(float(alike), 3)


def copy_of(skip, holds):
    """The pieces that are the haplotype's copy: the nearest that holds enough alone, or else the
    nearest that do together"""
    holds = sorted(holds, key=lambda h: max(0, h[0] - skip.at - skip.own, skip.at - h[1]))
    alone = [h for h in holds if max(h[4:]) >= ENOUGH]
    out, total = alone[:1], 0
    for piece in [] if alone else holds:
        if total < ENOUGH:
            out.append(piece)
            total += max(piece[4:])
    return out


def between(skip, holds):
    """The reference that lies between a skip and its copy"""
    spans = [(skip.end, low) if low >= skip.end else (high, skip.start) for _, _, low, high, *_ in copy_of(skip, holds)]
    return merged([s for s in spans if s[1] > s[0]])


def test(work, name, first=0, kind=""):
    """Asks every haplotype that skips a stretch and has as much near by. Several processes, each
    with a name of its own, take the stretches in turn. By kind AGAIN those are asked again that the
    graph lacks a part for, where `fill` has read it. `first` is the turn to start with"""
    elsewhere = work.elsewhere()
    for folder in (f"tests{kind}", "taken", "slow"):
        os.makedirs(work.path(folder), exist_ok=True)

    def left(chrom, turn):
        answers = work.answers(chrom)
        done = {t["place"] for t in work.tests(chrom, kind)}
        for place in work.places(chrom):
            if kind:
                place.skips = [s for s in place.skips if s.path in work.filled and s.key in answers and lacks_part(answers[s.key], s.known)]
            if place.skips and place.turn() <= turn and place.name in elsewhere and place.name not in done and not os.path.exists(work.path(f"slow/{place.name}")):
                if work.take(place.name):
                    yield place

    # most of the time goes to a few stretches in arrays, so they come last
    for turn in range(int(first), 3):
        for chrom in sorted(work.chroms(), key=lambda c: (-os.path.getsize(work.path(f"skips/{c}.tsv")), c)):
            for place, its in answers(work, chrom, left(chrom, turn), elsewhere, 3 if turn else 2):
                if its is None:
                    if turn:
                        os.rename(work.path(f"taken/{place.name}"), work.path(f"slow/{place.name}"))
                    else:
                        os.remove(work.path(f"taken/{place.name}"))
                    continue
                with open(work.path(f"tests{kind}/{chrom}.{name}.jsonl"), "a") as file:
                    file.writelines(json.dumps(answer, separators=(",", ":")) + "\n" for answer in its)
            print(turn, chrom, flush=True)


def lacks_part(answer, known):
    return judged(answer, known)[1] == LACKS


def lacking(work, chrom):
    """What the graph lacks of contigs, as (path, start, end), where the pieces' answer hangs on it"""
    answers, pieces = work.answers(chrom), {}
    for place in work.places(chrom):
        for skip in place.skips:
            if skip.key in answers and lacks_part(answers[skip.key], skip.known):
                for start, end, passes in skip.near(-1)[0]:
                    pieces[skip.path, start, end] = passes
    contigs = work.contigs(chrom, pieces) if pieces else {}
    return {(path, start + n.start(), start + n.end()) for (path, start, _), bases in contigs.items() for n in re.finditer("N+", bases)}


def lacking_between(work, chrom):
    """The same between two marks"""
    looks = work.looks(chrom, [""])
    return {(key.rsplit(":", 2)[0], *part) for key, look in looks.items() if look.judged()[1] == LACKS for part in look.lacks}


def fill(work, part, of, wanted=lacking):
    """Reads from the assemblies what the graph lacks of contigs, where it could hold a stretch"""
    with open(work.path("assemblies.tsv")) as lines:
        address = dict(line.rstrip("\n").split("\t") for line in lines)
    mine = set(sorted(address)[part::of])
    os.makedirs(work.path("parts"), exist_ok=True)
    missing = collections.defaultdict(list)
    for chrom in work.chroms():
        parts = collections.defaultdict(list)
        for path, start, end in wanted(work, chrom):
            if haplotype_of(path) in mine:
                parts[path].append((start, end))
        for path, its in sorted(parts.items()):
            read = merged(part[:2] for part in work.filled.get(path, ()))
            for start, end in merged(its):
                if covered(common([(start, end)], read)) < end - start:
                    missing[haplotype_of(path)].append((chrom, path, start, end))
    for haplotype, its in missing.items():
        try:
            for (chrom, path, start, end), bases in zip(its, bases_of(address[haplotype], [piece[1:] for piece in its])):
                with open(work.path(f"parts/{chrom}.{part}.tsv"), "a") as file:
                    file.write(f"{path}\t{start}\t{bases}\n" if bases else "")
                    file.write(f"{path}\t{start + len(bases)}\t{CONTIG_END}\n" if len(bases) < end - start else "")
        except (OSError, subprocess.CalledProcessError) as error:
            print(haplotype, "not read:", error, file=sys.stderr, flush=True)


def answers(work, chrom, places, elsewhere, looks=3):
    """By place, what each haplotype has of the stretch it skips, for `judged`, or None where one
    needs more than so many looks, or more than TOO_SLOW"""
    places = iter(places)
    while batch := list(itertools.islice(places, 4)):
        out = collections.defaultdict(list)
        left, slow = [(place, place.skips) for place in batch], set()
        for look in range(looks):
            further = []
            for place, skips, contigs in with_contigs(work, chrom, left, look):
                unsettled = []
                try:
                    its = list(asked(work, place, skips, contigs, elsewhere, look))
                except subprocess.TimeoutExpired:
                    slow.add(place.name)
                    continue
                for skip, answer in zip(skips, its):
                    if not settled(answer, skip.known, look):
                        unsettled.append(skip)
                    else:
                        out[place.name].append(answer)
                if unsettled:
                    further.append((place, unsettled))
            left = further
        unsettled = {place.name for place, _ in left} | slow
        for place in batch:
            yield place, None if place.name in unsettled else out[place.name]


def with_contigs(work, chrom, left, look):
    """Places and skips with the bases of their pieces, for as many at a time as AT_ONCE allows"""
    batch, pieces, size = [], {}, 0
    for place, skips in [*left, (None, [])]:
        if batch and (place is None or size > AT_ONCE):
            contigs = work.contigs(chrom, pieces)
            for its in batch:
                yield *its, contigs
            batch, pieces, size = [], {}, 0
        if place:
            batch.append((place, skips))
            for skip in skips:
                for start, end, passes in skip.near(look)[0]:
                    if (skip.path, start, end) not in pieces:
                        pieces[skip.path, start, end] = passes
                        size += end - start


def words_of(bases, size):
    """The words of 16 or 31 bases as numbers, and which of them have no N"""
    code = CODE[np.frombuffer(bases.encode(), np.uint8)]
    words = np.where(code > 3, 0, code).astype(np.uint64)
    for k in (1, 2, 4, 8):
        words = words[:-k] << np.uint64(2 * k) | words[k:]
    more = size - SHORT
    if more:
        words = words[:-more] << np.uint64(2 * more) | words[more:] & np.uint64(4**more - 1)
    blanks = np.concatenate([[0], np.cumsum(code > 3)])
    return words, blanks[size:] == blanks[:-size]


def either_way(pieces, size):
    """The words of pieces, either way round, each once and in order"""
    found = [words_of(b, size) for piece in pieces if len(piece) >= size for b in (piece, turned(piece))]
    return once(np.concatenate([words[known] for words, known in found])) if found else np.zeros(0, np.uint64)


def once(words):
    """Sorted, each once. np.unique does it ten times slower"""
    words = np.sort(words)
    return words[np.concatenate([[True], words[1:] != words[:-1]])] if len(words) else words


def is_in(words, some):
    return some[np.minimum(np.searchsorted(some, words), len(some) - 1)] == words if len(some) else np.zeros(len(words), bool)


class Words:
    """The 31-mers of a stretch, and which of them the reference has nowhere else"""

    def __init__(self, stretch, beside, far):
        """`beside` is what lies on either side of the stretch, `far` the runs that elsewhere.cpp
        gives"""
        self.every, known = words_of(stretch, WORD)
        only = np.zeros(len(self.every), bool)
        for run in far.split():
            if run != ".":
                a, b = map(int, run.split("-"))
                only[a:b] = True
        only &= known & ~is_in(self.every, either_way(beside, WORD))
        self.every, self.is_only = self.every[known], only[known]
        self.only = self.every[self.is_only]
        self.met = {}

    def shares(self, pieces):
        """How much of all, and of those only the stretch has, is in pieces, either way round"""
        has = np.zeros(len(self.every), bool)
        for piece in pieces:
            if piece not in self.met:
                self.met[piece] = is_in(self.every, either_way([piece], WORD))
            has |= self.met[piece]
        return [round(float(some.mean()), 3) if len(some) else 0 for some in (has, has[self.is_only])]


def times(bases, stretch):
    """How often some bases have the stretch, by its 16-mers, either way round"""
    like = either_way([stretch], SHORT)
    count = lambda some: sum(int((is_in(w, like) & k).sum()) for w, k in (words_of(b, SHORT) for b in (some, turned(some))))
    return round(count(bases) / max(count(stretch), 1), 3)


def once_in_itself(stretch):
    """How much of a stretch's 16-mers it has once only: under a tenth or two in a row of small
    units, nine tenths and more in others"""
    words, known = words_of(stretch, SHORT)
    words = np.sort(words[known])
    same = words[1:] == words[:-1]
    twice = np.concatenate([[False], same]) | np.concatenate([same, [False]])
    return round(1 - float(twice.mean()), 3) if len(words) else 0


def marks(work, kind=""):
    """Has marks.cpp count between two marks for each haplotype whose pieces don't say that it has
    the stretch, and say for the others where on the reference their pieces stand. By kind AGAIN
    those are asked again whose answer hangs on a part that `fill` has read. Of several processes
    the first to come to a sequence writes down whom to ask, and all take MANY of those at a time"""
    for folder in (f"marks{kind}", "taken"):
        os.makedirs(work.path(folder), exist_ok=True)
    chroms = sorted(work.chroms(), key=lambda c: (-os.path.getsize(work.path(f"skips/{c}.tsv")), c))
    for chrom in chroms:
        if work.take(f"lines {chrom}"):
            lines = sorted(to_mark(work, chrom, kind))
            for k in range(0, len(lines), MANY):
                path = work.path(f"marks{kind}/{chrom}.{k // MANY}")
                if not os.path.exists(f"{path}.tsv"):
                    with open(f"{path}.part", "w") as file:
                        file.writelines("\t".join(map(str, line)) + "\n" for line in lines[k : k + MANY])
                    os.rename(f"{path}.part", f"{path}.in")
            work.take(f"written {chrom}")
    while True:
        written = all(os.path.exists(work.path(f"taken/written {chrom}")) for chrom in chroms)
        for path in sorted(glob.glob(work.path(f"marks{kind}/*.in")), key=lambda p: -os.path.getsize(p) if os.path.exists(p) else 0):
            if work.take(os.path.basename(path)):
                count_between(work, path, kind)
        if written:
            return
        time.sleep(1)


def to_mark(work, chrom, kind):
    """The lines of marks.cpp for a sequence"""
    answers, looks = work.answers(chrom), work.looks(chrom, [""]) if kind else {}
    for place in (*work.places(chrom), *work.places(chrom, others=True)):
        for skip in place.skips:
            has, why = judged(answers[skip.key], skip.known) if skip.key in answers else (None, LEFT)
            if why == IN_PLACE or (kind and (skip.path not in work.filled or looks[skip.key].judged()[1] != LACKS)):
                continue
            copy = copy_of(skip, answers[skip.key]["holds"]) if has else []
            ends = [skip.at, skip.at + skip.own, *(end for piece in copy for end in piece[:2])]
            yield (skip.start, skip.end, skip.path, skip.at, skip.own, *((min(ends), max(ends)) if has else (0, 0)))


def count_between(work, path, kind):
    chrom = os.path.basename(path).rsplit(".", 2)[0]
    parts = ",".join(sorted(glob.glob(work.path(f"parts/{chrom}.*.tsv")))) if kind else "."
    out = path.removesuffix(".in")
    with open(path) as lines, open(f"{out}.part", "w") as file:
        subprocess.run(
            [work.path("bin/marks"), work.settings["walks"], work.path("segments"), f"{work.settings['reference']}#0#{chrom}", parts],
            stdin=lines,
            stdout=file,
            check=True,
        )
    os.rename(f"{out}.part", f"{out}.tsv")
    os.remove(path)


def asked(work, place, skips, contigs, elsewhere, look):
    """What haplotypes that skip a stretch have of it, in the order of `skips`"""
    low, high = min(s.start for s in place.skips), max(s.end for s in place.skips)
    near = {s.key: s.near(look) for s in skips}
    spans = sorted({tuple(a) for _, skipped, _ in near.values() for a in skipped})
    stretch, *others = work.reference([(place.chrom, low, high), *((place.chrom, a, b) for a, b in spans)])
    # the same bases, of however many haplotypes, are aligned once
    names = {}
    for bases in [*others, *(contigs[s.path, a, b] for s in skips for a, b, _ in near[s.key][0])]:
        names.setdefault(bases, str(len(names)))
    found = alignments(stretch, {name: bases for bases, name in names.items()})
    skipped_bases = dict(zip(spans, others))
    reach = max(REACH, high - low)
    start = max(0, low - reach)
    [round_about] = work.reference([(place.chrom, start, high + reach)])
    words = Words(
        round_about[place.start - start : place.end - start],
        (round_about[: place.start - start], round_about[place.end - start :]),
        elsewhere[place.name],
    )
    often = times(round_about, round_about[place.start - start : place.end - start])
    own = [len(words.every), len(words.only), once_in_itself(round_about[place.start - start : place.end - start])]
    held = {}

    def holds(bases, skip):
        key = names[bases], skip.start, skip.end
        if key not in held:
            if len(held) * (high - low) > AT_ONCE:
                held.clear()
            held[key] = Held(found.get(names[bases], []), len(bases), skip.start - low, skip.end - low)
        return held[key]

    for skip in skips:
        pieces, skipped, cut = near[skip.key]
        its = [contigs[skip.path, a, b] for a, b, _ in pieces]
        have = [holds(bases, skip) for bases in its]
        lost = [holds(skipped_bases[tuple(a)], skip) for a in skipped]
        here = [h for (a, b, _), h in zip(pieces, have) if skip.at <= a and b <= skip.at + skip.own]
        answer = {
            "place": place.name,
            "skip": skip.key,
            "near": often,
            "own": own,
            "look": look,
            "cut": cut,
            "copies": [round(sum(h.like(LIKE) for h in some) / skip.known, 3) for some in (lost, have)],
            "ways": [together(have, way, skip.known) for way in (0, 1, 2)],
            "here": [together(here, way, skip.known) for way in (0, 1)],
            "unknown": sum(bases.count("N") for bases in its),
            "holds": [],
        }
        for (a, b, passes), h in zip(pieces, have):
            shares = [h.share(way, skip.known) for way in (0, 1)]
            if max(shares) >= 0.05:
                answer["holds"].append([a, b, min(map(min, passes)), max(map(max, passes)), *shares])
        if enough(answer["ways"][2]):
            answer["words"] = [len(words.every), len(words.only), *words.shares(its)]
            answer["between"] = [covered(between(skip, answer["holds"]))]
        yield answer


def enough(held):
    share, alike = held
    return share >= ENOUGH and alike >= ALIKE


def is_unit(near, own):
    """Whether a stretch can be told from others: the reference has it at most twice near by, a tenth
    of its words nowhere else, as where units differ by one base in 300, and it is no row of small
    units itself. Then which of two units a haplotype lacks has an answer. In a row of many, and of
    equal ones, only the amount has"""
    every, only, once = own
    return near < 2.5 and only >= max(WORD, every / 10) and once >= 0.5


def judged(answer, known):
    """What a haplotype's pieces say of the stretch it skips: True where it has it, False where it
    has it there with its size changed, and None where they leave it open, and why"""
    unknown = answer["unknown"] / known
    if enough(answer["here"][0]):
        return False, IN_PLACE
    if not enough(answer["ways"][2]):
        return None, LACKS if unknown and answer["ways"][2][0] + unknown >= ENOUGH else NOTHING
    skipped, has = answer["copies"]
    if answer["between"][0] == 0 and skipped - has < FEWER:
        return True, "it stands in its own place, turned round or cut otherwise"
    if is_unit(answer["near"], answer["own"]):
        *_, there, only_there = answer["words"]
        return (True, "the words that only it has are in the pieces") if only_there >= there / 2 else (None, "another of its kind")
    if skipped - has < FEWER:
        return True, "as many copies, and none has a name"
    if skipped - has - unknown < FEWER:
        return None, LACKS
    return None, TOO_LONG if answer["cut"] else "fewer copies than the reference"


def decided(skip, answer, look):
    """Whether a haplotype has the stretch it skips, True or False, or None where that can't be
    told, and why"""
    has, why = judged(answer, skip.known) if answer else (None, LEFT)
    if has or why == IN_PLACE:
        return has, why
    return look.judged() if look else (None, LEFT)


def settled(answer, known, look):
    """Whether there is no need to look further"""
    has, why = judged(answer, known)
    return look == 2 or not answer["cut"] or has or why == IN_PLACE or (look == 1 and why != TOO_LONG)


def copies_in(skip, answer, look):
    """The pieces that are a named haplotype's copies"""
    if answer and judged(answer, skip.known)[0]:
        copy = copy_of(skip, answer["holds"])
        return [p for p in look.pieces if any(p.first < end and start < p.last for start, end, *_ in copy)]
    return [p for p in look.pieces if look.is_place or p.made >= MADE or p.holds >= HOLDS]


def copies_of(skip, answer, look, lost):
    """Where on the reference the haplotype's copies stand. Not where it has lost what else it skips
    there"""

    def is_loss(p):
        return any(p.first <= s.at and s.at + s.own <= p.last and p.start <= s.start and s.end <= p.end for s in lost)

    return [(p.start, p.end) for p in copies_in(skip, answer, look) if not is_loss(p)]


def pay(work):
    """Matches the skips left lost with pieces that hold the stretch, each with one, and has
    marks.cpp say where on the reference those stand. A piece that is another's copy already, or that
    stretch itself with its size changed, pays for none"""
    for folder in (f"marks{PAID}", "taken"):
        os.makedirs(work.path(folder), exist_ok=True)
    for chrom in sorted(work.chroms(), key=lambda c: (-os.path.getsize(work.path(f"skips/{c}.tsv")), c)):
        if not work.take(f"paid {chrom}"):
            continue
        answers, looks = work.answers(chrom), work.looks(chrom, ("", AGAIN))
        lost, used = [], collections.defaultdict(list)
        for place in (*work.places(chrom), *work.places(chrom, others=True)):
            for skip in place.skips:
                answer, look = answers.get(skip.key), looks.get(skip.key)
                has, why = decided(skip, answer, look)
                if why == IN_PLACE:
                    used[skip.path].append((skip.at, skip.at + skip.own))
                elif has is not False:
                    used[skip.path] += [(p.first, p.last) for p in copies_in(skip, answer, look)] if look else []
                elif answer and enough(answer["ways"][2]):
                    lost.append((place, skip, answer))
        pairs = []
        for place, skip, answer in lost:
            for start, end, low, high, *shares in answer["holds"]:
                spent = covered(common([(start, end)], merged(used[skip.path])))
                if max(shares) >= ENOUGH and 2 * spent < end - start:
                    pairs.append((place, skip, answer, (start, end), ((low, low), (high, high))))
        fits = sorted(fitting(work, chrom, pairs), key=lambda fit: fit[0])
        paid, spent, lines = set(), set(), []
        for _, skip, piece, (start, end) in fits:
            if skip.key not in paid and piece not in spent:
                paid.add(skip.key)
                spent.add(piece)
                lines.append((skip.start, skip.end, skip.path, skip.at, skip.own, start, end))
        path = work.path(f"marks{PAID}/{chrom}.0.in")
        with open(path, "w") as file:
            file.writelines("\t".join(map(str, line)) + "\n" for line in sorted(lines))
        count_between(work, path, PAID)
        print(chrom, len(lines), "of", len(lost), flush=True)


def fitting(work, chrom, pairs):
    """How well a piece fits a skip, for each pair where it can be its copy: (rank, skip, piece,
    where that is on the contig). First come those where it has the words that only this stretch has.
    A stretch with a name whose words it lacks isn't in it, but another of its kind"""
    contigs = work.contigs(chrom, {(skip.path, *span): passes for _, skip, _, span, passes in pairs}) if pairs else {}
    elsewhere, words = work.elsewhere() if pairs else {}, {}
    for place, skip, answer, (start, end), _ in pairs:
        if place.name not in words:
            reach = max(REACH, place.end - place.start)
            first = max(0, place.start - reach)
            [bases] = work.reference([(chrom, first, place.end + reach)])
            a, b = place.start - first, place.end - first
            words = {place.name: Words(bases[a:b], (bases[:a], bases[b:]), elsewhere[place.name])}
        there, only_there = words[place.name].shares([contigs[skip.path, start, end]])
        has_name = is_unit(answer["near"], answer["own"])
        if has_name and only_there < there / 2:
            continue
        size = round(abs(end - start - skip.length) / skip.length, 2)
        apart = max(0, start - skip.at - skip.own, skip.at - end)
        departure = next((d for d in skip.departures if d.at <= start and end <= d.at + d.own), None)
        piece = (skip.path, departure.at, departure.own) if departure else (skip.path, start, end)
        rank = (0, -round(only_there, 1), size, apart) if has_name else (1, size, -only_there, apart)
        yield (*rank, skip.key), skip, piece, (start, end)


def listed(work):
    """The lines of the list, and how often each part of the rule decides"""
    print("# Stretches of the reference that this graph has some haplotypes skip although their own contigs have them near by, turned round or further on. A haplotype named here has not lost the stretch.")
    print(f"# {work.settings['graph']} reference:Z:{work.settings['reference']}")
    print("#chrom", "start", "end", "stretch", "copies", "haplotypes", sep="\t")
    counts, stretches_of = collections.Counter(), collections.defaultdict(set)
    for chrom in work.chroms():
        answers, looks = work.answers(chrom), work.looks(chrom)
        verdicts, skips, lost = {}, {}, collections.defaultdict(list)
        for place in (*work.places(chrom), *work.places(chrom, others=True)):
            for s in place.skips:
                skips[s.key] = s
                has, why = verdicts[s.key] = decided(s, answers.get(s.key), looks.get(s.key))
                counts[has, why] += 1
                stretches_of[has, why].add(place.name)
                if has is False and why != IN_PLACE:
                    lost[s.path].append(s)
        lines = []
        for place in grouped(skips[key] for key, (has, _) in verdicts.items() if has is not False):
            start, end = min(s.start for s in place.skips), max(s.end for s in place.skips)
            named = collections.defaultdict(list)
            for s in place.skips:
                its = s.key in looks and copies_of(s, answers.get(s.key), looks[s.key], lost[s.path])
                named[s.haplotype] += its or [(start, end)]
            where = merged([(a, max(b, a + 1)) for spots in named.values() for a, b in spots], SAME_PLACE)
            by_spots = collections.defaultdict(list)
            for haplotype, spots in named.items():
                by_spots[tuple((a, b) for a, b in where if any(a <= x and y <= b for x, y in spots))].append(haplotype)
            for spots, haplotypes in by_spots.items():
                low, high = min(start, spots[0][0]), max(end, *(b for _, b in spots))
                lines.append((low, high, f"{start}-{end}", " ".join(f"{a}-{b}" for a, b in spots), " ".join(sorted(haplotypes))))
            counts["stretches named"] += 1
            counts["haplotypes named"] += len(named)
        for line in sorted(lines):
            print(chrom, *line, sep="\t")
    kinds = {True: "named", False: "not named", None: "named, not known"}
    for key, count in counts.most_common():
        text = key if isinstance(key, str) else f"{len(stretches_of[key])}\t{kinds[key[0]]}: {key[1]}"
        print(count, text, sep="\t", file=sys.stderr)


def check(work, path):
    """That a list says what its readers take it to say: each haplotype it names is one of the
    graph, with a skip inside the stretch and a piece of its own in each place of a copy, or else
    the stretch for that place. And that it leaves those without the stretch that are known to lack
    it"""
    with gzip.open(work.settings["walks"], "rt") as lines:
        header = itertools.takewhile(lambda line: line.startswith("#"), lines)
        haplotypes = {line.split()[1] for line in header if line.startswith("#haplotype")}
    with gzip.open(path, "rt") as lines:
        rows = [line.rstrip("\n").split("\t") for line in lines if not line.startswith("#")]
    span = lambda text: tuple(map(int, text.split("-")))
    wrong = []
    for chrom, its in itertools.groupby(rows, key=lambda row: row[0]):
        skips, looks = collections.defaultdict(list), work.looks(chrom)
        with open(work.path(f"skips/{chrom}.tsv")) as lines:
            for skip in (Skip(chrom, line) for line in lines):
                skips[skip.haplotype].append(skip)
        for _, start, end, stretch, copies, named in its:
            (low, high), spots = span(stretch), [span(c) for c in copies.split(" ")]
            ends = [low, high, *itertools.chain(*spots)]
            if (int(start), int(end)) != (min(ends), max(ends)) or low >= high or any(a > b for a, b in spots):
                wrong.append((chrom, stretch, "its spans"))
            for haplotype in named.split(" "):
                inside = [s for s in skips[haplotype] if low <= s.start and s.end <= high]
                pieces = [p for s in inside if s.key in looks for p in looks[s.key].pieces]
                # one laid on the reference's own steps has no piece
                held = all((a <= low and high <= b) or any(a <= p.start and p.end <= b for p in pieces) for a, b in spots)
                if haplotype not in haplotypes or not inside or not held:
                    wrong.append((chrom, stretch, haplotype, "no skip inside" if not inside else "no piece inside" if not held else "unknown"))
    print(len(rows), "lines,", len(wrong), "wrong", *wrong[:10], sep="\n" if wrong else " ")
    with open(os.path.join(os.path.dirname(os.path.realpath(__file__)), "known.tsv")) as lines:
        known = [line.rstrip("\n").split("\t") for line in lines if line.startswith(work.settings["graph"])]
    off = 0
    for _, chrom, start, end, lack, what in known:
        without = set()
        with open(work.path(f"skips/{chrom}.tsv")) as lines:
            for a, b, path, _ in (line.split("\t", 3) for line in lines):
                a, b, haplotype = int(a), int(b), haplotype_of(path)
                if abs(a - int(start)) <= 1000 and abs(b - int(end)) <= 1000:
                    lines_of = (r for r in rows if r[0] == chrom and span(r[3])[0] <= a and b <= span(r[3])[1])
                    if not any(haplotype in r[5].split(" ") for r in lines_of):
                        without.add(haplotype)
        if len(without) != int(lack):
            off += 1
            print(f"{chrom}:{start}-{end}: {len(without)} lack it, known {lack}: {what}")
    print(len(known), "known stretches,", off, "off")
    return not wrong and not off


def stretches(work):
    sizes = {}
    with open(work.path("reference.fa.fai")) as lines:
        for line in lines:
            name, size, *_ = line.split("\t")
            sizes[name] = int(size)
    known = work.elsewhere()
    for chrom in work.chroms():
        places = [p for p in work.places(chrom) if p.name not in known]
        for i in range(0, len(places), 200):
            part = places[i : i + 200]
            reach = [max(REACH, p.end - p.start) for p in part]
            regions = [(chrom, max(0, p.start - r), min(sizes[chrom], p.end + r)) for p, r in zip(part, reach)]
            for place, (_, start, _), bases in zip(part, regions, work.reference(regions)):
                print(f">{place.name} {place.start - start} {place.end - start}\n{bases}")


def settings(folder, walks):
    """What the other commands need to know of a graph: its walk file, the reference that is read
    from it, and that reference's runs of N"""
    with gzip.open(walks, "rt") as lines:
        header = list(itertools.takewhile(lambda line: line.startswith("#"), lines))
    gaps = collections.defaultdict(list)
    with open(os.path.join(folder, "gaps.txt")) as lines:
        for line in lines:
            name, start, end = line.split()
            gaps[name].append((int(start), int(end)))
    out = {
        "walks": walks,
        "graph": re.search(r"graph:Z:\S+", header[0])[0],
        "reference": next(line.split()[1] for line in header if line.startswith("#reference")),
        "gaps": gaps,
    }
    with open(os.path.join(folder, "settings.json"), "w") as file:
        json.dump(out, file)


def main():
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    command, folder, *rest = sys.argv[1:]
    if command == "settings":
        settings(folder, *rest)
        return
    work = Work(folder)
    if command == "stretches":
        stretches(work)
    elif command == "test":
        test(work, *rest)
    elif command == "again":
        test(work, *rest, kind=AGAIN)
    elif command == "marks":
        marks(work)
    elif command == "remark":
        marks(work, AGAIN)
    elif command == "pay":
        pay(work)
    elif command == "fill":
        fill(work, *map(int, rest))
    elif command == "fillmarks":
        fill(work, *map(int, rest), wanted=lacking_between)
    elif command == "list":
        listed(work)
    elif command == "check":
        sys.exit(not check(work, *rest))
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
