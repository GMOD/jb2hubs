#!/usr/bin/env python3
"""Says of each large change that a graph's walks make whether the assembly bears it out: true, false or can't tell, and why.

  judgeChanges.py --gfa graph.gfa.gz --ref mm39 --fasta A=a.fa --fasta B=b.fa [--changes list.tsv] --out judged.tsv [--jobs 8]

A change is reference that a walk skips, or sequence of its own in place of it, or both. A walk can make one that its assembly
doesn't have: over a gap that nothing marks, in a cluster of like genes, where it takes one copy for pieces of others, or where
it has the skipped reference all the same, as sequence of its own.

  --gfa      S lines with bases, and W or P lines named sample#hap#contig. The reference is the sample --ref names
  --fasta    a sample or sample#hap, and its assembly. A record has the contig's name, the whole path name, or the contig's
             name with or without chr. samtools indexes it
  --changes  a TSV: path (or sample#hap), reference sequence (chr1 or its path name), from, to, and the bp of its own or a dot.
             From and to are 0-based, the ends of the reference on either side, as in an events file of gfa-to-tabix.
             Without it: every change that skips --least bp or more, or has as many of its own
  --least    10000. The rules are for 1 kb and more
  --whole    look for a skipped stretch in the whole assembly, not in the records alone that the haplotype's walks on that
             reference sequence are of. A stretch on a contig that the graph leaves out is found so. Takes 12 GB a job for 3 Gb
  --work     where to keep what is made on the way

A change is true where all of this holds:
  1. Its two sides, 5 kb of walk each, lie in the assembly on one record, the same way round, with no run of 10 N or more
     between, as far apart as on the walk: to 2% of that or 1 kb, or a tenth of a change under 10 kb. A distance off by up to
     half the change will do where none of the skipped reference is between: it is lost, or what is gained has another length.
  2. The assembly next to it is the reference that the walk says it is. From the place 1 found it is read on both sides, 50 kb
     and as far as the change is long, to a run of N at most, and mapped to the reference, each base to its best place alone.
     On both sides most of the nearest 5 kb that have one place have to go where the walk says. Further off proves nothing:
     past the next false change the walk can be right again.
  3. The assembly doesn't have 10 kb of the skipped stretch, or more than half of it, on a piece that the walks leave out.
     Each place that the stretch goes to in the assembly is mapped, with the 50 kb around it, to the walks and to the skipped
     stretches together. What the walks have too goes to the walks: the other copy of two, a repeat in its own surroundings.
  4. The skipped stretch isn't what lies between the sides: that is mapped to it, and what is in line, or in line and turned
     round, is there. lost_bp is the rest. 10 kb has to be left of a stretch that long, or nine tenths of a shorter one. Where
     less than that is skipped, it has to be left of what is gained. Nor is the whole stretch, to the measure of 1, in sequence that the walk has of its own elsewhere:
     each such piece is mapped to the reference and goes to its best place alone. That is a stretch moved, not lost.
It can't tell where a side has no place, or lies in a repeat (a mapping quality under 20) with nothing near that has one place.
What is there is counted from the aligned blocks. An alignment's start and end don't say it: it can run over a deletion.

Needs minimap2 and samtools. judgeChangesPlants.py puts changes to it that are known."""

import argparse, bisect, collections, gzip, os, re, shutil, subprocess, sys, tempfile
from multiprocessing import Pool

FLANK, AROUND, SURE, HIT, EACH, BIG = 5000, 50000, 20, 1000, 50, 10000
COMP = str.maketrans("ACGTNacgtn", "TGCANtgcan")
HEAD = "path ref from to own_bp verdict why lost_bp place found_bp N_between stretch_between left_agrees left_told right_agrees right_told stretch_left_out left_out_at stretch_moved"
Change = collections.namedtuple("Change", "row walk x y own a b i j")
Place = collections.namedtuple("Place", "record strand left right found n")


def turned(s):
    return s[::-1].translate(COMP)


def allowed(size, distance):
    return max(min(1000, abs(size) / 10), 0.02 * abs(distance))


