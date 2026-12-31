#!/bin/bash
#
# lib/common.sh
#
# Shared configuration for all scripts.
# Source this file at the top of other scripts: source "$(dirname "$0")/../lib/common.sh"
#
# Control plane (both pipelines, incremental by default). Independent env axes
# that compose:
#   REPROCESS=1      re-derive outputs from cached downloads, ignoring the
#                    change gates (implied by make.sh --reprocess-all). PIFs
#                    stay out of it, because their stamps record the format.
#   REBUILD_PIFS=1   rebuild every PIF and re-list every liftOver dir.
#   FETCH_UPDATES=1  re-pull upstream NCBI GFFs even if a local copy exists;
#                    regeneration then cascades from the newer file.

# Suppress Node.js experimental warnings
case " ${NODE_OPTIONS:-} " in
*" --experimental-strip-types "*) ;;
*) export NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--experimental-strip-types --no-warnings=ExperimentalWarning" ;;
esac

# The derivation half: whatever decides the bytes a derived file holds. Kept
# apart so ucsc2jbrowse/make.sh can hash it alone as a DERIVATION_SOURCE.
source "$(dirname "${BASH_SOURCE[0]}")/derive.sh"

# Suppress GNU parallel's citation notice everywhere; show the progress bar only
# when running interactively, because --bar is carriage-return animation that
# turns into hundreds of KB of overwritten whitespace in a log file.
#
# A function, not a bare assignment, because the answer changes inside one
# process. run.sh sources this file at the top -- to get parse_flags, before it
# knows whether it is even going to build -- and only redirects stdout into
# `tee` a hundred lines later. Measured: launched from a terminal it exports
# `--will-cite --bar`, and still holds that after the redirect, when stdout is
# the tee pipe. Nothing has been sprayed into logs/run_*.log only because every
# child re-sources this file after the redirect and recomputes; a child that
# used the inherited $PARALLEL_OPTS without re-sourcing would not. run.sh calls
# this again once the redirect is in place, so the exported value is right at
# the point it starts being inherited.
set_parallel_opts() {
  if [ -t 1 ]; then
    PARALLEL_OPTS="--will-cite --bar"
  else
    PARALLEL_OPTS="--will-cite"
  fi
  export PARALLEL_OPTS
}
set_parallel_opts

# CloudFront distribution that fronts jbrowse.org. Centralized so the upload
# scripts don't each hardcode the id.
export CLOUDFRONT_DISTRIBUTION_ID="E13LGELJOT4GQO"

# --- Shared flag parsing -----------------------------------------------------
#
# Every entry point (run.sh and both make.sh) accepts the same core flags with
# the same meaning. parse_flags owns those; a script handles its own extra flags
# by defining handle_flag, which returns non-zero for anything it doesn't know:
#
#   USAGE="Usage: $0 [OPTIONS]
#
#   Options:
#     --my-flag        Does the thing"
#   handle_flag() {
#     case "$1" in
#     --my-flag) MY_FLAG=true ;;
#     *) return 1 ;;
#     esac
#   }
#   parse_flags "$@"
#
# Shared help text lives here rather than in each script so the three --help
# outputs can't drift apart.
#
# shellcheck disable=SC2034 # PROCESS_ALL and CONFIGS_ONLY are read by the caller
parse_flags() {
  local arg
  CONFIGS_ONLY=false
  for arg in "$@"; do
    case "$arg" in
    --all)
      # Process every assembly/hub, not just new or changed ones. Derived
      # outputs are still skipped when their inputs are unchanged; use
      # --reprocess-all to force those too.
      PROCESS_ALL=true
      ;;
    --reprocess-all)
      PROCESS_ALL=true
      export REPROCESS=true
      ;;
    --explain)
      # Answer "what would this run do, and why" without doing it. The gates
      # here are all pure predicates over local stamps, so the report costs a
      # few hashes and no network -- see explain_stamp below for why that
      # restraint is the whole point.
      EXPLAIN=true
      ;;
    --configs-only)
      CONFIGS_ONLY=true
      ;;
    --help | -h)
      printf '%s\n' "$USAGE"
      printf '%s\n' "
  --all            Process every assembly/hub, not just new/changed ones
  --reprocess-all  Re-derive every output but PIFs from cached downloads
                   (implies --all). A converter change does not need it. Does
                   not re-pull NCBI GFFs unless FETCH_UPDATES=1.
  --explain        Report what a run would do and why, then exit without doing
                   it. Reads local stamps only: fetches nothing, writes nothing.
  --configs-only   Rebuild every config from the files already on disk, with no
                   download or derivation, and stamp nothing: the fast path for
                   shipping a converter change
  --help, -h       Show this help message

