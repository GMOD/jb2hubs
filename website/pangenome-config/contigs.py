"""Ask lineUp.py about a haplotype whose contigs are known from a walk file and its graph's segments.

`Contigs.verdict(haplotype, start, end, put, window)` has lineUp.py's answers and two more:
`no contig goes through`, where none has reference on both sides with no gap in the assembly and no
contig that the graph lacks between them, and `another contig has it`, where they differ from contig
to contig.
"""

import collections

from lineUp import BEARS_OUT, NOT_TOLD, LineUp
from segments import Segments
from walkRuns import Runs

# the walks are read for the changes that start in one BATCH at a time
BATCH = 1_000_000


class Contigs:
    def __init__(self, walks, seq, segments):
        self.walks, self.seq, self.segments = walks, seq, Segments(segments)
        self.wanted = collections.defaultdict(lambda: collections.defaultdict(set))
        self.held = collections.OrderedDict()
        self.line_up = LineUp()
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
                self.line_up.told.clear()
            self.held[batch] = Runs(self.walks, self.seq, self.wanted[batch], self.segments)
        self.held.move_to_end(batch)
        return self.held[batch]

    def verdict(self, haplotype, start, end, put, window, taken=()):
        """`window` is the part of the reference to line up. `taken` has the changes the haplotype
        is known to have, each as (start, end, what is there instead): they are made to the
        reference before that"""
        runs = self.runs(start)
        through = runs.through(haplotype, start, end)
        self.why = None
        if not through:
            return 'no contig goes through'
        # a contig that stops before it can be told says nothing against another
        answers = {self._ask(runs, run, start, end, put, window, taken) for run in through}
        told = answers - {NOT_TOLD} or answers
        if len(told) > 1:
            return 'another contig has it'
        answer = told.pop()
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
        first, last, reference, contig, lines, *place = got
        spare = 2 * (end - start + len(put)) + 50
        if '<' in free:
            more = runs.reference(max(0, first - spare), first)
            first, reference = first - len(more), more + reference
            lines = [(at, on - len(more)) for at, on in lines]
        if '>' in free:
            reference += runs.reference(last, last + spare)
        answer, shares = self.line_up.answer(reference, first, contig, (start, end, put), taken, free, lines)
        self.why = *shares, run.path, *place, free
        return answer
