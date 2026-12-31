#!/bin/bash
#
# lib/common.test.sh
#
# Tests for helpers in lib/common.sh: parse_flags,
# needs_gff_fetch, needs_rebuild / save_rebuild_stamp, source_tree_hash,
# rclone_sync_with_indexes, rclone_copy_with_indexes, assert_rclone_hasher,
# ensure_dir, assert_bgzip_toolchain, run_parallel_reporting, begin_upload,
# note_hgdownload_refusal and rsync_files_from_chunked.
# Run: ./lib/common.test.sh
#

set -uo pipefail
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

# --- parse_flags ---

USAGE="Usage: fake [OPTIONS]"
handle_flag() {
  case "$1" in
  --extra) EXTRA=true ;;
  *) return 1 ;;
  esac
}

# Each case runs in a subshell: parse_flags exits the shell on --help and on an
# unknown flag, and exports REPROCESS.
probe_flags() (
  PROCESS_ALL=false EXTRA=false EXPLAIN=false
  parse_flags "$@"
  echo "all=$PROCESS_ALL extra=$EXTRA reprocess=${REPROCESS:-} explain=$EXPLAIN"
)

check "no flags leaves everything off" "all=false extra=false reprocess= explain=false" "$(probe_flags)"
check "--all sets PROCESS_ALL" "all=true extra=false reprocess= explain=false" "$(probe_flags --all)"
check "--reprocess-all implies --all" "all=true extra=false reprocess=true explain=false" "$(probe_flags --reprocess-all)"
check "script-specific flags reach handle_flag" "all=false extra=true reprocess= explain=false" "$(probe_flags --extra)"
check "flags compose" "all=true extra=true reprocess=true explain=false" "$(probe_flags --extra --reprocess-all)"

# --explain is orthogonal: it reports on whatever the other flags select, so it
# must not imply or suppress any of them.
check "--explain sets EXPLAIN alone" "all=false extra=false reprocess= explain=true" "$(probe_flags --explain)"
check "--explain composes with --reprocess-all" "all=true extra=false reprocess=true explain=true" \
  "$(probe_flags --reprocess-all --explain)"

(probe_flags --nope) >/dev/null 2>&1
check "unknown flag exits non-zero" "1" "$?"
check "unknown flag reports on stderr" "Unknown option: --nope" \
  "$( (probe_flags --nope) 2>&1 >/dev/null | head -1)"

help_out=$( (probe_flags --help) 2>/dev/null)
check "--help prints the caller's usage" "Usage: fake [OPTIONS]" "$(echo "$help_out" | head -1)"
case "$help_out" in
*--reprocess-all*FETCH_UPDATES*)
  echo "ok   - --help appends the shared flag and env-var help"
  ;;
*)
  echo "FAIL - --help omitted the shared help block"
  fail=1
  ;;
esac

unset -f handle_flag
unset USAGE

# --- needs_gff_fetch ---
# The witness is whatever file proves the caller's last fetch finished: the
# download itself in genark, the .csi in ucsc, where bgzip and tabix follow it.

gf=$(mktemp -d)
witness="$gf/hg38.gff.gz.csi"

if needs_gff_fetch "$witness"; then echo "ok   - fetch when the witness is missing"; else
  echo "FAIL - fetch when the witness is missing"
  fail=1
fi

touch "$witness"
if needs_gff_fetch "$witness"; then
  echo "FAIL - skip when the witness exists"
  fail=1
else echo "ok   - skip when the witness exists"; fi

# FETCH_UPDATES re-pulls a GFF we already hold: NCBI can re-annotate in place
# under the same accession, which nothing local would otherwise notice.
if FETCH_UPDATES=1 needs_gff_fetch "$witness"; then echo "ok   - fetch when FETCH_UPDATES set"; else
  echo "FAIL - fetch when FETCH_UPDATES set"
  fail=1
fi

# Status only: a caller reading it inside a command substitution gets nothing.
check "the gate prints nothing" "" "$(FETCH_UPDATES=1 needs_gff_fetch "$witness" 2>&1)"

# set -e is the mode both downloaders run under, and a skip is the common case.
check "a skip does not abort a set -e caller" "skip" "$(
  set -e
  if needs_gff_fetch "$witness"; then echo fetch; else echo skip; fi
)"

# Exported, so the parallel jobs both downloaders export can call it.
check "the gate is exported to child shells" "fetch" \
  "$(bash -c 'if needs_gff_fetch /nonexistent/gff.gz.csi; then echo fetch; else echo skip; fi')"

rm -rf "$gf"

# --- needs_rebuild / save_rebuild_stamp ---

rb=$(mktemp -d)
src="$rb/in.txt.gz"
out="$rb/out.bed.gz"
hash="$rb/out.hash"
printf 'aaaa' >"$src" # 4-byte source

# No output yet -> needs rebuild.
if needs_rebuild "$out" "$src" "$hash"; then echo "ok   - rebuild when output missing"; else
  echo "FAIL - rebuild when output missing"
  fail=1
fi

# Output + matching stamp -> no rebuild. The output has to have content: an
# empty one is what a derivation that exited 0 without producing anything leaves
# behind, and save_rebuild_stamp refuses to stamp that (tested at the end).
printf 'derived' >"$out"
save_rebuild_stamp "$out" "$src" "$hash"
if needs_rebuild "$out" "$src" "$hash"; then
  echo "FAIL - skip when stamp matches"
  fail=1
else echo "ok   - skip when stamp matches"; fi

# Source changes size -> needs rebuild.
printf 'aaaaaaaa' >"$src"
if needs_rebuild "$out" "$src" "$hash"; then echo "ok   - rebuild when source size changes"; else
  echo "FAIL - rebuild when source size changes"
  fail=1
fi

