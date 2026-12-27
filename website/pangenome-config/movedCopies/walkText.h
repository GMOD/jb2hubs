// Reading a walk file of format 8 (gfa-to-tabix docs/walks-format.md): its
// units, and the tab-separated rows in them.
#pragma once
#include <sys/types.h>
#include <zlib.h>

#include <algorithm>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <string>
#include <unordered_map>
#include <vector>

using ll = long long;

[[noreturn]] inline void fail(const std::string &why) {
  fprintf(stderr, "%s\n", why.c_str());
  exit(1);
}

struct Field {
  const char *p;
  int n;
  std::string text() const { return std::string(p, n); }
  ll number() const { return strtoll(p, nullptr, 10); }
  bool is(const char *word) const {
    return n == int(strlen(word)) && !memcmp(p, word, n);
  }
};
using Row = std::vector<Field>;

// Each row of a unit, without the line that names the unit
template <class Use> void eachRow(const std::string &unit, Use use) {
  Row row;
  const char *p = unit.data(), *end = p + unit.size();
  for (bool first = true; p < end; first = false) {
    const char *stop = static_cast<const char *>(memchr(p, '\n', end - p));
    if (!stop) stop = end;
    if (!first && stop > p) {
      row.clear();
      const char *from = p;
      for (const char *c = p; c <= stop; c++) {
        if (c == stop || *c == '\t') {
          row.push_back({from, int(c - from)});
          from = c + 1;
        }
      }
      use(row);
    }
    p = stop + 1;
  }
}

template <class Use> void eachNumber(const Field &list, Use use) {
  if (list.is(".")) return;
  const char *p = list.p, *end = p + list.n;
  while (p < end) {
    char *next;
    use(strtoll(p, &next, 10));
    p = next + 1;
  }
}

struct Unit {
  ll start, end, offset, length;
  std::string kind, name;
};

struct WalkFile {
  FILE *file;
  std::unordered_map<std::string, std::pair<ll, ll>> tables;

  explicit WalkFile(const std::string &path) {
    file = fopen(path.c_str(), "rb");
    std::ifstream index(path + ".idx");
    std::string line;
    if (!file || !std::getline(index, line)) fail("cannot read " + path);
    if (line.find("format:i:8") == std::string::npos ||
        line.find("revisited:i:0") == std::string::npos) {
      fail(path + " is no walk file of format 8 whose reference passes a node once");
    }
    while (std::getline(index, line)) {
      if (line.empty() || line[0] == '#') continue;
      size_t a = line.find('\t'), b = line.find('\t', a + 1);
      tables[line.substr(0, a)] = {atoll(&line[a + 1]), atoll(&line[b + 1])};
    }
  }

  std::string text(ll offset, ll length) const {
    std::string packed(length, 0), out(length * 9 + 1000, 0);
    fseeko(file, offset, SEEK_SET);
    if (ll(fread(&packed[0], 1, length, file)) != length) fail("short read");
    z_stream s{};
    inflateInit2(&s, 31);
    s.next_in = reinterpret_cast<Bytef *>(&packed[0]);
    s.avail_in = length;
    size_t at = 0;
    while (true) {
      if (at == out.size()) out.resize(out.size() * 2);
      s.next_out = reinterpret_cast<Bytef *>(&out[at]);
      s.avail_out = std::min<size_t>(out.size() - at, 1u << 30);
      size_t had = s.avail_out;
      int result = inflate(&s, Z_NO_FLUSH);
      at += had - s.avail_out;
      if (result == Z_STREAM_END) {
        if (!s.avail_in) break;
        inflateReset(&s);
      } else if (result != Z_OK) {
        fail("bad gzip");
      }
    }
    inflateEnd(&s);
    out.resize(at);
    return out;
  }

  std::vector<Unit> units(const std::string &sequence) const {
    auto table = tables.find(sequence);
    if (table == tables.end()) fail("no " + sequence + " in the walk file");
    std::vector<Unit> out;
    eachRow(text(table->second.first, table->second.second), [&](const Row &r) {
      out.push_back({r[2].number(), r[3].number(), r[6].number(), r[7].number(),
                     r[4].text(), r[5].text()});
    });
    return out;
  }
};

// A tile's stretch of the reference: its steps, where each starts and ends, and
// the bases of the steps before each
struct Tile {
  std::vector<ll> steps, starts, ends, before{0};
  std::unordered_map<ll, int> place;

  Tile(const std::string &unit) {
    std::vector<std::pair<ll, std::pair<std::vector<ll>, std::vector<ll>>>> rows;
    eachRow(unit, [&](const Row &r) {
      if (!r[3].is("ref")) return;
      std::vector<ll> ids, lengths;
      ll id = 0;
      eachNumber(r[9], [&](ll token) {
        id += token >> 1;
        ids.push_back(2 * id + (token & 1));
      });
      eachNumber(r[10], [&](ll n) { lengths.push_back(n); });
      rows.push_back({r[6].number(), {ids, lengths}});
    });
    std::sort(rows.begin(), rows.end());
    for (auto &[offset, row] : rows) {
      for (size_t i = 0; i < row.first.size(); i++) {
        place[row.first[i] >> 1] = steps.size();
        steps.push_back(row.first[i]);
        starts.push_back(offset);
        offset += row.second[i];
        ends.push_back(offset);
        before.push_back(before.back() + row.second[i]);
      }
    }
  }
};

// A walk row's routes, each with whether it is taken backwards
template <class Use> void eachChoice(const Field &choices, Use use) {
  ll route = 0;
  eachNumber(choices, [&](ll token) {
    route += token >> 1;
    use(int(route), bool(token & 1));
  });
}
