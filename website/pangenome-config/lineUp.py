"""Whether a haplotype's contig bears out a change that a variant table gives it.

`Contigs.verdict(haplotype, start, end, put, window)` reads the haplotype's contig over a window,
from REACH bp before the change to REACH bp after it, ten times its length where that is more
(around()), and lines it up end to end with the reference as it is and with the change made to it
(lineUp.mjs). The answer is

- `it is so` where the reference with the change is about as near to the contig as the reference
  is made to come, under BEARS_OUT on lineUp.mjs' scale
- `it has the stretch` where the change takes the two apart and HAS of the stretch has a partner
  on the contig: the graph left the stretch out in one place and set the same bases down in another
- `part of it`, between the two
- `turned round`, where the contig has the stretch turned round in its place
- `no contig goes through`, where none has reference on both sides with no gap in the assembly and
  no contig that the graph lacks between them
- `another contig has it`, where they differ from contig to contig
- `the contig stops`, where a gap or a contig's end comes before the window's and what lies past it could
  change the answer
"""

import collections
import os
import subprocess

from segments import Segments
from walkRuns import Runs

REACH = 10_000
TIMES = 10
NEXT = 1000
BEARS_OUT = 0.4
HAS = 0.8
# the walks are read for the changes that start in one BATCH at a time
BATCH = 1_000_000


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


class Contigs:
    def __init__(self, walks, seq, segments):
        self.walks, self.seq, self.segments = walks, seq, Segments(segments)
        self.wanted = collections.defaultdict(lambda: collections.defaultdict(set))
        self.held = collections.OrderedDict()
        self.told = {}
        script = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'lineUp.mjs')
        self.node = subprocess.Popen(['node', script], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
        # the last answer's numbers, and the part of the contig it read
        self.why = None

    def want(self, start, window, haplotypes):
        """The window of every change that will be asked about, before the first is"""
        self.wanted[start // BATCH][max(1, window[0]), window[1]].update(haplotypes)

    def runs(self, start):
        batch = start // BATCH
        if batch not in self.held:
            if len(self.held) == 3:
                self.held.popitem(last=False)
                self.told.clear()
            self.held[batch] = Runs(self.walks, self.seq, self.wanted[batch], self.segments)
        self.held.move_to_end(batch)
        return self.held[batch]

    def weigh(self, *question):
        """The three shares that lineUp.mjs gives, each distinct question asked once"""
        key = tuple(map(hash, question))
        if key not in self.told:
            self.node.stdin.write(b'\t'.join(question) + b'\n')
            self.node.stdin.flush()
            self.told[key] = tuple(map(float, self.node.stdout.readline().split()))
        return self.told[key]

    def verdict(self, haplotype, start, end, put, window, taken=()):
        """`window` is the part of the reference to line up. `taken` has the changes the haplotype
        is known to have, each as (start, end, what is there instead): they are made to the
        reference before that"""
        runs = self.runs(start)
        through = runs.through(haplotype, start, end)
        self.why = None
        if not through:
            return 'no contig goes through'
        answers = {self._ask(runs, run, start, end, put, window, taken) for run in through}
        if len(answers) > 1:
            return 'another contig has it'
        answer = answers.pop()
        others = [run for run in runs.of(haplotype) if run not in through]
        if answer == 'it is so' and end > start and runs.stepped(others, start, end) >= BEARS_OUT * (end - start):
            return 'another contig has it'
        return answer

    def _ask(self, runs, run, start, end, put, window, taken):
        left, right = window
        free = ('<' if run.low + 1 > left else '') + ('>' if run.high - 1 < right else '')
        got = runs.bases(run, max(left, run.low + 1), min(right, run.high - 1))
        if got is None:
            return 'no contig goes through'
        first, last, reference, contig, low, high, *place = got
        spare = 2 * (end - start + len(put)) + 50
        if '<' in free:
            more = runs.reference(max(0, first - spare), first)
            first, reference = first - len(more), more + reference
            low, high = low - len(more), high - len(more)
        if '>' in free:
            more = runs.reference(last, last + spare)
            last, reference = last + len(more), reference + more
        # the reference with what the haplotype is known to have, and where the change is on it
        parts, at, shift, wide = [], first, 0, spare
        for a, b, other in sorted(taken):
            if a >= at and b <= last:
                parts += [reference[at - first : a - first], other]
                at = b
                wide += abs(len(other) - (b - a))
                if b <= start:
                    shift += len(other) - (b - a)
        parts.append(reference[at - first :])
        a, b = start - first + shift, end - first + shift
        better, has, turned = self.weigh(b''.join(parts), contig, b'%d' % a, b'%d' % b, put, free.encode(), b'%d' % (low - wide), b'%d' % (high + wide))
        self.why = better, has, turned, run.path, *place, free
        # past a free end there may be more to line up with, so it takes a clearer answer
        if better < (BEARS_OUT / 2 if free else BEARS_OUT):
            return 'turned round' if turned >= BEARS_OUT else 'it is so'
        if better >= HAS or has >= HAS and not free:
            return 'it has the stretch'
        return 'the contig stops' if free else 'part of it'
