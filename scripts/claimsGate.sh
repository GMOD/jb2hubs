#!/bin/bash
# Before a deploy, gfa-to-tabix's claims gate on this checkout's pangenome page: every row, count, hover and
# headline the page states over a few windows read again zoomed out, in and shifted, held to the walk file, and
# planted faults that must turn it red. It runs on ada, where the walk file is, from gfa-to-tabix's main
# (docs/walks-container/checks/claims-sweep/gate-ada.sh), found in GFA_TO_TABIX, ~/src/gfa-to-tabix or ada's
# ~/work/claims-gate/gfa-to-tabix, cloned there where none is.
set -euo pipefail
website=$(cd "$(dirname "$0")/../website" && pwd)
gate=docs/walks-container/checks/claims-sweep/gate-ada.sh
clone=$HOME/work/claims-gate/gfa-to-tabix
for repo in "${GFA_TO_TABIX:-}" "$HOME/src/gfa-to-tabix" "$clone"; do
  if [[ -n $repo && -f $repo/$gate ]]; then
    exec bash "$repo/$gate" --hubs "$website"
  fi
done
git clone -q https://github.com/GMOD/gfa-to-tabix "$clone"
exec bash "$clone/$gate" --hubs "$website"
