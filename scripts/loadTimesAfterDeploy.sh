#!/bin/bash
# After a deploy, check-pangenome-load-times on the site it published. The release is already served when this
# runs, so a red check stops nothing: it exits 1 for a deploy run by hand, to be read and fixed forward or rolled
# back. run.sh sets LOAD_TIMES_REPORT_ONLY, since its stamps, staging deploy and commit must still follow a
# deploy that went out; there a red check prints a warning and exits 0.
set -uo pipefail
site=$1
if node "$(dirname "$0")/checkPangenomeLoadTimes.mjs" "$site"; then
  exit 0
fi
echo "WARNING: the load-time check failed on $site, which is now serving this release." >&2
[[ -n ${LOAD_TIMES_REPORT_ONLY:-} ]]