# Same byte size but different content -> needs rebuild. Byte-size stamping
# missed this; the XXH3 content hash catches it.
printf 'bbbbbbbb' >"$src"
save_rebuild_stamp "$out" "$src" "$hash"
printf 'cccccccc' >"$src" # still 8 bytes, different content
if needs_rebuild "$out" "$src" "$hash"; then echo "ok   - rebuild when content changes at identical size"; else
  echo "FAIL - rebuild when content changes at identical size"
  fail=1
fi

# REPROCESS forces rebuild even when the stamp matches.
save_rebuild_stamp "$out" "$src" "$hash"
if REPROCESS=1 needs_rebuild "$out" "$src" "$hash"; then echo "ok   - rebuild when REPROCESS set"; else
  echo "FAIL - rebuild when REPROCESS set"
  fail=1
fi

# Missing hash file -> needs rebuild.
rm -f "$hash"
if needs_rebuild "$out" "$src" "$hash"; then echo "ok   - rebuild when hash file missing"; else
  echo "FAIL - rebuild when hash file missing"
  fail=1
fi

# REDERIVE forces a rebuild even when the source stamp matches: the stamp tracks
# the source data only, so it cannot see a change in the code deriving the file.
# Skipping here is what left dm6/droPer1's gff.gz holding raw carriage returns
# after encodeGffAttribute was fixed, since their tables had not moved.
printf 'stable' >"$src"
save_rebuild_stamp "$out" "$src" "$hash"
if needs_rebuild "$out" "$src" "$hash"; then
  echo "FAIL - skip when stamp matches and REDERIVE unset"
  fail=1
else
  echo "ok   - skip when stamp matches and REDERIVE unset"
fi
if REDERIVE=1 needs_rebuild "$out" "$src" "$hash"; then echo "ok   - rebuild when REDERIVE set"; else
  echo "FAIL - rebuild when REDERIVE set"
  fail=1
fi

# A gene track reads its table and the NCBI GFF, so either one moving rebuilds
# it, and so does a source joining the list.
extra="$rb/genomic.gff.gz"
printf 'gff' >"$extra"
if needs_rebuild "$out" "$src" "$hash" "$extra"; then echo "ok   - rebuild when a source is added"; else
  echo "FAIL - rebuild when a source is added"
  fail=1
fi
save_rebuild_stamp "$out" "$src" "$hash" "$extra"
if needs_rebuild "$out" "$src" "$hash" "$extra"; then
  echo "FAIL - skip when every source matches"
  fail=1
else echo "ok   - skip when every source matches"; fi
printf 'gff2' >"$extra"
if needs_rebuild "$out" "$src" "$hash" "$extra"; then echo "ok   - rebuild when a later source changes"; else
  echo "FAIL - rebuild when a later source changes"
  fail=1
fi

# --- save_rebuild_stamp refuses to stamp an output that was not produced ---
#
# The stamp means "this derivation is done", and nothing used to check that the
# thing it was supposed to derive exists. A recipe that exits 0 having written
# nothing would be recorded as done and skipped by every later run -- the
# durable half of the failure, since the missing file is then named by a config
# forever and no rebuild is ever attempted. Both shapes are the same bug: an
# absent output, and a zero-byte one from a redirect whose producer wrote
# nothing.
missing="$rb/never-written.bed.gz"
mstamp="$rb/never-written.hash"
if save_rebuild_stamp "$missing" "$src" "$mstamp" 2>/dev/null; then
  echo "FAIL - refuse to stamp a missing output"
  fail=1
else echo "ok   - refuse to stamp a missing output"; fi
check "no stamp file written for a missing output" "absent" \
  "$([ -f "$mstamp" ] && echo present || echo absent)"

: >"$missing" # zero bytes: the redirect ran, the producer wrote nothing
if save_rebuild_stamp "$missing" "$src" "$mstamp" 2>/dev/null; then
  echo "FAIL - refuse to stamp an empty output"
  fail=1
else echo "ok   - refuse to stamp an empty output"; fi
check "no stamp file written for an empty output" "absent" \
  "$([ -f "$mstamp" ] && echo present || echo absent)"

# The refusal has to leave the next run rebuilding rather than skipping, which
# is the whole point of not writing the stamp.
if needs_rebuild "$missing" "$src" "$mstamp"; then
  echo "ok   - a refused stamp leaves the output needing a rebuild"
else
  echo "FAIL - a refused stamp leaves the output needing a rebuild"
  fail=1
fi

# It says which output it refused on: the caller is a parallel job over
# thousands of files, so a bare failure is not findable. Captured rather than
# piped -- under `set -o pipefail` the pipeline would take this function's
# deliberate non-zero status, not grep's.
refusal=$(save_rebuild_stamp "$missing" "$src" "$mstamp" 2>&1 || true)
check "the refusal names the output" "yes" \
  "$(echo "$refusal" | grep -q "never-written.bed.gz" && echo yes || echo no)"
check "the refusal names the stamp it withheld" "yes" \
  "$(echo "$refusal" | grep -q "never-written.hash" && echo yes || echo no)"

rm -rf "$rb"

# --- explain_stamp ---
#
# The three states, and specifically that an absent stamp reports as a bootstrap
# rather than as "unchanged". Conflating those two is the misreading --explain
# exists to prevent: a bootstrapping stamp re-derives nothing, which is correct,
# but is indistinguishable from a clean incremental run in every line the
# pipeline otherwise logs.
es=$(mktemp -d)
es_stamp="$es/.pipeline_hash"

check "absent stamp reports a bootstrap" "yes" \
  "$(explain_stamp code abc123 "$es_stamp" 'consequence' | grep -q bootstraps && echo yes || echo no)"
check "absent stamp does not report unchanged" "no" \
  "$(explain_stamp code abc123 "$es_stamp" 'consequence' | grep -q unchanged && echo yes || echo no)"

printf 'abc123\n' >"$es_stamp"
check "matching stamp reports unchanged" "yes" \
  "$(explain_stamp code abc123 "$es_stamp" 'consequence' | grep -q 'unchanged (abc123)' && echo yes || echo no)"
