#!/usr/bin/env python3
"""The segment lines of a bgzipped GFA on a web server, for segments.cpp, without reading the rest.

usage: segmentLines.py URL > segments.gfa

A GFA put together chromosome by chromosome has the segments of each before its walks and links:
1.8 GB of the 63.6 GB of HPRC's. So the lines are read up to the first that is no segment, and the
next chromosome is looked for by halving what is left: its ids are others.
"""

import re
import sys
import time
import urllib.request
import zlib

BLOCK = b"\x1f\x8b\x08\x04\x00\x00\x00\x00\x00\xff\x06\x00BC\x02\x00"
IDS = re.compile(rb"\n[SL]\t(\d+)\t|[<>](\d+)(?=[<>\n])")
NEAR = 200_000


def reply(url, start, end):
    for wait in (1, 5, 20, 60, None):
        try:
            asked = urllib.request.Request(url, headers={"Range": f"bytes={start}-{end - 1}"})
            return urllib.request.urlopen(asked, timeout=60)
        except OSError:
            if wait is None:
                raise
            time.sleep(wait)


def blocks(url, start, end):
    """Where each whole block from `start` on begins, and its text"""
    held = b""
    with reply(url, start, end) as body:
        while more := body.read(1 << 22):
            held += more
            i = held.find(BLOCK)
            while 0 <= i <= len(held) - 18:
                size = int.from_bytes(held[i + 16 : i + 18], "little") + 1
                if i + size > len(held):
                    break
                yield start + i, zlib.decompress(held[i + 18 : i + size - 8], -15)
                i += size
            start += max(i, 0)
            held = held[max(i, 0) :]


def main(url):
    with urllib.request.urlopen(urllib.request.Request(url, method="HEAD")) as head:
        size = int(head.headers["Content-Length"])
    # ids go up through the file, and a block can hold the end of one chromosome and the next's start
    is_new = lambda line, last: line[:2] == b"S\t" and int(line.split(b"\t", 2)[1]) > last
    start, line, last = 0, b"", -1
    while start is not None:
        first, done = None, last
        for at, text in blocks(url, start, size):
            *lines, line = (line + text).split(b"\n")
            its = [x for x in lines if is_new(x, done)]
            sys.stdout.buffer.writelines(x + b"\n" for x in its)
            if its:
                first = first or int(its[0].split(b"\t", 2)[1])
                last = int(its[-1].split(b"\t", 2)[1])
            if first and lines and lines[-1][:1] != b"S":
                break
        if not first:
            break
        print(f"segments {first} to {last}", file=sys.stderr, flush=True)

        def is_later(at):
            text = b"".join(t for _, t in blocks(url, at, min(size, at + NEAR)))
            ids = [int(a or b) for a, b in IDS.findall(text)]
            return not ids or not first <= ids[len(ids) // 2] <= last

        low, high = at, size
        while high - low > NEAR:
            middle = (low + high) // 2
            low, high = (low, middle) if is_later(middle) else (middle, high)
        # the last line of one chromosome may end in the block where the next starts
        start, line = None, b""
        for at, text in blocks(url, low, min(size, low + 10 * NEAR)):
            lines = (line + text).split(b"\n")
            line = lines[-1]
            if any(is_new(x, last) for x in lines[1:-1]):
                start, line = at, b""
                break


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
