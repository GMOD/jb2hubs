// elsewhere GENOME.fa[.gz] STRETCHES.fa : how much of each stretch the
// reference has at another place. A stretch comes with what lies round it, and
// its header says where in that it is: ">name start end". Every 31-mer of it is
// counted in the genome, alternate loci left out, and in what lies round it,
// either way round. Prints the stretch's name, the share of its 31-mers met
// outside its surroundings, and those met nowhere else, as runs of the places
// in the stretch where they start. A second place 98% alike has over half.
#include <unordered_map>

#include "walkText.h"

const int K = 31;
const uint64_t MASK = (1ULL << 62) - 1, EMPTY = ~0ULL;

int code(char c) {
  c &= ~32;
  return c == 'A' ? 0 : c == 'C' ? 1 : c == 'G' ? 2 : c == 'T' ? 3 : -1;
}

struct Words {
  uint64_t forward = 0, back = 0;
  int n = 0;
  bool add(char c) {
    int x = code(c);
    if (x < 0) {
      n = 0;
      return false;
    }
    forward = (forward << 2 | x) & MASK;
    back = back >> 2 | uint64_t(3 - x) << 60;
    return ++n >= K;
  }
  uint64_t word() const { return std::min(forward, back); }
};

uint64_t mixed(uint64_t x) {
  x = (x ^ x >> 31) * 0x9E3779B97F4A7C15ULL;
  x = (x ^ x >> 29) * 0xBF58476D1CE4E5B9ULL;
  return x ^ x >> 32;
}

// How often each word of the stretches is met. Most words of a genome are in
// none, which one bit tells
struct Counts {
  std::vector<uint64_t> words, bits;
  std::vector<uint32_t> met;
  explicit Counts(const std::vector<uint64_t> &all) : bits(1 << 21) {
    size_t size = 1 << 20;
    while (size < all.size() * 2) size *= 2;
    words.assign(size, EMPTY);
    met.assign(size, 0);
    for (uint64_t w : all) {
      uint64_t h = mixed(w);
      bits[(h >> 6) & (bits.size() - 1)] |= 1ULL << (h & 63);
      size_t i = slot(w, h);
      words[i] = w;
    }
  }
  size_t slot(uint64_t w, uint64_t h) const {
    size_t i = (h >> 7) & (words.size() - 1);
    while (words[i] != EMPTY && words[i] != w) i = (i + 1) & (words.size() - 1);
    return i;
  }
  uint32_t *find(uint64_t w) {
    uint64_t h = mixed(w);
    if (!(bits[(h >> 6) & (bits.size() - 1)] >> (h & 63) & 1)) return nullptr;
    size_t i = slot(w, h);
    return words[i] == w ? &met[i] : nullptr;
  }
};

struct Stretch {
  std::string name, bases;
  size_t start, end;
};

template <class Use> void eachStretch(const char *path, Use use) {
  std::ifstream file(path);
  std::string line;
  while (std::getline(file, line)) {
    Stretch s;
    char name[300];
    if (sscanf(line.c_str(), ">%299s %zu %zu", name, &s.start, &s.end) != 3) fail("no name, start and end: " + line);
    s.name = name;
    std::getline(file, s.bases);
    use(s);
  }
}

template <class Use> void eachWordOf(const std::string &bases, size_t from, size_t to, Use use) {
  Words words;
  for (size_t i = from; i < to; i++) {
    if (words.add(bases[i])) use(i + 1 - K - from, words.word());
  }
}

int main(int argc, char **argv) {
  if (argc != 3) fail("usage: elsewhere GENOME.fa[.gz] STRETCHES.fa");
  std::vector<uint64_t> all;
  eachStretch(argv[2], [&](const Stretch &s) {
    eachWordOf(s.bases, s.start, s.end, [&](size_t, uint64_t w) { all.push_back(w); });
  });
  Counts counts(all);
  std::vector<uint64_t>().swap(all);

  gzFile genome = gzopen(argv[1], "rb");
  if (!genome) fail(std::string("cannot read ") + argv[1]);
  std::vector<char> text(1 << 22);
  std::string name;
  bool inName = false, isAlternate = false;
  Words words;
  for (int n; (n = gzread(genome, text.data(), text.size())) > 0;) {
    for (int i = 0; i < n; i++) {
      char c = text[i];
      if (inName) {
        if (c == '\n') {
          inName = false;
          isAlternate = name.find("_alt") != std::string::npos || name.find("_fix") != std::string::npos;
          words = Words();
        } else {
          name += c;
        }
      } else if (c == '>') {
        inName = true;
        name.clear();
      } else if (c != '\n' && !isAlternate && words.add(c)) {
        if (uint32_t *met = counts.find(words.word())) ++*met;
      }
    }
  }

  eachStretch(argv[2], [&](const Stretch &s) {
    std::unordered_map<uint64_t, uint32_t> around;
    eachWordOf(s.bases, s.start, s.end, [&](size_t, uint64_t w) { around[w] = 0; });
    eachWordOf(s.bases, 0, s.bases.size(), [&](size_t, uint64_t w) {
      auto its = around.find(w);
      if (its != around.end()) its->second++;
    });
    size_t total = 0, other = 0, from = 0, to = 0;
    std::string runs;
    auto close = [&] {
      if (to > from) runs += (runs.empty() ? "" : " ") + std::to_string(from) + "-" + std::to_string(to);
    };
    eachWordOf(s.bases, s.start, s.end, [&](size_t at, uint64_t w) {
      total++;
      if (*counts.find(w) > around[w]) {
        other++;
        return;
      }
      if (at != to) {
        close();
        from = at;
      }
      to = at + 1;
    });
    close();
    printf("%s\t%.3f\t%s\n", s.name.c_str(), total ? double(other) / total : 0, runs.empty() ? "." : runs.c_str());
  });
}
