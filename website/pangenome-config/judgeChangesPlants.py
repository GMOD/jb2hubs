#!/usr/bin/env python3
"""Puts changes that are known to judgeChanges.py, on real sequence. Exits 1 where one is judged wrong.

  judgeChangesPlants.py --fasta assembly.fa --record chr20 --ref reference.fa --ref-record chr20 --work empty/dir [--jobs 4]

Any assembly will do that has 10 Mb of the reference in one piece, with no N: --mb takes less. Places are found by exact 40-mers,
not by a mapper. A walk that skips twelve stretches of 10 to 100 kb goes to assemblies that are that piece, with
  CUT    the stretches cut out: true
  TURN   the same, the record the other way round: true
  TWO    the same, and the 12 kb around each join set down once more 15 kb on: true, the sides fit at two places
  WHOLE  nothing cut: false
  GAP    500 N in place of each: false
  PART   each cut out but for its first and last sixth: false, and a third of it is there. The alignment that shows it runs over
         the rest, so one read by its start and end has all of it
  FAR    each cut out and set down 30 kb on: false, the assembly has it
A walk with sequence of its own at those places, 10 to 100 kb that the reference has elsewhere:
  MORE   it is there: true
  PLAIN  it isn't: false
A walk that skips the stretches and has them all the same, as sequence of its own:
  OWN    in place, as it is: false, all of it is there
  OWN2   in place, with 2% of the bases changed: false
  BACK   in place, turned round: false
  HALF   in place, the first half alone: the other half is lost, and lost_bp says so. True where that is 10 kb or more
  MOVED  30 kb on: false
And in a cluster of like genes:
  TWIN   the reference has a copy, 8% unlike, 60 kb after four places. The walk takes the first copy for the second, with a loss
         of 60 kb before it and a gain after. The assembly has all: false, both"""

import argparse, collections, os, random, subprocess, sys

ap = argparse.ArgumentParser(
    description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
)
for name in "fasta", "record", "ref", "ref-record", "work":
    ap.add_argument("--" + name, required=True)
ap.add_argument("--jobs", type=int, default=4)
ap.add_argument("--mb", type=int, default=10)
o = ap.parse_args()
os.makedirs(o.work, exist_ok=True)
COMP = str.maketrans("ACGTN", "TGCAN")
random.seed(11)


def read(f, name):
    r = subprocess.run(
        ["samtools", "faidx", f, name], capture_output=True, text=True, check=True
    ).stdout
    return "".join(r.split("\n")[1:]).upper()


def turned(s):
    return s[::-1].translate(COMP)


def unlike(s, share):
    return "".join(
        random.choice("ACGT".replace(b, ""))
        if random.random() < share and b in "ACGT"
        else b
        for b in s
    )


def place(x):
    """where the assembly has the reference's base x, by an exact 40-mer that each has once"""
    for q in range(x, x + 3000):
        k = ref[q : q + 40]
        at = own.find(k)
        if (
            at >= 0
            and own.find(k, at + 1) < 0
            and ref.find(k) == q
            and ref.find(k, q + 1) < 0
        ):
            return at - (q - x)


ref, own = read(o.ref, o.ref_record), read(o.fasta, o.record)
LONG, STEP = o.mb * 1_000_000, 750_000


