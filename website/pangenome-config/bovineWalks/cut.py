#!/usr/bin/env python3
"""cut.py <walks.gfa.gz> <dir> [assembly ...]: ends each assembly's path at a change that no gap-free piece of the assembly holds.

A published path runs from one end of the reference's chromosome to the other, also where the assembly has a gap or has ended.
A change is reference it skips, or sequence of its own, 50 bp or more. A contig (the assembly between two runs of N) holds the
change where its place on the reference covers both sides: the reference 1 kb before and 1 kb after. A contig's place is its best
chain (minimap2's primary ones, map.py) and those that carry it on: same strand, same order, and placing more sequence than the
jump to them leaves out, so a stray hit of a repeat carries nothing on. Where both sides are not on one contig the walk ends
before the change and starts again after it, or ends for good past the last contig. So it does at sequence of
its own where the end of one contig and the start of the next lie over each other.

Writes walks.gfa, gaps.walks.bed (for --walks --gaps), changes.tsv (every change that is not held) and tally.tsv"""

import collections, glob, gzip, os, sys

gfa, d, *only = sys.argv[1:]
NEAR, LEAST, REF = 1000, 50, "bosTau9"
length, paths, order = {}, {}, []
for l in gzip.open(gfa, "rt"):
    if l[0] == "S":
        c = l.rstrip("\n").split("\t", 3)
        length[c[1]] = len(c[2])
    elif l[0] == "P":
        c = l.split("\t", 3)
        paths[c[1]] = c[2].split(",")
        order.append(c[1])
at = {}
for p in order:
    if p.startswith(REF + "#"):
        x = 0
        for s in paths[p]:
            at[s[:-1]] = (x, x + length[s[:-1]])
            x += length[s[:-1]]


def contigs(
    f,
):  # each contig's place: (from, to, name, strand, the chains it is made of)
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
        r.append((line[0][0], line[-1][1], name, best[4], line))
    return r


def side(cs, x, left):  # the contigs at x, or the nearest one that way
    r = [c for c in cs if c[0] <= x <= c[1]]
    if r:
        return r
    r = [c for c in cs if (c[1] < x if left else c[0] > x)]
    return (
        [max(r, key=lambda c: c[1]) if left else min(r, key=lambda c: c[0])]
        if r
        else []
    )


def as_long(
    line, x, y, big, nets
):  # whether the contig is as much longer or shorter as the path between its chains there
    if any(c[0] <= x and c[1] >= y for c in line):
        return True
    jumps = [
        (min(a[1], b[0]) - NEAR, max(a[1], b[0]) + NEAR, (b[2] - a[3]) - (b[0] - a[1]))
        for a, b in zip(line, line[1:])
        if b[0] >= x and a[1] <= y
    ]
    lo, hi = min(j[0] for j in jumps), max(j[1] for j in jumps)
    return abs(
        sum(j[2] for j in jumps) - sum(n for u, v, n in nets if u < hi and v > lo)
    ) <= max(NEAR, big / 2)


gaps = collections.defaultdict(list)
for l in open(f"{d}/gaps.fasta.bed"):
    p, a, b = l.split()
    gaps[p].append((int(a), int(b)))
