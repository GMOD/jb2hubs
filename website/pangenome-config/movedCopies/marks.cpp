// marks WALKS SEGMENTS SEQUENCE PARTS [REACH,...] < skips : how often contigs
// have a stretch of SEQUENCE that they skip, against how often the reference has
// it, both counted between the same two marks outside of it.
//
// A mark is a word of 31 bases, either way round, that the reference has once in
// its window and the contig once in its own, where the graph has the contig walk
// the reference. The outermost marks that run on alike in both, up to REACH from
// the stretch, are taken, and where there are none, those of the next REACH. A
// stretch of LARGE bp and more that is lost there is asked again at the last
// REACH, for large ones are moved far, and stays lost unless the contig has as
// much of it there as the reference, or nearly (FEWER).
//
// A line in: "start end path at own", the skip's place on the reference, its
// contig, where on that it is and how many bases the contig has there. PARTS,
// files with commas between or ".", have what the graph lacks of contigs, a line
// each: "path start bases", and "path end ." where a contig ends. With two numbers
// more, a part of the contig, only its departures there are asked for:
// "path:at:start-end itself pieces". A line out, in the order of the lines in:
//
//   path:at:start-end reach why near held reference contig own there words
//   between-reference between-contig lacks n itself pieces
//
// or "nowhere else" after the first, where the reference has it once near by, and
// the contig nothing of its own that could be a fifth of it.
//
// why: why there are no marks, "again" where a large one was asked again, or ".".
// near, held: how often the reference's and the contig's whole window have the
// stretch. reference, contig: the same between the marks. own: how many words the
// reference has there in this stretch alone, and there: which share of them the
// contig has. lacks: parts of the contig between the marks that are in neither
// graph nor PARTS. n: its letters N there. itself: the departure that holds the
// skip. pieces: departures between the marks with bases of the stretch. Both as
// start-end:contig-start-contig-end:bp:made:holds:copies:turned, made being the
// share of the piece that is the stretch's, holds the share of the stretch in it,
// copies the piece's part of `contig`, and turned how much of that is turned round.
//
// Departures are gfa-tabix's (walkDepartures): from where the walk leaves the
// reference to where it runs along it again, with what it walks turned round and
// what it visits far off.
#include <array>
#include <iostream>
#include <memory>
#include <optional>
#include <sstream>

#include "segmentBases.h"

const int K = 31;
const uint64_t EMPTY = ~0ULL, WORD = (1ULL << 62) - 1;
const int NONE = -1;
const uint8_t BLANK = 4, LACKS = 5;
// bases of a contig that a piece needs, as in gfa-tabix
const ll SOME = 50;
// as in movedCopies.py, which decides: lost is what the contig has so much less
// often than the reference
const double FEWER = 0.5;
// and of whose own words it has fewer than this share
const double OWN_THERE = 0.7;
// how often the reference has a stretch, and how much of it the contig, that could
// have it elsewhere
const double MORE = 1.2, PART = 0.2;
// a stretch so long that is lost is looked for further off
const ll LARGE = 20000;
// stretches within so many bases are counted together
const ll SHARED = 500000;
// what is read round a part of a contig to tell its departures
const ll AROUND = 50000;

using Codes = std::vector<uint8_t>;

void append(Codes &codes, const std::string &bases) {
  for (char c : bases) codes.push_back(c == 'A' ? 0 : c == 'C' ? 1 : c == 'G' ? 2 : c == 'T' ? 3 : BLANK);
}

// A way off the reference: the steps it leaves from and comes back to, and
// whether it runs along the reference there
struct Route {
  int from = -1, to = -1;
  bool leavesAlong = false, rejoinsAlong = false;
  std::vector<ll> own;
  Codes codes;
};

// A walk row
struct Walk {
  ll at, count, first;
  Field choices;
};

struct Reference {
  Tile tile;
  Codes codes;
  Reference(const std::string &text, const Segments &segments) : tile(text) {
    for (ll step : tile.steps) append(codes, segments.bases(step));
  }
};

// A tile, or a unit moved out of it
struct Loaded {
  std::string text;
  std::shared_ptr<Reference> reference;
  std::vector<Route> routes;
  std::unordered_map<int, std::vector<Walk>> rows;
};

// A stretch of a contig that follows the reference from lo to hi, or back
struct Event {
  bool on = false, back = false, gap = false, visit = false, loaded = true;
  ll lo = 0, hi = 0, bp = 0, from = 0, to = 0;
  ll entry() const { return back ? hi : lo; }
  ll exit() const { return back ? lo : hi; }
};
using Events = std::vector<Event>;

struct Departure {
  ll start, end, bp, from, to;
  bool gap;
};

// ---- gfa-tabix's walkDepartures, for one contig

ll apart(const Event &e, ll p, ll q) { return std::max(e.lo - std::max(p, q), std::min(p, q) - e.hi); }