Env vars (canonical description in lib/common.sh; they compose):
  REPROCESS=1      Re-derive outputs from cached downloads (implied by --reprocess-all)
  REBUILD_PIFS=1   Rebuild every PIF and re-list every liftOver dir
  FETCH_UPDATES=1  Re-pull upstream NCBI GFFs in both pipelines"
      exit 0
      ;;
    *)
      if ! handle_flag "$arg"; then
        echo "Unknown option: $arg" >&2
        echo "Use --help for usage information" >&2
        exit 1
      fi
      ;;
    esac
  done
  if [ "$CONFIGS_ONLY" = true ] && { [ "${PROCESS_ALL:-false}" = true ] || [ "${EXPLAIN:-false}" = true ]; }; then
    echo "--configs-only derives nothing, so it cannot be combined with --all, --reprocess-all or --explain" >&2
    exit 1
  fi
}

# Logs a message with a timestamp.
log() {
  echo "[$(date +'%Y-%m-%d %H:%M:%S')] $*"
}
export -f log

# Reports the failing jobs in a GNU parallel --joblog, given the exit status
# parallel itself returned. Prints nothing when every job succeeded; otherwise
# writes a count plus the first few failing command lines to stderr and returns
# non-zero, which is how run_parallel_reporting decides whether the log is worth
# keeping. Rows are Seq/Host/Starttime/JobRuntime/Send/Receive/Exitval/Signal/
# Command, so a job failed when either Exitval or Signal is set.
# Usage: _report_parallel_joblog <label> <joblog> <parallel-exit-status>
_report_parallel_joblog() {
  local label="$1" joblog="$2" status="${3:-0}" total=0 failed=0
  if [ -s "$joblog" ]; then
    total=$(awk 'END {print (NR > 0 ? NR - 1 : 0)}' "$joblog")
    failed=$(awk -F'\t' 'NR > 1 && ($7 != 0 || $8 != 0) {n++} END {print n + 0}' "$joblog")
  fi
  if [ "$failed" -eq 0 ]; then
    # parallel can fail without recording a job -- it could not start, or the
    # joblog never got written. Saying so beats reporting "all clear".
    if [ "$status" -ne 0 ]; then
      echo "WARNING: $label: parallel exited $status without recording a failing job" >&2
    fi
    return 0
  fi
  {
    echo "WARNING: $label: $failed of $total jobs failed"
    # The sample is capped inside awk rather than piped through head, so a
    # SIGPIPE cannot abort the reporting path in a `set -e` caller.
    awk -F'\t' -v max=10 'NR > 1 && ($7 != 0 || $8 != 0) {
      if (++n > max) exit
      cmd = $9
      for (i = 10; i <= NF; i++) cmd = cmd FS $i
      printf "  %s: %s\n", ($7 != 0 ? "exit " $7 : "signal " $8), cmd
    }' "$joblog"
    if [ "$failed" -gt 10 ]; then
      echo "  ... and $((failed - 10)) more"
    fi
    echo "  full job log: $joblog"
  } >&2
  return 1
}
export -f _report_parallel_joblog

# Succeeds when the job log records at least one job and every one failed.
_every_job_failed() {
  awk -F'\t' 'NR > 1 {n++; if ($7 != 0 || $8 != 0) failed++}
    END {exit !(n > 0 && failed == n)}' "$1"
}
export -f _every_job_failed