W, tally = {}, collections.defaultdict(collections.Counter)
out = open(f"{d}/changes.tsv", "w")
print(
    "assembly",
    "chrom",
    "ref_from",
    "ref_to",
    "own_bp",
    "why",
    "contig_before",
    "contig_after",
    sep="\t",
    file=out,
)
wbed = open(f"{d}/gaps.walks.bed", "w")
for p, steps in paths.items():
    asm, _, chrom = p.split("#")
    f = f"{d}/paf/{asm}.{chrom}.paf"
    t = tally[asm]
    if asm == REF or only and asm not in only:
        continue
    cs = contigs(f)
    keep, last = [], -1
    for k, s in enumerate(steps):
        if s[-1] == "+" and s[:-1] in at and at[s[:-1]][0] >= last:
            keep.append(k)
            last = at[s[:-1]][1]
    cuts, moves = (
        [],
        [
            (
                i,
                j,
                at[steps[i][:-1]][1],
                at[steps[j][:-1]][0],
                sum(length[s[:-1]] for s in steps[i + 1 : j]),
            )
            for i, j in zip(keep, keep[1:])
        ],
    )
    nets = [(x, y, own - y + x) for _, _, x, y, own in moves if own != y - x]
    for i, j, x, y, own in moves:
        if y - x < LEAST and own < LEAST:
            continue
        big = y - x >= 10000
        t["changes"] += 1
        t["deletions_10kb"] += big
        L, R = side(cs, x - NEAR, True), side(cs, y + NEAR, False)
        both = [c for c in L if c in R]
        # where the end of one contig and the start of the next have the same sequence, the path has it twice
        twice = own - y + x >= LEAST and next(
            ((a, b) for a in L for b in R if a[0] < b[0] <= x and y <= a[1] < b[1]),
            None,
        )
        if both and not twice:
            if not any(
                as_long(c[4], x - NEAR, y + NEAR, max(y - x, own), nets) for c in both
            ):
                why = "one contig, another length"
                t[why] += 1
                t[why + ", deletions_10kb"] += big
                print(
                    asm,
                    chrom,
                    x,
                    y,
                    own,
                    why,
                    f"{both[0][2]}{both[0][3]}",
                    ".",
                    sep="\t",
                    file=out,
                )
            continue
        a, b = (max(s, key=lambda c: c[1] - c[0]) if s else None for s in (L, R))
        why = "two contigs" if a and b else "past the last contig"
        if twice:
            (a, b), why = twice, "twice, at a gap"
        t[why] += 1
        t[why + ", deletions_10kb"] += big
        print(
            asm,
            chrom,
            x,
            y,
            own,
            why,
            *(f"{c[2]}{c[3]}@{c[0]}-{c[1]}" if c else "." for c in (a, b)),
            sep="\t",
            file=out,
        )
        size = 0
        if a and b:
            ends = [int(v) for v in a[2].split("_")]
            size = {e: h - g for g, h in gaps[p] for e in ends if e in (g, h)}
            size = size.get(ends[a[3] == "+"]) or next(iter(size.values()))
        # one gap, though the path has several changes across it: nothing between them is the assembly's
        if cuts and cuts[-1][3:] == (a, b):
            cuts[-1] = (cuts[-1][0], j, size, a, b)
        else:
            cuts.append((i, j, size, a, b))
    t["cuts"] += len(cuts)
    end = at[steps[keep[-1]][:-1]][1]
    t["ref_bp_cut"] += sum(
        (at[steps[j][:-1]][0] if b else end) - (at[steps[i][:-1]][1] if a else 0)
        for i, j, _, a, b in cuts
    )
    pieces, start, x = [], 0, 0
    for i, j, size, a, b in cuts + [(len(steps) - 1, None, 0, 1, None)]:
        walk = steps[start : i + 1]
        bp = sum(length[s[:-1]] for s in walk)
        if a:
            pieces.append((x, x + bp, walk))
        if j is None or b is None:
            break
        x += bp + sum(length[s[:-1]] for s in steps[i + 1 : j])
        start = j
        if a:
            print(p, x, x + size, sep="\t", file=wbed)
            x += size
    W[p] = pieces
keys = sorted({k for t in tally.values() for k in t})
with open(f"{d}/tally.tsv", "w") as f:
    print("assembly", *keys, sep="\t", file=f)
    for a, t in tally.items():
        print(a, *(t[k] for k in keys), sep="\t", file=f)
with open(f"{d}/walks.gfa", "w") as f:
    for l in gzip.open(gfa, "rt"):
        if l[0] != "P":
            f.write(l)
            continue
        n = l.split("\t", 2)[1]
        s, h, c = n.split("#")
        for a, b, walk in (
            W[n] if n in W else [(0, sum(length[x[:-1]] for x in paths[n]), paths[n])]
        ):
            f.write(
                f"W\t{s}\t{h}\t{c}\t{a}\t{b}\t{''.join(('>' if x[-1] == '+' else '<') + x[:-1] for x in walk)}\n"
            )
