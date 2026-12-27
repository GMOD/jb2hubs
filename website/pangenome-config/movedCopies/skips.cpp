// skips WALKS OUT SEQUENCE... : every stretch of LEAST bp or more that a
// haplotype's walk skips, with none of its contig missing from the graph and no
// N there, and where else its walk departs from the reference near by. OUT gets
// a file a sequence, <name>.tsv, a line a skip:
//
//   start end path contig-start own-bp strand departures
//
// A departure is contig-start:bp:missing-bp:leaves:rejoins, the last two a place
// on the reference and the way the walk goes there, as 1000+ or 1000-. Given
// are the skip itself and those within REACH of it on the contig, or within its
// length where that is more, that have SOME bp or more of their own, or jump so
// far along the reference, or turn round.
#include "walkText.h"

const ll LEAST = 1000, SOME = 50, REACH = 50000;

struct Leave {
  ll at, own, missing, leaves, rejoins;
  bool leavesAlong, rejoinsAlong, unknown;
  bool skips() const {
    bool along = leavesAlong && rejoinsAlong && rejoins - leaves >= LEAST;
    bool back = !leavesAlong && !rejoinsAlong && leaves - rejoins >= LEAST;
    return (along || back) && !missing && !unknown;
  }
  bool counts() const {
    return own >= SOME || std::abs(rejoins - leaves) >= SOME || leavesAlong != rejoinsAlong;
  }
};

struct Route {
  int from = -1, to = -1;
  bool leavesAlong = false, rejoinsAlong = false;
  ll own = 0;
};

struct Paths {
  std::unordered_map<std::string, int> ids;
  std::vector<std::string> names;
  std::vector<std::vector<Leave>> leaves;
  std::vector<Leave> &of(const std::string &name) {
    auto [it, isNew] = ids.emplace(name, names.size());
    if (isNew) {
      names.push_back(name);
      leaves.emplace_back();
    }
    return leaves[it->second];
  }
};

// Where a path leaves the reference in one tile and rejoins it in another
void readDepartures(const WalkFile &walks, const Unit &unit, Paths &paths,
                    std::unordered_map<std::string, bool> &seen) {
  eachRow(walks.text(unit.offset, unit.length), [&](const Row &r) {
    const Field &last = r.back();
    if (!seen.emplace(std::string(r[0].p, last.p + last.n - r[0].p), true).second) return;
    bool unknown = false;
    for (size_t i = 15; i < r.size(); i++) {
      if (r[i].n > 6 && !memcmp(r[i].p, "nBp:i:", 6)) unknown = atoll(r[i].p + 6) > 0;
    }
    Leave l{r[5].number(), r[6].number(), r[7].number(), r[8].number(), r[11].number(), *r[9].p == '+', *r[12].p == '+', unknown};
    if (l.counts()) paths.of(r[4].text()).push_back(l);
  });
}

// The rows of a tile, or of a unit moved out of it
void readWalks(const std::string &unit, const Tile &tile, Paths &paths) {
  std::unordered_map<ll, ll> lengths;
  std::vector<Route> routes;
  ll id = 0;
  std::vector<std::pair<int, bool>> taken;
  eachRow(unit, [&](const Row &r) {
    if (r[3].is("nodes")) {
      std::vector<ll> ids;
      ll node = 0;
      eachNumber(r[4], [&](ll step) { ids.push_back(node += step); });
      size_t i = 0;
      eachNumber(r[5], [&](ll n) { lengths[ids[i++]] = n; });
    } else if (r[3].is("route")) {
      Route route;
      ll entry = -1, exit = -1;
      for (int column = 4; column < 7; column++) {
        bool first = true;
        eachNumber(r[column], [&](ll token) {
          id += token >> 1;
          if (column == 5) route.own += lengths.at(id);
          else if (first) (column == 4 ? entry : exit) = 2 * id + (token & 1);
          first = false;
        });
      }
      if (entry >= 0) {
        route.from = tile.place.at(entry >> 1);
        route.leavesAlong = entry == tile.steps[route.from];
      }
      if (exit >= 0) {
        route.to = tile.place.at(exit >> 1);
        route.rejoinsAlong = exit == tile.steps[route.to];
      }
      routes.push_back(route);
    } else if (r[3].is("walk")) {
      taken.clear();
      eachChoice(r[10], [&](int k, bool back) { taken.push_back({k, back}); });
      if (taken.empty()) return;
      auto start = [&](const std::pair<int, bool> &t) { return t.second ? routes[t.first].to : routes[t.first].from; };
      auto stop = [&](const std::pair<int, bool> &t) { return t.second ? routes[t.first].from : routes[t.first].to; };
      bool startsOff = start(taken.front()) < 0, endsOff = stop(taken.back()) < 0;
      ll at = r[6].number();
      int i = tile.place.at(r[9].number() >> 1);
      if (startsOff) at += routes[taken.front().first].own;
      std::vector<Leave> &its = paths.of(r[4].text());
      for (size_t k = startsOff; k < taken.size(); k++) {
        const Route &route = routes[taken[k].first];
        int from = start(taken[k]);
        at += from >= i ? tile.before[from + 1] - tile.before[i] : tile.before[i + 1] - tile.before[from];
        if (endsOff && k + 1 == taken.size()) break;
        int to = stop(taken[k]);
        bool back = taken[k].second;
        bool leaves = back ? !route.rejoinsAlong : route.leavesAlong;
        bool rejoins = back ? !route.leavesAlong : route.rejoinsAlong;
        Leave l{at, route.own, 0, leaves ? tile.ends[from] : tile.starts[from], rejoins ? tile.starts[to] : tile.ends[to], leaves, rejoins, false};
        if (l.counts()) its.push_back(l);
        at += route.own;
        i = to;
      }
    }
  });
}