check "matching stamp does not print the consequence" "no" \
  "$(explain_stamp code abc123 "$es_stamp" 'every hub is stale' | grep -q 'every hub is stale' && echo yes || echo no)"

printf 'old999\n' >"$es_stamp"
check "differing stamp reports the transition" "yes" \
  "$(explain_stamp code abc123 "$es_stamp" 'consequence' | grep -q 'CHANGED old999 -> abc123' && echo yes || echo no)"
check "differing stamp prints the caller's consequence" "yes" \
  "$(explain_stamp code abc123 "$es_stamp" 'every hub is stale' | grep -q 'every hub is stale' && echo yes || echo no)"

# It reports; it must never write. A --explain that stamped would make the run
# it just described unnecessary.
check "explain_stamp does not touch the stamp" "old999" "$(cat "$es_stamp")"

rm -rf "$es"

# --- ensure_dir ---
#
# hgdownload's goldenPath tree publishes cb1 as a symlink to cbJul2002, and the
# copy of it that reached the downloads directory was dangling, so every run's
# `mkdir -p` died with "File exists" before cb1 could sync.

ed=$(mktemp -d)
ln -s missing-target "$ed/dangling"
ensure_dir "$ed/dangling" 2>/dev/null
check "dangling symlink becomes a directory" "yes" \
  "$([ -d "$ed/dangling" ] && [ ! -L "$ed/dangling" ] && echo yes || echo no)"

mkdir -p "$ed/real"
echo keep >"$ed/real/file"
ln -s real "$ed/link"
ensure_dir "$ed/link"
check "symlink to a directory is left alone" "yes" \
  "$([ -L "$ed/link" ] && [ -f "$ed/real/file" ] && echo yes || echo no)"

ensure_dir "$ed/fresh/nested"
check "missing path is created" "yes" "$([ -d "$ed/fresh/nested" ] && echo yes || echo no)"

echo file >"$ed/plain"
ensure_dir "$ed/plain" 2>/dev/null
check "a plain file is not replaced" "1" "$?"

rm -rf "$ed"

# --- rclone_sync_with_indexes ---
# Stub rclone so the test is hermetic. count_rclone_changes counts one line per
# changed object; the helper runs rclone twice (data phase + index phase), so the
# reported total is double the stub's per-call count. stdout must be exactly that
# total, with verbose rclone output kept off stdout.
rc=$(mktemp -d)
cat >"$rc/rclone" <<'STUB'
#!/bin/bash
echo "2024/01/01 INFO  : file1.gz: Copied (new)"
echo "2024/01/01 INFO  : file2.gz: Copied (replaced existing)"
echo "2024/01/01 INFO  : old.gz: Deleted"
echo "verbose noise that must not reach stdout" >&2
STUB
chmod +x "$rc/rclone"

out=$(PATH="$rc:$PATH" rclone_sync_with_indexes src: dest: --exclude '*.hash' 2>/dev/null)
check "rclone_sync_with_indexes sums data+index changes" 6 "$out"

cat >"$rc/rclone" <<'STUB'
#!/bin/bash
echo "2024/01/01 INFO  : There was nothing to transfer"
STUB
chmod +x "$rc/rclone"

out=$(PATH="$rc:$PATH" rclone_sync_with_indexes src: dest: 2>/dev/null)
check "rclone_sync_with_indexes reports 0 when nothing changed" 0 "$out"

# --- assert_rclone_hasher ---
mkdir -p "$rc/old" "$rc/new" "$rc/home/.local/bin"
# shellcheck disable=SC2016 # the stub's $1 is its own argument
printf '#!/bin/bash\n[ "$1" = version ] && echo "rclone v1.53.3" || echo "  crypt  Encrypt"\n' >"$rc/old/rclone"
printf '#!/bin/bash\necho "  hasher  Better checksums for other remotes"\n' >"$rc/new/rclone"
chmod +x "$rc/old/rclone" "$rc/new/rclone"
cp "$rc/new/rclone" "$rc/home/.local/bin/rclone"
(PATH="$rc/new:$PATH" assert_rclone_hasher 2>/dev/null)
check "assert_rclone_hasher passes an rclone with hasher" 0 "$?"
msg=$(PATH="$rc/old:$PATH" HOME="$rc/home" assert_rclone_hasher 2>&1)
check "assert_rclone_hasher refuses an rclone without hasher" 1 "$?"
case "$msg" in
*"v1.53.3"*"has no hasher"*"$rc/home/.local/bin/rclone has it"*) echo "ok   - assert_rclone_hasher names the version and the rclone that has it" ;;
*)
  echo "FAIL - assert_rclone_hasher message (got '$msg')"
  fail=1
  ;;
esac

cat >"$rc/rclone" <<STUB
#!/bin/bash
echo "\$*" >>"$rc/args"
STUB
chmod +x "$rc/rclone"
PATH="$rc:$PATH" rclone_sync_with_indexes src: dest: >/dev/null 2>&1
check "both passes exclude a killed write's .tmp.* files" "2" \
  "$(grep -c -e '.tmp.\*' "$rc/args")"
check "the index pass filters in order, never mixing --include and --exclude" "1" \
  "$(grep -c -e '--filter - .tmp.\* --filter + \*.csi --filter + \*.tbi --filter + \*.ix --filter + \*.ixx --filter - \*' "$rc/args")"
check "the data pass leaves both halves of a trix pair to the index pass" "1" \
  "$(grep -c -e '--exclude \*.ix --exclude \*.ixx' "$rc/args")"
rm -f "$rc/args"

# A failed data pass must fail the call and must not start the index pass: new
# indexes over old data is the "invalid bgzf header" state.
cat >"$rc/rclone" <<STUB
#!/bin/bash
echo "\$*" >>"$rc/calls"
[[ "\$*" == *'+ *.csi'* ]] || exit 1
STUB
chmod +x "$rc/rclone"
out=$(PATH="$rc:$PATH" rclone_sync_with_indexes src: dest: 2>/dev/null)
check "a failed data sync fails the call" "1:" "$?:$out"
check "a failed data sync skips the index sync" 1 "$(wc -l <"$rc/calls")"