# Runs GNU parallel over the job arguments on stdin, then says how many jobs
# failed and which. Tolerating a failed job is deliberate in the sweep scripts --
# one hub with broken chain files must not stop the other 50,700 -- but the bare
# `parallel ... || true` this replaces hid a systematic breakage exactly as well
# as it hid a one-off. Returns 0, so a `set -e` caller keeps going, except
# under --refuse-if-all-fail when every one of three or more jobs failed: the
# text index failed 82 of 82 for five days as a warning while runs uploaded
# stale indexes. With one or two jobs, every job failing can be one hub's bad
# input, so it only warns.
# Everything after the label goes to parallel; PARALLEL_OPTS is added here.
# Usage: printf '%s\n' "${items[@]}" |
#   run_parallel_reporting [--refuse-if-all-fail] <label> [parallel args...]
run_parallel_reporting() {
  local refuse_if_all_fail=0
  if [ "$1" = --refuse-if-all-fail ]; then
    refuse_if_all_fail=1
    shift
  fi
  local label="$1"
  shift
  local joblog status=0
  joblog=$(mktemp)
  # shellcheck disable=SC2086 # PARALLEL_OPTS is a deliberate word-split list
  parallel --joblog "$joblog" $PARALLEL_OPTS "$@" || status=$?
  if _report_parallel_joblog "$label" "$joblog" "$status"; then
    rm -f "$joblog"
  elif [ "$refuse_if_all_fail" -eq 1 ] && _every_job_failed "$joblog"; then
    # The job log has a header line above its jobs
    if [ "$(wc -l <"$joblog")" -gt 3 ]; then
      echo "ERROR: $label: every job failed, so the tool is broken; refusing to go on" >&2
      return 1
    fi
    echo "WARNING: $label: every job failed, but too few ran to say the tool is broken; going on" >&2
  fi
}
export -f run_parallel_reporting

# Counts changed objects in an rclone -v log: one line is printed per
# transferred/deleted object. Returns 0 (not an error) when nothing changed.
count_rclone_changes() {
  grep -cE ': (Copied|Deleted|Moved|Renamed)' "$1" || true
}
export -f count_rclone_changes

# Invalidates one or more CloudFront paths on the jbrowse.org distribution.
#
# CloudFront bills per path, so no caller may invalidate unconditionally, and
# as of 2026-08-27 none does -- audited, so the next reader does not have to:
# ucsc2jbrowse/uploadAll.sh and genark2jbrowse/uploadAll.sh both gate on the
# object count rclone_sync_with_indexes reports (genark invalidating only the
# prefixes that moved), website/pangenome-config/upload.sh on its
# upload_if_changed stamp, and website/deploy.sh's "/*" fires only after a
# release actually swapped the webroot symlink -- which run.sh in turn gates on
# genark, ucsc or website source having changed. Keep it that way when adding a
# caller: gate on a real change count, the way upload_if_changed gates uploads.
#
# Usage: cloudfront_invalidate "/ucsc/*" ["/processedHubJson/*" ...]
cloudfront_invalidate() {
  aws cloudfront create-invalidation \
    --distribution-id "$CLOUDFRONT_DISTRIBUTION_ID" --paths "$@"
}
export -f cloudfront_invalidate

# Uploads a local file to S3 only if it differs from the last upload, tracked
# via a local stamp file copy -- avoids needing S3 read permissions just to
# check for changes (every upload script here otherwise only ever writes),
# and avoids `aws s3 sync` having to list an entire large destination prefix
# just to check one small file. Prints "1" (uploaded) or "0" (unchanged) to
# stdout; diagnostics go to stderr. A missing local file is not an error: it
# just leaves the live copy alone and reports unchanged. An upload failure
# returns non-zero WITHOUT printing a status or touching the stamp, so a
# `changed=$(upload_if_changed ...)` caller under `set -e` aborts instead of
# silently recording a failed upload as done (bash's -e does not fire on a
# failing command mid-function when the function's own output is captured by
# a command substitution -- only the function's own final exit status does).
# Usage: changed=$(upload_if_changed <local-file> <s3-uri> <stamp-file>)
upload_if_changed() {
  local local_file="$1" s3_uri="$2" stamp_file="$3"
  if [ ! -f "$local_file" ]; then
    echo "$local_file not found locally; leaving the live copy unchanged." >&2
    echo 0
    return
  fi
  if diff -q "$local_file" "$stamp_file" >/dev/null 2>&1; then
    echo 0
    return
  fi
  if ! aws s3 cp "$local_file" "$s3_uri" >&2; then
    echo "upload_if_changed: failed to upload $local_file to $s3_uri" >&2
    return 1
  fi
  cp "$local_file" "$stamp_file"
  echo 1
}
export -f upload_if_changed

