#!/usr/bin/env python3
"""cut.py <walks.gfa.gz> <dir>: ends each assembly's path at every change that the assembly doesn't bear out.

A published path runs from one end of the reference's chromosome to the other, also where the assembly has a gap or has ended,
and marks neither. A change is reference it skips, or sequence of its own, 50 bp or more. What decides, the first that can:
  1. a change that skips 10 kb or has 10 kb of its own: ../judgeChanges.py looks it up in the assembly (judged.tsv). A true one stays, whatever 2
     and 3 say. At a false one the walk ends before it and starts again after it. Where it can't tell, 2 and 3 decide
  2. a contig's end at a run of N that lies on the path within 1 kb of the change (joins.tsv, joins.py)
  3. the contigs' places on the reference, which the change has to be inside of, 1 kb out on both sides. A contig (the assembly
     between two runs of N) has the place of its best chain (minimap2's primary ones, map.py) and of those that carry it on: same
     strand, same order, and placing more sequence than the jump to them leaves out. A true change carries it on too.
     Before the first contig and past the last the walk has nothing

Reads <dir>/judged.tsv, joins.tsv, gaps.fasta.bed and paf/. Writes walks.gfa, gaps.walks.bed (for --walks --gaps: the run of N at
each end, or 1 bp where there is none), changes.tsv (every change of 10 kb or more, and each smaller one that ends the walk) and
tally.tsv"""

import collections, gzip, sys
from graph import BIG, LEAST, Graph, runs_of_n

NEAR = 1000


def contigs(f):
    """each contig's place: [from, to, name, strand]"""
    by, r = collections.defaultdict(list), []
    for l in open(f):
        c = l.split("\t")
        q = (int(c[2]), int(c[3]))
        q = q if c[4] == "+" else (-q[1], -q[0])
        by[c[0]].append((int(c[7]), int(c[8]), *q, c[4], int(c[9])))
    for name, cs in by.items():
        best = max(cs, key=lambda c: c[5])
        line = [best]
        cs = sorted(c for c in cs if c[4] == best[4])

        def follows(a, b):
            return all(b[k] > a[k] for k in range(4))

        def jump(a, b):
            return abs((b[2] - a[3]) - (b[0] - a[1]))

        for c in cs:
            if follows(line[-1], c) and jump(line[-1], c) < c[1] - c[0]:
                line.append(c)
        for c in reversed(cs):
            if follows(c, line[0]) and jump(c, line[0]) < c[1] - c[0]:
                line.insert(0, c)
        r.append([line[0][0], line[-1][1], name, best[4]])
    return r


def carry_on(cs, held):
    """a contig reaches as far as the changes it holds, unless another contig's place lies between"""
    for x, y, at in held:
        place, strand = int(at.split("-")[0]), at[-1]
        name = next(
            (
                c
                for c in cs
                if int(c[2].split("_")[0]) <= place <= int(c[2].split("_")[1])
            ),
            None,
        )
        lo, hi = x - NEAR, y + NEAR
        if name and name[3] == strand:
            gap = (
                (name[1], lo)
                if lo > name[1]
                else (hi, name[0])
                if hi < name[0]
                else None
            )
            if not gap or not any(
                c is not name and c[0] < gap[1] and c[1] > gap[0] for c in cs
            ):
                name[0], name[1] = min(name[0], lo), max(name[1], hi)
                continue
        cs.append([lo, hi, f"{place}_{place}", strand])


def side(cs, x, left):
    """the contigs at x, or the nearest one that way"""
    r = [c for c in cs if c[0] <= x <= c[1]]
    if r:
        return r
    r = [c for c in cs if (c[1] < x if left else c[0] > x)]
    return (
        [max(r, key=lambda c: c[1]) if left else min(r, key=lambda c: c[0])]
        if r
        else []
    )


gfa, d = sys.argv[1:]
G, gaps = Graph(gfa), runs_of_n(f"{d}/gaps.fasta.bed")


judged, joins = collections.defaultdict(dict), collections.defaultdict(list)
for l in list(open(f"{d}/judged.tsv"))[1:]:
    p, _, x, y, own, verdict, why, place = l.rstrip("\n").split("\t")[:8]
    judged[p][int(x), int(y), int(own)] = verdict, why, place.split(":")[-1]
for l in list(open(f"{d}/joins.tsv"))[1:]:
    asm, chrom, n0, n1, left, right, _, _, *mapq, _ = l.rstrip("\n").split("\t")
    for place, q in zip((left, right), mapq):
        if place != "." and int(q) >= 20:
            joins[f"{asm}#0#{chrom}"].append((int(place), int(n1) - int(n0)))
