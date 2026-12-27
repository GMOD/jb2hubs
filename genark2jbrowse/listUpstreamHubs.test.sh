#!/bin/bash
#
# listUpstreamHubs.test.sh
#
# Tests for the network-free halves of listUpstreamHubs.sh: rsync's listing
# format to TSV, the refusal of a short listing, and which shape
# list_upstream_hubs picks, and that an unusable manifest stops it rather than
# sending it on a walk of hgdownload.
# Run: ./listUpstreamHubs.test.sh
#

set -uo pipefail
state=$(mktemp -d)
trap 'rm -rf "$state"' EXIT
export HGDOWNLOAD_BACKOFF_FILE="$state/hgdownload-refused"
source "$(cd "$(dirname "$0")" && pwd)/listUpstreamHubs.sh"

fail=0
check() {
  local desc="$1" expected="$2" actual="$3"
  if [[ "$expected" == "$actual" ]]; then
    echo "ok   - $desc"
  else
    echo "FAIL - $desc"
    echo "       expected: $expected"
    echo "       actual:   $actual"
    fail=1
  fi
}

# Captured from rsync --list-only -r over hubs/GCA/000/ on 2026-09-01.
listing='drwxrwsr-x          4,096 2026/07/20 15:27:21 001
drwxrwsr-x          4,096 2026/07/20 15:27:21 001/905
drwxrwsr-x          4,096 2026/07/20 15:27:21 001/905/GCA_000001905.1
-rw-rw-r--         13,636 2026/07/20 15:27:21 001/905/GCA_000001905.1/hub.txt
-rw-rw-r--    240,876,143 2024/10/03 11:12:40 001/905/GCA_000001905.1/GCA_000001905.1.2bit
-rw-rw-r--          3,301 2024/10/03 11:12:40 001/905/GCA_000001905.1/GCA_000001905.1.chrom.sizes.txt
-rw-rw-r--          5,787 2026/07/20 15:27:26 001/985/GCA_000001985.1/hub.txt'

expected='GCA_000001905.1	hub.txt	13636	2026/07/20 15:27:21
GCA_000001905.1	GCA_000001905.1.2bit	240876143	2024/10/03 11:12:40
GCA_000001905.1	GCA_000001905.1.chrom.sizes.txt	3301	2024/10/03 11:12:40
GCA_000001985.1	hub.txt	5787	2026/07/20 15:27:26'
got=$(printf '%s\n' "$listing" | parse_rsync_listing)
check "parse_rsync_listing keys files by accession, strips size commas, drops directories" \
  "$expected" "$got"

# rsync prints the module's own "." entry and sender-side chatter on stdout;
# neither is a file under an accession.
got=$(printf 'drwxrwsr-x 4,096 2026/07/20 15:27:21 .\nreceiving file list ... done\n' | parse_rsync_listing)
check "parse_rsync_listing ignores the root entry and rsync chatter" "" "$got"

short=$(mktemp)
printf 'GCA_000001905.1\thub.txt\t13636\t2026/07/20 15:27:21\n' >"$short"
if check_listing_count "$short" 2>/dev/null; then
  check "check_listing_count refuses a short listing" "refused" "accepted"
else
  check "check_listing_count refuses a short listing" "refused" "refused"
fi

full=$(mktemp)
for i in $(seq 1 10000); do
  printf 'GCA_%09d.1\thub.txt\t1\t2026/07/20 15:27:21\nGCA_%09d.1\tGCA_%09d.1.2bit\t1\t2026/07/20 15:27:21\n' "$i" "$i" "$i"
done >"$full"
if check_listing_count "$full" 2>/dev/null; then
  check "check_listing_count counts hub.txt rows only, and accepts 10,000" "accepted" "accepted"
else
  check "check_listing_count counts hub.txt rows only, and accepts 10,000" "accepted" "refused"
fi
rm -f "$short" "$full"

# The dispatch, with both shapes and the manifest stubbed out. What matters is
# which one runs, not what it prints.
walk_upstream_hubs() { echo WALKED; }
stat_upstream_paths() { echo "STATTED $(find "$1" -type f | wc -l) chunks, $(cat "$1"/* | wc -l) paths"; }
work=$(mktemp -d)

genark_candidate_paths() { seq 1 8000 >"$2"; }
check "a usable manifest is statted, split into chunks of $STAT_CHUNK" \
  "STATTED 2 chunks, 8000 paths" "$(HUB_LIST_MODE='' list_upstream_hubs "$work" m 2>/dev/null)"

check "HUB_LIST_MODE=walk takes the walk with the manifest available" \
  "WALKED" "$(HUB_LIST_MODE=walk list_upstream_hubs "$work" m 2>/dev/null)"

rm -rf "${work:?}"/*
genark_candidate_paths() { return 1; }
if HUB_LIST_MODE='' list_upstream_hubs "$work" m >/dev/null 2>&1; then
  got=listed
else
  got=refused
fi
check "an unusable manifest lists nothing rather than walking hgdownload" "refused" "$got"

# The real one, against the manifests a run can be left holding.
source "$(cd "$(dirname "$0")" && pwd)/listUpstreamHubs.sh"
if genark_candidate_paths "$work/absent.gz" "$work/paths" 2>/dev/null; then
  got=accepted
else
  got=refused
fi
check "a missing manifest is refused" "refused" "$got"
seq 1 100000 | gzip >"$work/cut.gz"
truncate -s 2000 "$work/cut.gz"
if (cd "$(dirname "$0")" && genark_candidate_paths "$work/cut.gz" "$work/paths") 2>/dev/null; then
  got=accepted
else
  got=refused
fi
check "a manifest cut off mid-write is refused" "refused" "$got"

# A listing hgdownload does not answer touches the mark, and asks for no more
# chunks.
# shellcheck disable=SC2329 # called by the function under test
rsync() {
  echo asked >>"$state/asked"
  return "$stub_rc"
}
# The script under test turned errexit on; the listing's failures are the subject.
set +e
mkdir "$work/three"
touch "$work/three/a" "$work/three/b" "$work/three/c"
for case in "10 marked" "30 marked" "23 unmarked"; do
  read -r stub_rc want <<<"$case"
  rm -f "$HGDOWNLOAD_BACKOFF_FILE" "$state/asked"
  (
    set -e
    stat_upstream_paths "$work/three"
  ) >/dev/null 2>&1
  check "rsync exit $stub_rc stops the listing and leaves hgdownload $want" "1 $want" \
    "$(wc -l <"$state/asked") $(hgdownload_resting && echo marked || echo unmarked)"
done
unset -f rsync
rm -rf "$work"

exit $fail
