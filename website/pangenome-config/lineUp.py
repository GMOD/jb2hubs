"""Whether a haplotype's contig bears out a change of the reference, a loss before all.

`LineUp().answer(...)` lines the contig up end to end with the reference as it is and with the
change made to it (lineUp.mjs), over a window from REACH bp before the change to REACH bp after it,
ten times its length where that is more (around()). The answer is

- `it is so` where the reference with the change is about as near to the contig as the reference
  is made to come, under BEARS_OUT on lineUp.mjs' scale
- `it has the stretch` where the change takes the two apart and HAS of the stretch has a partner
  on the contig: the contig has the same bases, there or a little further on
- `part of it`, between the two
- `turned round`, where the contig has the stretch turned round in its place
- `it cannot be told in the window`, where an end of the window is free and what lies past it could
  change the answer: the contig stops there or has a gap, or a repeat goes on, in which the window's
  ends could lie a unit further on as well
"""

import os
import subprocess

LEAST = 50
REACH = 10_000
TIMES = 10
NEXT = 1000
ASIDE = 500
NOT_TOLD = 'it cannot be told in the window'
BEARS_OUT = 0.4
HAS = 0.8


def change(f):
    """The stretch of the reference that a record replaces, 0-based, and what it puts there, less
    the bases REF and ALT share at either end"""
    ref, alt = f[3].upper(), f[4].upper()
    shared = min(len(ref), len(alt))
    head = 0
    while head < shared and ref[head] == alt[head]:
        head += 1
    tail = 0
    while tail < shared - head and ref[-1 - tail] == alt[-1 - tail]:
        tail += 1
    start = int(f[1]) - 1
    return start + head, start + len(ref) - tail, alt[head : len(alt) - tail].encode()


def longer(f):
    """How many bases the record adds, below 0 for a loss, and 0 for an inversion"""
    return 0 if 'SVTYPE=INV' in f[7].split(';') else len(f[4]) - len(f[3])


def overlap(one, other):
    return one[0] < other[1] and other[0] < one[1]


def reach(start, end, put=b''):
    return max(REACH, TIMES * max(end - start, len(put)))


def around(change, others=()):
    """The window to ask about a change in: its reach, and whole each of the haplotype's other
    changes that this touches, as half of one would leave the two out of step"""
    far = reach(*change)
    low, high = change[0] - far, change[1] + far
    more = True
    while more:
        more = [o for o in others if o[0] - NEXT < high and o[1] + NEXT > low and (o[0] - NEXT < low or o[1] + NEXT > high)]
        low = min([low, *(o[0] - NEXT for o in more)])
        high = max([high, *(o[1] + NEXT for o in more)])
    return low, high


class LineUp:
    """lineUp.mjs, asked from Python, each distinct question once"""

    def __init__(self):
        script = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'lineUp.mjs')
        self.node = subprocess.Popen(['node', script], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
        self.told = {}

    def weigh(self, *question):
        key = tuple(map(hash, question))
        if key not in self.told:
            self.node.stdin.write(b'\t'.join(question) + b'\n')
            self.node.stdin.flush()
            self.told[key] = tuple(map(float, self.node.stdout.readline().split()))
        return self.told[key]

    def answer(self, reference, first, contig, change, taken=(), free='', lines=None):
        """Whether a contig bears out a change, as in the head of this file, and lineUp.mjs' three
        shares. `reference` starts at `first`, and the contig lies between its ends, or stops before
        them where they are free. `taken` has changes the haplotype is known to have, which are made
        to the reference before. `lines` says how far the contig is ahead of the reference at places
        along it, as (place, bases), which spares looking anywhere else"""
        start, end, put = change
        parts, at, shift, moved = [], first, 0, []
        for a, b, other in sorted(taken):
            if a >= at and b <= first + len(reference):
                parts += [reference[at - first : a - first], other]
                at = b
                moved.append((b, len(other) - (b - a)))
                if b <= start:
                    shift += len(other) - (b - a)
        parts.append(reference[at - first :])
        made = b''.join(parts)
        bands = [[-len(made), len(contig)]]
        if lines is not None:
            # as far to each side of each line as the contig would lie if it had the stretch or not, and
            # as a repeat may have a better partner for it
            wide, bands = max(ASIDE, end - start + len(put) + 50), []
            ahead = {on - (sum(n for b, n in moved if b <= place) if moved else 0) for place, on in lines}
            for line in sorted(ahead):
                if bands and line - wide <= bands[-1][1]:
                    bands[-1][1] = line + wide
                else:
                    bands.append([line - wide, line + wide])
        near = ','.join(f'{low}:{high}' for low, high in bands).encode()
        a, b = start - first + shift, end - first + shift
        shares = better, has, turned = self.weigh(made, contig, b'%d' % a, b'%d' % b, put, free.encode(), near)
        # past a free end there may be more to line up with, so it takes a clearer answer
        if better < (BEARS_OUT / 2 if free else BEARS_OUT):
            return ('turned round' if turned >= BEARS_OUT else 'it is so'), shares
        if better >= HAS or has >= HAS and not free:
            return 'it has the stretch', shares
        return (NOT_TOLD if free else 'part of it'), shares
