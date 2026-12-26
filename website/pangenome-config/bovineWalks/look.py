#!/usr/bin/env python3
"""look.py <dir> <list.tsv>: reads changes straight from the assemblies, without a mapper and without the paths.

The list has assembly, chrom, reference from, reference to and the bp the walk has of its own there. Exact 31-mers of bosTau9,
that its chromosome has once, of the 20 kb on either side of the change and of the stretch between (gains have none), are looked up in the assembly's
chromosome on both strands. Prints, a line a change: where the two sides end (each side's place is the run of 31-mers in one
order that comes within 5 kb of the change), the bp and the N between them, and the share of 31-mers found of the left side, the
right side, of the stretch between the sides, and of the stretch anywhere on the chromosome"""

import collections, subprocess, sys
import numpy as np
from multiprocessing import Pool

d, todo = sys.argv[1:]
K, SIDE, REACH, C = 31, 20000, 5000, bytes.maketrans(b"ACGTN", b"TGCAN")


def fasta(f, name=None):
    r = (
        subprocess.run(
            ["samtools", "faidx", f, name], capture_output=True, check=True
        ).stdout
        if name
        else open(f, "rb").read()
    )
    return b"".join(r.split(b"\n")[1:]).upper()


CODE = np.full(256, 255, np.uint8)
CODE[list(b"ACGT")] = 0, 1, 2, 3


def codes(s):
    """the 31-mer that starts at each base as a number, and whether it has none but A, C, G and T"""
    b = CODE[np.frombuffer(s, np.uint8)]
    bad = np.concatenate([[0], np.cumsum(b > 3)])
    ok = bad[K:] == bad[:-K]
    part, code, have, w = (b & 3).astype(np.uint64), None, 0, 1
    while w <= K:  # 1, 2, 4, 8 and 16 bases, which make 31
        code = (
            part[: len(s) - w + 1]
            if code is None
            else (code[: len(s) - have - w + 1] << np.uint64(2 * w))
            | part[have:][: len(s) - have - w + 1]
        )
        have += w
        part = (part[: len(part) - w] << np.uint64(2 * w)) | part[w:]
        w *= 2
    return code, ok


def one(t):
    asm, chrom, x, y, own = t[0], t[1], int(t[2]), int(t[3]), int(t[4])
    ref, s = fasta(f"{d}/ref.{chrom}.fa"), fasta(f"{asm}.fa", chrom[3:])
    r = s[::-1].translate(C)
    n = len(s)
    step = max(1, (y - x) // 5000)
    want = {}
    lo = max(0, x - SIDE)
    code, ok = codes(ref)
    order = np.sort(code)
    left, right = (
        np.searchsorted(order, code[lo : y + SIDE], v) for v in ("left", "right")
    )
    code, ok = code[lo : y + SIDE], ok[lo : y + SIDE] & (right - left == 1)
    del order
    for q in [
        *range(lo, x - K + 1, 10),
        *range(x, y - K + 1, step),
        *range(y, min(len(ref), y + SIDE) - K + 1, 10),
    ]:
        if ok[q - lo]:
            want.setdefault(int(code[q - lo]), []).append(q)
    asks = np.array(sorted(want), np.uint64)
    seen = collections.defaultdict(list)
    for st, z in ("+", s), ("-", r):
        code, ok = codes(z)
        i = np.minimum(np.searchsorted(asks, code), len(asks) - 1)
        for p in np.flatnonzero((asks[i] == code) & ok):
            v = seen[int(code[p])]
            if len(v) < 50:
                v.append((st, int(p)))
        del code, ok, i

    def places(
        lo, hi, _=0
    ):  # how many 31-mers were asked, and (reference place, strand, place on that strand)
        asked = {q: c for c, qs in want.items() for q in qs if lo <= q <= hi - K}
        return len(asked), [(q, *v) for q, c in asked.items() for v in seen.get(c, [])]

    na, A = places(lo, x)
    nb, B = places(y, y + SIDE)

    # diagonals of each side: 31-mers on one line, a line 2 kb wide; the one that comes nearest to the change of those with 50 or more
    def lines(hits):
        by = collections.defaultdict(list)
        for q, st, p in hits:
            by[st, (p - q) // 2000].append((q, p))
        m = {}
        for st, k in by:
            v = by[st, k] + by.get((st, k + 1), [])
            if len({q for q, _ in v}) >= 50:
                m[st, k] = v
        return m

    best = None
    for (st, _), v in lines(A).items():
        qa, pa = max(v)
        if x - qa > REACH + K:
            continue
        a = pa + x - qa
        for (su, _), w in lines(B).items():
            if st != su:
                continue
            qb, pb = min(w)
            if qb - y > REACH:
                continue
            b = pb - (qb - y)
            off = abs(b - a - own)
            sc = len({q for q, _ in v}) + len({q for q, _ in w})
            got = (
                off,
                -sc,
                st,
                a,
                b,
                x - qa,
                qb - y,
                len({q for q, _ in v}),
                len({q for q, _ in w}),
            )
            best = min(best or got, got)
    size = y - x
    ns = found = inside = 0
    if size >= 100:
        ns, S = places(x, y)
        found = len({q for q, _, _ in S})
    if not best:
        return (
            *t[:5],
            "no pair of sides",
            ".",
            ".",
            ".",
            ".",
            ".",
            ".",
            f"{len({q for q, _, _ in A})}/{na}",
            f"{len({q for q, _, _ in B})}/{nb}",
            ".",
            f"{found}/{ns}",
            *t[5:],
        )
    off, _, st, a, b, ga, gb, va, vb = best
    z = s if st == "+" else r
    lo, hi = min(a, b), max(a, b)
    if ns:
        inside = (
            len(
                {
                    q
                    for q, u, p in S
                    if (p if u == st else n - p - K) >= lo - 100
                    and (p if u == st else n - p - K) <= hi + 100
                }
            )
            if hi > lo
            else 0
        )
    N = z[lo:hi].count(b"N")
    fa = (lo, hi) if st == "+" else (n - hi, n - lo)
    return (
        *t[:5],
        "sides found",
        st,
        f"{fa[0]}-{fa[1]}",
        b - a,
        N,
        ga,
        gb,
        f"{va}/{na}",
        f"{vb}/{nb}",
        f"{inside}/{ns}",
        f"{found}/{ns}",
        *t[5:],
    )


if __name__ == "__main__":
    print(
        *"assembly chrom ref_from ref_to own_bp sides strand place found_bp N_between left_ends_short right_starts_short left_31mers right_31mers stretch_between stretch_anywhere note".split(),
        sep="\t",
    )
    with Pool(3) as pool:
        for v in pool.imap(
            one, [l.rstrip("\n").split("\t") for l in open(todo) if l.strip()]
        ):
            print(*v, sep="\t", flush=True)