# Marks an upload as begun, and prints 1 if an earlier one never finished, else
# 0. A sync or an upload_if_changed stamp counts as done the moment its objects
# land, so when a run dies before its invalidation the next one finds nothing
# changed and leaves the old copies cached. An uploadAll.sh calls this before its
# first upload, takes 1 to mean that everything changed, and removes the marker
# as its last step.
# Usage: unfinished=$(begin_upload <marker-file>)
begin_upload() {
  if [ -e "$1" ]; then
    echo "The last upload did not finish ($1); treating everything as changed." >&2
    echo 1
  else
    touch "$1" && echo 0
  fi
}
export -f begin_upload

# Both uploadAll.sh scripts sync through hasher remotes, which rclone gained in
# 1.57. ada's /usr/bin/rclone is 1.53 and the newer one is in ~/.local/bin, which
# a non-login `ssh ada bash -s` leaves off PATH: twice (2026-11-05, 2026-12-11)
# a run built and gated everything, then died at its first upload.
assert_rclone_hasher() {
  local found
  found=$(command -v rclone || true)
  if [ -z "$found" ]; then
    echo "ERROR: rclone is not on PATH, and every upload needs it." >&2
    return 1
  fi
  if ! rclone help backends 2>/dev/null | grep -qw hasher; then
    {
      echo "ERROR: $found ($(rclone version 2>/dev/null | head -1)) has no hasher backend, which every upload syncs through."
      if [ -x "$HOME/.local/bin/rclone" ] && "$HOME/.local/bin/rclone" help backends 2>/dev/null | grep -qw hasher; then
        echo "  $HOME/.local/bin/rclone has it but is not first on PATH; launch from a login shell (ssh ada bash -l -s)."
      fi
    } >&2
    return 1
  fi
}

# One folder per run under s3://jbrowse.org/replaced/, whichever scripts it calls
: "${REPLACED_STAMP:=$(date -u +%Y-%m-%dT%H%M%SZ)}"
export REPLACED_STAMP

