"""graph.py: what junc.py, joins.py and cut.py read of the graph: its segments, its paths, and the changes a path makes.
A change is what lies between two reference segments a path takes one after the other: reference it skips, or sequence of its own."""

import collections, gzip, re

REF, LEAST, BIG = "bosTau9", 50, 10000
COMP = str.maketrans("ACGTNacgtn", "TGCANtgcan")
Change = collections.namedtuple(
    "Change", "i j x y own a b"
)  # steps, reference from and to, own bp, place on the path


class Graph:
    def __init__(self, gfa):
        self.seg, self.paths, self.at = {}, {}, {}
        for l in gzip.open(gfa, "rt"):
            if l[0] == "S":
                c = l.rstrip("\n").split("\t", 3)
                self.seg[c[1]] = c[2]
            elif l[0] == "P":
                c = l.split("\t", 3)
                self.paths[c[1]] = c[2].split(",")
        for p, steps in self.paths.items():
            if p.startswith(REF + "#"):
                x = 0
                for s in steps:
                    self.at[s[:-1]] = (x, x + self.bp(s))
                    x += self.bp(s)

    def bp(self, step):
        return len(self.seg[step[:-1]])

    def spell(self, step):
        s = self.seg[step[:-1]]
        return s if step[-1] == "+" else s[::-1].translate(COMP)

    def others(self):
        return [p for p in self.paths if not p.startswith(REF + "#")]

    def changes(self, p):
        """every change of a path, those of no size too, in order. A step back on the reference counts as the path's own"""
        steps, keep, last, x, place = self.paths[p], [], -1, 0, []
        for k, s in enumerate(steps):
            place.append(x)
            x += self.bp(s)
            if s[-1] == "+" and s[:-1] in self.at and self.at[s[:-1]][0] >= last:
                keep.append(k)
                last = self.at[s[:-1]][1]
        for i, j in zip(keep, keep[1:]):
            a, b = place[i] + self.bp(steps[i]), place[j]
            yield Change(
                i, j, self.at[steps[i][:-1]][1], self.at[steps[j][:-1]][0], b - a, a, b
            )

    def first_last(self, p):
        """the first and last step of a path that are the reference's"""
        k = [
            k for k, s in enumerate(self.paths[p]) if s[-1] == "+" and s[:-1] in self.at
        ]
        return k[0], k[-1]


def runs_of_n(f):
    gaps = collections.defaultdict(list)
    for l in open(f):
        p, a, b = l.split()
        gaps[p].append((int(a), int(b)))
    return gaps


def blocks(paf):
    """the stretches of the target that a base of the query lies on, of a PAF line's columns. An alignment can run over
    a deletion of tens of kb, so its start and end don't say what is there"""
    x = int(paf[7])
    for n, op in re.findall(
        r"(\d+)([MIDNX=])", next(v for v in paf if v.startswith("cg:Z:"))[5:]
    ):
        if op in "M=X":
            yield x, x + int(n)
        if op != "I":
            x += int(n)
