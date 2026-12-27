// The bases of a graph's segments, as segments.cpp keeps them
#pragma once
#include <fcntl.h>
#include <sys/mman.h>
#include <sys/stat.h>

#include "walkText.h"

class Segments {
  const uint8_t *bits;
  const uint32_t *sizes;
  // where every 256th segment's bases start
  const uint64_t *marks;
  std::unordered_map<ll, std::string> other;

  static const void *mapped(const std::string &path) {
    int file = open(path.c_str(), O_RDONLY);
    struct stat info;
    if (file < 0 || fstat(file, &info)) fail("cannot read " + path);
    return mmap(nullptr, info.st_size, PROT_READ, MAP_PRIVATE, file, 0);
  }

public:
  explicit Segments(const std::string &path) {
    bits = static_cast<const uint8_t *>(mapped(path + ".bits"));
    sizes = static_cast<const uint32_t *>(mapped(path + ".size"));
    marks = static_cast<const uint64_t *>(mapped(path + ".marks"));
    std::ifstream file(path + ".other");
    for (std::string line; std::getline(file, line);) {
      size_t tab = line.find('\t');
      other[atoll(line.c_str())] = line.substr(tab + 1);
    }
  }

  ll size(ll step) const { return sizes[step >> 1]; }

  std::string bases(ll step) const {
    ll id = step >> 1;
    uint64_t at = marks[id >> 8];
    for (ll k = id & ~255LL; k < id; k++) at += sizes[k];
    std::string out(sizes[id], 'N');
    auto text = other.find(id);
    for (size_t k = 0; k < out.size(); k++, at++) {
      out[k] = text == other.end() ? "ACGT"[bits[at >> 2] >> (2 * (at & 3)) & 3] : toupper(text->second[k < text->second.size() ? k : 0]);
    }
    if (step & 1) turn(out);
    return out;
  }

  static void turn(std::string &bases) {
    std::reverse(bases.begin(), bases.end());
    for (char &c : bases) c = c == 'A' ? 'T' : c == 'C' ? 'G' : c == 'G' ? 'C' : c == 'T' ? 'A' : 'N';
  }
};
