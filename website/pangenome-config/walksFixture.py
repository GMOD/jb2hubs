"""A small graph for the tests of the variant table's scripts: its walk file, its segments and the
alleles that name a change in it.

`Graph(folder, tile)` takes `node(name, bases)` for each segment, `reference(names)` for the one
reference sequence, `R#0#chr1`, and `walk(path, parts)` for each contig, whose parts are lines of
the graph with what lies between them: a list of names, `-name` for one walked backwards, or
('gap', n) for n N and ('missing', n) for n bases that the graph lacks. `write()` writes
x.walks.gz, x.walks.gz.idx and x.gfa in gfa-to-tabix's format 8 (its docs/walks-format.md), with
every departure in one bin.
"""

import random
import struct
import zlib

COMPLEMENT = str.maketrans('ACGT', 'TGCA')


def bgzf(text):
    data, out = text.encode(), b''
    for i in range(0, len(data), 65280):
        c = zlib.compressobj(6, zlib.DEFLATED, -15)
        body = c.compress(data[i : i + 65280]) + c.flush()
        out += struct.pack('<4BI2BH2BHH', 0x1F, 0x8B, 8, 4, 0, 0, 0xFF, 6, 66, 67, 2, len(body) + 25) + body
        out += struct.pack('<II', zlib.crc32(data[i : i + 65280]), len(data[i : i + 65280]))
    return out


def bases(seed, n):
    r = random.Random(seed)
    return ''.join(r.choice('ACGT') for _ in range(n))


def turned(sequence):
    return sequence.translate(COMPLEMENT)[::-1]