rm -f "$rc/calls"
cat >"$rc/rclone" <<STUB
#!/bin/bash
[[ "\$*" == *'+ *.csi'* ]] && exit 1
echo "2024/01/01 INFO  : file1.gz: Copied (new)"
STUB
chmod +x "$rc/rclone"
out=$(PATH="$rc:$PATH" rclone_sync_with_indexes src: dest: 2>/dev/null)
check "a failed index sync fails the call" "1:" "$?:$out"

# The callers' own shape: under set -e the assignment must abort the script.
out=$(PATH="$rc:$PATH" bash -c 'set -e; source "$1"; c=$(rclone_sync_with_indexes s: d:); echo "reached $c"' _ "$(dirname "$0")/common.sh" 2>/dev/null)
check "a failed sync aborts a set -e caller" "" "$out"

# --- keep_replaced ---
# check marks one object that differs, one the source lacks, one new and one the same
cat >"$rc/rclone" <<STUB
#!/bin/bash
echo "\$*" >>"$rc/calls"
if [ "\$1" = check ]; then
  while [ \$# -gt 0 ]; do [ "\$1" = --combined ] && printf '%b' "\${CHECK_LINES:-}" >"\$2"; shift; done
  exit 1
fi
if [ "\$1" = copy ]; then cat "\$3" >"$rc/kept"; exit "\${COPY_RC:-0}"; fi
STUB
chmod +x "$rc/rclone"
lines='* hg38/a b.gz\n- hg38/old.gz\n+ hg38/new.gz\n= hg38/same.gz\n'
keep() { rm -f "$rc/calls" "$rc/kept"; CHECK_LINES="$lines" PATH="$rc:$PATH" REPLACED_STAMP=T keep_replaced "$@" 2>/dev/null; }

keep src: r:bucket/ucsc '*-' --exclude '*.hash'
check "keep_replaced keeps what differs and what the source lacks" "0:hg38/a b.gz hg38/old.gz" "$?:$(paste -sd' ' "$rc/kept")"
check "keep_replaced copies to a folder for the run" 1 "$(grep -c -- 'copy .* r:bucket/ucsc r:bucket/replaced/T/ucsc ' "$rc/calls")"
check "keep_replaced passes the filters on" 1 "$(grep -c -- 'check .*--exclude \*.hash' "$rc/calls")"
keep src: r:bucket/ucsc '*' --one-way
check "keep_replaced for a copy leaves what the source lacks" "hg38/a b.gz" "$(cat "$rc/kept")"
KEEP_REPLACED=0 keep src: r:bucket/ucsc '*-'
check "KEEP_REPLACED=0 asks for nothing" "0:no" "$?:$([ -e "$rc/calls" ] && echo yes || echo no)"
COPY_RC=1 keep src: r:bucket/ucsc '*-'
check "a failed copy fails keep_replaced" 1 "$?"
lines='! hg38/a.gz\n* hg38/b.gz\n' keep src: r:bucket/ucsc '*-'
check "an object that could not be compared fails keep_replaced" "1:no" "$?:$([ -e "$rc/kept" ] && echo yes || echo no)"
lines='' keep src: r:bucket/ucsc '*-'
check "a check that said nothing fails keep_replaced" 1 "$?"
rm -f "$rc/calls"
CHECK_LINES='' PATH="$rc:$PATH" rclone_sync_with_indexes src: r:bucket/ucsc >/dev/null 2>&1
check "a failed keep_replaced stops the sync" "1:0" "$?:$(grep -c '^sync' "$rc/calls")"

# --- rclone_copy_with_indexes ---
cat >"$rc/rclone" <<'STUB'
#!/bin/bash
echo "2024/01/01 INFO  : file1.gz: Copied (new)"
echo "verbose noise that must not reach stdout" >&2
STUB
chmod +x "$rc/rclone"
out=$(PATH="$rc:$PATH" rclone_copy_with_indexes src: dest: "v2.*" 2>/dev/null)
check "rclone_copy_with_indexes sums data+index changes" 2 "$out"

rm -f "$rc/calls"
cat >"$rc/rclone" <<STUB
#!/bin/bash
echo "\$*" >>"$rc/calls"
exit 1
STUB
chmod +x "$rc/rclone"
out=$(PATH="$rc:$PATH" rclone_copy_with_indexes src: dest: "v2.*" 2>/dev/null)
check "a failed data copy fails the call" "1:" "$?:$out"
check "a failed data copy skips the index copy" 1 "$(wc -l <"$rc/calls")"
check "the data copy is scoped to the glob" 1 "$(grep -c -- "+ v2.\*" "$rc/calls")"

rm -rf "$rc"

# --- write_indexed_gz_from ---
wg=$(mktemp -d)
write_indexed_gz_from "$wg/t.bed.gz" bed printf 'chr1\t1\t5\ta\nchr1\t10\t20\tb\n'
check "write_indexed_gz_from writes the data and its index" "2 yes" \
  "$(bgzip -dc "$wg/t.bed.gz" | wc -l | tr -d ' ') $([ -s "$wg/t.bed.gz.csi" ] && echo yes)"
ln "$wg/t.bed.gz" "$wg/link.bed.gz"
before=$(md5sum <"$wg/t.bed.gz")
# Unsorted input: tabix refuses, and the previous pair must survive intact.
write_indexed_gz_from "$wg/t.bed.gz" bed printf 'chr1\t10\t20\tb\nchr1\t1\t5\ta\n' 2>/dev/null
check "a tabix refusal fails the call" 1 "$?"
check "a tabix refusal keeps the previous data" "$before" "$(md5sum <"$wg/t.bed.gz")"
check "a tabix refusal leaves no temp files" "link.bed.gz t.bed.gz t.bed.gz.csi" \
  "$(find "$wg" -mindepth 1 -printf "%f\n" | sort | paste -sd " ")"
write_indexed_gz_from "$wg/t.bed.gz" bed printf 'chr1\t1\t5\tc\n'
check "a rewrite does not write through a hard link" "$before" "$(md5sum <"$wg/link.bed.gz")"
touch -d '2001-01-01' "$wg/t.bed.gz"
write_indexed_gz_from "$wg/t.bed.gz" bed printf 'chr1\t1\t5\tc\n'
check "an identical rewrite keeps the installed file's mtime" "2001-01-01" \
  "$(date -r "$wg/t.bed.gz" +%F)"
check "an identical rewrite leaves no temp files" "link.bed.gz t.bed.gz t.bed.gz.csi" \
  "$(find "$wg" -mindepth 1 -printf "%f\n" | sort | paste -sd " ")"

write_indexed_gz_from "$wg/t.bed.gz" bed printf 'chr1\t1\t5\tnew\n'
check "write_indexed_gz_from installs a successful producer's output" "new" \
  "$(bgzip -dc "$wg/t.bed.gz" | cut -f4)"
before=$(md5sum <"$wg/t.bed.gz")
partial_producer=(bash -c "printf 'chr1\t1\t5\tpartial\n'; exit 3")
write_indexed_gz_from "$wg/t.bed.gz" bed "${partial_producer[@]}"
check "a failing producer fails the call" 1 "$?"
check "a failing producer keeps the previous data" "$before" "$(md5sum <"$wg/t.bed.gz")"
check "a failing producer leaves no temp files" "link.bed.gz t.bed.gz t.bed.gz.csi" \
  "$(find "$wg" -mindepth 1 -printf "%f\n" | sort | paste -sd " ")"
write_indexed_gz_from "$wg/fresh.bed.gz" bed "${partial_producer[@]}"
check "a failing producer installs nothing new" "no" "$([ -e "$wg/fresh.bed.gz" ] && echo yes || echo no)"
# Every caller runs under errexit, which this suite does not
bash -c 'set -euo pipefail; write_indexed_gz_from "$1" bed false' _ "$wg/fresh.bed.gz"
check "a failing producer fails a caller under errexit" 1 "$?"
check "and leaves no temp file there" "" "$(find "$wg" -name '.tmp.*')"
rm -rf "$wg"

# --- source_tree_hash ---
# This is the stamp that makes a converter change invalidate built configs, so
# every property below is load-bearing: a miss ships stale output silently, and
# a spurious change reprocesses hundreds of assemblies for nothing.
st=$(mktemp -d)
mkdir -p "$st/src/nested" "$st/data"
echo one >"$st/src/a.ts"
echo two >"$st/src/nested/b.ts"
echo three >"$st/data/c.json"

base=$(source_tree_hash "$st" src data)
check "stable across runs" "$base" "$(source_tree_hash "$st" src data)"

# The whole point: an edit anywhere in the tree changes the hash.
echo edited >"$st/src/nested/b.ts"
if [[ "$base" != "$(source_tree_hash "$st" src data)" ]]; then
  echo "ok   - content edit changes the hash"
else
  echo "FAIL - content edit changes the hash"
  fail=1
fi
echo two >"$st/src/nested/b.ts"
check "reverting an edit restores the hash" "$base" "$(source_tree_hash "$st" src data)"

# Paths are hashed too, so moving a file is a change even when no byte of any
# file differs -- which for a converter it is.
mv "$st/src/a.ts" "$st/src/renamed.ts"
if [[ "$base" != "$(source_tree_hash "$st" src data)" ]]; then
  echo "ok   - rename changes the hash"
else
  echo "FAIL - rename changes the hash"
  fail=1
fi
mv "$st/src/renamed.ts" "$st/src/a.ts"

# Tests cannot change what a build emits; reprocessing every assembly because a
# test file moved would be pure cost.
echo t >"$st/src/a.test.ts"
check "test files are excluded" "$base" "$(source_tree_hash "$st" src data)"
rm "$st/src/a.test.ts"

# Keyed on paths relative to the root, so a different checkout location (or the
# same tree copied elsewhere) produces the same stamp.
st2=$(mktemp -d)
cp -r "$st/src" "$st/data" "$st2/"
check "same tree at another path hashes the same" "$base" "$(source_tree_hash "$st2" src data)"
rm -rf "$st2"

# A path that does not exist must fail loudly. Silently contributing nothing is
# how a renamed source directory would drop out of the stamp and start shipping
# stale configs again.
if source_tree_hash "$st" src nonexistent >/dev/null 2>&1; then
  echo "FAIL - missing path is an error"
  fail=1
else
  echo "ok   - missing path is an error"
fi

# An empty tree still yields a hash rather than an empty string (an empty stamp
# would compare equal to a missing stamp file).
mkdir -p "$st/empty"
if [[ -n "$(source_tree_hash "$st" empty)" ]]; then
  echo "ok   - empty tree still yields a hash"
else
  echo "FAIL - empty tree still yields a hash"
  fail=1
fi

rm -rf "$st"

# --- stdin_xxh3 ---

fake_xxh=$(mktemp -d)
for format in '0.8.1:XXH3 (stdin) = 0123456789abcdef' '0.8.2:XXH3_0123456789abcdef  stdin' 'plain:0123456789abcdef  stdin'; do
  printf '#!/bin/sh\ncat >/dev/null\necho "%s"\n' "${format#*:}" >"$fake_xxh/xxhsum"
  chmod +x "$fake_xxh/xxhsum"
  check "stdin_xxh3 reads xxhsum's ${format%%:*} output" "0123456789abcdef" \
    "$(echo hi | PATH="$fake_xxh:$PATH" stdin_xxh3)"
done
rm -rf "$fake_xxh"

check "--configs-only refuses --all" "1" "$( (PROCESS_ALL=false EXPLAIN=false parse_flags --configs-only --all) >/dev/null 2>&1; echo $?)"

# --- run_parallel_reporting / _report_parallel_joblog ---
# The reporting half is tested against synthetic job logs, so it runs whether or
# not GNU parallel is installed; the end-to-end case below needs the real thing.
pj=$(mktemp -d)
joblog="$pj/joblog"
write_joblog() {
  printf 'Seq\tHost\tStarttime\tJobRuntime\tSend\tReceive\tExitval\tSignal\tCommand\n' >"$joblog"
  printf '%s\n' "$@" >>"$joblog"
}
job_row() { printf '%s\t:\t1700000000.000\t0.01\t0\t0\t%s\t%s\t%s' "$1" "$2" "$3" "$4"; }

write_joblog "$(job_row 1 0 0 'run one')" "$(job_row 2 3 0 'run two')" "$(job_row 3 0 0 'run three')"
report=$(_report_parallel_joblog 'probe' "$joblog" 3 2>&1)
check "reporting a failure returns non-zero" 1 "$?"
check "failure count names the total" "WARNING: probe: 1 of 3 jobs failed" "$(echo "$report" | head -1)"
check "the failing argument is printed" "  exit 3: run two" "$(echo "$report" | sed -n 2p)"
case "$report" in
*"full job log: $joblog"*) echo "ok   - the report names the job log" ;;
*)
  echo "FAIL - the report omitted the job log path"
  fail=1
  ;;
