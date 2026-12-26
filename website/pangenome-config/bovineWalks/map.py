#!/usr/bin/env python3
"""map.py <dir>: every chromosome, cut at its gaps into contigs named start_end, mapped to bosTau9's same chromosome.
Reads <asm>.fa here, its chromosomes named 1 to 29, <dir>/gaps.fasta.bed (gaps.py), and <dir>/ref.<chrom>.fa, each bosTau9
chromosome as its path in the graph spells it. Writes <dir>/paf/<asm>.<chrom>.paf"""

import collections, os, subprocess, sys
from multiprocessing import Pool

d = sys.argv[1]
gaps = collections.defaultdict(list)
os.makedirs(f"{d}/paf", exist_ok=True)
for l in open(f"{d}/gaps.fasta.bed"):
    p, a, b = l.split()
    asm, _, c = p.split("#")
    gaps[asm, c].append((int(a), int(b)))
for asm in sorted({a for a, _ in gaps}):
    for i in range(1, 30):
        gaps[asm, f"chr{i}"]


def one(k):
    asm, c = k
    o = f"{d}/paf/{asm}.{c}.paf"
    if os.path.exists(o):
        return k, "there"
    s = "".join(
        subprocess.run(
            ["samtools", "faidx", f"{asm}.fa", c[3:]],
            capture_output=True,
            text=True,
            check=True,
        ).stdout.split("\n")[1:]
    )
    with open(o + ".fa", "w") as f:
        x = 0
        for a, b in gaps[k] + [(len(s), None)]:
            if a > x:
                f.write(f">{x}_{a}\n{s[x:a]}\n")
            x = b
    r = subprocess.run(
        f"minimap2 -x asm20 -w 40 --secondary=no -t1 {d}/ref.{c}.fa {o}.fa > {o}.t 2>/dev/null && mv {o}.t {o}; rm {o}.fa",
        shell=True,
    )
    return k, r.returncode


if __name__ == "__main__":
    for asm in sorted({a for a, _ in gaps}):
        subprocess.run(["samtools", "faidx", f"{asm}.fa"], check=True)
    with Pool(6) as p:
        for k, r in p.imap_unordered(one, sorted(gaps)):
            print(*k, r, flush=True)
    print("done")
