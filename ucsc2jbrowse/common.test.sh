#!/bin/bash
#
# common.test.sh
#
# Tests for the ucsc2jbrowse shared helpers: assembly listing/path derivation and
# the per-assembly parallel runners.
# Run: ./common.test.sh
#

set -uo pipefail

work=$(mktemp -d)
export UCSC_DOWNLOADS_DIR="$work/downloads"
export UCSC_BUILT_DIR="$work/built"
mkdir -p "$UCSC_DOWNLOADS_DIR" "$UCSC_BUILT_DIR"

source "$(cd "$(dirname "$0")" && pwd)/common.sh"

fail=0
check() {
  local desc="$1" expected="$2" actual="$3"
  if [[ "$expected" == "$actual" ]]; then
    echo "ok   - $desc"
  else
    echo "FAIL - $desc (expected '$expected', got '$actual')"
    fail=1
  fi
}

# --- is_assembly_db / list_assembly_dirs ---

# cb1 is in the list deliberately: it was excluded as a non-assembly for a year
# and is one, so a regression that re-excludes it would silently stop rebuilding
# an assembly whose published config is only correct because it is rebuilt.
if is_assembly_db hg38 && is_assembly_db cb1 && ! is_assembly_db hgFixed; then
  echo "ok   - is_assembly_db excludes hgFixed and keeps cb1"
else
  echo "FAIL - is_assembly_db classified a database wrongly"
  fail=1
fi

mkdir -p "$UCSC_DOWNLOADS_DIR"/{hg38,mm39,hgFixed,cb1}
check "list_assembly_dirs skips non-assemblies" \
  "$UCSC_DOWNLOADS_DIR/cb1 $UCSC_DOWNLOADS_DIR/hg38 $UCSC_DOWNLOADS_DIR/mm39" "$(list_assembly_dirs | tr '\n' ' ' | sed 's/ $//')"

# --- assembly_paths ---

probe() {
  local assembly_name assembly_results_dir db_dir
  assembly_paths "$1"
  echo "$assembly_name|$assembly_results_dir|$db_dir"
}
check "assembly_paths derives name, results dir and db dir" \
  "hg38|$UCSC_BUILT_DIR/hg38|$UCSC_DOWNLOADS_DIR/hg38/hg38/database" \
  "$(probe "$UCSC_DOWNLOADS_DIR/hg38")"

# The three names must not survive as globals when the caller declares them.
check "assembly_paths does not leak globals" "" "${assembly_name:-}"

# --- sort_if_needed ---

printf 'chr1\t10\nchr1\t2\n' >"$work/unsorted.bed"
check "sort_if_needed sorts an unsorted file" \
  "chr1 2 chr1 10" "$(sort_if_needed "$work/unsorted.bed" | tr '\n\t' '  ' | sed 's/ $//')"

printf 'chr1\t2\nchr1\t10\n' >"$work/sorted.bed"
check "sort_if_needed passes a sorted file through" \
  "chr1 2 chr1 10" "$(sort_if_needed "$work/sorted.bed" | tr '\n\t' '  ' | sed 's/ $//')"

# --- run_for_assemblies / run_for_assemblies_lenient ---

# Silence parallel's progress bar so job output is the only thing on the pipe.
# shellcheck disable=SC2034 # read by the runners in common.sh
PARALLEL_OPTS="--will-cite"

touched() { touch "$UCSC_BUILT_DIR/$(basename "$1").done"; }
export -f touched
run_for_assemblies touched "$UCSC_DOWNLOADS_DIR/hg38" "$UCSC_DOWNLOADS_DIR/mm39"
check "run_for_assemblies runs every job" "2" \
  "$(find "$UCSC_BUILT_DIR" -name '*.done' | wc -l | tr -d ' ')"

# A job whose first command fails must abort rather than run on: this is what
# stops a broken derivation from reaching save_rebuild_stamp.
reached_end() {
  false
  touch "$UCSC_BUILT_DIR/should-not-exist"
}
export -f reached_end
run_for_assemblies reached_end "$UCSC_DOWNLOADS_DIR/hg38" 2>/dev/null
check "_assembly_job aborts a job after a failed step" "1" "$?"
if [ -f "$UCSC_BUILT_DIR/should-not-exist" ]; then
  echo "FAIL - job continued past a failed step"
  fail=1
