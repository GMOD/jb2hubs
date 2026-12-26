"""What each haplotype's walks do along one reference sequence, and the bases they have there, for
the scripts that hold a variant table to the walk file its page reads.

A walk file (gfa-to-tabix --walks, its docs/walks-format.md) has every haplotype's path cut into
the tiles of the reference. `Runs(path, seq, wanted)` reads the tiles over the stretches somebody
is asked about and joins each contig's pieces into runs. A run goes one way along the reference
with no gap in the assembly and no contig that the graph lacks inside it, and holds what it skips
on the way. Then:

- `stepped(haplotype, start, end)` counts the bases of the stretch that any of its walks steps
  on, on whichever contig. A walk that spans the stretch and jumps over it steps on none of it
- `joined(haplotype, start, end)` says whether one run has reference on both sides of the
  stretch, so that what it skips there lies between two sides the assembly puts together
- `bases(haplotype, start, end)` gives the sequence that run has from the one side to the other,
  along the reference, and the reference's own, from the graph's segments (segments.py)
- `losses(haplotype, start, end, least)` gives what the haplotype skips there, and `site(id)` where
  the snarl a record names lies
- `beside(haplotype, start, end)` gives what the contig has as sequence of its own near the
  stretch, where the graph may have set down the haplotype's copy of it

Positions are 0-based and half-open. A haplotype is `sample#copy`, the copy counted from 0 as in
a genotype, where the walks have PanSN names: haplotype 1 is copy 0, and so is 0, the only one.
"""

import bisect
import collections
import gzip
import re
from itertools import accumulate

from segments import COMPLEMENT