bool mayFollow(const Events &events, size_t i) {
  if (i + 2 >= events.size()) return false;
  const Event &from = events[i], &gap = events[i + 1], &to = events[i + 2];
  if (!from.on || !to.on || gap.on || gap.loaded || from.back != to.back) return false;
  ll onward = from.back ? from.exit() - to.entry() : to.entry() - from.exit();
  return onward > 0 && std::abs(onward - gap.bp) <= gap.bp;
}

struct Visit {
  size_t from, to;
  ll bp, low, high;
};

std::optional<Visit> shortestVisit(const Events &events) {
  std::vector<std::pair<size_t, ll>> ons;
  ll at = 0;
  for (size_t i = 0; i < events.size(); i++) {
    if (events[i].on) ons.push_back({i, at});
    at += events[i].on ? events[i].hi - events[i].lo : events[i].bp;
  }
  std::optional<Visit> best;
  for (size_t i = 0; i + 2 < ons.size(); i++) {
    const Event &from = events[ons[i].first];
    ll left = from.exit(), leftAt = ons[i].second + from.hi - from.lo, limit = INT64_MAX;
    const Event *last = nullptr;
    for (size_t j = i + 1; j < ons.size(); j++) {
      const Event &to = events[ons[j].first];
      ll bp = ons[j].second - leftAt;
      if (bp >= limit || (best && bp > best->bp)) break;
      if (to.back != from.back) continue;
      ll back = to.entry();
      if (!last) {
        limit = apart(to, left, left);
      } else if (apart(*last, back, back) > bp) {
        bool all = true;
        for (size_t k = i + 1; k < j && all; k++) {
          const Event &e = events[ons[k].first];
          all = e.back != from.back || apart(e, left, back) > bp;
        }
        if (all && !mayFollow(events, ons[i].first) && !mayFollow(events, ons[j - 1].first)) {
          Visit v{ons[i].first, ons[j].first, bp, std::min(left, back), std::max(left, back)};
          auto order = [](const Visit &x) { return std::make_tuple(x.bp, x.low, x.high, x.to - x.from); };
          if (!best || order(v) < order(*best)) best = v;
        }
      }
      last = &to;
    }
  }
  return best;
}

bool backToFront(const Events &events) {
  const Event *first = nullptr, *last = nullptr;
  ll bp[2] = {0, 0}, points[2] = {0, 0};
  for (const Event &e : events) {
    if (!e.on) continue;
    if (!first) first = &e;
    last = &e;
    bp[e.back] += e.hi - e.lo;
    points[e.back]++;
  }
  if (!first) return false;
  ll along = bp[0] + bp[1] ? bp[0] : points[0], against = bp[0] + bp[1] ? bp[1] : points[1];
  ll progress = last->exit() - first->entry();
  if (!along || !against || (!progress && along != against)) return against > along;
  return progress < 0;
}

void crossings(const Events &events, std::vector<Departure> &out) {
  bool flip = backToFront(events), started = false, gap = false;
  ll end = 0, own = 0, inverted = 0, at = 0;
  for (size_t i = 0; i < events.size(); i++) {
    const Event &e = events[flip ? events.size() - 1 - i : i];
    if (!e.on) {
      own += e.bp;
      gap |= e.gap;
    } else if (e.back != flip) {
      inverted += e.hi - e.lo;
    } else {
      if (started && (e.lo != end || own + inverted > 0 || gap)) {
        ll again = std::max(0LL, end - e.lo);
        out.push_back({end, again ? end : e.lo, own + inverted + again, flip ? std::max(0LL, e.to - again) : at, flip ? at : e.from + again, gap});
      }
      started = true;
      end = e.hi;
      at = flip ? e.from : e.to;
      own = inverted = 0;
      gap = false;
    }
  }
}

// A visit to a copy far off is the path's own sequence where it leaves for it
std::vector<Departure> departuresOf(Events trunk) {
  std::vector<Events> copies;
  while (auto visit = shortestVisit(trunk)) {
    Events own, copy, since;
    bool backwards = trunk[visit->from].back;
    ll last = trunk[visit->from].exit();
    std::optional<Event> visiting;
    auto endCopy = [&] {
      if (!copy.empty()) copies.push_back(copy);
      copy.clear();
    };
    for (size_t i = visit->from + 1; i <= visit->to; i++) {
      const Event &e = trunk[i];
      if (!e.on) {
        since.push_back(e);
        continue;
      }
      ll gap = 0;
      bool loaded = true, across = visiting && visiting->gap;
      for (const Event &o : since) gap += o.bp, loaded &= o.loaded, across |= o.gap;
      bool far = std::abs(e.entry() - last) > visit->bp;
      if (i != visit->to && e.back == backwards) {
        bool follows = !copy.empty() && !far;
        if (!follows) endCopy();
        if (follows) copy.insert(copy.end(), since.begin(), since.end());
        copy.push_back(e);
        if (!visiting) {
          visiting = Event{.visit = true, .loaded = loaded, .from = since.empty() ? e.from : since[0].from};
        }
        visiting->bp += gap + e.hi - e.lo;
        visiting->gap = across;
      } else {
        endCopy();
        if (visiting) {
          visiting->bp += gap;
          visiting->loaded &= loaded && !across;
          visiting->gap = across;
          visiting->to = e.from;
          own.push_back(*visiting);
        } else {
          own.insert(own.end(), since.begin(), since.end());
        }
        visiting.reset();
        if (i != visit->to) own.push_back(e);
      }
      since.clear();
      last = e.exit();
    }
    Events next(trunk.begin(), trunk.begin() + visit->from + 1);
    next.insert(next.end(), own.begin(), own.end());
    next.insert(next.end(), trunk.begin() + visit->to, trunk.end());
    trunk = std::move(next);
  }
  std::vector<Departure> out;
  crossings(trunk, out);
  for (const Events &copy : copies) crossings(copy, out);
  return out;
}