def minimap2(target, query, *options):
    r = subprocess.run(
        ["minimap2", "-cx", "asm20", *options, "-t1", target, query],
        capture_output=True,
        text=True,
    )
    if r.returncode:
        sys.exit(f"minimap2 {target} {query}: {r.stderr[-500:]}")
    return [
        c for c in (l.split("\t") for l in r.stdout.splitlines()) if int(c[9]) >= HIT
    ]


def make_index(fa, out, threads):
    subprocess.run(
        ["minimap2", "-x", "asm20", f"-t{threads}", "-I", "64G", "-d", out, fa],
        stderr=subprocess.DEVNULL,
        check=True,
    )


def blocks(c):
    """(query, target, bp, turned) of each run of bases that lie on bases, of a PAF line's columns"""
    back = c[4] == "-"
    q, t = int(c[3] if back else c[2]), int(c[7])
    for n, op in re.findall(
        r"(\d+)([MIDNX=])", next(v for v in c[12:] if v.startswith("cg:Z:"))[5:]
    ):
        n = int(n)
        if op in "M=X":
            yield q, t, n, back
        if op not in "DN":
            q += -n if back else n
        if op != "I":
            t += n


def covered(spans):
    bp = end = 0
    for a, b in sorted(spans):
        bp += max(0, b - max(a, end))
        end = max(end, b)
    return bp


def in_line(ps, turned_round):
    """how much of the target the query has in one order, of alignments of one to the other"""
    ps = sorted(
        (p for p in ps if (p[4] == "-") == turned_round), key=lambda p: int(p[7])
    )
    best = []
    for p in ps:
        q0, q1 = (-int(p[3]), -int(p[2])) if turned_round else (int(p[2]), int(p[3]))
        before = max(
            (b for b in best if b[1] < q0 + 500 and b[2] < int(p[7]) + 500),
            key=lambda b: b[0],
            default=(0, 0, 0, []),
        )
        best.append((before[0] + int(p[9]), q1, int(p[8]), [*before[3], p]))
    line = max(best, key=lambda b: b[0], default=(0, 0, 0, []))[3]
    return covered((t, t + n) for p in line for _, t, n, _ in blocks(p))


class Walk:
    """A contig's walk, all its lines in one, run the way most of it runs on the reference. A step is a segment and its strand,
    or how many bp lie between two lines"""

    def __init__(self, name, steps):
        self.name = name
        on = collections.Counter()
        for s in steps:
            if type(s) is str and s[1:] in at:
                on[at[s[1:]][0], s[0]] += length[s[1:]]
        self.ref, way = on.most_common(1)[0][0] if on else (None, ">")
        self.steps = (
            steps
            if way == ">"
            else [
                s if type(s) is int else ("<" if s[0] == ">" else ">") + s[1:]
                for s in reversed(steps)
            ]
        )
        self.place, x = [], 0
        for s in self.steps:
            self.place.append(x)
            x += self.bp(s)
        # where it is on its reference: the place on the walk, on the reference, and the bp
        self.on = [
            (k, x, at[s[1:]][1], length[s[1:]])
            for k, (s, x) in enumerate(zip(self.steps, self.place))
            if type(s) is str and s[0] == ">" and at.get(s[1:], [0])[0] == self.ref
        ]
        self.starts = [v[1] for v in self.on]

    @staticmethod
    def bp(s):
        return s if type(s) is int else length[s[1:]]

    def changes(self, least):
        last = None
        for k, x, r, n in self.on:
            if last and r < last[2]:
                continue
            if last:
                i, a, u = last
                if max(r - u, x - a) >= least:
                    yield u, r, x - a, a, x, i, k
            last = k, x + n, r + n

    def find(self, x, y, own):
        """the change from x to y, the one whose own bp are nearest to those asked for"""
        best = None
        ends = [(k, w + n) for k, w, r, n in self.on if r + n == x]
        for k, w, r, _ in self.on:
            if r == y:
                for i, a in ends:
                    if i < k:
                        got = (abs(w - a - (own or 0)), x, y, w - a, a, w, i, k)
                        best = min(best or got, got)
        return best and best[1:]

    def spell(self, i, j):
        return "".join(
            bases[s[1:]] if s[0] == ">" else turned(bases[s[1:]])
            for s in self.steps[i:j]
        )

    def side(self, k, way):
        """the 5 kb of walk that start at step k and go one way, to the end of a line at most"""
        got, n = [], 0
        while 0 <= k < len(self.steps) and n < FLANK and type(self.steps[k]) is str:
            got.append(self.spell(k, k + 1))
            n += len(got[-1])
            k += way
        return "".join(got)[:FLANK] if way > 0 else "".join(reversed(got))[-FLANK:]

    def pieces(self):
        """its lines, spelled"""
        i = 0
        for k, s in enumerate([*self.steps, 0]):
            if type(s) is int:
                if k > i:
                    yield self.spell(i, k)
                i = k + 1

    def of_its_own(self):
        """each run of 1 kb or more off its reference, spelled"""
        on = {k for k, *_ in self.on}
        i, n = 0, 0
        for k, v in enumerate([*self.steps, 0]):
            if k in on or type(v) is int:
                if n >= HIT:
                    yield self.spell(i, k)
                i, n = k + 1, 0
            else:
                n += self.bp(v)

    def says(self, x):
        """the reference that the walk's base x is, None where it is the walk's own"""
        i = bisect.bisect_right(self.starts, x) - 1
        if i >= 0 and x < self.on[i][1] + self.on[i][3]:
            return self.on[i][2] + x - self.on[i][1]