else
  echo "ok   - job did not continue past a failed step"
fi

# The lenient runner reports the failure but returns success, so one bad
# assembly does not stop the build.
out=$(run_for_assemblies_lenient reached_end "testing" "$UCSC_DOWNLOADS_DIR/hg38" 2>&1)
check "run_for_assemblies_lenient survives a failed job" "0" "$?"
case "$out" in
*"WARNING: testing: 1 of 1 jobs failed"*)
  echo "ok   - run_for_assemblies_lenient reports the failure"
  ;;
*)
  echo "FAIL - run_for_assemblies_lenient did not warn (got '$out')"
  fail=1
  ;;
esac

# And names WHICH assembly, which is the whole reason the count was not enough:
# a lenient phase that says only "1 job failed" is how criGriChoV1 shipped a
# config naming a tabix index that was never written.
case "$out" in
*"downloads/hg38"*)
  echo "ok   - run_for_assemblies_lenient names the failing assembly"
  ;;
*)
  echo "FAIL - run_for_assemblies_lenient did not name it (got '$out')"
  fail=1
  ;;
esac

# The timing line is the other half: a phase that ran for 38 minutes and printed
# nothing is one nobody can tell apart from a hung one.
case "$out" in
*"testing: 1 assemblies, slowest: hg38("*)
  echo "ok   - run_for_assemblies_lenient reports per-assembly timing"
  ;;
*)
  echo "FAIL - run_for_assemblies_lenient printed no timing (got '$out')"
  fail=1
  ;;
esac

# make.sh leaves a failed assembly unstamped, so the runner has to say which one
# failed, and only that one.
ASSEMBLY_FAILURES_FILE=$(mktemp)
export ASSEMBLY_FAILURES_FILE
fails_on_hg38() { [ "$(basename "$1")" != hg38 ]; }
export -f fails_on_hg38
run_for_assemblies_lenient fails_on_hg38 "testing" \
  "$UCSC_DOWNLOADS_DIR/hg38" "$UCSC_DOWNLOADS_DIR/mm39" >/dev/null 2>&1
check "the runner records only the failed assembly" "hg38" "$(cat "$ASSEMBLY_FAILURES_FILE")"
# A job parallel never started has no row in its log, which is not a success.
: >"$ASSEMBLY_FAILURES_FILE"
# shellcheck disable=SC2329 # called by the function under test
parallel() { return 255; }
run_for_assemblies_lenient touched "testing" \
  "$UCSC_DOWNLOADS_DIR/hg38" "$UCSC_DOWNLOADS_DIR/mm39" >/dev/null 2>&1
check "the runner records an assembly whose job never ran" "hg38 mm39" "$(paste -sd ' ' "$ASSEMBLY_FAILURES_FILE")"
unset -f parallel
rm -f "$ASSEMBLY_FAILURES_FILE"
unset ASSEMBLY_FAILURES_FILE

# No arguments is a usage error, not a silent no-op over everything.
(run_for_assemblies touched) >/dev/null 2>&1
check "run_for_assemblies rejects an empty assembly list" "1" "$?"

# --- list_pending_gffs / settle_pending_gffs ---

NCBI_GFF_PENDING="$work/pending"
printf 'mm39\n' >"$work/failures"
check "list_pending_gffs is empty with no file" "0:" "$(
  out=$(list_pending_gffs)
  echo "$?:$out"
)"
settle_pending_gffs "$work/failures"
check "settle_pending_gffs is a no-op with no file" "0 no" "$? $([ -e "$NCBI_GFF_PENDING" ] && echo yes || echo no)"
printf 'mm39\nhg38\nmm39\ndm6\n' >"$NCBI_GFF_PENDING"
check "list_pending_gffs names each db once" "dm6 hg38 mm39" "$(list_pending_gffs | paste -sd ' ')"
settle_pending_gffs "$work/failures" >/dev/null
check "settle_pending_gffs keeps only the db whose derivation failed" "mm39" "$(cat "$NCBI_GFF_PENDING")"
: >"$work/failures"
settle_pending_gffs "$work/failures"
check "settle_pending_gffs removes the file once nothing is owed" "no" \
  "$([ -e "$NCBI_GFF_PENDING" ] && echo yes || echo no)"