# Copies the published objects an upload is about to replace or delete to
# <bucket>/replaced/$REPLACED_STAMP/<path>, since the bucket keeps no versions. A
# lifecycle rule on replaced/ deletes them after 60 days; DEVELOPERS.md has the
# way back. The copy is made before the upload and the live object stays: rclone's
# --backup-dir moves it away first, so it is missing until its successor lands.
#
# A failed copy returns 1, which stops the upload. KEEP_REPLACED=0 skips this.
# Usage: keep_replaced <src> <dest> <signs> [rclone filter args...]
#   <signs>: the marks of `rclone check --combined` to keep, * for an object that
#   differs and - for one the source lacks
keep_replaced() {
  local src="$1" dest="$2" signs="$3"
  shift 3
  local bucket_path="${dest#*:}"
  if [ "${KEEP_REPLACED:-1}" = 0 ] || [[ "$bucket_path" != */* ]]; then
    return 0
  fi
  local combined list rc=0 kept="${dest%%:*}:${bucket_path%%/*}/replaced/$REPLACED_STAMP/${bucket_path#*/}"
  combined=$(mktemp)
  list=$(mktemp)
  # exits 1 where anything differs, which is no failure; it marks an object it
  # could not compare with !
  rclone check "$src" "$dest" "$@" --combined "$combined" --fast-list --checkers 4 >/dev/null 2>&1 || true
  if [ ! -s "$combined" ] || grep -q '^!' "$combined"; then
    echo "keep_replaced: could not compare $src with $dest" >&2
    rc=1
  else
    grep "^[$signs] " "$combined" | cut -c3- >"$list" || true
    if [ -s "$list" ]; then
      echo "Keeping the $(wc -l <"$list") published object(s) this replaces in $kept..." >&2
      rclone copy --files-from-raw "$list" "$dest" "$kept" --s3-storage-class INTELLIGENT_TIERING \
        --s3-no-check-bucket --checkers 16 --transfers 32 >&2 || rc=1
    fi
  fi
  rm -f "$combined" "$list"
  if [ "$rc" -ne 0 ]; then
    echo "keep_replaced: nothing uploaded to $dest. KEEP_REPLACED=0 uploads without the copy." >&2
  fi
  return "$rc"
}
export -f keep_replaced

# Two-phase rclone sync shared by the upload scripts. First syncs data objects
# with normal caching (indexes excluded), then the .csi/.tbi indexes with
# Cache-Control: no-cache. An index stores byte offsets into its .gz; pairing a
# stale cached index with freshly-regenerated data lands offsets mid-bgzf-block
# ("invalid bgzf header"). Forcing the index to revalidate (cheap 304s via ETag)
# keeps it in lockstep with the data, while large .gz files keep normal caching
# so range requests during browsing aren't slowed by per-request revalidation.
#
# A trix pair goes in the no-cache pass too, both halves: the .ixx holds byte
# offsets into the .ix, so either one cached beside the other's new version
# answers a search with the wrong records until the run's invalidation lands.
#
# Extra args are passed only to the data phase (e.g. --exclude rules). Verbose
# rclone output goes to stderr; the changed-object count is printed to stdout.
#
# A failed pass returns 1 and prints no count, and a failed data pass skips the
# index pass, which would otherwise pair new indexes with the old data. Callers
# run this inside `changed=$(...)`, where errexit is off, so the function checks
# each pass itself; the assignment then fails and aborts the caller.
#
# --checkers is deliberately low: the hasher source lives on a single spinning
# HDD, so many concurrent hashers just thrash the disk head on random seeks and
# collapse aggregate read throughput. Fewer parallel readers keeps the re-hash
# pass closer to sequential and faster. --transfers is high because a churned
# upload is mostly small files bound by S3 latency: 196k GenArk objects at the
# default 4 took 3 h on 2026-10-28. --fast-list does one recursive S3
# listing instead of many paginated LISTs across the deep object tree.
# Usage: changed=$(rclone_sync_with_indexes <src> <dest> [extra rclone args...])
rclone_sync_with_indexes() {
  local src="$1" dest="$2"
  shift 2
  keep_replaced "$src" "$dest" '*-' --exclude ".tmp.*" "$@" || return 1
  local data_log idx_log
  data_log=$(mktemp)
  idx_log=$(mktemp)

  echo "Syncing data objects (cached MD5 hashes via rclone hasher)..." >&2
  rclone sync -c -v \
    --exclude ".tmp.*" --exclude "*.csi" --exclude "*.tbi" \
    --exclude "*.ix" --exclude "*.ixx" "$@" \
    "$src" "$dest" \
    --s3-storage-class INTELLIGENT_TIERING --fast-list --checkers 4 --transfers 16 2>&1 | tee "$data_log" >&2
  if [ "${PIPESTATUS[0]}" -ne 0 ]; then
    echo "rclone_sync_with_indexes: data sync to $dest failed; skipping the index sync" >&2
    rm -f "$data_log" "$idx_log"
    return 1
  fi

  echo "Syncing tabix/CSI and trix indexes (Cache-Control: no-cache)..." >&2
  rclone sync -c -v \
    --filter "- .tmp.*" --filter "+ *.csi" --filter "+ *.tbi" \
    --filter "+ *.ix" --filter "+ *.ixx" --filter "- *" \
    --header-upload "Cache-Control: no-cache" \
    "$src" "$dest" \
    --s3-storage-class INTELLIGENT_TIERING --fast-list --checkers 4 --transfers 16 2>&1 | tee "$idx_log" >&2
  if [ "${PIPESTATUS[0]}" -ne 0 ]; then
    echo "rclone_sync_with_indexes: index sync to $dest failed" >&2
    rm -f "$data_log" "$idx_log"
    return 1
  fi

  local changed=$(($(count_rclone_changes "$data_log") + $(count_rclone_changes "$idx_log")))
  rm -f "$data_log" "$idx_log"
  echo "$changed"
}
export -f rclone_sync_with_indexes

# Copies the files in <src> matching <glob> to <dest>, deleting nothing there,
# in two passes like rclone_sync_with_indexes: data, then *.tbi/*.csi with
# Cache-Control: no-cache. For a destination where an earlier format's file
# must stay for deployed pages. A *.part file is never copied. Prints the
# changed-object count; a failed pass returns 1.
#
# Usage: changed=$(rclone_copy_with_indexes <src> <dest> <glob>)
rclone_copy_with_indexes() {
  local src="$1" dest="$2" glob="$3"
  local total=0 pass log_file
  keep_replaced "$src" "$dest" '*' --one-way --filter "- *.part" \
    --filter "+ $glob" --filter "+ $glob.csi" --filter "+ $glob.tbi" --filter "- *" || return 1
  for pass in data index; do
    log_file=$(mktemp)
    if [ "$pass" = data ]; then
      rclone copy -c -v "$src" "$dest" \
        --filter "- *.csi" --filter "- *.tbi" --filter "- *.part" \
        --filter "+ $glob" --filter "- *" \
        --s3-storage-class INTELLIGENT_TIERING 2>&1 | tee "$log_file" >&2
    else
      rclone copy -c -v "$src" "$dest" \
        --filter "+ $glob.csi" --filter "+ $glob.tbi" --filter "- *" \
        --header-upload "Cache-Control: no-cache" \
        --s3-storage-class INTELLIGENT_TIERING 2>&1 | tee "$log_file" >&2
    fi
    if [ "${PIPESTATUS[0]}" -ne 0 ]; then
      echo "rclone_copy_with_indexes: $pass copy to $dest failed" >&2
      rm -f "$log_file"
      return 1
    fi
    total=$((total + $(count_rclone_changes "$log_file")))
    rm -f "$log_file"
  done
  echo "$total"
}
export -f rclone_copy_with_indexes

# Creates a directory if it doesn't exist.
#
# A symlink that does not resolve to a directory is replaced by a real one.
# hgdownload publishes several golden-path assemblies as symlinks (cb1 ->
# cbJul2002), and one of those landing in the downloads tree leaves a dangling
# link that `mkdir -p` refuses with "File exists" on every later run. Dropping
# the link cannot lose data -- only the link is removed, never its target, and a
# link that does resolve to a directory is left alone.
ensure_dir() {
  if [ -L "$1" ] && [ ! -d "$1" ]; then
    echo "ensure_dir: replacing dangling symlink $1 -> $(readlink "$1")" >&2
    rm -f "$1"
  fi
  mkdir -p "$1"
}
export -f ensure_dir

# hgdownload answers a burst by refusing this host for hours (2026-11-30, and
# from 2026-12-09 22:28 for more than 16 hours), and every request while it
# refuses prolongs the block. The mark's mtime is when something last found it
# refusing; it lives outside any checkout so every run, worktree and agent on
# this machine sees it, and hubtools' pacer reads and writes the same file.
export HGDOWNLOAD_BACKOFF_FILE="${HGDOWNLOAD_BACKOFF_FILE:-${XDG_STATE_HOME:-$HOME/.local/state}/jb2hubs/hgdownload-refused}"
HGDOWNLOAD_PROBE_URL=https://hgdownload.soe.ucsc.edu/goldenPath/hg38/bigZips/md5sum.txt

mark_hgdownload_refusing() {
  mkdir -p "$(dirname "$HGDOWNLOAD_BACKOFF_FILE")"
  touch "$HGDOWNLOAD_BACKOFF_FILE"
}
export -f mark_hgdownload_refusing

# Whether hgdownload was found refusing within the last hour, so nothing should
# ask it anything.
hgdownload_resting() {
  [ -n "$(find "$HGDOWNLOAD_BACKOFF_FILE" -mmin -60 2>/dev/null)" ]
}
export -f hgdownload_resting

# Whether this run may talk to hgdownload. With no mark, yes without asking;
# within an hour of one, no without asking; after that, one HEAD decides and
# clears or renews the mark. A run while it refuses costs at most that HEAD.
hgdownload_answering() {
  if [ ! -e "$HGDOWNLOAD_BACKOFF_FILE" ]; then
    true
  elif hgdownload_resting; then
    false
  elif curl -fsSI --connect-timeout 20 --max-time 30 -o /dev/null "$HGDOWNLOAD_PROBE_URL"; then
    rm -f "$HGDOWNLOAD_BACKOFF_FILE"
  else
    mark_hgdownload_refusing
    false
  fi
}
export -f hgdownload_answering

# Touches the mark when <url> is hgdownload's and the exit status of the tool
# that asked for it says no answer came: the connection was refused, dropped or
# stalled. Any HTTP status is an answer, so a 404, 410 or 5xx never counts, and
# neither does a body cut short (curl 18). wget has one status for every network
# failure, a failed DNS lookup included. Call it once a reader's own retries are
# used up; reporting the failure stays with the caller.
# Usage: note_hgdownload_refusal <url> <curl|wget|rsync> <exit status>
note_hgdownload_refusal() {
  [[ "$1" =~ ^(https?|rsync)://hgdownload[^/]*\.ucsc\.edu/ ]] || return 0
  case "$2 $3" in
  # connect, timeout, TLS handshake, empty reply, reset
  "curl 7" | "curl 28" | "curl 35" | "curl 52" | "curl 56") ;;
  # network, TLS handshake
  "wget 4" | "wget 5") ;;
  # socket, stream closed, timeout, connect timeout
  "rsync 10" | "rsync 12" | "rsync 30" | "rsync 35") ;;
  *) return 0 ;;
  esac
  echo "hgdownload did not answer ($2 exit $3 on $1); asking it nothing for an hour" >&2
  mark_hgdownload_refusing
}
export -f note_hgdownload_refusal

