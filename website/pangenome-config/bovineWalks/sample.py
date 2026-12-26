#!/usr/bin/env python3
"""sample.py <old events.gz> <new events.gz> <n>: n changes of 10 kb or more, an assembly each, at random (a fixed seed) of those
both walk files have, and n of those the new one no longer has. For look.py, which reads them from the assemblies"""

import gzip, random, sys

NAMES = "ANG BIS BRA BSW GAU HIG NEL OBV PIE SIM YAK".split()


def changes(f):
    r = set()
    for l in gzip.open(f, "rt"):
        c = l.rstrip("\n").split("\t")
        if (
            len(c) > 10
            and c[3] == "event"
            and c[5] == c[7]
            and max(int(c[6]) - int(c[4]), int(c[8])) >= 10000
        ):
            r |= {
                (NAMES[int(h)], c[0].split("#")[-1], int(c[4]), int(c[6]), int(c[8]))
                for h in c[10].split(",")
            }
    return r


if __name__ == "__main__":
    old, new = map(changes, sys.argv[1:3])
    random.seed(20261225)
    print(
        len(old),
        "before,",
        len(new),
        "after,",
        len(old - new),
        "gone,",
        len(new - old),
        "new",
        file=sys.stderr,
    )
    for what, s in ("kept", old & new), ("removed", old - new):
        for v in random.sample(sorted(s), int(sys.argv[3])):
            print(*v, what, sep="\t")
