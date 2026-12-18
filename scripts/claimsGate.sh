#!/bin/bash
# Before a deploy, gfa-to-tabix's claims gate on this checkout's pangenome page: every row, count, hover and
# headline the page states over a few windows read again zoomed out, in and shifted, held to the walk file, and
# planted faults that must turn it red. It runs on ada, where the walk file is, from gfa-to-tabix's main
# (docs/walks-container/checks/claims-sweep/gate-ada.sh), found in GFA_TO_TABIX, ~/src/gfa-to-tabix or ada's
# ~/work/claims-gate/gfa-to-tabix, cloned there where none is.
#
# It refuses first where a dataset whose page reads walks has no windows on gfa-to-tabix's main for the gate to sweep
# it over (gate-windows.jsonl for HPRC, gate-windows-<id>.jsonl for the rest), since gate.sh sweeps only the datasets
# it has windows for, and a page it never reads passes.
set -euo pipefail
website=$(cd "$(dirname "$0")/../website" && pwd)
sweep=docs/walks-container/checks/claims-sweep
gate=$sweep/gate-ada.sh
clone=$HOME/work/claims-gate/gfa-to-tabix

# The datasets that read walks, each with no gate windows on the main the gate runs
unswept() {
  local repo=$1 ids id file missing=()
  ids=$(cd "$website" && node -e "import('./src/pangenome/pangenomeDataset.ts').then(m => console.log(m.PANGENOME_DATASETS.filter(d => d.walksUrl).map(d => d.id).join(' ')))")
  if [ -z "$ids" ]; then
    echo "claimsGate: found no dataset with a walk file" >&2
    return 1
  fi
  git -C "$repo" fetch -q origin main
  for id in $ids; do
    file=$sweep/gate-windows-$id.jsonl
    [ "$id" = hprc ] && file=$sweep/gate-windows.jsonl
    git -C "$repo" cat-file -e "origin/main:$file" 2>/dev/null || missing+=("$id ($file)")
  done
  if [ ${#missing[@]} -gt 0 ]; then
    echo "claimsGate: refusing. gfa-to-tabix's main has no claims-gate windows for these datasets, which read walks:" >&2
    printf '  %s\n' "${missing[@]}" >&2
    echo "Add them as fly's and Arabidopsis's were (gfa-to-tabix 44db890, 628b990) before deploying." >&2
    return 1
  fi
}

for repo in "${GFA_TO_TABIX:-}" "$HOME/src/gfa-to-tabix" "$clone"; do
  if [[ -n $repo && -f $repo/$gate ]]; then
    unswept "$repo"
    exec bash "$repo/$gate" --hubs "$website"
  fi
done
git clone -q https://github.com/GMOD/gfa-to-tabix "$clone"
unswept "$clone"
exec bash "$clone/$gate" --hubs "$website"