esac

# A job killed by a signal records Exitval 0, so Signal has to be read too.
write_joblog "$(job_row 1 0 9 'killed one')"
report=$(_report_parallel_joblog 'probe' "$joblog" 1 2>&1)
check "a signalled job counts as failed" "  signal 9: killed one" "$(echo "$report" | sed -n 2p)"

# Every job succeeded: silence, and a zero return so the caller drops the log.
write_joblog "$(job_row 1 0 0 'run one')" "$(job_row 2 0 0 'run two')"
report=$(_report_parallel_joblog 'probe' "$joblog" 0 2>&1)
check "a clean run returns zero" 0 "$?"
check "a clean run prints nothing" "" "$report"

# parallel failing without recording a job (it could not start, say) must not
# read as all clear.
: >"$joblog"
report=$(_report_parallel_joblog 'probe' "$joblog" 127 2>&1)
check "an unrecorded parallel failure is still reported" \
  "WARNING: probe: parallel exited 127 without recording a failing job" "$report"

# The sample is capped, and the remainder counted rather than dropped.
rows=()
for i in $(seq 1 12); do rows+=("$(job_row "$i" 1 0 "run $i")"); done
write_joblog "${rows[@]}"
report=$(_report_parallel_joblog 'probe' "$joblog" 12 2>&1)
check "the sample is capped at ten" 10 "$(echo "$report" | grep -c '^  exit 1: ')"
check "the remainder is counted" "  ... and 2 more" "$(echo "$report" | grep '\.\.\. and')"

