// runs WALKS SEQUENCE < NODES : where each contig walks along a reference sequence, and where the
// reference has the nodes whose ids are read, a line each. Prints `node id start end`, then after a
// line `>path` a line a run, in the contig's order:
//
//   contig-start contig-end start end strand
//
// Between two runs the contig goes SOME bp or more off the reference, or leaves so many of its bases
// out, or turns round. What is less is part of a run.
#include "walkText.h"

#include <iostream>
#include <unordered_set>

const ll SOME = 50;

struct Run {
  ll at, to, start, end;
  bool along;
};

struct Route {
  int from = -1, to = -1, inside = 0;
  bool leavesAlong = false, rejoinsAlong = false;
  ll own = 0;
};

struct Paths {
  std::unordered_map<std::string, int> ids;
  std::vector<std::string> names;
  std::vector<std::vector<Run>> runs;
  std::vector<Run> &of(const std::string &name) {
    auto [it, isNew] = ids.emplace(name, names.size());
    if (isNew) {
      names.push_back(name);
      runs.emplace_back();
    }
    return runs[it->second];
  }
};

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
          if (column == 5) {
            route.own += lengths.at(id);
            route.inside++;
          } else if (first) {
            (column == 4 ? entry : exit) = 2 * id + (token & 1);
          }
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
      auto start = [&](const std::pair<int, bool> &t) { return t.second ? routes[t.first].to : routes[t.first].from; };
      auto stop = [&](const std::pair<int, bool> &t) { return t.second ? routes[t.first].from : routes[t.first].to; };
      bool startsOff = !taken.empty() && start(taken.front()) < 0;
      ll at = r[6].number(), left = r[8].number(), handle = r[9].number();
      int i = tile.place.at(handle >> 1);
      bool along = handle == tile.steps[i];
      if (startsOff) {
        at += routes[taken.front().first].own;
        left -= routes[taken.front().first].inside;
      }
      std::vector<Run> &its = paths.of(r[4].text());
      ll begun = at;
      int first = i;
      auto close = [&](int last) {
        its.push_back({begun, at, along ? tile.starts[first] : tile.starts[last], along ? tile.ends[last] : tile.ends[first], along});
      };
      bool off = false;
      for (size_t k = startsOff; k < taken.size(); k++) {
        const Route &route = routes[taken[k].first];
        int from = start(taken[k]), to = stop(taken[k]);
        at += along ? tile.before[from + 1] - tile.before[i] : tile.before[i + 1] - tile.before[from];
        left -= std::abs(from - i) + 1 + route.inside;
        if (to < 0) {
          close(from);
          off = true;
          break;
        }
        bool back = taken[k].second;
        bool rejoins = back ? !route.leavesAlong : route.rejoinsAlong;
        ll leavePos = along ? tile.ends[from] : tile.starts[from], rejoinPos = rejoins ? tile.starts[to] : tile.ends[to];
        ll ahead = along ? rejoinPos - leavePos : leavePos - rejoinPos;
        if (route.own >= SOME || std::abs(ahead) >= SOME || rejoins != along || ahead < 0) {
          close(from);
          at += route.own;
          begun = at;
          first = to;
        } else {
          at += route.own;
        }
        along = rejoins;
        i = to;
      }
      if (!off) {
        if (left < 1) fail("a walk row has fewer steps than its routes");
        int last = along ? i + int(left) - 1 : i - int(left) + 1;
        at += along ? tile.before[last + 1] - tile.before[i] : tile.before[i + 1] - tile.before[last];
        close(last);
      }
    }
  });
}

int main(int argc, char **argv) {
  if (argc != 3) fail("usage: runs WALKS SEQUENCE < NODES");
  WalkFile walks(argv[1]);
  std::unordered_set<ll> asked;
  for (ll id; std::cin >> id;) asked.insert(id);
  Paths paths;
  std::unordered_map<std::string, std::vector<Unit>> moved;
  std::vector<Unit> units = walks.units(argv[2]);
  for (auto &u : units)
    if (u.kind == "detail") moved[u.name.substr(0, u.name.find(':'))].push_back(u);
  for (auto &u : units) {
    if (u.kind != "tile") continue;
    std::string text = walks.text(u.offset, u.length);
    Tile tile(text);
    for (size_t i = 0; i < tile.steps.size(); i++) {
      if (asked.count(tile.steps[i] >> 1)) printf("node\t%lld\t%lld\t%lld\n", tile.steps[i] >> 1, tile.starts[i], tile.ends[i]);
    }
    readWalks(text, tile, paths);
    for (auto &m : moved[u.name]) readWalks(walks.text(m.offset, m.length), tile, paths);
  }
  for (size_t p = 0; p < paths.names.size(); p++) {
    auto &its = paths.runs[p];
    std::sort(its.begin(), its.end(), [](const Run &a, const Run &b) { return a.at < b.at || (a.at == b.at && a.to < b.to); });
    printf(">%s\n", paths.names[p].c_str());
    for (size_t i = 0; i < its.size();) {
      Run run = its[i++];
      // a tile's end is no end of a run
      while (i < its.size() && its[i].along == run.along) {
        const Run &next = its[i];
        ll ahead = run.along ? next.start - run.end : run.start - next.end;
        if (next.at - run.to >= SOME || next.at < run.to || ahead < 0 || ahead >= SOME) break;
        (run.along ? run.end : run.start) = run.along ? next.end : next.start;
        run.to = next.to;
        i++;
      }
      printf("%lld\t%lld\t%lld\t%lld\t%c\n", run.at, run.to, run.start, run.end, run.along ? '+' : '-');
    }
  }
}