def piece():
    for x in range(LONG // 2, len(ref) - 2 * LONG, 1_000_000):
        a, b = place(x), place(x + LONG)
        if (
            a
            and b
            and abs(b - a - LONG) < LONG // 30
            and "N" not in own[a:b]
            and "N" not in ref[x : x + LONG]
        ):
            return x, a, b


got = piece()
if not got:
    own = turned(own)
    got = piece() or sys.exit(
        "no piece of the reference is in the assembly whole. Try a smaller --mb"
    )
start, a0, b0 = got
end = start + LONG
cuts, twins = [], []
for x0 in range(start + STEP, end - STEP, STEP):
    size = int(10_500 * 9 ** random.random())
    x, z = x0 + random.randrange(100_000), x0 + 350_000
    u, v, w, y = place(x), place(x + size), place(z), place(z + 70_000)
    if u and v and abs(v - u - size) < min(1000, size / 20):
        cuts.append((x, x + size, u, v))
    if w and y and abs(y - w - 70_000) < 1000 and len(twins) < 4:
        twins.append((z, w, y))
if len(cuts) < 6 or not twins:
    sys.exit(
        f"only {len(cuts)} stretches and {len(twins)} twins are in the assembly whole"
    )

# the reference gets its second copies
new = list(ref)
for z, w, _ in twins:
    new[z + 60_000 : z + 66_000] = unlike(own[w : w + 6000], 0.08)
new = "".join(new)
foreign = [
    ref[end + 200_000 * k + 50_000 :][: y - x].replace("N", "A")
    for k, (x, y, *_) in enumerate(cuts)
]


def made(at_cut, then=lambda k: 0):
    s, x = [], a0
    for k, (_, _, u, v) in enumerate(cuts):
        s += [own[x:u], at_cut(k, own[u:v])]
        x = v + then(k)
    return "".join([*s, own[x:b0]])


def after(k, n):
    return own[cuts[k][3] : cuts[k][3] + n]


def join(k):
    _, _, u, v = cuts[k]
    return own[u - 6000 : u] + own[v : v + 6000]


cut = made(lambda k, s: "")
whole = own[a0:b0]
near2 = [unlike(own[u:v], 0.02) for _, _, u, v in cuts]
far = made(lambda k, s: after(k, 30_000) + s, lambda k: 30_000)


# a walk is stretches of the reference, (from, to), and sequence of its own
def walk(at_cut=lambda k: [], after_cut=lambda k: [], n=0):
    w, at = [], start
    for k, (x, y, *_) in enumerate(cuts):
        w += [(at, x), *at_cut(k)]
        w += [(y, y + n), *after_cut(k)] if n else []
        at = y + n
    return [*w, (at, end)]


skip = walk()
more = []
for v, k in zip(skip, range(len(cuts))):
    more += [v, foreign[k], cuts[k][:2]]
more.append(skip[-1])
twin, at = [], start
for z, w, y in twins:
    twin += [(at, z), (z + 60_000, z + 66_000), own[w + 6000 : y]]
    at = z + 70_000
twin.append((at, end))

# the assembly, its walk, and what each change has to come out as
half = [(v - u) // 2 for _, _, u, v in cuts]
plants = {
    "CUT": (cut, skip, "true"),
    "TURN": (turned(cut), skip, "true"),
    "TWO": (
        made(lambda k, s: after(k, 15_000) + join(k), lambda k: 15_000),
        skip,
        "true",
    ),
    "WHOLE": (whole, skip, "false"),
    "GAP": (made(lambda k, s: "N" * 500), skip, "false"),
    "PART": (made(lambda k, s: s[: len(s) // 6] + s[-(len(s) // 6) :]), skip, "false"),
    "FAR": (far, skip, "false"),
    "MORE": (made(lambda k, s: foreign[k] + s), more, "true"),
    "PLAIN": (whole, more, "false"),
    "OWN": (whole, walk(lambda k: [own[cuts[k][2] : cuts[k][3]]]), "false"),
    "OWN2": (made(lambda k, s: near2[k]), walk(lambda k: [near2[k]]), "false"),
    "BACK": (
        made(lambda k, s: turned(s)),
        walk(lambda k: [turned(own[cuts[k][2] : cuts[k][3]])]),
        "false",
    ),
    "HALF": (
        made(lambda k, s: s[: half[k]]),
        walk(lambda k: [own[cuts[k][2] :][: half[k]]]),
        "half",
    ),
    "MOVED": (
        far,
        walk(after_cut=lambda k: [own[cuts[k][2] : cuts[k][3]]], n=30_000),
        "false",
    ),
    "TWIN": (whole, twin, "false"),
}

# the graph: the reference cut wherever a walk leaves it or comes back, and what walks have of their own
marks = sorted(
    {
        start,
        end,
        *(v for _, w, _ in plants.values() for r in w if type(r) is tuple for v in r),
    }
)
seg = {x: k for k, x in enumerate(marks, 1)}
extra = {}


def steps_of(w):
    for r in w:
        if type(r) is tuple:
            yield from (seg[x] for x in marks if r[0] <= x < r[1])
        else:
            yield extra.setdefault(r, len(marks) + len(extra) + 1)


walks = {name: list(steps_of(w)) for name, (_, w, _) in plants.items()}
with open(f"{o.work}/plants.gfa", "w") as f:
    for x, y in zip(marks, marks[1:]):
        print("S", seg[x], new[x:y], sep="\t", file=f)
    for s, k in extra.items():
        print("S", k, s, sep="\t", file=f)
    print(
        "P",
        "ref#0#chrP",
        ",".join(f"{seg[x]}+" for x in marks[:-1]),
        "*",
        sep="\t",
        file=f,
    )
    for name, (s, _, _) in plants.items():
        way = walks[name]
        if (
            name == "TURN"
        ):  # a W line that runs against the reference, as its record does
            print(
                "W",
                name,
                0,
                "chrP",
                0,
                len(s),
                "".join(f"<{v}" for v in reversed(way)),
                sep="\t",
                file=f,
            )
        else:
            print(
                "P",
                f"{name}#0#chrP",
                ",".join(f"{v}+" for v in way),
                "*",
                sep="\t",
                file=f,
            )
        with open(f"{o.work}/{name}.fa", "w") as g:
            g.write(f">chrP\n{s}\n")
        if os.path.exists(f"{o.work}/{name}.fa.fai"):
            os.remove(f"{o.work}/{name}.fa.fai")
judged = f"{o.work}/judged.tsv"
tool = os.path.join(os.path.dirname(os.path.abspath(__file__)), "judgeChanges.py")
names = [v for name in plants for v in ("--fasta", f"{name}={o.work}/{name}.fa")]
run = subprocess.run(
    [
        sys.executable,
        tool,
        "--gfa",
        f"{o.work}/plants.gfa",
        "--ref",
        "ref",
        *names,
        "--out",
        judged,
        "--jobs",
        str(o.jobs),
    ],
    capture_output=True,
    text=True,
)
if run.returncode:
    sys.exit(run.stderr[-3000:])

rows = [l.rstrip("\n").split("\t") for l in open(judged)]
rows = [dict(zip(rows[0], r)) for r in rows[1:]]
bad = 0
for name, (_, _, want) in plants.items():
    got = [v for v in rows if v["path"].startswith(name + "#")]
    if (
        name == "MOVED"
    ):  # the piece 30 kb on is a change too, and a true one: it is there
        got = [v for v in got if v["from"] != v["to"]]
    asked = 2 * len(twins) if name == "TWIN" else len(cuts)
    size = [int(v["to"]) - int(v["from"]) for v in got]
    wrong = [v for v in got if v["verdict"] != want] if want != "half" else []
    if name == "PART":
        wrong += [
            v
            for v, n in zip(got, size)
            if not 0.28 < int(v["stretch_between"]) / n < 0.38
        ]
    if want == "half":
        wrong += [
            v
            for v, n in zip(got, size)
            if abs(int(v["lost_bp"]) - n / 2) > 0.05 * n
            or v["verdict"]
            != ("true" if int(v["lost_bp"]) >= min(10_000, 0.9 * n) else "false")
        ]
    why = collections.Counter((v["verdict"], v["why"]) for v in got)
    print(
        f"{name}: {len(got) - len(wrong)} of {asked} {'half lost' if want == 'half' else want}.",
        "; ".join(
            f"{n} {k[0] + ', ' if want == 'half' else ''}{k[1]}" for k, n in why.items()
        ),
    )
    for v in wrong:
        print("  WRONG", *v.values())
    bad += len(wrong) + (len(got) != asked)
print("all as planted" if not bad else f"{bad} wrong")
sys.exit(bool(bad))
