#!/bin/bash
# The /pangenomes browser gate. A pangenome page's rules are held by two browser checks, check-pangenome-graphs
# and check-pangenome-launches, which need Chrome and minutes a dataset, and by check-pangenome-changes, which
# reads the walk files for minutes, so CI cannot run them. Instead a staging deploy runs the launch check for every
# dataset and the graph and change checks for every walk dataset whenever the pangenome inputs changed, and on a
# clean pass records a hash of those inputs in scripts/.pangenome-checks-passed; a production deploy refuses while
# the inputs' hash has no passing stamp. A deploy that changes no input pays one hash.
#
# The inputs are what the checks judge, as scripts/pangenomeInputs.mjs lists them: every source file in the import
# closure of the two /pangenomes pages, the lanes app and the check scripts (esbuild's metafile, so a layout, a
# stylesheet, the launch host in config/jbrowse.ts or a hubtools module counts), website/src/pangenome and
# website/pangenome-config whole less tests, docs and upload stamps, the build configs, and the lockfile's version
# and integrity of every package the website, the lanes app and hubtools install, plus the installed
# @gmod/gfa-tabix and @jbrowse/bandage-core. The stamp is committed (run.sh commits it with the upload stamps) and
# holds no clock: the hash, then the datasets checked.
#
# Usage:
#   scripts/pangenomeGate.sh hash              # print the inputs' hash
#   scripts/pangenomeGate.sh staging <site>    # check every dataset on <site> unless the stamp is current
#   scripts/pangenomeGate.sh production        # exit 1 unless the stamp is current
#   scripts/pangenomeGate.sh current           # exit 0 if the stamp is current, 1 if not, quietly
# The pages read their configs from the bucket both sites share, so staging refuses to check or stamp while any
# config or sidecar differs from its upload stamp: the stamp then names the bytes the checks read.
# SKIP_PANGENOME_GATE=1 lets a production deploy through unchecked, saying so.
# JOBS=3 runs three checks at once, each a browser or a reader of the walk files by itself. A check's lines are then
# printed when it ends.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
stamp=$root/scripts/.pangenome-checks-passed
cd "$root"

inputs_hash() {
  local lines
  lines=$(node scripts/pangenomeInputs.mjs) || {
    echo "pangenomeGate: could not list the pangenome inputs" >&2
    return 1
  }
  {
    echo "$lines"
    for f in @gmod/gfa-tabix @jbrowse/bandage-core; do
      printf 'installed %s@%s\n' "$f" "$(node -p "require('./website/node_modules/$f/package.json').version")"
    done
  } | sha256sum | cut -d' ' -f1
}

# Every /pangenomes dataset, then those whose pages read walks, as ids. The launch check holds every one, the graph
# and change checks the walk datasets, whose graphs and lanes they read. None means the import broke, not that there is nothing
# to check
datasets() {
  local ids
  ids=$(node -e "import('./website/src/pangenome/pangenomeDataset.ts').then(m => console.log(m.PANGENOME_DATASETS.filter(d => $1).map(d => d.id).join(' ')))")
  if [ -z "$ids" ]; then
    echo "pangenomeGate: found no dataset where $1" >&2
    return 1
  fi
  echo "$ids"
}

