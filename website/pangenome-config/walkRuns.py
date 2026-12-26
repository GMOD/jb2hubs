"""What each haplotype's walks do along one reference sequence, and the bases they have there, for
the scripts that hold a variant table to the walk file its page reads.

A walk file (gfa-to-tabix --walks, its docs/walks-format.md) has every haplotype's path cut into
the tiles of the reference. `Runs(path, seq, wanted)` reads the tiles over the stretches somebody
is asked about and joins each contig's pieces into runs. A run goes one way along the reference
with no gap in the assembly and no contig that the graph lacks inside it, and holds what it skips
on the way. Then:

- `through(haplotype, start, end)` gives the runs that have reference on both sides of the stretch
- `stepped(runs, start, end)` counts the bases of the stretch that these runs step on. A run that
  spans the stretch and jumps over it steps on none of it
- `bases(run, start, end)` gives the sequence that a run has from the one side to the other, along
  the reference, and the reference's own, from the graph's segments (segments.py)

Positions are 0-based and half-open. A haplotype is `sample#copy`, the copy counted from 0 as in
a genotype, where the walks have PanSN names: haplotype 1 is copy 0, and so is 0, the only one.
"""

import bisect
import collections
import gzip
from itertools import accumulate


Run = collections.namedtuple('Run', 'low high skips along path first last')


def copy_of(path):
    """The `sample#copy` a path's name says"""
    sample, haplotype = path.split('#')[:2]
    return f'{sample}#{max(int(haplotype) - 1, 0)}'


def handles(column, previous):
    """A list of steps, each written as the difference from the one before it, and the last id"""
    out = []
    for token in () if column == '.' else column.split(','):
        t = int(token)
        previous += t >> 1
        out.append(2 * previous + (t & 1))
    return out, previous