_every_job_failed "$joblog"
check "every job failing is told apart" 0 "$?"
write_joblog "$(job_row 1 0 0 'run one')" "$(job_row 2 3 0 'run two')"
_every_job_failed "$joblog"
check "one job succeeding is not every job failing" 1 "$?"
: >"$joblog"
_every_job_failed "$joblog"
check "an empty job log is not every job failing" 1 "$?"

if command -v parallel >/dev/null; then
  # TMPDIR is redirected so the job logs this leaves behind are countable: one
  # kept for the failing run, none for the clean one.
  runs="$pj/runs"
  mkdir -p "$runs"
  report=$(printf 'a\nb\nc\n' | TMPDIR="$runs" run_parallel_reporting 'probe' '[ {} != b ]' 2>&1 >/dev/null)
  check "run_parallel_reporting never fails its caller" 0 "$?"
  check "a real failing job is counted" "WARNING: probe: 1 of 3 jobs failed" "$(echo "$report" | head -1)"
  case "$report" in
  *"[ b != b ]"*) echo "ok   - the failing job's argument is named" ;;
  *)
    echo "FAIL - the failing job's argument was not named"
    fail=1
    ;;
  esac
  check "a failing run keeps its job log" 1 "$(find "$runs" -type f | grep -c . || true)"

  rm -f "$runs"/*
  report=$(printf 'a\nc\n' | TMPDIR="$runs" run_parallel_reporting 'probe' '[ {} != b ]' 2>&1 >/dev/null)
  check "a clean run stays silent" "" "$report"
  check "a clean run leaves no job log behind" 0 "$(find "$runs" -type f | grep -c . || true)"

  # set -e is the mode every caller runs under: a failed job must not abort it.
  check "a failed job does not abort a set -e caller" "survived" \
    "$(
      set -e
      printf 'b\n' | run_parallel_reporting 'probe' '[ {} != b ]' 2>/dev/null
      echo survived
    )"

  printf 'a\nb\n' | run_parallel_reporting --refuse-if-all-fail 'probe' '[ {} != b ]' 2>/dev/null
  check "--refuse-if-all-fail lets a partial failure through" 0 "$?"
  report=$(printf 'b\nb\nb\n' | run_parallel_reporting --refuse-if-all-fail 'probe' '[ {} != b ]' 2>&1 >/dev/null)
  check "--refuse-if-all-fail refuses when all of three jobs failed" 1 "$?"
  check "the refusal says why" \
    "ERROR: probe: every job failed, so the tool is broken; refusing to go on" \
    "$(echo "$report" | tail -1)"
  check "a refusal stops a set -e caller" "" \
    "$(
      set -e
      printf 'b\nb\nb\n' | run_parallel_reporting --refuse-if-all-fail 'probe' '[ {} != b ]' 2>/dev/null
      echo survived
    )"
  # One or two failures say as much about the input as about the tool.
  for few in 'b\n' 'b\nb\n'; do
    # shellcheck disable=SC2059 # the format holds the newlines
    report=$(printf "$few" | run_parallel_reporting --refuse-if-all-fail 'probe' '[ {} != b ]' 2>&1 >/dev/null)
    check "--refuse-if-all-fail goes on when fewer than three jobs all failed" 0 "$?"
    check "and warns" \
      "WARNING: probe: every job failed, but too few ran to say the tool is broken; going on" \
      "$(echo "$report" | tail -1)"
  done
else
  echo "skip - run_parallel_reporting end-to-end (GNU parallel not installed)"
fi

rm -rf "$pj"
unset -f write_joblog job_row

# --- assert_bgzip_toolchain ---
# The signature pins the BYTES bgzip emits, not its version string: the incident
# that motivated it was htslib 1.23.1 rebuilt against libz instead of libdeflate,
# where the version was identical before and after. So the test that matters is
# that a different backend at the same version is rejected.
#
# What this file can assert is the MECHANISM -- deterministic, big enough to
# tell builds apart, picks a matching build, refuses when none matches, honours
# the override. Whether *this* host's bgzip matches the pin is a fact about the
# host, not about the code, and the enforcement for that is
# assert_bgzip_toolchain being fatal in both make.sh files before any
# derivation runs. Asserting it here instead made
# the suite unrunnable anywhere but the build box: CI has no bgzip at all, so
# `bgzip: command not found` failed this file, and because the workflow step
# runs under `bash -e` that took lib/chainpif.test.sh and
# genark2jbrowse/addNcbiGffAndTextIndex.test.sh down with it -- three suites
# that had therefore never run in CI. Reported, not failed, unless
# BGZIP_STRICT=1 asks for the build box's question.
#
if command -v bgzip >/dev/null 2>&1; then
  check "signature is deterministic across runs" \
    "$(bgzip_toolchain_signature)" "$(bgzip_toolchain_signature)"

  if assert_bgzip_toolchain 2>/dev/null; then
    echo "ok   - current bgzip matches the pinned signature"
  elif [ -n "${BGZIP_STRICT:-}" ]; then
    echo "FAIL - current bgzip does not match BGZIP_TOOLCHAIN_SIGNATURE"
    echo "       (if the toolchain changed deliberately, re-pin it; see lib/common.sh)"
    fail=1
  else
    echo "note - this host's bgzip does not match BGZIP_TOOLCHAIN_SIGNATURE, so"
    echo "       make.sh would refuse to derive here. That is the guard working."
    echo "       Set BGZIP_STRICT=1 to make it a failure (do so on the build box)."
  fi
else
  # An absent bgzip is a fact about the runner, but assert_bgzip_toolchain must
  # still say so rather than reporting a hash of nothing as a toolchain change.
  bgzip_msg=$(assert_bgzip_toolchain 2>&1 || true)
  case "$bgzip_msg" in
  *"not on PATH"*)
    echo "ok   - a missing bgzip is named as such, not as a signature mismatch"
    ;;
  *)
    echo "FAIL - a missing bgzip was not reported as a missing bgzip"
    echo "       (got '$bgzip_msg')"
    fail=1
    ;;
  esac
  echo "skip - pinned-signature match (no bgzip on this host)"
fi

# A canary that only exercises trivially-compressible input hashes the same
# under htslib 1.13 and 1.23.1, both of which link libdeflate but disagree on
# real data. Assert the input is big enough to tell builds apart at all.
bg_bytes=$(bgzip_canary_input | wc -c | tr -d ' ')
if [ "$bg_bytes" -gt 1000000 ]; then
  echo "ok   - canary input is large enough to expose level mapping ($bg_bytes bytes)"
else
  echo "FAIL - canary input is only $bg_bytes bytes; too small to tell builds apart"
  fail=1
fi

# Two fake builds with a signature pinned to the second, so these run anywhere:
# `other` emits the canary as is, `corpus` upper-cases it.
bgt=$(mktemp -d)
mkdir -p "$bgt/other" "$bgt/corpus" "$bgt/home/.local/bin" "$bgt/empty" \
  "$bgt/broken" "$bgt/lone" "$bgt/tools"
printf '#!/bin/sh\ncat\n' >"$bgt/other/bgzip"
printf '#!/bin/sh\ntr a-z A-Z\n' >"$bgt/corpus/bgzip"
printf '#!/bin/sh\nexit 127\n' >"$bgt/broken/bgzip"
printf '#!/bin/sh\n' >"$bgt/corpus/tabix"
cp "$bgt/corpus/bgzip" "$bgt/lone/bgzip"
cp "$bgt/corpus/bgzip" "$bgt/corpus/tabix" "$bgt/home/.local/bin/"
chmod +x "$bgt"/*/bgzip "$bgt/corpus/tabix" "$bgt/home/.local/bin/"*
# what the guard runs besides bgzip, for a PATH that holds no real bgzip
for tool in awk md5sum dirname readlink tr head cat; do
  ln -s "$(command -v "$tool")" "$bgt/tools/$tool"
