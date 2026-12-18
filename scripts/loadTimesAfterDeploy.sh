#!/bin/bash
# After a deploy, check-pangenome-load-times on the site it published. The release is already served when this
# runs, so a red check stops nothing: it exits 1 for a deploy run by hand, to be read and fixed forward or rolled
# back. run.sh sets LOAD_TIMES_REPORT_ONLY, since its stamps, staging deploy and commit must still follow a
# deploy that went out; there a red check prints a warning and exits 0, and the one-line outcome goes to the file
# LOAD_TIMES_OUTCOME names, which run.sh puts in its summary and commit.
#
# A check that ran to its end prints "N/M loci failed on <site>" and exits 1; anything else that exits non-zero
# (no Chrome, a puppeteer error, the site down) crashed before judging the loci, and says so.
set -uo pipefail
site=$1
log=$(mktemp)
trap 'rm -f "$log"' EXIT
node "$(dirname "$0")/checkPangenomeLoadTimes.mjs" "$site" 2>&1 | tee "$log"
status=${PIPESTATUS[0]}
if [[ $status == 0 ]]; then
  outcome="passed on $site"
elif tally=$(grep -E '^[0-9]+/[0-9]+ loci failed on ' "$log" | tail -n 1) && [[ $status == 1 ]]; then
  outcome="over budget: $tally"
  echo "WARNING: the load-time check found slow loci on $site, which is now serving this release: $tally" >&2
else
  outcome="crashed (exit $status) on $site before its tally"
  echo "WARNING: the load-time check crashed (exit $status) before its tally on $site, which is now serving this release: no load time was judged." >&2
fi
[[ -n ${LOAD_TIMES_OUTCOME:-} ]] && echo "$outcome" >"$LOAD_TIMES_OUTCOME"
[[ $status == 0 || -n ${LOAD_TIMES_REPORT_ONLY:-} ]]
