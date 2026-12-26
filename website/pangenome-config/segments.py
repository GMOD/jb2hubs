"""A graph's segments, kept so that a script can read the bases of any of them by its id.

Usage: bgzip -dc graph.gfa.gz | LC_ALL=C grep '^S' | segments.py OUT

Writes OUT.bases, the segments' bases end to end, and OUT.start and OUT.size, 8 and 4 bytes an id
from id 0, little-endian: where a segment's bases start and how many there are. An id with no S
line has size 0. A name is a number, or one letter and a number, as minigraph's s12. A segment
that states its length and no bases is N throughout.

`Segments(OUT)` reads them: `of(steps)` joins the bases of steps, each written as twice the id
plus 1 where it is walked backwards, as the walk file does.
"""

import array
import mmap
import sys

COMPLEMENT = bytes.maketrans(b'ACGTNacgtn', b'TGCANtgcan')


class Segments:
    def __init__(self, prefix):
        self.bases = self._held(prefix + '.bases')
        self.starts = memoryview(self._held(prefix + '.start')).cast('Q')
        self.sizes = memoryview(self._held(prefix + '.size')).cast('I')

    @staticmethod
    def _held(path):
        with open(path, 'rb') as f:
            return mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ)

    def size(self, step):
        return self.sizes[step >> 1]

    def of(self, steps):
        out = []
        for step in steps:
            at = self.starts[step >> 1]
            bases = self.bases[at : at + self.sizes[step >> 1]]
            if not bases:
                raise SystemExit(f'the graph has no segment {step >> 1}, which a walk steps on')
            out.append(bases.translate(COMPLEMENT)[::-1] if step & 1 else bases)
        return b''.join(out).upper()


def main():
    start, size = array.array('Q'), array.array('I')
    at = count = unknown = 0
    with open(sys.argv[1] + '.bases', 'wb', 1 << 22) as out:
        for line in sys.stdin.buffer:
            f = line.rstrip(b'\n').split(b'\t', 3)
            name = f[1]
            i = int(name) if name[:1].isdigit() else int(name[1:])
            if i >= len(size):
                more = max(i + 1, len(size) + len(size) // 2) - len(size)
                start.frombytes(bytes(8 * more))
                size.frombytes(bytes(4 * more))
            if size[i]:
                sys.exit(f'segment {name.decode()} is there twice')
            bases = f[2]
            if bases == b'*':
                bases = b'N' * int(next(t[5:] for t in f[3].split(b'\t') if t.startswith(b'LN:i:')))
                unknown += 1
            start[i] = at
            size[i] = len(bases)
            at += len(bases)
            count += 1
            out.write(bases)
    if not count:
        sys.exit('no segment on stdin')
    with open(sys.argv[1] + '.start', 'wb') as out:
        start.tofile(out)
    with open(sys.argv[1] + '.size', 'wb') as out:
        size.tofile(out)
    print(f'{count} segments, {at} bp, {unknown} with no bases stated', file=sys.stderr)


if __name__ == '__main__':
    main()