# the shortest run off the reference that counts as sequence of a haplotype's own
OWN_RUN = 50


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
    def __init__(self, path, seq, wanted, segments=None):
        """`wanted` maps a stretch (start, end) to the haplotypes asked about there"""
        self.segments = segments
        self.tiles, self.details = [], collections.defaultdict(list)
        # the tiles read last, whole, and the contigs' steps through them
        self.held, self.decoded = collections.OrderedDict(), {}
        # where the piece that starts at a place on a contig is followed by the next one read
        self.stop = {}
        lines = [line.split('\t') for line in open(path + '.idx').read().split('\n') if line]
        if 'format:i:8' not in lines[0] or 'revisited:i:0' not in lines[0]:
            raise SystemExit(f'{path} is no walk file of format 8 whose reference has each node once')
        self.file = open(path, 'rb')
        self.pieces = collections.defaultdict(list)
        # each contig's runs off the reference: where they stand on it, and their bp
        self.off = collections.defaultdict(list)
        # where each node of the reference starts and ends
        self.nodes = {}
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
                departures.append(unit)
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
            self.nodes.update((h >> 1, (a, b)) for h, a, b in zip(R, at, end))
        self._join(departures, set().union(*need.values()) if need else set())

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
                own = sum(map(self.segments.size, interior)) if self.segments and interior else 0
                skip = None
                if entry and leave:
                    along, on = entry[0] == R[i], leave[0] == R[j]
                    if along == on:
                        lo, hi = (end[i], at[j]) if along else (end[j], at[i])
                        skip = (lo, hi, own) if lo <= hi else None
                routes.append((entry[0] if entry else None, len(interior), leave[0] if leave else None, i, j, skip, own))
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
                entry, steps, leave, a, b, skip, own = routes[k]
                if own >= OWN_RUN:
                    self.off[f[4]].append((at[b] if a is None else end[a], own))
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
                elif skip[1] > skip[0]:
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
                    leaves[f[4], int(f[8]), f[9]].append((int(f[5]), int(f[7]) > 0 or gap, int(f[11]), f[12], int(f[6])))
        out = collections.defaultdict(list)
        for path, pieces in self.pieces.items():
            now = None
            begins = sorted({start for start, _ in pieces})
            self.stop.update({(path, a): b for a, b in zip(begins, [*begins[1:], float('inf')])})
            for start, runs in sorted(pieces, key=lambda p: p[0]):
                for n, (along, lo, hi, skips) in enumerate(runs):
                    opens = lo if along else hi
                    if n == 0 and now and now[0] == along:
                        closes = now[2] if along else now[1]
                        strand = '+' if along else '-'
                        whole, own = closes == opens, 0
                        for at, lacks, rejoin, on, bp in leaves[path, closes, strand]:
                            # the departure between this piece and the one before it
                            if now[4] <= at <= start and rejoin == opens and on == strand:
                                whole, own = not lacks and (opens >= closes if along else opens <= closes), bp
                        if whole:
                            if closes != opens:
                                now[3].append((min(closes, opens), max(closes, opens), own))
                            now[1], now[2] = min(now[1], lo), max(now[2], hi)
                            now[3] += skips
                            now[4] = start
                            continue
                    if now:
                        out[copy_of(path)].append(now)
                    now = [along, lo, hi, list(skips), start, path, start]
            if now:
                out[copy_of(path)].append(now)
        for off in self.off.values():
            off.sort()
        for haplotype, runs in out.items():
            runs.sort(key=lambda r: r[1])
            self.runs[haplotype] = [
                (lo, hi, sorted(skips), along, path, first, last) for along, lo, hi, skips, last, path, first in runs
            ]

    def stepped(self, haplotype, start, end, runs=None):
        on = []
        for lo, hi, skips, *_ in self.runs.get(haplotype, ()) if runs is None else runs:
            if lo >= end:
                break
            if hi <= start:
                continue
            at, stop = max(lo, start), min(hi, end)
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

    def joined(self, haplotype, start, end):
        return any(run[0] < start and run[1] > end for run in self.runs.get(haplotype, ()))

    def walked(self, haplotype, start, end):
        """The most of the stretch that one run from side to side steps on"""
        across = [run for run in self.runs.get(haplotype, ()) if run[0] < start and run[1] > end]
        return max((self.stepped(haplotype, start, end, [run]) for run in across), default=0)

    def beside(self, haplotype, start, end, least=OWN_RUN, enough=0):
        """The contig's own runs of `least` bp or more in place of the stretch or within its
        length of either side, each as (where it stands on the reference, its bases along the
        reference, whether it is in place of the stretch). None where the haplotype has no run
        past both ends, and nothing where those runs hold less than `enough` of its length"""
        run = next((r for r in self.runs.get(haplotype, ()) if r[0] < start and r[1] > end), None)
        if run is None:
            return None
        _, _, _, along, path, first, last = run
        reach = end - start
        off = self.off.get(path, ())
        close = off[bisect.bisect_left(off, (start - 2 * reach, 0)) : bisect.bisect_right(off, (end + 2 * reach, 0))]
        if sum(size for _, size in close) < enough * reach:
            return []
        for times in (2, 8, 32):
            own, near, far, whole = self._own(path, along, first, last, start, end, times * reach)
            # the contig can be near and stand far off on the reference, past another skip
            if near is None or far is None or whole[0] <= near - reach and whole[1] >= far + reach:
                break
        if near is None or far is None:
            return None
        out = []
        for a, b, place, steps in own:
            if b - a >= least and b > near - reach and a < far + reach:
                bases = self.segments.of(steps)
                bases = bases if along else bases.translate(COMPLEMENT)[::-1]
                out.append((start if place is None else place, bases, a >= near and b <= far))
        return out

    def _own(self, path, along, first, last, start, end, reach):
        """A contig's runs off the reference in the tiles near a stretch, each as [contig start,
        end, where it stands on the reference, steps]; where the contig is at the stretch's two
        sides; and the part of the contig, about those, that was read"""
        pieces = []
        i = bisect.bisect_right(self.ends, start - reach)
        while i < len(self.tiles) and self.starts[i] < end + reach:
            pieces += self._steps(i, path)
            i += 1
        own, near, far, came, at, before = [], None, None, None, None, None
        breaks = []
        for offset, piece in sorted(pieces, key=lambda p: p[0]):
            in_run = first <= offset <= last
            if at != offset:
                came = before = None
                breaks.append((at, offset))
            at = offset
            for step, place in piece:
                size = self.segments.size(step)
                if place is None:
                    if came is None:
                        came = [at, at, before, []]
                        own.append(came)
                    came[1] = at + size
                    came[3].append(step)
                else:
                    came = None
                    before = place + size if along else place
                    if in_run and (place + size <= start if along else place >= end):
                        near = at + size
                    elif in_run and far is None and (place >= end if along else place + size <= start):
                        far = at
                at += size
        if near is None or far is None:
            return own, near, far, None
        opens = max((b for a, b in breaks if b <= near), default=0)
        closes = min((a for a, b in breaks if a is not None and a >= far), default=at)
        return own, near, far, (opens, closes)

    def losses(self, haplotype, start, end, least):
        """What the haplotype skips inside the stretch and has `least` bp less of, each as
        (start, end, the bp it has in place)"""
        out = []
        for lo, hi, skips, *_ in self.runs.get(haplotype, ()):
            if lo >= end or hi <= start:
                continue
            i = max(bisect.bisect_right(skips, (start, start)) - 1, 0)
            for a, b, own in skips[i:]:
                if a >= end:
                    break
                if b > start and b - a - own >= least:
                    out.append((a, b, own))
        return out

    def site(self, record_id):
        """Where the snarls a record's ID names lie on the reference: from the end of the node
        each opens with to the start of the one it closes with, as far as the tiles read tell"""
        low, high = float('inf'), 0
        for snarl in record_id.split(';'):
            nodes = [int(n) for n in re.findall('[<>]([0-9]+)', snarl)]
            if len(nodes) == 2:
                ends = [self.nodes.get(n) for n in nodes]
                if ends[0] and ends[1] and ends[0] > ends[1]:
                    ends.reverse()
                low = min(low, ends[0][1] if ends[0] else 0)
                high = max(high, ends[1][0] if ends[1] else float('inf'))
        return low, high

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

    def bases(self, haplotype, start, end, contig=None):
        """The reference from the last base before `start` that the haplotype's run steps to the
        first after `end`, as (from, to, its bases, the haplotype's bases between the same two).
        `contig`, a path and a place on it, says which run where the haplotype has several"""
        for lo, hi, skips, along, path, first, last in self.runs.get(haplotype, ()):
            if lo < start and hi > end and (contig is None or contig[0] == path and first <= contig[1] <= self.stop[path, last]):
                break
        else:
            return None
        for a, b, _ in skips:
            if a < start <= b:
                start = a
            if a <= end < b:
                end = b
        start, end = start - 1, end + 1
        i = bisect.bisect_right(self.ends, start)
        steps, tiles = [], []
        while i < len(self.tiles) and self.starts[i] < end:
            tiles.append(i)
            i += 1
        pieces = sorted(p for i in tiles for p in self._steps(i, path) if first <= p[0] <= last)
        at = None
        for offset, piece in pieces:
            if at is not None and offset != at:
                # some of the run lies on another reference sequence, or on no line of the file
                return None
            steps += piece
            at = offset + sum(self.segments.size(h) for h, _ in piece)
        on = [k for k, (h, p) in enumerate(steps) if p is not None and p < end and p + self.segments.size(h) > start]
        if not on:
            return None
        steps = steps[on[0] : on[-1] + 1]
        if not along:
            steps = [(h ^ 1, p) for h, p in reversed(steps)]
        own = self.segments.of(h for h, _ in steps)
        own = own[start - steps[0][1] : len(own) - (steps[-1][1] + self.segments.size(steps[-1][0]) - end)]
        return start, end, self.reference(start, end), own