class Records(dict):
    """a FASTA's records, each read when it is asked for"""

    def __init__(self, file):
        self.file, self.gaps = file, {}

    def __missing__(self, n):
        r = subprocess.run(
            ["samtools", "faidx", self.file, n],
            capture_output=True,
            text=True,
            check=True,
        ).stdout
        self[n] = "".join(r.split("\n")[1:])
        return self[n]

    def runs_of_n(self, n):
        if n not in self.gaps:
            self.gaps[n] = [m.span() for m in re.finditer("[Nn]{10,}", self[n])]
        return self.gaps[n]


def places(c, L, R, records):
    """where the assembly has both sides of a change: all places that hold it, the best match first, or the nearest to it"""
    best, held = None, []
    for r, s, a, m in L:
        for u, v, b, o in R:
            if (r, s) == (u, v):
                lo, hi = sorted((abs(a), abs(b)))
                n = sum(h - g for g, h in records.runs_of_n(r) if g < hi and h > lo)
                off = abs(b - a - c.own)
                got = Place(r, s, abs(a), abs(b), b - a, n)
                best = min(
                    best or (bool(n), off, got),
                    (bool(n), off, got),
                    key=lambda v: v[:2],
                )
                if not n and off <= allowed(c.own - c.y + c.x, max(c.own, abs(b - a))):
                    held.append((-m - o, got))
    return [v for _, v in sorted(held)[:20]], best and best[2]