class Graph:
    def __init__(self, folder, tile=2000):
        self.prefix, self.tile = f'{folder}/x', tile
        self.ids, self.bases, self.walks = {}, {}, []

    def node(self, name, sequence):
        self.ids[name] = len(self.ids) + 1
        self.bases[name] = sequence

    def reference(self, names):
        self.line, at = names, 0
        self.at = {}
        for name in names:
            self.at[name] = at
            at += len(self.bases[name])
        self.length = at
        self.sequence = ''.join(self.bases[n] for n in names)

    def walk(self, path, parts):
        self.walks.append((path, parts))

    def handle(self, step):
        return 2 * self.ids[step.lstrip('-')] + (step[0] == '-')

    def spelled(self, path):
        """The contig's own sequence"""
        out = ''
        for part in dict(self.walks)[path]:
            if isinstance(part, tuple):
                out += 'N' * part[1]
            else:
                out += ''.join(turned(self.bases[s[1:]]) if s[0] == '-' else self.bases[s] for s in part)
        return out

    def write(self):
        seq = 'R#0#chr1'
        tiles = {}
        for name in self.line:
            tiles.setdefault(self.at[name] // self.tile, []).append(name)
        rows = {t: [] for t in tiles}
        routes = {t: [] for t in tiles}
        departures = []
        for path, parts in self.walks:
            offset, last = 0, None
            for part in parts:
                if isinstance(part, tuple):
                    offset += part[1]
                    last = last and (*last[:3], last[3] + part[1], last[4] + (part[1] if part[0] == 'gap' else 0))
                    continue
                start, pieces, now = offset, [], None
                lead = []
                for step in part:
                    name = step.lstrip('-')
                    if name in self.at:
                        t = self.at[name] // self.tile
                        if now is None or now[0] != t:
                            now = [t, offset - sum(len(self.bases[s.lstrip('-')]) for s in lead), lead]
                            pieces.append(now)
                            lead = []
                        now[2].append(step)
                    elif now is None:
                        lead.append(step)
                    else:
                        now[2].append(step)
                    offset += len(self.bases[name])
                for number, (t, begin, steps) in enumerate(pieces):
                    last = self._piece(seq, path, start, number, t, begin, steps, tiles[t], routes[t], rows[t], last, departures)
        text = []
        for t, names in sorted(tiles.items()):
            lo, hi = self.at[names[0]], self.at[names[-1]] + len(self.bases[names[-1]])
            head = f'{seq}\t{lo}\t{hi}'
            previous, tokens = 0, []
            for n in names:
                tokens.append(str(2 * (self.ids[n] - previous)))
                previous = self.ids[n]
            lines = [f'{head}\tref\t{seq}\t0\t{lo}\t{t}\t{len(names)}\t{",".join(tokens)}\t{",".join(str(len(self.bases[n])) for n in names)}\t.']
            off = sorted({h >> 1 for _, inside, _ in routes[t] for h in inside})
            if off:
                size = {self.ids[n]: len(b) for n, b in self.bases.items()}
                lines.append(f'{head}\tnodes\t{",".join(str(b - a) for a, b in zip([0, *off], off))}\t{",".join(str(size[i]) for i in off)}')
            previous = 0

            def token(handles):
                nonlocal previous
                out = []
                for h in handles:
                    out.append(str(2 * ((h >> 1) - previous) + (h & 1)))
                    previous = h >> 1
                return ','.join(out) or '.'

            for entry, inside, leave in routes[t]:
                e, i, x = token([] if entry is None else [entry]), token(inside), token([] if leave is None else [leave])
                lines.append(f'{head}\troute\t{e}\t{i}\t{x}')
            text.append(('tile', lo, hi, str(t * self.tile), lines + sorted(rows[t], key=lambda r: r.split('\t')[4:7])))
        if departures:
            text.append(('departures', 0, self.length, '.', sorted(set(departures))))
        header = f'#walks\tformat:i:8\ttile:i:{self.tile}\trevisited:i:0\tnRuns:i:1'
        haplotypes = sorted({'#'.join(path.split('#')[:2]) for path, _ in self.walks})
        blob = bgzf('\n'.join([header, '#reference\tR', *(f'#haplotype\t{h}' for h in haplotypes)]) + '\n')
        size, entries = len(blob), []
        for kind, lo, hi, name, lines in text:
            unit = bgzf('\n'.join([f'#unit\t{seq}\t{lo}\t{hi}\t{kind}\t{name}', *lines]) + '\n')
            entries.append(f'#entry\t{seq}\t{lo}\t{hi}\t{kind}\t{name}\t{len(blob)}\t{len(unit)}')
            blob += unit
        table = bgzf('\n'.join([f'#unit\t{seq}\t0\t{self.length}\ttable\t.', *entries]) + '\n')
        where = len(blob)
        blob += table + bytes.fromhex('1f8b08040000000000ff0600424302001b0003000000000000000000')
        with open(self.prefix + '.walks.gz', 'wb') as f:
            f.write(blob)
        with open(self.prefix + '.walks.gz.idx', 'w') as f:
            f.write(f'{header}\tbytes:i:{len(blob)}\n#header\t0\t{size}\n{seq}\t{where}\t{len(table)}\n#length\t{seq}\t{self.length}\n')
        with open(self.prefix + '.gfa', 'w') as f:
            f.writelines(f'S\t{self.ids[n]}\t{b}\n' for n, b in self.bases.items())
            f.write(f'W\tR\t0\tchr1\t0\t{self.length}\t{"".join(f">{self.ids[n]}" for n in self.line)}\n')

    def _piece(self, seq, path, start, number, t, begin, steps, names, routes, rows, last, departures):
        """One piece's walk row, and the departure that leads to it. `last` is where the contig left
        the reference: its place, its strand, the contig's bp there, and what is missing since"""
        size = lambda s: len(self.bases[s.lstrip('-')])
        index = {n: i for i, n in enumerate(names)}
        taken, i, k = [], None, 0
        inside, entry, offset = [], None, begin
        lo = hi = first = None
        own_start = begin

        def route(entry, inside, leave):
            flip = lambda r: (None if r[2] is None else r[2] ^ 1, [h ^ 1 for h in reversed(r[1])], None if r[0] is None else r[0] ^ 1)
            r = (entry, inside, leave)
            for number, have in enumerate(routes):
                if have == r or have == flip(r):
                    return 2 * number + (have != r)
            routes.append(r)
            return 2 * len(routes) - 2

        for s in steps:
            name, back = s.lstrip('-'), s[0] == '-'
            if name not in index:
                inside.append(self.handle(s))
                offset += size(s)
                continue
            place = self.at[name]
            if first is None:
                first = self.handle(s)
                if inside:
                    taken.append(route(None, inside, first))
                enters = place + size(s) if back else place
                if last:
                    came, strand, at, missing, gap = last
                    own = offset - at
                    if own or strand != back or came != enters:
                        tag = f'\tnBp:i:{gap}' if gap else ''
                        ends = sorted((came, enters))
                        departures.append(
                            f'{seq}\t{max(0, ends[0] - 1)}\t{ends[1] + 1}\tdeparture\t{path}\t{at}\t{own}\t{missing}\t{came}\t{"-" if strand else "+"}\t1'
                            f'\t{enters}\t{"-" if back else "+"}\t1\t.{tag}'
                        )
            else:
                j = index[name]
                on = i + (-1 if turned_back else 1)
                if inside or j != on or back != turned_back:
                    taken.append(route(entry, inside, self.handle(s)))
            inside = []
            i, turned_back, entry = index[name], back, self.handle(s)
            lo = place if lo is None else min(lo, place)
            hi = place + size(s) if hi is None else max(hi, place + size(s))
            offset += size(s)
            own_start = offset
            left = place if back else place + size(s)
        if inside:
            taken.append(route(entry, inside, None))
        choices, previous = [], 0
        for c in taken:
            choices.append(str(2 * ((c >> 1) - previous) + (c & 1)))
            previous = c >> 1
        rows.append(f'{seq}\t{lo}\t{hi}\twalk\t{path}\t{start}\t{begin}\t{number}\t{len(steps)}\t{first}\t{",".join(choices) or "."}')
        return left, turned_back, own_start, 0, 0