// ---- words

// Gives each word of codes[from, to + K - 1) that has no N to `use`: where it
// starts, the word, the same for both ways round, and which way round it is
template <class Use> void eachWord(const Codes &codes, ll from, ll to, Use use) {
  uint64_t forward = 0, back = 0;
  int n = 0;
  for (ll i = from, stop = std::min(to + K - 1, ll(codes.size())); i < stop; i++) {
    if (codes[i] >= BLANK) {
      n = 0;
      continue;
    }
    forward = (forward << 2 | codes[i]) & WORD;
    back = back >> 2 | uint64_t(3 - codes[i]) << 60;
    if (++n >= K) use(i + 1 - K, std::min(forward, back), forward > back);
  }
}

// The words of a window of the reference have numbers. A place in a sequence has
// twice the number of the word that starts there, and one more where it is turned
// round, or NONE
struct Numbers {
  struct Slot {
    uint64_t word;
    int number;
  };
  std::vector<Slot> slots;
  // most words of a contig that aren't in the window are told by one bit
  std::vector<uint64_t> bits;
  size_t mask = 0;
  int count = 0;

  static uint64_t mixed(uint64_t word) {
    uint64_t x = (word ^ word >> 31) * 0x9E3779B97F4A7C15ULL;
    return x ^ x >> 29;
  }

  void clear(size_t words) {
    size_t size = 1024;
    while (size < words * 2) size *= 2;
    slots.assign(size, {EMPTY, NONE});
    bits.assign(size / 16, 0);
    mask = size - 1;
    count = 0;
  }
  Slot &slot(uint64_t word) {
    size_t i = mixed(word) & mask;
    while (slots[i].word != EMPTY && slots[i].word != word) i = (i + 1) & mask;
    return slots[i];
  }
  int add(uint64_t word) {
    Slot &its = slot(word);
    if (its.word == EMPTY) {
      its = {word, count++};
      uint64_t bit = mixed(word) >> 40;
      bits[bit / 64 % bits.size()] |= 1ULL << bit % 64;
    }
    return its.number;
  }
  bool mayHave(uint64_t word) const {
    uint64_t bit = mixed(word) >> 40;
    return bits[bit / 64 % bits.size()] >> bit % 64 & 1;
  }
  void fetch(uint64_t word) const { __builtin_prefetch(&slots[mixed(word) & mask]); }
};

// ---- contigs

// Bases that the graph lacks, and where they are in a file
struct Part {
  ll start, end, at;
  FILE *file;
};

struct Skip {
  ll start, end, at, own;
  int path;
  // the part of the contig whose departures alone are asked for
  ll from = 0, to = 0;
  double near = -1, held = -1;
  std::string answer;
};

struct Piece {
  ll at;
  int unit;
};

class Contigs {
  const WalkFile &walks;
  const Segments &segments;
  std::vector<Unit> units;
  std::vector<int> tileOf;
  std::unordered_map<int, std::shared_ptr<Reference>> references;
  std::unordered_map<int, std::unique_ptr<Loaded>> loaded;
  std::unordered_map<std::string, int> &paths;
  std::vector<std::vector<Piece>> pieces;
  std::unordered_map<int, std::vector<Part>> parts;
  std::unordered_map<int, ll> ends;

  std::shared_ptr<Reference> reference(int unit, const std::string *text) {
    auto &its = references[unit];
    if (!its) its = std::make_shared<Reference>(text ? *text : walks.text(units[unit].offset, units[unit].length), segments);
    return its;
  }

