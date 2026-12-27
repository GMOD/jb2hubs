// windows WALKS SEGMENTS SEQUENCE < lines "path start end where" : the bases of
// stretches of contigs, from 0, as a graph has them, read off its walk file and
// segments.cpp's files. `where` says which parts of SEQUENCE the path passes
// there, as start-end,start-end. N where the tiles of those have no step of the
// path. A path of the reference is given too. Prints the bases, a line a window.
#include <algorithm>
#include <iostream>
#include <sstream>

#include "segmentBases.h"

struct Window {
  std::string path;
  ll start, end;
  std::string bases;
};
using Windows = std::vector<Window *>;

struct Route {
  ll entry = -1, exit = -1;
  std::vector<ll> own;
};

ll turned(ll step) { return step < 0 ? step : step ^ 1; }

// Every step a walk row takes: along the reference, and through its routes
std::vector<ll> stepsOf(const Row &r, const std::vector<Route> &routes, const Tile &tile) {
  std::vector<ll> steps;
  size_t count = r[8].number();
  ll here = r[9].number();
  int i = tile.place.at(here >> 1);
  bool started = false;
  auto follow = [&](ll until) {
    if (!started) steps.push_back(here);
    started = true;
    while (here != until && steps.size() < count) {
      bool along = tile.steps[i] == here;
      i += along ? 1 : -1;
      here = along ? tile.steps[i] : tile.steps[i] ^ 1;
      steps.push_back(here);
    }
  };
  eachChoice(r[10], [&](int k, bool back) {
    const Route &route = routes[k];
    ll entry = back ? turned(route.exit) : route.entry;
    ll exit = back ? turned(route.entry) : route.exit;
    // a row can start off the reference
    if (entry >= 0) follow(entry);
    if (back) {
      for (size_t q = route.own.size(); q-- > 0;) steps.push_back(route.own[q] ^ 1);
    } else {
      steps.insert(steps.end(), route.own.begin(), route.own.end());
    }
    if (exit >= 0) {
      here = exit;
      i = tile.place.at(here >> 1);
      if (entry >= 0 || started) steps.push_back(here);
    }
  });
  if (steps.size() < count) follow(-1);
  return steps;
}

// Gives each window its part of what a row walks from `at` on. The windows are
// in the order of their starts
void fill(const Windows &windows, ll at, const std::vector<ll> &steps, const Segments &segments) {
  std::vector<ll> starts{at};
  for (ll step : steps) starts.push_back(starts.back() + segments.size(step));
  for (Window *w : windows) {
    if (w->start >= starts.back()) break;
    if (w->end <= at) continue;
    size_t k = std::upper_bound(starts.begin(), starts.end(), std::max(at, w->start)) - starts.begin() - 1;
    for (; k < steps.size() && starts[k] < w->end; k++) {
      ll from = std::max(starts[k], w->start), to = std::min(starts[k + 1], w->end);
      if (to > from) memcpy(&w->bases[from - w->start], &segments.bases(steps[k])[from - starts[k]], to - from);
    }
  }
}

int main(int argc, char **argv) {
  if (argc != 4) fail("usage: windows WALKS SEGMENTS SEQUENCE < windows");
  WalkFile walks(argv[1]);
  Segments segments(argv[2]);
  std::vector<Window> windows;
  std::vector<std::pair<ll, ll>> parts;
  for (std::string line; std::getline(std::cin, line);) {
    std::stringstream words(line);
    Window w;
    std::string part;
    words >> w.path >> w.start >> w.end;
    words.get();
    while (std::getline(words, part, ',')) parts.push_back({atoll(part.c_str()), atoll(&part[part.find('-') + 1])});
    w.bases.assign(w.end - w.start, 'N');
    windows.push_back(w);
  }
  auto passed = [&](const Unit &u) {
    return std::any_of(parts.begin(), parts.end(), [&](auto &p) { return p.first <= u.end && u.start <= p.second; });
  };
  std::unordered_map<std::string, Windows> of;
  for (Window &w : windows) of[w.path].push_back(&w);
  for (auto &its : of) {
    std::sort(its.second.begin(), its.second.end(), [](Window *a, Window *b) { return a->start < b->start; });
  }
  std::unordered_map<std::string, std::vector<Unit>> moved;
  std::vector<Unit> units = walks.units(argv[3]);
  for (Unit &u : units) {
    if (u.kind == "detail") moved[u.name.substr(0, u.name.find(':'))].push_back(u);
  }
  for (Unit &u : units) {
    if (u.kind != "tile" || !passed(u)) continue;
    std::string text = walks.text(u.offset, u.length);
    Tile tile(text);
    size_t before = 0;
    std::vector<std::pair<ll, Row>> refs;
    eachRow(text, [&](const Row &r) {
      if (r[3].is("ref")) refs.push_back({r[6].number(), r});
    });
    std::sort(refs.begin(), refs.end(), [](auto &a, auto &b) { return a.first < b.first; });
    for (auto &[offset, r] : refs) {
      auto first = tile.steps.begin() + before;
      before += r[8].number();
      auto its = of.find(r[4].text());
      if (its != of.end()) fill(its->second, offset, {first, tile.steps.begin() + before}, segments);
    }
    auto read = [&](const std::string &unit) {
      std::vector<Route> routes;
      ll id = 0;
      eachRow(unit, [&](const Row &r) {
        if (r[3].is("route")) {
          Route route;
          for (int column = 4; column < 7; column++) {
            eachNumber(r[column], [&](ll token) {
              id += token >> 1;
              ll step = 2 * id + (token & 1);
              if (column == 5) route.own.push_back(step);
              else if ((column == 4 ? route.entry : route.exit) < 0) (column == 4 ? route.entry : route.exit) = step;
            });
          }
          routes.push_back(route);
        } else if (r[3].is("walk")) {
          auto its = of.find(r[4].text());
          ll at = r[6].number();
          if (its != of.end() && std::any_of(its->second.begin(), its->second.end(), [&](Window *w) { return w->end > at; })) {
            fill(its->second, at, stepsOf(r, routes, tile), segments);
          }
        }
      });
    };
    read(text);
    for (Unit &m : moved[u.name]) read(walks.text(m.offset, m.length));
  }
  for (Window &w : windows) {
    puts(w.bases.c_str());
  }
}