W, tally = {}, collections.defaultdict(collections.Counter)
out = open(f"{d}/changes.tsv", "w")
print(
    *"assembly chrom ref_from ref_to own_bp size walk why judged because place".split(),
    sep="\t",
    file=out,
)
wbed = open(f"{d}/gaps.walks.bed", "w")
for p in G.others():
    asm, _, chrom = p.split("#")
    t, steps = tally[asm], G.paths[p]
    cs = contigs(f"{d}/paf/{asm}.{chrom}.paf")
    carry_on(
        cs,
        [
            (x, y, place)
            for (x, y, _), (verdict, _, place) in judged[p].items()
            if verdict == "true"
        ],
    )
    cuts = []  # [step before, step after, N there, what ends the walk]
    kept = False  # whether a change of 10 kb or more stays since the last end
    for c in G.changes(p):
        skips, size = c.y - c.x, c.own - c.y + c.x
        if skips < LEAST and c.own < LEAST:
            continue
        big = max(skips, c.own) >= BIG
        kind = ("loss" if size < 0 else "gain") if big else "under 10 kb"
        says, because, place = judged[p][c.x, c.y, c.own] if big else ("", "", ".")
        why = key = None
        n = 0
        if says != "true":
            L, R = side(cs, c.x - NEAR, True), side(cs, c.y + NEAR, False)
            join = min(
                (j for j in joins[p] if c.a - NEAR <= j[0] <= c.b + NEAR), default=None
            )
            if not any(a is b for a in L for b in R):
                a, b = (
                    max(s, key=lambda v: v[1] - v[0]) if s else None for s in (L, R)
                )
                why, key = (
                    (
                        "two contigs"
                        if a and b
                        else "before the first contig"
                        if b
                        else "past the last contig"
                    ),
                    (id(a), id(b)),
                )
                if a and b:
                    ends = {int(v) for v in a[2].split("_") + b[2].split("_")}
                    n = max(
                        (h - g for g, h in gaps[p] if g in ends or h in ends), default=1
                    )
            elif join:
                why, key, n = "a run of N there", join, join[1]
            elif says == "false":
                why, key, n = "not as the assembly has it", c.i, 1
        t[f"{kind}: {why or 'stays'}" + (f"; {says}, {because}" if big else "")] += 1
        if big or why:
            print(
                asm,
                chrom,
                c.x,
                c.y,
                c.own,
                size,
                "ends" if why else "stays",
                why or ".",
                says or ".",
                because or ".",
                place,
                sep="\t",
                file=out,
            )
        if why:
            # one gap, though the path has several changes across it: nothing between them is the assembly's
            if cuts and cuts[-1][3] == key and not kept:
                cuts[-1][1], cuts[-1][2] = c.j, max(n, cuts[-1][2])
            else:
                cuts.append([c.i, c.j, n, key, why])
        kept = not why if big or why else kept
    t["walk ends"] += len(cuts)
    pieces, start, x = [], 0, 0
    for i, j, n, _, why in cuts + [[len(steps) - 1, None, 0, None, "the end"]]:
        walk = steps[start : i + 1]
        bp = sum(map(G.bp, walk))
        if why == "before the first contig":
            t["bp of path before the first contig"] += bp
        else:
            pieces.append((x, x + bp, walk))
        if why in ("past the last contig", "the end"):
            break
        x += bp + sum(map(G.bp, steps[i + 1 : j]))
        print(p, x, x + max(n, 1), sep="\t", file=wbed)
        x += max(n, 1)
        start = j
    W[p] = pieces
keys = sorted({k for t in tally.values() for k in t})
with open(f"{d}/tally.tsv", "w") as f:
    print("what", *tally, "all", sep="\t", file=f)
    for k in keys:
        print(
            k,
            *(t[k] for t in tally.values()),
            sum(t[k] for t in tally.values()),
            sep="\t",
            file=f,
        )
with open(f"{d}/walks.gfa", "w") as f:
    for l in gzip.open(gfa, "rt"):
        if l[0] != "P":
            f.write(l)
            continue
        p = l.split("\t", 2)[1]
        s, h, c = p.split("#")
        for a, b, walk in (
            W[p] if p in W else [(0, sum(map(G.bp, G.paths[p])), G.paths[p])]
        ):
            print(
                "W",
                s,
                h,
                c,
                a,
                b,
                "".join((">" if v[-1] == "+" else "<") + v[:-1] for v in walk),
                sep="\t",
                file=f,
            )