class Runs:
    def __init__(self, path, seq, wanted, segments=None, least=1):
        """`wanted` maps a stretch (start, end) to the haplotypes asked about there. A run holds
        what it skips of `least` bp or more"""
        self.segments, self.least = segments, least
        self.tiles, self.details = [], collections.defaultdict(list)
        # the tiles read last, whole, and the contigs' steps through them
        self.held, self.decoded = collections.OrderedDict(), {}
        lines = [line.split('\t') for line in open(path + '.idx').read().split('\n') if line]
        if 'format:i:8' not in lines[0] or 'revisited:i:0' not in lines[0]:
            raise SystemExit(f'{path} is no walk file of format 8 whose reference has each node once')
        self.file = open(path, 'rb')
        self.pieces = collections.defaultdict(list)
        self.runs = {}
        table = {f[0]: (int(f[1]), int(f[2])) for f in lines if f[0][0] != '#'}.get(seq)
        if table:
            self._read(table, wanted)

    def _text(self, offset, length):
        self.file.seek(offset)
        return gzip.decompress(self.file.read(length)).decode().split('\n')[1:-1]

    def _read(self, table, wanted):
        tiles, details, departures = self.tiles, self.details, []
        for line in self._text(*table):
            _, _, start, end, kind, name, offset, length = line.split('\t')
            unit = int(offset), int(length)
            if kind == 'tile':
                tiles.append((int(start), int(end), name, unit))
            elif kind == 'detail':
                tile, number = name.split(':')
                details[tile].append((number, unit))
            elif kind == 'departures':
                departures.append((int(start), int(end), unit))
        tiles.sort()
        self.starts, self.ends = starts, ends = [t[0] for t in tiles], [t[1] for t in tiles]
        # a tile matters where it holds a stretch or the base on either side of one
        need = collections.defaultdict(set)
        for (start, end), haplotypes in wanted.items():
            i = bisect.bisect_right(ends, start - 1)
            while i < len(tiles) and starts[i] <= end:
                need[i].update(haplotypes)
                i += 1
        for i in sorted(need):
            for unit, R, at, end, index in self._units(i, need[i]):
                self._walks(unit, need[i], R, at, end, index)
        if need:
            low, high = starts[min(need)], ends[max(need)]
            near = [unit for start, end, unit in departures if start <= high and end >= low]
            self._join(near, set().union(*need.values()))

    def _units(self, i, haplotypes):
        """A tile's rows, and those moved out of it to units of their own, each with the reference's
        steps there: their ids, where each starts and ends, and the place of each id among them.
        `haplotypes` says whose moved rows to read, None for all"""
        _, _, name, unit = self.tiles[i]
        R, at, end = [], [], []
        rows, moved, refs = [], set(), []
        for line in self._text(*unit):
            f = line.split('\t')
            if f[3] == 'ref':
                refs.append(f)
            elif f[3] == 'abridged':
                if haplotypes is None or copy_of(f[4]) in haplotypes:
                    moved.add(f[10])
            else:
                rows.append(f)
        for f in sorted(refs, key=lambda f: int(f[6])):
            R += handles(f[9], 0)[0]
            offsets = list(accumulate(map(int, f[10].split(',')), initial=int(f[6])))
            at += offsets[:-1]
            end += offsets[1:]
        index = {h >> 1: i for i, h in enumerate(R)}
        yield rows, R, at, end, index
        for number, unit in self.details.get(name, ()):
            if number in moved:
                yield [line.split('\t') for line in self._text(*unit)], R, at, end, index

    def _walks(self, rows, haplotypes, R, at, end, index):
        # each route: the places in R it leaves and lands on, its steps of its own, and what it
        # does along the reference: skips a stretch, or None where it turns, goes back or is open
        routes, previous = [], 0
        for f in rows:
            if f[3] == 'route':
                entry, previous = handles(f[4], previous)
                interior, previous = handles(f[5], previous)
                leave, previous = handles(f[6], previous)
                i = index[entry[0] >> 1] if entry else None
                j = index[leave[0] >> 1] if leave else None
                skip = None
                if entry and leave:
                    along, on = entry[0] == R[i], leave[0] == R[j]
                    if along == on:
                        lo, hi = (end[i], at[j]) if along else (end[j], at[i])
                        skip = (lo, hi) if lo <= hi else None
                routes.append((entry[0] if entry else None, len(interior), leave[0] if leave else None, i, j, skip))
        for f in rows:
            if f[3] != 'walk' or copy_of(f[4]) not in haplotypes:
                continue
            here = int(f[9])
            i = index[here >> 1]
            along = R[i] == here
            begin = at[i] if along else end[i]
            left = int(f[8]) - 1
            runs, skips, ended, k = [], [], None, 0
            for token in () if f[10] == '.' else f[10].split(','):
                t = int(token)
                k += t >> 1
                entry, steps, leave, a, b, skip = routes[k]
                if t & 1:
                    entry, leave, a, b = leave, entry, b, a
                    leave = None if leave is None else leave ^ 1
                left -= steps
                if a is None:
                    # the piece starts off the reference, and lands on its first step there
                    continue
                left -= abs(a - i)
                if b is None:
                    ended = a
                    break
                left -= 1
                if skip is None:
                    stop = end[a] if along else at[a]
                    runs.append((along, min(begin, stop), max(begin, stop), skips))
                    along = R[b] == leave
                    begin, skips = (at[b] if along else end[b]), []
                elif skip[1] - skip[0] >= self.least:
                    skips.append(skip)
                i = b
            last = ended if ended is not None else i + (left if along else -left)
            stop = end[last] if along else at[last]
            runs.append((along, min(begin, stop), max(begin, stop), skips))
            self.pieces[f[4]].append((int(f[6]), runs))

    def _join(self, units, haplotypes):
        leaves = collections.defaultdict(list)
        seen = set()
        for unit in units:
            for line in self._text(*unit):
                if line in seen:
                    continue
                seen.add(line)
                f = line.split('\t')
                if copy_of(f[4]) in haplotypes:
                    gap = any(t.startswith('nBp:i:') and t != 'nBp:i:0' for t in f[15:])
                    leaves[f[4], int(f[8]), f[9]].append((int(f[5]), int(f[7]) > 0 or gap, int(f[11]), f[12]))
        out = collections.defaultdict(list)
        for path, pieces in self.pieces.items():
            now = None
            for start, runs in sorted(pieces, key=lambda p: p[0]):
                for n, (along, lo, hi, skips) in enumerate(runs):
                    opens = lo if along else hi
                    if n == 0 and now and now[0] == along:
                        closes = now[2] if along else now[1]
                        strand = '+' if along else '-'
                        whole = closes == opens
                        for at, lacks, rejoin, on in leaves[path, closes, strand]:
                            # the departure between this piece and the one before it
                            if now[4] <= at <= start and rejoin == opens and on == strand:
                                whole = not lacks and (opens >= closes if along else opens <= closes)
                        if whole:
                            if abs(closes - opens) >= self.least:
                                now[3].append((min(closes, opens), max(closes, opens)))
                            now[1], now[2] = min(now[1], lo), max(now[2], hi)
                            now[3] += skips
                            now[4] = start
                            continue
                    if now:
                        out[copy_of(path)].append(now)
                    now = [along, lo, hi, list(skips), start, path, start]
            if now:
                out[copy_of(path)].append(now)
        for haplotype, runs in out.items():
            runs.sort(key=lambda r: r[1])
            self.runs[haplotype] = [
                Run(lo, hi, sorted(skips), along, path, first, last) for along, lo, hi, skips, last, path, first in runs
            ]

    def of(self, haplotype):
        return self.runs.get(haplotype, ())

    def through(self, haplotype, start, end):
        return [run for run in self.of(haplotype) if run.low < start and run.high > end]

    @staticmethod
    def stepped(runs, start, end):
        on = []
        for run in runs:
            if run.low >= end or run.high <= start:
                continue
            at, stop, skips = max(run.low, start), min(run.high, end), run.skips
            i = max(bisect.bisect_right(skips, (at, at)) - 1, 0)
            while at < stop:
                if i == len(skips) or skips[i][0] >= stop:
                    on.append((at, stop))
                    break
                if skips[i][0] > at:
                    on.append((at, skips[i][0]))
                at = max(at, skips[i][1])
                i += 1
        n, at = 0, start
        for a, b in sorted(on):
            a = max(a, at)
            if b > a:
                n += b - a
                at = b
        return n

    def reference(self, start, end):
        """The reference's own bases"""
        steps = []
        i = bisect.bisect_right(self.ends, start)
        while i < len(self.tiles) and self.starts[i] < end:
            R, places, ends, _, _ = self._tile(i)
            k = bisect.bisect_right(ends, start)
            while k < len(R) and places[k] < end:
                steps.append((places[k], R[k]))
                k += 1
            i += 1
        bases = self.segments.of(h for _, h in steps)
        return bases[start - steps[0][0] :][: end - start] if steps else b''

    def _tile(self, i):
        """The reference's steps in a tile, and each contig's rows there with their unit's routes"""
        if i not in self.held:
            if len(self.held) == 12:
                gone, _ = self.held.popitem(last=False)
                self.decoded = {k: v for k, v in self.decoded.items() if k[0] != gone}
            of = collections.defaultdict(list)
            for rows, R, at, end, index in self._units(i, None):
                routes, previous = [], 0
                for f in rows:
                    if f[3] == 'route':
                        entry, previous = handles(f[4], previous)
                        interior, previous = handles(f[5], previous)
                        leave, previous = handles(f[6], previous)
                        routes.append((entry[0] if entry else None, interior, leave[0] if leave else None))
                    elif f[3] == 'walk':
                        of[f[4]].append((f, routes))
            self.held[i] = R, at, end, index, of
        self.held.move_to_end(i)
        return self.held[i]

    def _steps(self, i, path):
        """Every step a contig takes in a tile, piece by piece: where the piece starts on the
        contig, and its steps, each with where on the reference it is, or None off it"""
        R, at, _, index, of = self._tile(i)
        if (i, path) not in self.decoded:
            self.decoded[i, path] = [(int(f[6]), self._piece(f, routes, R, at, index)) for f, routes in of[path]]
        return self.decoded[i, path]

    @staticmethod
    def _piece(f, routes, R, at, index):
        taken, k = [], 0
        for token in () if f[10] == '.' else f[10].split(','):
            t = int(token)
            k += t >> 1
            entry, interior, leave = routes[k]
            if t & 1:
                entry, leave = (None if h is None else h ^ 1 for h in (leave, entry))
                interior = [h ^ 1 for h in reversed(interior)]
            taken.append((entry, interior, leave))
        steps = [(h, None) for h in taken.pop(0)[1]] if taken and taken[0][0] is None else []
        here = int(f[9])
        i = index[here >> 1]
        steps.append((here, at[i]))
        for entry, interior, leave in [*taken, (None, (), None)]:
            while here != entry and len(steps) < int(f[8]):
                along = R[i] == here
                i += 1 if along else -1
                here = R[i] if along else R[i] ^ 1
                steps.append((here, at[i]))
            steps += [(h, None) for h in interior]
            if leave is not None:
                here = leave
                i = index[here >> 1]
                steps.append((here, at[i]))
        return steps

    def bases(self, run, start, end):
        """The reference from the last base before `start` that the run steps on to the first after
        `end`, as (from, to, the reference's bases, the haplotype's between the same two, how far
        those are ahead of the reference's at each step the two share, as (place, bases), where the
        first and the last of them are on the contig). None where part of the run is on another
        reference sequence, or on no line of the file"""
        i = bisect.bisect_left(run.skips, (start, 0)) - 1
        if i >= 0 and run.skips[i][1] >= start:
            start = run.skips[i][0]
        i = bisect.bisect_right(run.skips, (end, float('inf'))) - 1
        if i >= 0 and run.skips[i][1] > end:
            end = run.skips[i][1]
        start, end = start - 1, end + 1
        i = bisect.bisect_right(self.ends, start)
        pieces = []
        while i < len(self.tiles) and self.starts[i] < end:
            pieces += [p for p in self._steps(i, run.path) if run.first <= p[0] <= run.last]
            i += 1
        steps, at = [], None
        for offset, piece in sorted(pieces, key=lambda p: p[0]):
            if at is not None and offset != at:
                return None
            at = offset
            for step, place in piece:
                size = self.segments.size(step)
                steps.append((step, place, size, at))
                at += size
        on = [k for k, (_, p, size, _) in enumerate(steps) if p is not None and p < end and p + size > start]
        if not on:
            return None
        steps = steps[on[0] : on[-1] + 1]
        before, after = steps[0], steps[-1]
        if not run.along:
            before, after = after, before
            steps = [(step ^ 1, *rest) for step, *rest in reversed(steps)]
        own = self.segments.of(step for step, *_ in steps)
        head, tail = start - before[1], after[1] + after[2] - end
        # a base a from the left of a node is a from its start on a contig that runs along
        first = before[3] + (head if run.along else before[2] - 1 - head)
        last = after[3] + (after[2] - 1 - tail if run.along else tail)
        ahead, at = [], -head
        for _, place, size, _ in steps:
            if place is not None:
                ahead.append((place, at - (place - start)))
            at += size
        return start, end, self.reference(start, end), own[head : len(own) - tail], ahead, first, last