done
corpus_sig=$(bgzip_canary_input | tr '[:lower:]' '[:upper:]' | md5sum | awk '{print $1}')

# runs $3 in a fresh shell that has common.sh sourced, with $1 as PATH and $2
# as HOME, so the guard sees only the tools a case lays out
in_guard_env() {
  local here
  here=$(cd "$(dirname "$0")" && pwd)
  env PATH="$1" HOME="$2" CORPUS_SIG="$corpus_sig" \
    "$BASH" -c "source '$here/common.sh'; BGZIP_TOOLCHAIN_SIGNATURE=\$CORPUS_SIG; $3"
}

picked_with() {
  in_guard_env "$1" "$2" 'assert_bgzip_toolchain 2>/dev/null && command -v bgzip'
}

picked=$(picked_with "$bgt/other:$bgt/corpus:$PATH" "$bgt/empty")
check "a matching bgzip later on PATH goes first" "$bgt/corpus/bgzip" "$picked"

picked=$(picked_with "$bgt/other:$PATH" "$bgt/home")
check "the home .local/bin's bgzip is found where PATH lacks it" \
  "$bgt/home/.local/bin/bgzip" "$picked"

# a plain statement, as the make.sh files call it: set -e does not reach a
# function on the left of &&
picked=$(in_guard_env "$bgt/broken:$bgt/corpus:$PATH" "$bgt/empty" \
  'set -euo pipefail; assert_bgzip_toolchain 2>/dev/null; command -v bgzip')
