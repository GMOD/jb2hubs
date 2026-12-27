// segments OUT < GRAPH.gfa : keeps the bases of a graph's segments for
// windows.cpp, two bits a base. OUT.bits has them end to end in the order of
// their ids, OUT.size how many each id has, four bytes an id, OUT.marks where
// every 256th id starts, eight bytes each, and OUT.other the segments with a
// letter other than A, C, G and T, as text, or as N where they are N alone.
#include <iostream>

#include "walkText.h"

int main(int argc, char **argv) {
  if (argc != 2) fail("usage: segments OUT < GRAPH.gfa");
  std::string out = argv[1];
  FILE *bits = fopen((out + ".bits").c_str(), "wb");
  FILE *other = fopen((out + ".other").c_str(), "w");
  if (!bits || !other) fail("cannot write " + out);
  int code[256];
  std::fill(code, code + 256, -1);
  for (int i = 0; i < 4; i++) code[int("ACGT"[i])] = code[int("acgt"[i])] = i;
  std::vector<uint32_t> sizes;
  ll at = 0, last = -1, count = 0;
  int byte = 0;

  auto keep = [&](const char *line, size_t length) {
    if (!length || *line != 'S') return;
    const char *end = line + length, *p = line + 2;
    char *next;
    ll id = strtoll(*p == 's' ? p + 1 : p, &next, 10);
    if (id <= last) fail("segment " + std::to_string(id) + " after " + std::to_string(last));
    const char *bases = next + 1;
    const char *stop = static_cast<const char *>(memchr(bases, '\t', end - bases));
    if (!stop) stop = end;
    sizes.resize(id + 1, 0);
    sizes[id] = stop - bases;
    last = id;
    count++;
    bool strange = false;
    for (const char *b = bases; b < stop; b++, at++) {
      int k = code[static_cast<unsigned char>(*b)];
      strange |= k < 0;
      byte |= std::max(k, 0) << (2 * (at & 3));
      if ((at & 3) == 3) {
        fputc(byte, bits);
        byte = 0;
      }
    }
    if (strange) {
      bool blank = std::all_of(bases, stop, [](char b) { return b == 'N' || b == 'n'; });
      fprintf(other, "%lld\t%.*s\n", id, blank ? 1 : int(stop - bases), bases);
    }
  };

  std::ios::sync_with_stdio(false);
  for (std::string line; std::getline(std::cin, line);) keep(line.data(), line.size());
  if (at & 3) fputc(byte, bits);
  FILE *size = fopen((out + ".size").c_str(), "wb");
  fwrite(sizes.data(), 4, sizes.size(), size);
  std::vector<uint64_t> marks;
  uint64_t before = 0;
  for (size_t i = 0; i < sizes.size(); i++) {
    if (i % 256 == 0) marks.push_back(before);
    before += sizes[i];
  }
  FILE *mark = fopen((out + ".marks").c_str(), "wb");
  fwrite(marks.data(), 8, marks.size(), mark);
  if (fclose(bits) || fclose(other) || fclose(size) || fclose(mark)) fail("cannot write " + out);
  printf("%lld segments, %lld bp\n", count, at);
}
