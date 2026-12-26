#!/usr/bin/env python3
"""joins.py <walks.gfa.gz> <dir>: where each run of N lies on the assembly's path, asked from the assembly's side.

The path has the two contigs next to each other and no mark. Up to 10 kb of contig on either side of each run of N are mapped to
the path's sequence (minimap2). Reads <asm>.fa here and <dir>/gaps.fasta.bed, writes <dir>/joins.tsv: assembly, chrom, the
run, the place on the path where the contig before it ends and the one after it starts (. where a side has no one place), what"""

import collections, os, subprocess, sys
from multiprocessing import Pool
from graph import Graph, runs_of_n

FLANK = 10000


def one(p):
    asm, _, chrom = p.split("#")
    t = f"{d}/n.{asm}.{chrom}"
    s = subprocess.run(
        ["samtools", "faidx", f"{asm}.fa", chrom[3:]],
        capture_output=True,
        text=True,
        check=True,
    ).stdout
    s = "".join(s.split("\n")[1:])
    with open(t + ".t", "w") as f:
        f.write(">path\n" + "".join(map(G.spell, G.paths[p])) + "\n")
    with open(t + ".q", "w") as f:
        ends = [0] + [b for _, b in gaps[p]]
        starts = [a for a, _ in gaps[p]] + [len(s)]
        for k, (a, b) in enumerate(gaps[p]):
            f.write(
                f">{k}L\n{s[max(ends[k], a - FLANK) : a]}\n>{k}R\n{s[b : min(starts[k + 1], b + FLANK)]}\n"
            )
    r = subprocess.run(
        ["minimap2", "-cx", "asm20", "-N50", "-p0.3", "-t1", t + ".t", t + ".q"],
        capture_output=True,
        text=True,
        check=True,
    )
    hits, sure = collections.defaultdict(list), collections.Counter()
    for l in r.stdout.splitlines():
        c = l.split("\t")
        n, qs, qe, st, ts, te = (
            int(c[1]),
            int(c[2]),
            int(c[3]),
            c[4],
            int(c[7]),
            int(c[8]),
        )
        if int(c[9]) < min(1000, n / 2):
            continue
        sure[c[0]] = max(sure[c[0]], int(c[11]))
        end = (
            c[0][-1] == "L"
        )  # the end at the run of N is the contig's last base on the left, its first on the right
        x = (
            (te + n - qe if st == "+" else ts - n + qe)
            if end
            else (ts - qs if st == "+" else te + qs)
        )
        hits[c[0]].append((-int(c[11]), -int(c[9]), x, st))
    os.remove(t + ".q")
    os.remove(t + ".t")
    out = []
    for k, (a, b) in enumerate(gaps[p]):
        L, R = sorted(hits[f"{k}L"]), sorted(hits[f"{k}R"])
        x = L[0] if L and sure[f"{k}L"] >= 20 else None
        y = R[0] if R and sure[f"{k}R"] >= 20 else None
        # a side in a repeat goes to the place nearest to the other's
        if x and not y and R:
            y = min(R, key=lambda v: abs(v[2] - x[2]))
        if y and not x and L:
            x = min(L, key=lambda v: abs(v[2] - y[2]))
        if not x and not y and L and R:
            x, y = min(
                ((v, w) for v in L for w in R), key=lambda v: abs(v[0][2] - v[1][2])
            )
        what = "placed" if x and y else "one side" if x or y else "nowhere"
        out.append(
            (
                asm,
                chrom,
                a,
                b,
                x[2] if x else ".",
                y[2] if y else ".",
                (x or "....")[3],
                (y or "....")[3],
                sure[f"{k}L"],
                sure[f"{k}R"],
                what,
            )
        )
    return out


if __name__ == "__main__":
    gfa, d = sys.argv[1:]
    G, gaps = Graph(gfa), runs_of_n(f"{d}/gaps.fasta.bed")
    with Pool(4) as pool, open(f"{d}/joins.tsv", "w") as f:
        print(
            *"assembly chrom N_from N_to path_left path_right strand_left strand_right mapq_left mapq_right what".split(),
            sep="\t",
            file=f,
        )
        for r in pool.imap_unordered(one, [p for p in G.others() if gaps[p]]):
            for v in r:
                print(*v, sep="\t", file=f)
            f.flush()
    print("done")