# Exit 24 means files vanished mid-transfer, which a live tree produces
# routinely; every other nonzero code is a failure. One that says hgdownload did
# not answer touches the mark.
rsync_ok() {
  local rc=0 arg
  rsync "$@" || rc=$?
  for arg in "$@"; do
    note_hgdownload_refusal "$arg" rsync "$rc"
  done
  [ "$rc" -eq 0 ] || [ "$rc" -eq 24 ]
}
export -f rsync_ok

# Copies the paths listed in <list> from <src> to <dest> in chunks of 4,000,
# because rsync's --files-from is quadratic in list length
# (listUpstreamHubs.sh). A path gone upstream is skipped. Returns the number of
# chunks that failed, which includes those left once hgdownload stops answering.
# Usage: rsync_files_from_chunked <list> <src> <dest> || failed=$?
rsync_files_from_chunked() {
  local list="$1" src="$2" dest="$3" work chunk failed=0
  [ -s "$list" ] || return 0
  work=$(mktemp -d)
  split -l 4000 "$list" "$work/c"
  for chunk in "$work"/c*; do
    if [[ "$src" == rsync://hgdownload* ]] && hgdownload_resting ||
      ! rsync_ok --timeout=600 -t --ignore-missing-args --files-from="$chunk" "$src" "$dest"; then
      failed=$((failed + 1))
    fi
  done
  rm -rf "$work"
  return "$failed"
}
export -f rsync_files_from_chunked

# Reports how many days ago a stamp file was touched, assigning it to the named
# variable. Returns non-zero when the stamp does not exist, so callers can treat
# "never run" and "run recently" distinctly.
# Usage: if stamp_age_days age "$stamp" && [ "$age" -lt 30 ]; then ...
stamp_age_days() {
  local -n _stamp_age_out=$1
  if [ ! -f "$2" ]; then
    return 1
  fi
  _stamp_age_out=$((($(date +%s) - $(stat -c %Y "$2")) / 86400))
}
export -f stamp_age_days

# Decides whether to hand an NCBI GFF to the downloader, given the local file
# whose existence proves the last fetch ran to completion. Returns 0 (fetch)
# when FETCH_UPDATES is set or that file is missing, else 1. This is the
# FETCH_UPDATES half of the control plane, as needs_rebuild below is the
# REPROCESS half.
#
# It is shared because both pipelines make this exact decision — genark's
# downloadNcbiGff.sh once per url while it builds its queue, ucsc's once per db
# — and neither could see the other drift. What differs stays with each caller,
# deliberately outside the gate:
#
#   - The witness file. genark names the download itself; ucsc names the .csi,
#     because its fetch also sorts, bgzips and indexes, and a run that died
#     mid-derivation leaves a .gff.gz no index answers for. Accepting that
#     .gff.gz as proof would ship an unindexable file indefinitely.
#   - What FETCH_UPDATES then does. genark hands the url to `curl -z`, a
#     conditional revalidation that re-pulls only when Last-Modified moved;
#     ucsc re-downloads outright, `datasets download` having no conditional
#     form. Both are "re-pull upstream NCBI GFFs", as --help says.
#
# Sets a status and prints nothing, so it is safe as an `if` condition under
# `set -e`, in a command substitution, and inside an exported parallel job.
# Usage: if needs_gff_fetch "$gff.csi"; then ...; fi
needs_gff_fetch() {
  if [ -n "${FETCH_UPDATES:-}" ] || [ ! -f "$1" ]; then
    return 0
  fi
  return 1
}
export -f needs_gff_fetch

# Deterministic content hash of a source tree: the code a derived output is a
# function of, as opposed to the data it was derived from. needs_rebuild covers
# the data half of that; this covers the half an incremental build otherwise
# cannot see, so a converter change invalidates outputs built by the old one.
#
# Hashes every regular file under the given paths, keyed by path relative to
# `root`, so the same tree at a different checkout location hashes the same
# while a rename inside it does not. `*.test.*` is excluded: a test cannot
# change what a build emits. A path that does not exist is an error rather than
# an empty contribution -- a caller whose source layout moved must fail loudly
# instead of quietly dropping that tree from the stamp and calling stale output
# fresh.
# Usage: hash=$(source_tree_hash <root> <path-relative-to-root>...)
source_tree_hash() {
  local root="$1"
  shift
  local p
  for p in "$@"; do
    if [ ! -e "$root/$p" ]; then
      echo "source_tree_hash: no such path: $root/$p" >&2
      return 1
    fi
  done
  (
    cd "$root" || exit 1
    find "$@" -type f ! -name '*.test.*' -print0 | sort -z | xargs -0 -r xxhsum -H3 2>/dev/null
  ) | stdin_xxh3
}
export -f source_tree_hash

# Renders one stamp comparison for --explain. Three states, because the third is
# the one people misread: an ABSENT stamp bootstraps -- it records the current
# hash and re-derives nothing -- which looks identical to "unchanged" in every
# log line this pipeline writes, and is why a first run after a converter change
# can quietly ship the old outputs.
#
# It renders; it does not decide. The caller has already made the decision (into
# REDERIVE, or MODE) by the time it calls this, and passes the consequence in as
# text. A second copy of the comparison here would be a second source of truth
# for the question --explain exists to answer, and could disagree with the run
# it is describing -- which is exactly the failure mode, one level up.
#
# Usage: explain_stamp <label> <current-hash> <stamp-file> <consequence-if-changed>
explain_stamp() {
  local label="$1" current="$2" stamp_file="$3" consequence="$4" stored
  stored=$(cat "$stamp_file" 2>/dev/null || echo "")
  if [ -z "$stored" ]; then
    printf '  %-18s no stamp yet at %s\n' "$label:" "$stamp_file"
    printf '  %-18s bootstraps: records %s, re-derives nothing\n' "" "$current"
  elif [ "$stored" = "$current" ]; then
    printf '  %-18s unchanged (%s)\n' "$label:" "$current"
  else
    printf '  %-18s CHANGED %s -> %s\n' "$label:" "$stored" "$current"
    printf '  %-18s %s\n' "" "$consequence"
  fi
}
export -f explain_stamp