def judge(c, held, best, told, none, there, near, left_out, moved):
    size, skips = c.own - c.y + c.x, c.y - c.x
    if not best:
        return (
            ("can't tell", "a side has no place")
            if none or not told
            else ("false", "its sides lie on two records or opposite ways")
        )
    if best.n and not held:
        return (
            ("false", "a run of N between its sides")
            if told
            else ("can't tell", "a side lies in a repeat")
        )
    there, back = max(there), there[1] > there[0]
    enough = min(
        BIG, 0.9 * max(skips, c.own)
    )  # what has to be left of a stretch, or of what is gained, that is as long
    if skips >= enough and there >= skips - allowed(skips, skips):
        return (
            "false",
            "the stretch is there, turned round" if back else "the stretch is there",
        )

    def side(agrees, one):
        return None if one < HIT else "right" if agrees > one / 2 else "wrong"

    is_ = {side(*near[:2]), side(*near[2:])}
    if "wrong" in is_ and (held or told):
        return "false", "a side is other reference"
    if left_out >= BIG or left_out > skips / 2 and skips > c.own:
        return "false", "the assembly has the stretch, the walk leaves it out"
    if is_ != {"right"}:
        if told and not held:
            return "false", "its sides are not so far apart"
        return (
            "can't tell",
            "nothing next to a side has one place"
            if held
            else "a side lies in a repeat",
        )
    if skips >= enough and moved >= skips - allowed(skips, skips):
        return "false", "the stretch is in the walk's own sequence elsewhere"
    if held:
        if (skips if skips >= enough else c.own) - there < enough:
            return "false", "part of the stretch is there"
        return "true", "the assembly has it" if there <= allowed(
            skips, skips
        ) else "the assembly has it, with part of the stretch"
    off = abs(best.found - c.own)
    if (
        off <= max(allowed(size, 0), abs(size) / 2)
        and best.found >= -FLANK
        and min(there, max(best.found, 0)) <= allowed(size, skips)
    ):
        return "true", "the assembly has it, of another length"
    return "false", "its sides are not so far apart"


