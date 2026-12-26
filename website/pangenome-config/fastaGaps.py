#!/usr/bin/env python3
"""Prints the runs of 10 N or more in each FASTA given, plain or gzipped, as
`sequence start end`, 0-based and half-open, as `seqtk gap -l 10` does.

usage: fastaGaps.py [--prefix PREFIX] FASTA...

PREFIX goes before each sequence's name, for a FASTA whose names lack the
PanSN sample the graph gives them.
"""

import argparse
import gzip
import re
import sys

RUN = re.compile(rb"[Nn]{10,}")


def sequences(path):
    opener = gzip.open if path.endswith(".gz") else open
    name, parts = None, []
    with opener(path, "rb") as lines:
        for line in lines:
            if line.startswith(b">"):
                if name is not None:
                    yield name, b"".join(parts)
                name, parts = line[1:].split()[0].decode(), []
            else:
                parts.append(line.strip())
    if name is not None:
        yield name, b"".join(parts)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--prefix", default="")
    parser.add_argument("fasta", nargs="+")
    args = parser.parse_args()
    for path in args.fasta:
        for name, bases in sequences(path):
            for run in RUN.finditer(bases):
                print(f"{args.prefix}{name}", *run.span(), sep="\t")


if __name__ == "__main__":
    sys.exit(main())