void write(FILE *out, const std::string &path, std::vector<Leave> &leaves) {
  std::sort(leaves.begin(), leaves.end(), [](const Leave &a, const Leave &b) {
    return a.at < b.at || (a.at == b.at && a.own < b.own);
  });
  ll longest = 0;
  for (auto &l : leaves) longest = std::max(longest, l.own);
  for (size_t i = 0; i < leaves.size(); i++) {
    const Leave &skip = leaves[i];
    if (!skip.skips()) continue;
    ll start = std::min(skip.leaves, skip.rejoins), end = std::max(skip.leaves, skip.rejoins);
    ll reach = std::max(REACH, end - start);
    fprintf(out, "%lld\t%lld\t%s\t%lld\t%lld\t%c\t", start, end, path.c_str(), skip.at, skip.own, skip.leavesAlong ? '+' : '-');
    const char *comma = "";
    size_t k = i;
    while (k > 0 && leaves[k - 1].at + longest >= skip.at - reach) k--;
    for (; k < leaves.size() && leaves[k].at <= skip.at + skip.own + reach; k++) {
      const Leave &d = leaves[k];
      if (skip.at - (d.at + d.own) > reach) continue;
      fprintf(out, "%s%lld:%lld:%lld:%lld%c:%lld%c", comma, d.at, d.own, d.missing, d.leaves, d.leavesAlong ? '+' : '-', d.rejoins, d.rejoinsAlong ? '+' : '-');
      comma = ",";
    }
    fputs("\n", out);
  }
}

int main(int argc, char **argv) {
  if (argc < 4) fail("usage: skips WALKS OUT SEQUENCE...");
  WalkFile walks(argv[1]);
  for (int k = 3; k < argc; k++) {
    std::string sequence = argv[k];
    Paths paths;
    std::unordered_map<std::string, bool> seen;
    std::unordered_map<std::string, std::vector<Unit>> moved;
    std::vector<Unit> units = walks.units(sequence);
    for (auto &u : units) {
      if (u.kind == "departures") readDepartures(walks, u, paths, seen);
      if (u.kind == "detail") moved[u.name.substr(0, u.name.find(':'))].push_back(u);
    }
    for (auto &u : units) {
      if (u.kind != "tile") continue;
      std::string text = walks.text(u.offset, u.length);
      Tile tile(text);
      readWalks(text, tile, paths);
      for (auto &m : moved[u.name]) readWalks(walks.text(m.offset, m.length), tile, paths);
    }
    std::string name = std::string(argv[2]) + "/" + sequence.substr(sequence.rfind('#') + 1);
    FILE *out = fopen((name + ".part").c_str(), "w");
    if (!out) fail("cannot write " + name);
    for (size_t p = 0; p < paths.names.size(); p++) write(out, paths.names[p], paths.leaves[p]);
    fclose(out);
    rename((name + ".part").c_str(), (name + ".tsv").c_str());
  }
}