  Loaded &load(int unit) {
    auto &its = loaded[unit];
    if (its) return *its;
    its = std::make_unique<Loaded>();
    Loaded &l = *its;
    l.text = walks.text(units[unit].offset, units[unit].length);
    l.reference = reference(tileOf[unit], tileOf[unit] == unit ? &l.text : nullptr);
    ll id = 0;
    eachRow(l.text, [&](const Row &r) {
      if (r[3].is("route")) {
        Route route;
        const Tile &tile = l.reference->tile;
        ll entry = -1, exit = -1;
        for (int column = 4; column < 7; column++) {
          bool first = true;
          eachNumber(r[column], [&](ll token) {
            id += token >> 1;
            ll step = 2 * id + (token & 1);
            if (column == 5) route.own.push_back(step);
            else if (first) (column == 4 ? entry : exit) = step;
            first = false;
          });
        }
        if (entry >= 0) route.from = tile.place.at(entry >> 1), route.leavesAlong = tile.steps[route.from] == entry;
        if (exit >= 0) route.to = tile.place.at(exit >> 1), route.rejoinsAlong = tile.steps[route.to] == exit;
        l.routes.push_back(std::move(route));
      } else if (r[3].is("walk")) {
        auto path = paths.find(r[4].text());
        if (path != paths.end()) l.rows[path->second].push_back({r[6].number(), r[8].number(), r[9].number(), r[10]});
      }
    });
    return l;
  }

public:
  Contigs(const WalkFile &walks, const Segments &segments, const std::string &sequence, std::unordered_map<std::string, int> &paths, const std::string &partsNames)
      : walks(walks), segments(segments), units(walks.units(sequence)), tileOf(units.size(), -1), paths(paths), pieces(paths.size()) {
    std::unordered_map<std::string, int> tiles;
    for (size_t i = 0; i < units.size(); i++) {
      if (units[i].kind == "tile") tiles[units[i].name] = tileOf[i] = i;
    }
    for (size_t i = 0; i < units.size(); i++) {
      if (units[i].kind == "detail") tileOf[i] = tiles.at(units[i].name.substr(0, units[i].name.find(':')));
      if (tileOf[i] < 0) continue;
      eachRow(walks.text(units[i].offset, units[i].length), [&](const Row &r) {
        if (!r[3].is("walk")) return;
        auto path = paths.find(r[4].text());
        if (path != paths.end()) pieces[path->second].push_back({r[6].number(), int(i)});
      });
    }
    for (auto &its : pieces) std::sort(its.begin(), its.end(), [](const Piece &a, const Piece &b) { return a.at < b.at; });
    std::stringstream files(partsNames == "." ? "" : partsNames);
    for (std::string name; std::getline(files, name, ',');) readParts(name);
  }

  void readParts(const std::string &name) {
    FILE *file = fopen(name.c_str(), "r");
    if (!file) fail("cannot read " + name);
    char *line = nullptr;
    size_t room = 0;
    ll at = 0;
    for (ssize_t n; (n = getline(&line, &room, file)) > 0; at += n) {
      std::string head(line, std::min<ssize_t>(n, 300));
      size_t a = head.find('\t'), b = head.find('\t', a + 1);
      auto path = paths.find(head.substr(0, a));
      if (path == paths.end()) continue;
      ll start = atoll(&head[a + 1]), length = n - ll(b) - 1 - (line[n - 1] == '\n');
      if (length == 1 && line[b + 1] == '.') {
        ends[path->second] = start;
        continue;
      }
      parts[path->second].push_back({start, start + length, at + ll(b) + 1, file});
    }
    free(line);
  }

  // Lets go of what was read before, where it is much
  void forget() {
    if (loaded.size() < 60) return;
    loaded.clear();
    references.clear();
  }

  // The reference's bases from start on, cut at its end
  Codes bases(ll start, ll end) {
    Codes out(end - start, LACKS);
    for (size_t i = 0; i < units.size(); i++) {
      if (tileOf[i] != int(i) || units[i].end <= start || units[i].start >= end) continue;
      auto its = reference(i, nullptr);
      const Tile &tile = its->tile;
      for (size_t k = 0; k < tile.steps.size(); k++) {
        ll from = std::max(tile.starts[k], start), to = std::min(tile.ends[k], end);
        if (to > from) memcpy(&out[from - start], &its->codes[tile.before[k] + from - tile.starts[k]], to - from);
      }
    }
    return out;
  }