# The pangenome configs and sidecars whose bytes differ from what upload.sh last put in the bucket, by its stamps
# (upload_if_changed in lib/common.sh). The pages read these from the bucket both sites share, so a staging pass
# over a config not uploaded checked other bytes than the ones the hash names. Enumerates as upload.sh does
unuploaded() {
  local dir name f
  (
    cd website/pangenome-config
    for dir in */; do
      name=${dir%/}
      [ -f "$name.json" ] || continue
      for f in "$name"/*; do
        [ -f "$f" ] || continue
        cmp -s "$f" "$name/.$(basename "$f")-uploaded" || echo "  website/pangenome-config/$f"
      done
    done
    for f in *.json; do
      cmp -s "$f" ".${f%.json}-uploaded.json" || echo "  website/pangenome-config/$f"
    done
  )
}

passed_hash() { cut -d' ' -f1 "$stamp" 2>/dev/null || true; }

# <name> <command...>: one check, whose name goes to the file $failed if it doesn't pass
check() {
  local name=$1 out
  shift
  if [ "${JOBS:-1}" = 1 ]; then
    echo "==> $name"
    "$@" || echo "$name" >>"$failed"
  else
    while [ "$(jobs -rp | wc -l)" -ge "$JOBS" ]; do wait -n || true; done
    {
      out=$(mktemp)
      "$@" >"$out" 2>&1 || echo "$name" >>"$failed"
      flock "$failed" cat <(echo "==> $name") "$out"
      rm "$out"
    } &
  fi
}

case "${1:-}" in
hash)
  inputs_hash
  ;;
current)
  [ "$(inputs_hash)" = "$(passed_hash)" ]
  ;;
production)
  want=$(inputs_hash)
  passed=$(passed_hash)
  if [ "$want" = "$passed" ]; then
    echo "Pangenome gate: the browser checks passed on these pangenome inputs ($want)."
    exit 0
  fi
  if [ -n "${SKIP_PANGENOME_GATE:-}" ]; then
    echo "WARNING: SKIP_PANGENOME_GATE set; deploying pangenome inputs $want, which no browser check has passed." >&2
    exit 0
  fi
  {
    echo "Pangenome gate: refusing production. No browser check has passed on these pangenome inputs ($want);"
    echo "the last pass was on ${passed:-none}. Deploy staging first (pnpm run deploy:staging, or run.sh, which"
    echo "does), whose checks record a pass in scripts/.pangenome-checks-passed. SKIP_PANGENOME_GATE=1 overrides."
  } >&2
  exit 1
  ;;
staging)
  site=${2:?usage: $0 staging <site>}
  want=$(inputs_hash)
  if [ "$want" = "$(passed_hash)" ]; then
    echo "Pangenome gate: inputs unchanged since the browser checks passed ($want); not checking."
    exit 0
  fi
  stale=$(unuploaded)
  if [ -n "$stale" ]; then
    {
      echo "Pangenome gate: not checking or stamping. These differ from what upload.sh last put in the bucket the"
      echo "pages read, so the checks would judge other bytes than the hash names:"
      echo "$stale"
      echo "Run website/pangenome-config/upload.sh (run.sh does) first."
    } >&2
    exit 1
  fi
  ids=$(datasets true)
  walks=$(datasets d.walksUrl)
  echo "Pangenome gate: inputs changed ($want); checking launches for $ids and graphs for $walks on $site"
  failed=$(mktemp)
  trap 'rm -f "$failed"' EXIT
  for id in $ids; do
    if [[ " $walks " == *" $id "* ]]; then
      check "check-pangenome-graphs $site --dataset $id" node scripts/checkPangenomeGraphs.mjs "$site" --dataset "$id"
      check "check-pangenome-changes --dataset $id" node scripts/checkPangenomeChanges.mjs --dataset "$id"
    fi
    check "check-pangenome-launches --dataset $id --site $site" node scripts/checkPangenomeLaunches.mjs --dataset "$id" --site "$site"
  done
  check check-known-places node scripts/checkKnownPlaces.ts
  wait
  if [ -s "$failed" ]; then
    echo "Pangenome gate: $(wc -l <"$failed") check(s) failed on $site, so production stays refused:" >&2
    sed 's/^/  /' "$failed" >&2
    exit 1
  fi
  if [ "$(inputs_hash)" != "$want" ]; then
    echo "Pangenome gate: the inputs changed while the checks ran; not stamping." >&2
    exit 1
  fi
  echo "$want $ids" >"$stamp"
  echo "Pangenome gate: every check passed on $site; stamped $want in scripts/.pangenome-checks-passed."
  ;;
*)
  echo "usage: $0 hash | current | production | staging <site>" >&2
  exit 2
  ;;
esac