def one(task):
    (hap, ref), rows, file = task
    t = f"{work}/{hap}.{ref}".replace("#", "_")
    names = {l.split("\t")[0]: int(l.split("\t")[1]) for l in open(file + ".fai")}
    mine = [w for n, w in walks.items() if n.startswith(hap + "#") and w.ref == ref]
    out, todo = [], []
    for row, asked in rows:
        got = None
        for w in (
            mine if asked[0] == hap else [walks[asked[0]]] if asked[0] in walks else []
        ):
            got = (
                got
                or w.ref == ref
                and (at_ := w.find(*asked[1:]))
                and Change(row, w, *at_)
            )
        if got:
            todo.append(got)
        else:
            out.append(
                (
                    row,
                    asked[0],
                    ref,
                    *asked[1:3],
                    "." if asked[3] is None else asked[3],
                    "can't tell",
                    "no walk makes it",
                    *["."] * 12,
                )
            )
    if not todo:
        return out

    def record(w):
        c = w.name.split("#", 2)[-1]
        got = next(
            (n for n in (w.name, c, re.sub("^chr", "", c), "chr" + c) if n in names),
            None,
        )
        return got or sys.exit(f"{file} has no record for {w.name}")

    s, index = Records(file), f"{work}/{files.index(file)}.mmi" if whole else t + ".mmi"
    if not whole:
        with open(t + ".fa", "w") as f:
            for n in sorted({record(w) for w in mine}):
                f.write(f">{n}\n{s[n]}\n")
        make_index(t + ".fa", index, 1)

    # 1. both sides
    with open(t + ".q", "w") as f:
        for n, c in enumerate(todo):
            for side, v in ("L", c.walk.side(c.i, -1)), ("R", c.walk.side(c.j, 1)):
                if v:
                    f.write(f">{n}{side}\n{v}\n")
    hits, sure = collections.defaultdict(list), collections.Counter()
    for c in minimap2(index, t + ".q", "-N100", "-p0.3"):
        n, qs, qe, st, ts, te = (
            int(c[1]),
            int(c[2]),
            int(c[3]),
            c[4],
            int(c[7]),
            int(c[8]),
        )
        sure[c[0]] = max(sure[c[0]], int(c[11]))
        # the place of the side's end at the change; the minus strand counts backwards
        if c[0][-1] == "L":
            x = te + n - qe if st == "+" else -(ts - n + qe)
        else:
            x = ts - qs if st == "+" else -(te + qs)
        hits[c[0]].append((c[5], st, x, int(c[9])))
    found = {}
    for n, c in enumerate(todo):
        found[n] = held, best = places(c, hits[f"{n}L"], hits[f"{n}R"], s)

    # 2. what is next to it
    with open(t + ".q", "w") as f:
        for n, c in enumerate(todo):
            held, best = found[n]
            for k, p in enumerate(held or [best] if best else []):
                far = AROUND + max(c.y - c.x, c.own)
                edges = [
                    0,
                    *(v for g in s.runs_of_n(p.record) for v in g),
                    len(s[p.record]),
                ]
                for side, x in ("L", p.left), ("R", p.right):
                    i = min(max(bisect.bisect_right(edges, x) - 1, 0), len(edges) - 2)
                    # turned so that it starts at the change and goes away from it
                    if (side == "R") == (p.strand == "+"):
                        q = s[p.record][x : min(edges[i + 1], x + far)]
                    else:
                        q = turned(s[p.record][max(edges[i], x - far) : x])
                    if len(q) >= HIT:
                        f.write(f">{n}:{k}:{side}\n{q}\n")
    next_to = collections.defaultdict(list)
    for p in minimap2(f"{work}/ref.{ref}.mmi", t + ".q", "--secondary=no"):
        if int(p[11]) < SURE:
            continue
        n, _, side = p[0].split(":")
        c = todo[int(n)]
        for q, x, m, back in blocks(p):
            for o in range(0, m, EACH):
                far = q - o if back else q + o
                says = c.walk.says(c.b + far if side == "R" else c.a - far)
                if says is not None:
                    next_to[p[0]].append(
                        (
                            far,
                            back == (side == "L")
                            and abs(x + o - says) <= max(1000, 0.02 * far),
                        )
                    )
    told, agree = collections.Counter(), collections.Counter()
    for k, v in next_to.items():
        v = sorted(v)[: FLANK // EACH]
        told[k], agree[k] = len(v) * EACH, sum(ok for _, ok in v) * EACH

    # 3. the stretch on a piece that the walks leave out
    lost = [(n, c) for n, c in enumerate(todo) if c.y - c.x >= HIT]
    left_out, moved = collections.defaultdict(list), collections.defaultdict(list)
    if lost:
        with open(t + ".q", "w") as f:
            for n, c in lost:
                f.write(f">{n}\n{refs[ref][c.x : c.y]}\n")
        # no alignment here runs over a piece as long as half the smallest stretch: a stretch inside one would have no line of its own
        g = min(5000, min(c.y - c.x for _, c in lost) // 2)
        apart = f"-g{g}", f"-r{g},{g}", "--secondary=no"
        spots = {
            (p[5], max(0, int(p[7]) - AROUND), min(int(p[6]), int(p[8]) + AROUND))
            for p in minimap2(index, t + ".q", *apart)
        }
        if spots:
            with open(t + ".fa", "w") as f:
                for k, v in enumerate(v for w in mine for v in w.pieces()):
                    f.write(f">walk{k}\n{v}\n")
                for n, c in lost:
                    f.write(f">{n}\n{refs[ref][c.x : c.y]}\n")
            with open(t + ".q", "w") as f:
                for r, a, b in sorted(spots):
                    f.write(f">{r}:{a}:{b}\n{s[r][a:b]}\n")
            for p in minimap2(t + ".fa", t + ".q", *apart):
                if p[5][:4] != "walk" and int(p[11]) >= SURE:
                    r, a, _ = p[0].rsplit(":", 2)
                    left_out[int(p[5])] += [
                        (
                            v,
                            v + m,
                            f"{r}:{int(a) + int(p[2])}-{int(a) + int(p[3])}{p[4]}",
                        )
                        for _, v, m, _ in blocks(p)
                    ]

        # and in what they have of their own, each piece at its best place
        with open(t + ".q", "w") as f:
            for k, v in enumerate(v for w in mine for v in w.of_its_own()):
                f.write(f">{k}\n{v}\n")
        for p in minimap2(f"{work}/ref.{ref}.mmi", t + ".q", "--secondary=no"):
            if int(p[11]) >= SURE:
                for n, c in lost:
                    if int(p[7]) < c.y and int(p[8]) > c.x:
                        moved[n] += [
                            (max(v, c.x), min(v + m, c.y))
                            for _, v, m, _ in blocks(p)
                            if v < c.y and v + m > c.x
                        ]

    for n, c in enumerate(todo):
        held, best = found[n]
        near = [
            ((min(v[0], v[2]), v[0] + v[2], -k), v, p)
            for k, p in enumerate(held or [best] if best else [])
            for v in [[z[f"{n}:{k}:{x}"] for x in "LR" for z in (agree, told)]]
        ]
        _, near, best = max(near) if near else (0, [0] * 4, None)
        # 4. what lies between the sides, the way the reference runs
        there = 0, 0
        if best and not best.n and best.found >= HIT and c.y - c.x >= HIT:
            lo, hi = sorted((best.left, best.right))
            v = s[best.record][lo:hi]
            with open(t + ".b", "w") as f, open(t + ".r", "w") as g:
                f.write(f">between\n{v if best.strand == '+' else turned(v)}\n")
                g.write(f">skipped\n{refs[ref][c.x : c.y]}\n")
            ps = minimap2(t + ".r", t + ".b")
            there = in_line(ps, False), in_line(ps, True)
        bp = covered(v[:2] for v in left_out[n])
        at_ = collections.Counter()
        for a, b, spot in left_out[n]:
            at_[spot] += b - a
        L, R = hits[f"{n}L"], hits[f"{n}R"]
        verdict = judge(
            c,
            held,
            best,
            min(sure[f"{n}L"], sure[f"{n}R"]) >= SURE,
            not (L and R),
            there,
            near,
            bp,
            covered(moved[n]),
        )
        rest = (
            max(0, c.y - c.x - max(there))
            if verdict[0] == "true"
            or " of the stretch is" in verdict[1]
            or verdict[1][:14] == "the stretch is"
            else "."
        )
        where = (
            (f"{best.record}:{best.left}-{best.right}{best.strand}", best.found, best.n)
            if best
            else (".",) * 3
        )
        out.append(
            (
                c.row,
                c.walk.name,
                ref,
                c.x,
                c.y,
                c.own,
                *verdict,
                rest,
                *where,
                max(there),
                *near,
                bp,
                ",".join(v for v, _ in at_.most_common(3)) or ".",
                covered(moved[n]),
            )
        )
    for e in ".fa", ".mmi", ".q", ".b", ".r":
        if os.path.exists(t + e):
            os.remove(t + e)
    return out


def lines(gfa, kinds):
    for l in gzip.open(gfa, "rt") if gfa.endswith("gz") else open(gfa):
        if l[0] in kinds:
            yield l.rstrip("\n").split("\t")


def main():
    global at, length, bases, refs, walks, work, whole, files
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    for name in "gfa", "ref", "out":
        ap.add_argument("--" + name, required=True)
    ap.add_argument("--fasta", action="append", required=True, metavar="NAME=FILE")
    ap.add_argument("--changes")
    ap.add_argument("--work")
    ap.add_argument("--whole", action="store_true")
    ap.add_argument("--least", type=int, default=10000)
    ap.add_argument("--jobs", type=int, default=8)
    o = ap.parse_args()
    whole, work = o.whole, o.work or tempfile.mkdtemp(prefix="judge")
    os.makedirs(work, exist_ok=True)
    named = dict(v.split("=", 1) for v in o.fasta)
    files = sorted(set(named.values()))
    for f in files:
        if not os.path.exists(f + ".fai"):
            subprocess.run(["samtools", "faidx", f], check=True)

    def file_of(name):
        return named.get("#".join(name.split("#")[:2])) or named.get(name.split("#")[0])

    # the walks, then the bases of what they step on. A contig's lines are one walk, with the bp between two of them
    raw, refpaths = collections.defaultdict(list), collections.defaultdict(list)
    for c in lines(o.gfa, "PW"):
        name, start, steps = (
            (c[1], 0, None)
            if c[0] == "P"
            else ("#".join(c[1:4]), 0 if c[4] == "*" else int(c[4]), None)
        )
        isref = name.split("#")[0] == o.ref
        if isref or file_of(name):
            steps = (
                [
                    ">" + v[:-1] if v[-1] == "+" else "<" + v[:-1]
                    for v in c[2].split(",")
                ]
                if c[0] == "P"
                else re.findall("[<>][^<>]+", c[6])
            )
            (refpaths if isref else raw)[name].append((start, steps))
    if not refpaths:
        sys.exit(f"{o.gfa} has no path of {o.ref}")
    need = {
        s[1:]
        for paths in (raw, refpaths)
        for ls in paths.values()
        for _, steps in ls
        for s in steps
    }
    bases = {c[1]: c[2] for c in lines(o.gfa, "S") if c[1] in need}
    if missing := next((s for s in need if bases.get(s, "*") == "*"), None):
        sys.exit(f"segment {missing} has no bases")
    length = {s: len(v) for s, v in bases.items()}
    at, refs = {}, {}
    for name, ls in refpaths.items():
        chrom, whole_, x = name.split("#", 2)[-1], [], 0
        for start, steps in sorted(ls, key=lambda v: v[0]):
            whole_.append("N" * max(0, start - x))
            x = max(x, start)
            for s in steps:
                if s[0] == ">":
                    at.setdefault(s[1:], (chrom, x))
                whole_.append(bases[s[1:]] if s[0] == ">" else turned(bases[s[1:]]))
                x += length[s[1:]]
        refs[chrom] = "".join(whole_)
    walks = {}
    for name, ls in raw.items():
        steps, x = [], None
        for start, v in sorted(ls, key=lambda v: v[0]):
            if x is not None:
                steps.append(max(0, start - x))
            steps += v
            x = start + sum(length[s[1:]] for s in v)
        walks[name] = Walk(name, steps)
    raw.clear()

    tasks, row = collections.defaultdict(list), 0
    if o.changes:
        for l in open(o.changes):
            c = l.rstrip("\n").split("\t")
            if len(c) > 3 and c[2].isdigit():
                ask = (
                    c[0],
                    int(c[2]),
                    int(c[3]),
                    int(c[4]) if len(c) > 4 and c[4].isdigit() else None,
                )
                if not file_of(c[0]):
                    sys.exit(f"no --fasta for {c[0]}")
                tasks["#".join(c[0].split("#")[:2]), c[1].split("#")[-1]].append(
                    (row, ask)
                )
                row += 1
    else:
        for name, w in walks.items():
            for x, y, own, *_ in w.changes(o.least) if w.ref else []:
                tasks["#".join(name.split("#")[:2]), w.ref].append(
                    (row, (name, x, y, own))
                )
                row += 1
    used = sorted({ref for _, ref in tasks})
    for ref in used:
        if ref not in refs:
            sys.exit(f"{o.ref} has no {ref}")
        with open(f"{work}/ref.{ref}.fa", "w") as f:
            f.write(f">{ref}\n{refs[ref]}\n")
        make_index(f"{work}/ref.{ref}.fa", f"{work}/ref.{ref}.mmi", 4)
    if whole:
        for k, f in enumerate(files):
            make_index(f, f"{work}/{k}.mmi", 4)
    print(
        f"{row} changes, {len(tasks)} haplotypes and reference sequences to read",
        file=sys.stderr,
        flush=True,
    )
    rows, done = [], 0
    with Pool(o.jobs) as pool:
        for r in pool.imap_unordered(
            one,
            [
                (k, v, file_of(k[0]))
                for k, v in sorted(tasks.items(), key=lambda v: -len(refs[v[0][1]]))
            ],
        ):
            rows += r
            done += 1
            print(
                f"{done} of {len(tasks)}: {len(rows)} changes",
                file=sys.stderr,
                flush=True,
            )
    with open(o.out, "w") as f:
        print(*HEAD.split(), sep="\t", file=f)
        for r in sorted(rows):
            print(*r[1:], sep="\t", file=f)
    n = collections.Counter((r[6], r[7]) for r in rows)
    for k in sorted(n):
        print(*k, n[k], sep="\t")
    if not o.work:
        shutil.rmtree(work)


if __name__ == "__main__":
    main()