  // The bases of a contig from start to end, cut where it ends, and where it runs
  // along the reference and where not
  void read(int path, ll start, ll end, Codes &codes, Events &events) {
    if (auto its = ends.find(path); its != ends.end()) end = std::max(start, std::min(end, its->second));
    codes.assign(end - start, LACKS);
    events.clear();
    auto put = [&](ll at, const uint8_t *from, ll length, bool back) {
      ll low = std::max(at, start), high = std::min(at + length, end);
      if (high <= low) return;
      if (back) {
        for (ll k = low; k < high; k++) {
          uint8_t c = from[length - 1 - (k - at)];
          codes[k - start] = c < BLANK ? 3 - c : c;
        }
      } else {
        memcpy(&codes[low - start], from + (low - at), high - low);
      }
    };
    auto &its = pieces[path];
    size_t i = std::upper_bound(its.begin(), its.end(), start, [](ll at, const Piece &p) { return at < p.at; }) - its.begin();
    i -= i > 0;
    ll reached = -1;
    for (; i < its.size() && its[i].at < end; i++) {
      Loaded &unit = load(its[i].unit);
      const Tile &tile = unit.reference->tile;
      for (const Walk &row : unit.rows[path]) {
        if (row.at != its[i].at) continue;
        ll at = row.at, steps = 0;
        int k = tile.place.at(row.first >> 1);
        bool along = tile.steps[k] == row.first, ended = false;
        auto follow = [&](int until) {
          int low = std::min(k, until), high = std::max(k, until);
          ll length = tile.before[high + 1] - tile.before[low];
          put(at, &unit.reference->codes[tile.before[low]], length, !along);
          Event e{.on = true, .back = !along, .lo = tile.starts[low], .hi = tile.ends[high], .from = at, .to = at + length};
          if (reached >= 0) {
            Event &last = events.back();
            if (reached == at && last.back == e.back && last.exit() == e.entry()) {
              (e.back ? last.lo : last.hi) = e.exit();
              last.to = e.to;
            } else {
              events.push_back({.bp = at - reached, .from = reached, .to = at});
              events.push_back(e);
            }
          } else {
            events.push_back(e);
          }
          at = reached = e.to;
          steps += high - low + 1;
        };
        eachChoice(row.choices, [&](int number, bool back) {
          Route &route = unit.routes[number];
          if (route.codes.empty()) {
            for (ll step : route.own) append(route.codes, segments.bases(step));
          }
          int leaves = back ? route.to : route.from, rejoins = back ? route.from : route.to;
          if (leaves >= 0) follow(leaves);
          put(at, route.codes.data(), route.codes.size(), back);
          at += route.codes.size();
          steps += route.own.size();
          ended = rejoins < 0;
          if (!ended) k = rejoins, along = back ? !route.leavesAlong : route.rejoinsAlong;
        });
        if (!ended) follow(along ? k + (row.count - steps) - 1 : k - (row.count - steps) + 1);
      }
    }
    for (Event &e : events) {
      if (e.on) continue;
      for (ll k = std::max(e.from, start); k < std::min(e.to, end) && !e.gap; k++) e.gap = codes[k - start] == LACKS;
      e.loaded = !e.gap;
    }
    for (const Part &part : parts[path]) {
      ll low = std::max(part.start, start), high = std::min(part.end, end);
      if (high <= low) continue;
      std::string bases(high - low, 'N');
      fseeko(part.file, part.at + low - part.start, SEEK_SET);
      if (fread(&bases[0], 1, high - low, part.file) != size_t(high - low)) fail("short read of a part");
      Codes its;
      append(its, bases);
      for (ll k = low; k < high; k++) {
        if (codes[k - start] == LACKS) codes[k - start] = its[k - low];
      }
    }
  }
};

// ---- counting

struct Window {
  ll start = 0;
  Codes codes;
  std::vector<int> words;
  Numbers known;

  void take(ll from, Codes bases) {
    start = from;
    codes = std::move(bases);
    known.clear(codes.size());
    words.assign(codes.size(), NONE);
    eachWord(codes, 0, codes.size(), [&](ll p, uint64_t word, bool back) { words[p] = 2 * known.add(word) + back; });
  }
};

// The reference's side of a stretch: what each word of its window is to it
struct Stretch {
  struct Word {
    // where a mark stands
    int mark = NONE;
    // of the stretch's own: the nearest place left and right of it that has it too
    int left = NONE, right = INT32_MAX;
    bool back = false;
  };
  // whether a word is the stretch's, or can be a mark
  enum Kind : uint8_t { OTHER, ITS, MARK };
  ll start, end, low, high, many = 0;
  std::vector<Word> words;
  std::vector<Kind> kinds;
  std::vector<int> own;
  // how many of its words start before each place
  std::vector<int> before;
  double near = 0;

  // `reach` is how far marks may be
  Stretch(const Window &w, ll first, ll last, ll reach) : start(first - w.start), end(last - w.start), words(w.known.count), kinds(w.known.count) {
    low = std::max(0LL, start - reach), high = std::min(end + reach, ll(w.codes.size())) - K + 1;
    for (ll p = start; p <= end - K; p++) {
      if (w.words[p] == NONE) continue;
      many++;
      Kind &kind = kinds[w.words[p] >> 1];
      if (!kind) own.push_back(w.words[p] >> 1), words[w.words[p] >> 1].back = w.words[p] % 2;
      kind = ITS;
    }
    std::vector<uint8_t> times(words.size());
    before.assign(high - low + 1, 0);
    for (ll p = low; p < high; p++) {
      int n = w.words[p] >> 1;
      before[p - low + 1] = before[p - low];
      if (w.words[p] == NONE) continue;
      Word &word = words[n];
      if (kinds[n] == ITS) {
        before[p - low + 1]++;
        if (p < start) word.left = p;
        if (p >= end) word.right = std::min(word.right, int(p));
      } else {
        times[n] = std::min(times[n] + 1, 2);
        bool isMark = times[n] == 1 && (p + K < start || p > end);
        word.mark = isMark ? int(p) : NONE;
        kinds[n] = isMark ? MARK : OTHER;
      }
    }
    near = many ? double(before.back()) / many : 0;
  }
  double often(ll from, ll to) const { return many ? double(before[to - low] - before[from - low]) / many : 0; }
};

