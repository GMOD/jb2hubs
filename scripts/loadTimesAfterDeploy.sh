#!/bin/bash
# After a deploy, check-pangenome-load-times on the site it published, then check-launch-times on the JBrowse
# launches it links to. The release is already served when this runs, so a red check stops nothing: it exits 1 for
# a deploy run by hand, to be read and fixed forward or rolled back. run.sh sets LOAD_TIMES_REPORT_ONLY, since its
# stamps, staging deploy and commit must still follow a deploy that went out; there a red check prints a warning
# and exits 0, and the one-line outcome goes to the file LOAD_TIMES_OUTCOME names, which run.sh puts in its summary
# and commit.
#
# A check that ran to its end prints "N/M loci failed on <site>" or "N/M launches failed on jbrowse-web" and exits
# 1; anything else that exits non-zero (no Chrome, a puppeteer error, the site down) crashed before judging, and
# says so.
set -uo pipefail
site=$1
here=$(dirname "$0")
log=$(mktemp)
trap 'rm -f "$log"' EXIT
red=0

# judge <what it timed> <where> <command...>: runs a check and sets `outcome`
judge() {
  local what=$1 where=$2 status tally
  shift 2
  "$@" 2>&1 | tee "$log"
  status=${PIPESTATUS[0]}
  if [[ $status == 0 ]]; then
    outcome="passed on $where"
    return
  fi
  red=1
  if tally=$(grep -E "^[0-9]+/[0-9]+ $what failed on " "$log" | tail -n 1) && [[ $status == 1 ]]; then
    outcome="over budget: $tally"
    echo "WARNING: the load-time check found slow $what on $where, after the deploy to $site, which is now serving this release: $tally" >&2
  else
    outcome="crashed (exit $status) on $where before its tally"
    echo "WARNING: the load-time check of $what crashed (exit $status) before its tally on $where, after the deploy to $site, which is now serving this release: no load time was judged." >&2
  fi
}

judge loci "$site" node "$here/checkPangenomeLoadTimes.mjs" "$site"
pages=$outcome
judge launches jbrowse-web node "$here/checkLaunchTimes.mjs"
[[ -n ${LOAD_TIMES_OUTCOME:-} ]] && echo "$pages; launches $outcome" >"$LOAD_TIMES_OUTCOME"
[[ $red == 0 || -n ${LOAD_TIMES_REPORT_ONLY:-} ]]