# --- prune_stray_configs ---

configs="$work/configs"
mkdir -p "$configs"
printf 'hg38\nmm39\nhgFixed\n' >"$work/wanted"
printf '{"assemblies":[{"name":"hg38"}]}' >"$configs/hg38.json"
printf '{"assemblies":[{"name":"retired"}]}' >"$configs/retired.json"
printf '{"assemblies":[{}]}' >"$configs/renames.json"
printf 'not json at all' >"$configs/garbage.json"

out=$(prune_stray_configs "$configs" "$work/wanted" 2>&1)
check "prune_stray_configs keeps a wanted config" "yes" \
  "$([ -f "$configs/hg38.json" ] && echo yes || echo no)"
check "prune_stray_configs deletes a swept-up rename map" "no" \
  "$([ -f "$configs/renames.json" ] && echo yes || echo no)"
check "prune_stray_configs deletes an unparseable file" "no" \
  "$([ -f "$configs/garbage.json" ] && echo yes || echo no)"
# The load-bearing half: an unlisted db with a real config is a retirement
# decision, so it survives and checkOrphanConfigs.mjs fails the deploy over it.
check "prune_stray_configs keeps a named config for an unlisted db" "yes" \
  "$([ -f "$configs/retired.json" ] && echo yes || echo no)"
case "$out" in
*"WARNING: $configs/retired.json"*)
  echo "ok   - prune_stray_configs warns about the config it kept"
  ;;
*)
  echo "FAIL - prune_stray_configs did not warn about retired.json (got '$out')"
  fail=1
  ;;
esac

# An empty wanted list makes every file look stray. Refusing is the difference
# between a bad genome-list fetch and losing all 238 configs.
printf '' >"$work/empty"
(prune_stray_configs "$configs" "$work/empty") >/dev/null 2>&1
check "prune_stray_configs refuses an empty wanted list" "1" "$?"
check "prune_stray_configs deleted nothing while refusing" "2" \
  "$(find "$configs" -name '*.json' | wc -l | tr -d ' ')"

(prune_stray_configs "$work/no-such-dir" "$work/wanted") >/dev/null 2>&1
check "prune_stray_configs refuses a missing directory" "1" "$?"

# --- derivable_keys ---

cat >"$work/tracks.json" <<'EOF'
{
  "knownGene": {
    "tableName": "knownGene",
    "settings": "track knownGene",
    "html": "",
    "longLabel": "knownGene",
    "grp": "genes",
    "shortLabel": "knownGene",
    "type": "bed 3"
  },
  "snp151": {
    "tableName": "snp151",
    "settings": "track snp151",
    "html": "",
    "longLabel": "snp151",
    "grp": "genes",
    "shortLabel": "snp151",
    "type": "bed 3"
  },
  "encodeFoo": {
    "tableName": "encodeFoo",
    "settings": "track encodeFoo",
    "html": "",
    "longLabel": "encodeFoo",
    "grp": "genes",
    "shortLabel": "encodeFoo",
    "type": "bed 3"
  },
  "lincRNAsCTAdipose": {
    "tableName": "lincRNAsCTAdipose",
    "settings": "track lincRNAsCTAdipose\nparent lincRNAsAllCellType on",
    "html": "",
    "longLabel": "lincRNAsCTAdipose",
    "grp": "genes",
    "shortLabel": "lincRNAsCTAdipose",
    "type": "bed 3"
  }
}
EOF
ucsc_dir=$(cd "$(dirname "$0")" && pwd)
check "derivable_keys keeps only what neither gate drops" "knownGene" \
  "$(cd "$ucsc_dir" && printf '%s\n' knownGene snp151 encodeFoo lincRNAsCTAdipose |
    derivable_keys testdb "$work/tracks.json")"
(cd "$ucsc_dir" && echo knownGene | derivable_keys testdb "$work/missing.json") >/dev/null 2>&1
check "derivable_keys fails when the drop rules cannot run" "1" "$?"

rm -rf "$work"

if [ "$fail" -eq 0 ]; then
  echo "All tests passed"
else
  echo "Some tests FAILED"
  exit 1
fi