check "a bgzip that fails to run is passed over under set -e" \
  "$bgt/corpus/bgzip" "$picked"

picked=$(picked_with "$bgt/other:$bgt/lone:$bgt/corpus:$PATH" "$bgt/empty")
check "a matching bgzip with no tabix beside it is passed over" \
  "$bgt/corpus/bgzip" "$picked"

picked=$(picked_with "$bgt/tools" "$bgt/home")
check "the home .local/bin's bgzip is used where PATH has none" \
  "$bgt/home/.local/bin/bgzip" "$picked"

if in_guard_env "$bgt/other:$PATH" "$bgt/empty" \
  'assert_bgzip_toolchain 2>/dev/null'; then
  echo "FAIL - no matching bgzip was not detected"
  fail=1
else
  echo "ok   - a run with no matching bgzip is refused"
fi

if in_guard_env "$bgt/other:$PATH" "$bgt/empty" \
  'ALLOW_BGZIP_DRIFT=1 assert_bgzip_toolchain >/dev/null 2>&1'; then
  echo "ok   - ALLOW_BGZIP_DRIFT overrides the check"
else
  echo "FAIL - ALLOW_BGZIP_DRIFT did not override the check"
  fail=1
fi
rm -rf "$bgt"

# --- begin_upload ---

bu=$(mktemp -d)
check "begin_upload: a first upload is not a resumed one" "0" "$(begin_upload "$bu/marker" 2>/dev/null)"
check "begin_upload leaves its marker" "yes" "$([ -e "$bu/marker" ] && echo yes || echo no)"
check "begin_upload: a marker left behind means the last one did not finish" "1" \
  "$(begin_upload "$bu/marker" 2>/dev/null)"
check "begin_upload fails where it cannot leave a marker" "1:" \
  "$(
    out=$(begin_upload "$bu/none/marker" 2>/dev/null)
    echo "$?:$out"
  )"
rm -rf "$bu"

# --- note_hgdownload_refusal ---

nhr=$(mktemp -d)
marks() (
  # shellcheck disable=SC2030,SC2031 # so does each of these
  export HGDOWNLOAD_BACKOFF_FILE="$nhr/state/mark"
  rm -f "$HGDOWNLOAD_BACKOFF_FILE"
  note_hgdownload_refusal "$@" 2>/dev/null
  hgdownload_resting && echo marked || echo unmarked
)
hgd=https://hgdownload.soe.ucsc.edu/hubs/x
for status in "curl 7" "curl 28" "curl 35" "curl 52" "curl 56" "wget 4" "wget 5" "rsync 10" "rsync 12" "rsync 30" "rsync 35"; do
  # shellcheck disable=SC2086 # tool and status are two arguments
  check "$status is a refusal" marked "$(marks "$hgd" $status)"
done
for status in "curl 0" "curl 6" "curl 18" "curl 22" "wget 8" "rsync 0" "rsync 23" "rsync 24"; do
  # shellcheck disable=SC2086 # tool and status are two arguments
  check "$status is not a refusal" unmarked "$(marks "$hgd" $status)"
done
check "an rsync url counts" marked "$(marks rsync://hgdownload.cse.ucsc.edu/hubs/ rsync 10)"
check "another host's silence is not hgdownload's" unmarked "$(marks https://example.org/hgdownload.soe.ucsc.edu/ curl 7)"
rm -rf "$nhr"

# --- rsync_files_from_chunked ---

rfc=$(mktemp -d)
seq 1 9000 >"$rfc/list"
# chunk 2 holds "4001"; it fails outright, and chunk 3's vanished files exit 24
rsync() (
  for a in "$@"; do
    case "$a" in --files-from=*) f="${a#--files-from=}" ;; esac
  done
  echo x >>"$rfc/calls"
  if grep -qx 4001 "$f"; then return 23; fi
  if grep -qx 8001 "$f"; then return 24; fi
  return 0
)
failed=0
rsync_files_from_chunked "$rfc/list" src/ dest/ || failed=$?
check "rsync_files_from_chunked runs one rsync per 4,000 paths" "3" "$(wc -l <"$rfc/calls")"
check "rsync_files_from_chunked counts failed chunks, not exit 24" "1" "$failed"
: >"$rfc/empty"
rsync_files_from_chunked "$rfc/empty" src/ dest/
check "rsync_files_from_chunked runs nothing for an empty list" "0 3" "$? $(wc -l <"$rfc/calls")"
# hgdownload stops answering at the second chunk: the third is not asked for
: >"$rfc/calls"
# shellcheck disable=SC2030,SC2031 # each case has a mark of its own
refused=$(
  export HGDOWNLOAD_BACKOFF_FILE="$rfc/state/mark"
  rsync() {
    echo x >>"$rfc/calls"
    if [ "$(wc -l <"$rfc/calls")" -eq 2 ]; then return 30; fi
  }
  failed=0
  rsync_files_from_chunked "$rfc/list" rsync://hgdownload.soe.ucsc.edu/hubs/ dest/ 2>/dev/null || failed=$?
  echo "$(wc -l <"$rfc/calls") $failed $(hgdownload_resting && echo marked)"
)
check "a refusal leaves the mark and the rest unasked" "2 2 marked" "$refused"
# shellcheck disable=SC2030,SC2031
elsewhere=$(
  export HGDOWNLOAD_BACKOFF_FILE="$rfc/state/other"
  rsync() { return 30; }
  rsync_ok -a rsync://example.org/x dest/
  hgdownload_resting && echo marked || echo unmarked
)
check "another server's refusal leaves no mark" "unmarked" "$elsewhere"
unset -f rsync
rm -rf "$rfc"

[[ $fail -eq 0 ]] && echo "All tests passed" || echo "Some tests failed"
exit $fail