struct Contig {
  ll start;
  Codes codes;
  std::vector<int> words;
  // where on the reference the walk is, for words that follow it
  std::vector<int> walked;
  Events events;

  // The words of what follows the reference are the reference's
  void number(Window &w) {
    words.assign(codes.size(), NONE);
    walked.assign(codes.size(), NONE);
    ll size = codes.size(), left = 0, room = w.codes.size();
    std::vector<std::tuple<uint64_t, ll, bool>> met;
    auto look = [&](ll from, ll to) {
      eachWord(codes, from, to, [&](ll q, uint64_t word, bool back) {
        if (!w.known.mayHave(word)) return;
        w.known.fetch(word);
        met.push_back({word, q, back});
      });
      for (auto [word, q, back] : met) {
        int number = w.known.slot(word).number;
        if (number != NONE) words[q] = 2 * number + back;
      }
      met.clear();
    };
    for (const Event &e : events) {
      if (!e.on) continue;
      // the part of it inside both windows
      ll from = e.from - start, to = e.to - start, low = e.lo - w.start, high = e.hi - w.start;
      ll first = std::max({0LL, -from, e.back ? high - room : -low}), last = std::max({0LL, to - size, e.back ? -low : high - room});
      from += first, to -= last;
      (e.back ? high : low) += e.back ? -first : first;
      (e.back ? low : high) += e.back ? last : -last;
      if (to - from < K) continue;
      look(left, from);
      for (ll q = from; q <= to - K; q++) {
        walked[q] = e.back ? high - K - (q - from) : low + q - from;
        int word = w.words[walked[q]];
        words[q] = word == NONE ? NONE : word ^ int(e.back);
      }
      left = to - K + 1;
    }
    look(left, size);
  }

  // How many bases of it could be a stretch: its own, and where it walks that
  ll others(ll first, ll last) const {
    ll n = 0;
    for (const Event &e : events) n += e.on ? std::max(0LL, std::min(e.hi, last) - std::max(e.lo, first)) : e.bp;
    return n;
  }

  // The departures from one place on the contig to another
  std::vector<Departure> departures(ll from, ll to) const {
    auto first = std::partition_point(events.begin(), events.end(), [&](const Event &e) { return e.to < from; });
    auto last = std::partition_point(first, events.end(), [&](const Event &e) { return e.from <= to; });
    return departuresOf(Events(first, last));
  }
};

std::string spanText(ll a, ll b) { return std::to_string(a) + "-" + std::to_string(b); }

std::string keyOf(const Skip &s, const std::string &path) {
  return path + ":" + std::to_string(s.at) + ":" + spanText(s.start, s.end);
}

std::string textOf(const Departure &d) {
  return spanText(d.start, d.end) + ":" + spanText(d.from, d.to) + ":" + std::to_string(d.bp) + (d.gap ? "*" : "");
}

// Whether a departure is a skip, or holds it
bool isAt(const Departure &d, const Skip &s) {
  return d.from <= s.at && d.to >= s.at + s.own && d.start < s.end && d.end > s.start;
}

// The departures in a part of a contig, for a skip whose copy is known
void place(Skip &s, const std::string &path, Contigs &contigs) {
  Contig c;
  c.start = std::max(0LL, s.from - AROUND);
  contigs.read(s.path, c.start, s.to + AROUND, c.codes, c.events);
  std::string itself = ".", pieces;
  for (const Departure &d : c.departures(c.start, s.to + AROUND)) {
    if (isAt(d, s)) itself = textOf(d);
    if (d.bp >= SOME && d.to > s.from && d.from < s.to) pieces += (pieces.empty() ? "" : ",") + textOf(d);
  }
  s.answer = keyOf(s, path) + "\t" + itself + "\t" + (pieces.empty() ? "." : pieces);
}

using Marks = std::vector<std::pair<ll, ll>>;

// The first mark from which 50 more run on alike, or where `back` the last to
// which they do
const std::pair<ll, ll> *steady(const Marks &m, bool back) {
  if (m.size() <= 50) return nullptr;
  for (size_t i = 0; i + 50 < m.size(); i++) {
    size_t k = back ? m.size() - 51 - i : i;
    ll here = m[k + 50].first - m[k].first, there = m[k + 50].second - m[k].second;
    if (there > 0 && std::abs(there - here) < 200) return &m[back ? k + 50 : k];
  }
  return nullptr;
}

