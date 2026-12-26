#!/usr/bin/env python3
"""Which losses are no loss: the haplotype has the stretch, right beside where its call lacks it.

Of two like copies side by side, an aligner may take either for the missing
one, and then has the other copy as sequence of the haplotype's own. mm39 has
5.3 kb at chr13:97,984,532 that 16 strains' calls lack and their contigs have
next to it. Such a stretch is in line: read in one go, the contig matches it as
far from both ends as it lies on the reference. A transposon that is missing
here and there at another place near by is not, and is a loss and a gain.

usage: inLineLosses.py BESIDE.tsv ASSEMBLY.fa REFERENCE.fa

BESIDE.tsv is generatePangenomeOwnLengths.ts's: a call's line, the reference
sequence, the site and the bp lost of it, the reference and the contig between
the two outer ends. Prints the call's line of each loss that is in line. Needs
minimap2.
"""

import os
import re
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor

from fastaGaps import sequences

# how far from its place on the reference a match may lie, of the length read
OFF = 0.02
# how much of the bp lost has to be there after all
IN_LINE = 0.8


def matches(paf):
    """Each PAF line's strand, matching bases, and runs of matches as reference
    start and end and how far on along the contig they lie."""
    for line in paf.splitlines():
        fields = line.split("\t")
        ref, contig = int(fields[7]), int(fields[2])
        if fields[4] == "-":
            contig = int(fields[1]) - int(fields[3])
        cigar = next(f[5:] for f in fields[12:] if f.startswith("cg:Z:"))
        runs = []
        for length, op in re.findall(r"(\d+)([MIDN=X])", cigar):
            n = int(length)
            if op in "M=X":
                runs.append((ref, ref + n, contig - ref))
            if op != "I":
                ref += n
            if op not in "DN":
                contig += n
        yield fields[4], int(fields[9]), runs


def in_line(paf, site, loss, ref_length, contig_length):
    """Whether the contig matches the site, from the reference's start, as far
    from either end as it lies there, but for a fifth of the bp lost."""
    aligned = list(matches(paf))
    if not aligned:
        return False
    strands = {"+": 0, "-": 0}
    for strand, bases, _ in aligned:
        strands[strand] += bases
    along = max(strands, key=strands.get)
    off = OFF * max(ref_length, contig_length)
    start, end = site
    held, at = 0, start
    for a, b in sorted(
        (max(a, start), min(b, end))
        for strand, _, runs in aligned
        if strand == along
        for a, b, by in runs
        if min(abs(by), abs(by - (contig_length - ref_length))) <= off
    ):
        if b > max(a, at):
            held += b - max(a, at)
            at = b
    return held >= end - start - (1 - IN_LINE) * loss


def align(ref, contig):
    with tempfile.TemporaryDirectory() as work:
        paths = [os.path.join(work, name) for name in ("ref.fa", "contig.fa")]
        for path, bases in zip(paths, (ref, contig)):
            with open(path, "wb") as fasta:
                fasta.write(b">s\n" + bases + b"\n")
        return subprocess.run(
            ["minimap2", "-cx", "asm20", "-t1", "--secondary=yes", "-N20"]
            + ["-p0.2"]
            + paths,
            check=True,
            capture_output=True,
            text=True,
        ).stdout


def main():
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    beside, assembly, reference = sys.argv[1:]
    with open(beside) as lines:
        rows = [line.rstrip("\n").split("\t") for line in lines]
    if not rows:
        return
    contigs = {row[7] for row in rows}
    chroms = {row[1] for row in rows}
    held = {n: s for n, s in sequences(assembly) if n in contigs}
    refs = {n: s for n, s in sequences(reference) if n in chroms}

    def judged(row):
        start, end, loss, ref_start, ref_end = map(int, row[2:7])
        contig_start, contig_end = map(int, row[8:10])
        ref = refs[row[1]][ref_start:ref_end]
        contig = held[row[7]][contig_start:contig_end]
        site = (start - ref_start, end - ref_start)
        return in_line(align(ref, contig), site, loss, len(ref), len(contig))

    with ThreadPoolExecutor(int(os.environ.get("IN_LINE_JOBS", "2"))) as pool:
        for row, is_in_line in zip(rows, pool.map(judged, rows)):
            if is_in_line:
                print(row[0])


if __name__ == "__main__":
    main()
