#!/usr/bin/env python3
"""gaps.py <out.bed> <NAME=fasta> ...: every run of 10 N or more on chromosomes 1-29, on the FASTA's own coordinates and strand"""

import re, sys
from multiprocessing import Pool


def one(spec):
    asm, fa = spec.split("=")
    out = []
    name = None
    at = 0
    run = None

    def close(end):
        if run is not None and end - run >= 10:
            out.append(f"{asm}#0#chr{name}\t{run}\t{end}\n")

    for l in open(fa):
        if l[0] == ">":
            close(at)
            name, at, run = l[1:].split()[0], 0, None
            continue
        l = l.rstrip("\n")
        if "N" not in l and "n" not in l:
            if run is not None:
                close(at)
                run = None
        else:
            for m in re.finditer("[Nn]+|[^Nn]+", l):
                if m[0][0] in "Nn":
                    run = at + m.start() if run is None else run
                elif run is not None:
                    close(at + m.start())
                    run = None
        at += len(l)
    close(at)
    return "".join(out)


if __name__ == "__main__":
    with Pool(5) as p, open(sys.argv[1], "w") as f:
        for spec, bed in zip(sys.argv[2:], p.imap(one, sys.argv[2:])):
            f.write(bed)
            print(spec.split("=")[0], bed.count("\n"), "gaps", flush=True)