// Says how it is with one skip, or gives false where it is to be asked further out
bool ask(Skip &s, const std::string &path, ll reach, bool isLast, const Window &w, const Stretch &t, const Contig &c) {
  // how often the contig has a word, for the skip with this serial number
  struct Met {
    uint32_t skip = 0;
    int times = 0, place = 0;
  };
  static std::vector<Met> met;
  static uint32_t serial = 0;
  if (met.size() < t.words.size()) met.resize(t.words.size());
  serial++;
  ll length = s.end - s.start, size = c.codes.size();
  ll q0 = std::max(0LL, s.at - reach - length) - c.start, q1 = std::min(s.at + s.own + reach + length - c.start, size) - K + 1;
  ll holds = 0;
  for (ll q = q0; q < q1; q++) {
    int n = c.words[q] >> 1;
    if (c.words[q] == NONE || !t.kinds[n]) continue;
    holds += t.kinds[n] == Stretch::ITS;
    Met &its = met[n];
    if (its.skip != serial) its = {serial, 0, 0};
    its.times++, its.place = q;
  }
  if (s.near < 0) s.near = t.near, s.held = t.many ? double(holds) / t.many : 0;
  Marks marks[2];
  size_t same = 0;
  for (ll p = t.low; p < t.high; p++) {
    int n = w.words[p] >> 1;
    if (w.words[p] == NONE || t.kinds[n] != Stretch::MARK || met[n].skip != serial || met[n].times != 1 || c.walked[met[n].place] != p) continue;
    marks[p > t.end].push_back({p, met[n].place});
    same += (w.words[p] ^ c.words[met[n].place]) % 2 == 0;
  }
  std::string why;
  ll low = t.low, high = t.high, from = q0, to = q1;
  size_t all = marks[0].size() + marks[1].size();
  bool isBack = 2 * same <= all;
  if (isBack) {
    for (auto &side : marks) {
      for (auto &m : side) m.second = q0 + q1 - 1 - m.second;
    }
  }
  if (!t.many) {
    why = "no words";
  } else if (all < 200) {
    why = "too few marks";
  } else if (marks[0].size() < 100 || marks[1].size() < 100) {
    why = "marks on one side only";
  } else {
    auto left = steady(marks[0], false), right = steady(marks[1], true);
    if (!left || !right) {
      why = "no steady marks";
    } else if (left->second >= right->second) {
      why = "marks out of order";
    } else {
      low = left->first, high = right->first, from = left->second, to = right->second;
      if (isBack) from = q0 + q1 - right->second, to = q0 + q1 - left->second;
    }
  }
  bool isFound = why.empty();
  std::string lacks;
  ll blanks = 0, lacking = 0;
  for (ll q = from; q < to; q++) {
    blanks += c.codes[q] == BLANK;
    if (c.codes[q] != LACKS) continue;
    ll first = q;
    while (q < to && c.codes[q] == LACKS) q++;
    lacks += (lacks.empty() ? "" : ",") + spanText(first + c.start, q + c.start);
    lacking += q - first;
  }
  // what stands nowhere else needs no marks further on
  if (!isFound && !isLast && (!lacks.empty() || s.near >= MORE || s.held >= PART)) return false;

  ll has = 0, own = 0, there = 0;
  auto isIts = [&](int word) { return word != NONE && t.kinds[word >> 1] == Stretch::ITS; };
  serial++;
  for (ll q = from; q < to; q++) {
    if (isIts(c.words[q])) has++, met[c.words[q] >> 1].skip = serial;
  }
  for (int n : t.own) {
    if (t.words[n].left < low && t.words[n].right >= high) own++, there += met[n].skip == serial;
  }
  double reference = t.often(low, high), contig = t.many ? double(has) / t.many : 0;
  // a large one that was lost nearer by stays so, unless there is as much of it, or
  // may be in what the graph lacks
  bool isAgain = !s.answer.empty();
  if (isAgain && (!isFound || reference - contig - double(lacking) / std::max(t.many, 1LL) >= FEWER)) return true;
  if (isAgain) why = "again";
  bool isLost = isFound ? reference - contig >= FEWER && (isAgain || 10 * own < t.many || there < OWN_THERE * own) : s.near < MORE && s.held < PART;
  std::ostringstream out;
  out.precision(4);
  out << keyOf(s, path) << '\t' << (isFound ? reach : 0) << '\t' << (why.empty() ? "." : why) << '\t' << s.near << '\t' << s.held << '\t' << reference
      << '\t' << contig << '\t' << own << '\t' << (own ? double(there) / own : -1) << '\t' << t.many << '\t' << spanText(low + w.start, high + w.start) << '\t'
      << spanText(from + c.start, to + c.start) << '\t' << (lacks.empty() ? "." : lacks) << '\t' << blanks << '\t';
  // of a piece: how much of it is the stretch's, how much of that it holds, how
  // many copies that is, and how much of it is turned round
  auto shares = [&](const Departure &d) {
    ll x = std::max(d.from - c.start, 0LL), y = std::min(d.to - c.start, size), made = 0, part = 0, many = 0, turned = 0;
    serial++;
    for (ll q = std::max(x - K + 1, 0LL), reached = x; q < y; q++) {
      if (!isIts(c.words[q])) continue;
      int n = c.words[q] >> 1;
      if (q >= x && q <= y - K) met[n].skip = serial;
      many++, turned += (c.words[q] % 2 != t.words[n].back) != isBack;
      made += std::max(0LL, std::min(q + K, y) - std::max(reached, q));
      reached = std::max(reached, std::min(q + K, y));
    }
    for (ll p = t.start, reached = t.start; p <= t.end - K; p++) {
      if (w.words[p] == NONE || met[w.words[p] >> 1].skip != serial) continue;
      part += p + K - std::max(reached, p);
      reached = p + K;
    }
    return std::array<double, 4>{y > x ? double(made) / (y - x) : 0, double(part) / length, t.many ? double(many) / t.many : 0, many ? double(turned) / many : 0};
  };
  auto textWith = [&](const Departure &d, const std::array<double, 4> &its) {
    std::ostringstream text;
    text.precision(3);
    text << textOf(d) << ':' << its[0] << ':' << its[1] << ':' << its[2] << ':' << its[3];
    return text.str();
  };
  std::string itself = ".", pieces;
  // what is lost for certain has no pieces to be told
  for (const Departure &d : isLost && lacks.empty() && !blanks ? std::vector<Departure>() : c.departures(from + c.start, to + c.start)) {
    bool isPiece = d.bp >= SOME && d.to - d.from >= SOME && d.to > from + c.start && d.from < to + c.start;
    if (!isPiece && !isAt(d, s)) continue;
    auto its = shares(d);
    if (isAt(d, s)) itself = textWith(d, its);
    if (isPiece && (its[0] >= 0.1 || its[1] >= 0.05)) pieces += (pieces.empty() ? "" : ",") + textWith(d, its);
  }
  out << itself << '\t' << (pieces.empty() ? "." : pieces);
  s.answer = out.str();
  return isLast || !isLost || length < LARGE;
}

int main(int argc, char **argv) {
  if (argc < 5) fail("usage: marks WALKS SEGMENTS SEQUENCE PARTS [REACH,...] < skips");
  std::vector<ll> reaches;
  std::stringstream list(argc > 5 ? argv[5] : "100000,200000,500000");
  for (std::string word; std::getline(list, word, ',');) reaches.push_back(atoll(word.c_str()));
  std::unordered_map<std::string, int> paths;
  std::vector<std::string> names;
  std::vector<Skip> skips;
  for (std::string line; std::getline(std::cin, line);) {
    std::stringstream words(line);
    Skip s;
    std::string path;
    words >> s.start >> s.end >> path >> s.at >> s.own >> s.from >> s.to;
    auto [it, isNew] = paths.emplace(path, names.size());
    if (isNew) names.push_back(path);
    s.path = it->second;
    skips.push_back(s);
  }
  if (skips.empty()) return 0;
  WalkFile walks(argv[1]);
  Segments segments(argv[2]);
  Contigs contigs(walks, segments, argv[3], paths, argv[4]);
  ll size = 0;
  for (const Unit &u : walks.units(argv[3])) size = std::max(size, u.end);

  std::vector<Skip *> left;
  for (Skip &s : skips) {
    if (s.to) place(s, names[s.path], contigs), contigs.forget();
    else left.push_back(&s);
  }
  std::vector<Skip *> large;
  Window window;
  Contig contig;
  auto sorted = [](std::vector<Skip *> &its) {
    std::sort(its.begin(), its.end(), [](Skip *a, Skip *b) { return std::tie(a->start, a->end, a->path, a->at) < std::tie(b->start, b->end, b->path, b->at); });
  };
  for (size_t round = 0; round < reaches.size(); round++) {
    ll reach = reaches[round];
    std::vector<Skip *> next;
    sorted(left);
    for (size_t i = 0; i < left.size();) {
      // stretches near each other share the reference's window
      ll low = left[i]->start, high = left[i]->end;
      size_t last = i + 1;
      while (last < left.size() && std::max(high, left[last]->end) - low <= std::max(high - low, SHARED)) high = std::max(high, left[last++]->end);
      low = std::max(0LL, low - reach), high = std::min(size, high + reach);
      window.take(low, contigs.bases(low, high));
      while (i < last) {
        ll start = left[i]->start, end = left[i]->end, length = end - start;
        Stretch stretch(window, start, end, reach);
        for (; i < last && left[i]->start == start && left[i]->end == end; i++) {
          Skip &s = *left[i];
          contig.start = std::max(0LL, s.at - reach - length);
          contigs.read(s.path, contig.start, s.at + s.own + reach + length, contig.codes, contig.events);
          bool isLast = round + 1 == reaches.size();
          if (stretch.near < MORE && contig.others(start, end) < PART * length) {
            s.answer = keyOf(s, names[s.path]) + "\tnowhere else";
            if (!isLast && length >= LARGE) large.push_back(&s);
            continue;
          }
          contig.number(window);
          if (!ask(s, names[s.path], reach, isLast, window, stretch, contig)) (s.answer.empty() ? next : large).push_back(&s);
        }
      }
      contigs.forget();
    }
    left = std::move(next);
    if (round + 2 == reaches.size()) left.insert(left.end(), large.begin(), large.end());
  }
  for (const Skip &s : skips) puts(s.answer.c_str());
}
