#!/bin/bash
#
# lib/chainpif.test.sh
#
# Tests for the pure (network-free) helpers in lib/chainpif.sh.
# Run: ./lib/chainpif.test.sh
#

set -uo pipefail
# Not this machine's own mark: a stubbed refusal must not stop a real run, nor a
# real one fail this suite.
state=$(mktemp -d)
trap 'rm -rf "$state"' EXIT
export HGDOWNLOAD_BACKOFF_FILE="$state/hgdownload-refused"
source "$(cd "$(dirname "$0")" && pwd)/common.sh"
source "$(cd "$(dirname "$0")" && pwd)/chainpif.sh"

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

# A representative Apache-style directory listing.
listing='<html><body>
<a href="../">Parent Directory</a>
<a href="hg38ToHg19.over.chain.gz">hg38ToHg19.over.chain.gz</a>
<a href="hg38ToHg19.over.chain.gz.md5sum">md5</a>
<a href="hg38ToMm39.over.chain.gz">hg38ToMm39.over.chain.gz</a>
<a href="vsHg19/">vsHg19/</a>
<a href="vsMm39/">vsMm39/</a>
</body></html>'

# Chain files (md5sum filtering is done by the caller, so it is still listed here).
got=$(printf '%s\n' "$listing" | parse_href_listing '\.over\.chain\.gz$')
check "parse_href_listing keeps only .over.chain.gz hrefs" \
  "hg38ToHg19.over.chain.gz
hg38ToMm39.over.chain.gz" "$got"

# 'vs*' subdirectory listing.
got=$(printf '%s\n' "$listing" | parse_href_listing '^vs.*/$')
check "parse_href_listing matches vs* subdirs" \
  "vsHg19/
vsMm39/" "$got"

# No matches yields empty output (and exit 0, not a pipeline failure).
got=$(printf '%s\n' "$listing" | parse_href_listing '\.nonexistent$')
check "parse_href_listing returns empty for no matches" "" "$got"

# extract_file_urls: only a 404 may read as "no chains", because the caller
# stamps an empty listing and never lists that directory again.
curl() {
  local out
  while [ $# -gt 0 ]; do
    [ "$1" = -o ] && out="$2"
    shift
  done
  printf '%s\n' "$listing" >"$out"
  printf '%s' "$stub_status"
  return "$stub_rc"
}
stub_status=200 stub_rc=0
check "extract_file_urls: a 200 listing yields its hrefs" \
  "hg38ToHg19.over.chain.gz
hg38ToMm39.over.chain.gz" "$(extract_file_urls https://example.org/ '\.over\.chain\.gz$')"
stub_status=404
check "extract_file_urls: a 404 is an empty listing" "0:" \
  "$(out=$(extract_file_urls https://example.org/ '\.over\.chain\.gz$' 2>/dev/null); echo "$?:$out")"
stub_status=503
check "extract_file_urls: a 503 fails rather than reading as empty" "1" \
  "$( (extract_file_urls https://example.org/ '\.over\.chain\.gz$') >/dev/null 2>&1; echo $?)"
stub_status=000 stub_rc=7
check "extract_file_urls: a refused connection fails too" "1" \
  "$( (extract_file_urls https://example.org/ '\.over\.chain\.gz$') >/dev/null 2>&1; echo $?)"

# Only no answer at all touches the mark that stops everything else asking.
marked() { hgdownload_resting && echo marked || echo unmarked; }
hgd=https://hgdownload.soe.ucsc.edu/goldenPath/hg38/liftOver
for case in "404 0 unmarked" "410 0 unmarked" "503 0 unmarked" "000 6 unmarked" "000 7 marked" "000 28 marked"; do
  read -r stub_status stub_rc want <<<"$case"
  rm -f "$HGDOWNLOAD_BACKOFF_FILE"
  (extract_file_urls "$hgd/" '\.over\.chain\.gz$') >/dev/null 2>&1
  check "extract_file_urls: HTTP $stub_status, curl exit $stub_rc" "$want" "$(marked)"
done
rm -f "$HGDOWNLOAD_BACKOFF_FILE"
unset -f curl
unset stub_status stub_rc

# download_file: wget's own tries come first, and a mark stops the next chain.
wget() {
  echo asked >>"$state/asked"
  return "$stub_rc"
}
fetch() {
  : >"$state/asked"
  (download_file "$hgd/a.over.chain.gz" "$state/a.over.chain.gz") >/dev/null 2>&1
  echo "$? asked $(wc -l <"$state/asked") $(marked)"
}
stub_rc=8
check "download_file: an HTTP error is not a refusal" "1 asked 1 unmarked" "$(fetch)"
stub_rc=4
check "download_file: no answer touches the mark" "1 asked 1 marked" "$(fetch)"
check "download_file: and the next download fails unasked" "1 asked 0 marked" "$(fetch)"
touch "$state/a.over.chain.gz"
check "download_file: a cached chain needs no answer" "0 asked 0 marked" "$(fetch)"
rm -f "$HGDOWNLOAD_BACKOFF_FILE"
unset -f wget fetch
unset stub_rc

# generate_file_paths derives chain + pif paths from the configured dirs.
CHAINS_DIR=/tmp/chains
PIFS_DIR=/tmp/pifs
got=$(generate_file_paths "hg38ToHg19.over.chain.gz" ".over.chain.gz")
check "generate_file_paths (.over.chain.gz)" \
  "/tmp/chains/hg38ToHg19.over.chain.gz
/tmp/pifs/hg38ToHg19.pif.gz" "$got"

got=$(generate_file_paths "chr1.all.chain.gz" ".all.chain.gz")
check "generate_file_paths (.all.chain.gz)" \
  "/tmp/chains/chr1.all.chain.gz
/tmp/pifs/chr1.pif.gz" "$got"

# Format stamps: a PIF or a liftOver dir written in another PIF format is
# rebuilt. Priming the memo is what stubs the format here, so the suite needs no
# node_modules -- and a stamp check that ever forked the CLI again would fail
# against JBROWSE_CLI below rather than quietly costing a process per hub.
JBROWSE_CLI=false
export PIF_FORMAT="pif v2"
tmp=$(mktemp -d)
check "pif_stamp_current: missing stamp is stale" "stale" \
  "$(pif_stamp_current "$tmp/.checked" && echo current || echo stale)"
touch "$tmp/.checked"
check "pif_stamp_current: the pre-5.0 empty touch stamp is stale" "stale" \
  "$(pif_stamp_current "$tmp/.checked" && echo current || echo stale)"
echo "pif v1" >"$tmp/.checked"
check "pif_stamp_current: another format's stamp is stale" "stale" \
  "$(pif_stamp_current "$tmp/.checked" && echo current || echo stale)"
echo "@jbrowse/cli version 5.0.0-beta.15" >"$tmp/.checked"
check "pif_stamp_current: a CLI-version stamp from before format stamps is stale" "stale" \
  "$(pif_stamp_current "$tmp/.checked" && echo current || echo stale)"
write_pif_stamp "$tmp/.checked"
check "write_pif_stamp records the current format" "current" \
  "$(pif_stamp_current "$tmp/.checked" && echo current || echo stale)"

touch "$tmp/a.pif.gz" "$tmp/a.pif.gz.csi"
check "pif_current: pif + index without a stamp is stale" "stale" \
  "$(pif_current "$tmp/a.pif.gz" && echo current || echo stale)"
write_pif_stamp "$tmp/a.pif.gz.format"
check "pif_current: pif + index + current stamp" "current" \
  "$(pif_current "$tmp/a.pif.gz" && echo current || echo stale)"
rm "$tmp/a.pif.gz.csi"
check "pif_current: a stamp does not excuse a missing index" "stale" \
  "$(pif_current "$tmp/a.pif.gz" && echo current || echo stale)"
rm -r "$tmp"

# The memo, which is the difference between the genark gate taking seconds and
# taking 21 minutes: it runs once per hub, so asking the CLI its format there is
# a node process per hub. A counting stub answers whether it is asked twice.
tmp=$(mktemp -d)
printf '#!/bin/bash\necho x >>"%s/asked"\necho 2\n' \
  "$tmp" >"$tmp/jbrowse"
chmod +x "$tmp/jbrowse"
JBROWSE_CLI="$tmp/jbrowse"
unset PIF_FORMAT
# Written by hand rather than by write_pif_stamp, which would prime the memo
# itself -- the cold gate loop in genark2jbrowse/make.sh is the case under test.
echo "pif v2" >"$tmp/.checked"
for _ in 1 2 3; do pif_stamp_current "$tmp/.checked"; done
check "the CLI is asked its format once per shell, not once per stamp" "1" \
  "$(wc -l <"$tmp/asked")"
check "and the memoized answer still matches the stamp" "current" \
  "$(pif_stamp_current "$tmp/.checked" && echo current || echo stale)"

# A pipe subshell's memo dies with it, so the parent must load it before the
# gate pipeline for the parallel jobs to inherit it.
: >"$tmp/asked"
unset PIF_FORMAT
load_pif_format
printf '%s\n' a b | while read -r _; do pif_stamp_current "$tmp/.checked"; done |
  bash -c 'test -n "$PIF_FORMAT"'
check "a loaded memo reaches the pipeline's jobs" "0:1" "$?:$(wc -l <"$tmp/asked")"

printf '#!/bin/bash\necho "@jbrowse/cli version 5.0.0-beta.15"\n' >"$tmp/jbrowse"
unset PIF_FORMAT
check "a CLI that prints no format number is an error" "1" \
  "$( (load_pif_format) >/dev/null 2>&1; echo $?)"

JBROWSE_CLI=false
export PIF_FORMAT="pif v2"
rm -r "$tmp"

# A UCSC liftOver stamp ages out, so a chain added upstream later is found.
tmp=$(mktemp -d)
write_pif_stamp "$tmp/.checked"
check "a fresh liftOver stamp is current" "current" \
  "$(liftover_stamp_current "$tmp/.checked" && echo current || echo stale)"
touch -d '40 days ago' "$tmp/.checked"
check "a liftOver stamp older than LIFTOVER_RECHECK_DAYS is stale" "stale" \
  "$(liftover_stamp_current "$tmp/.checked" && echo current || echo stale)"
rm -r "$tmp"

# chain_to_paf tells a chain that will not decompress (exit 2) apart from one
# chain2paf refused (exit 1), which is what lets create_pif refetch the first.
# chain2paf is stubbed; pigz is real, because the truncation is the subject.
tmp=$(mktemp -d)
printf 'chain 100 chr1 1000 + 0 100 chr1 1000 + 0 100 1\n100\n\n' |
  pigz >"$tmp/good.chain.gz"
head -c 20 "$tmp/good.chain.gz" >"$tmp/truncated.chain.gz"

chain2paf() { cat >/dev/null; }
check "chain_to_paf: a good chain converts" "0" \
  "$(chain_to_paf "$tmp/good.chain.gz" "$tmp/out.paf" >/dev/null 2>&1; echo $?)"
check "chain_to_paf: a truncated chain is 2, not a conversion failure" "2" \
  "$(chain_to_paf "$tmp/truncated.chain.gz" "$tmp/out.paf" >/dev/null 2>&1; echo $?)"

chain2paf() { cat >/dev/null; return 1; }
check "chain_to_paf: chain2paf refusing good input is 1" "1" \
  "$(chain_to_paf "$tmp/good.chain.gz" "$tmp/out.paf" >/dev/null 2>&1; echo $?)"

# An early chain2paf exit SIGPIPEs pigz. On a chain bigger than a pipe buffer
# that is a non-zero pigz status on good input, which must still read as 1.
head -c 8000000 /dev/urandom | pigz >"$tmp/big.chain.gz"
chain2paf() { head -c 10 >/dev/null; return 1; }
check "chain_to_paf: an early chain2paf exit on a good chain is 1" "1" \
  "$(chain_to_paf "$tmp/big.chain.gz" "$tmp/out.paf" >/dev/null 2>&1; echo $?)"

# create_pif repairs the corrupt cached copy rather than failing every run.
# The download and make-pif are stubbed; the refetch is what is under test.
chain2paf() { cat >/dev/null; }
download_file() { cp "$tmp/good.chain.gz" "$2"; }
JBROWSE_CLI=true # make-pif; the format is already memoized above
cp "$tmp/truncated.chain.gz" "$tmp/cached.chain.gz"
out=$(create_pif "$tmp/cached.chain.gz" "$tmp/cached.pif.gz" \
  https://example.org/cached.chain.gz 2>&1)
check "create_pif: a corrupt cached chain is refetched" "0" \
  "$(pigz -t "$tmp/cached.chain.gz" 2>/dev/null; echo $?)"
check "create_pif: and the PIF is stamped afterwards" "current" \
  "$(pif_stamp_current "$tmp/cached.pif.gz.format" && echo current || echo stale)"
check "create_pif: says it is refetching" "yes" \
  "$(grep -q 're-downloading' <<<"$out" && echo yes || echo no)"

# Without a url there is nothing to refetch, so it fails rather than looping.
cp "$tmp/truncated.chain.gz" "$tmp/nourl.chain.gz"
check "create_pif: no url still fails on a corrupt chain" "1" \
  "$( (create_pif "$tmp/nourl.chain.gz" "$tmp/nourl.pif.gz") >/dev/null 2>&1; echo $?)"
# A rebuild that dies part-way must not leave the old stamp vouching for it.
touch "$tmp/cached.pif.gz" "$tmp/cached.pif.gz.csi"
write_pif_stamp "$tmp/cached.pif.gz.format"
JBROWSE_CLI=false
( REBUILD_PIFS=1 create_pif "$tmp/cached.chain.gz" "$tmp/cached.pif.gz") >/dev/null 2>&1
check "create_pif: a failed rebuild leaves the PIF stale" "stale" \
  "$(pif_current "$tmp/cached.pif.gz" && echo current || echo stale)"
JBROWSE_CLI=true

# copy_pif_files replaces both files and leaves no temp names behind.
mkdir "$tmp/dest"
echo new >"$tmp/p.pif.gz"
echo newidx >"$tmp/p.pif.gz.csi"
echo old >"$tmp/dest/p.pif.gz"
echo oldidx >"$tmp/dest/p.pif.gz.csi"
copy_pif_files "$tmp/p.pif.gz" "$tmp/dest"
check "copy_pif_files: replaces the PIF and its index" "new newidx" \
  "$(cat "$tmp/dest/p.pif.gz" "$tmp/dest/p.pif.gz.csi" | tr '\n' ' ' | sed 's/ $//')"
check "copy_pif_files: leaves no temp files" "p.pif.gz p.pif.gz.csi" \
  "$(find "$tmp/dest" -mindepth 1 -printf "%f\n" | sort | paste -sd " ")"

# process_chain_file: the cached PIF is stamped before it is copied, so a copy
# that failed must be found by the copy's age, and repaired without a rebuild.
real_create_pif=$(declare -f create_pif)
create_pif() {
  echo built >>"$tmp/built"
  echo rebuilt >"$2"
  echo rebuiltidx >"$2.csi"
  write_pif_stamp "$2.format"
}
CHAINS_DIR="$tmp/chains" PIFS_DIR="$tmp/pifs"
mkdir "$CHAINS_DIR" "$PIFS_DIR" "$tmp/live"
echo new >"$PIFS_DIR/q.pif.gz"
echo newidx >"$PIFS_DIR/q.pif.gz.csi"
write_pif_stamp "$PIFS_DIR/q.pif.gz.format"
echo old >"$tmp/live/q.pif.gz"
echo oldidx >"$tmp/live/q.pif.gz.csi"
touch -d '1 hour ago' "$tmp/live/q.pif.gz" "$tmp/live/q.pif.gz.csi"
: >"$tmp/built"
run_chain() { (process_chain_file https://x/q.chain.gz q.chain.gz .chain.gz "$tmp/live") >/dev/null 2>&1; }
live() { echo "$(cat "$tmp/live/q.pif.gz" "$tmp/live/q.pif.gz.csi" | paste -sd ' ') builds=$(wc -l <"$tmp/built")"; }

cp() { return 1; }
run_chain
check "process_chain_file: a failed copy fails the chain" "1 old oldidx builds=0" "$? $(live)"
unset -f cp
run_chain
check "process_chain_file: and the next run copies again, without a rebuild" "0 new newidx builds=0" "$? $(live)"
before=$(stat -c %i "$tmp/live/q.pif.gz")
run_chain
check "process_chain_file: a finished copy is not copied again" "$before" "$(stat -c %i "$tmp/live/q.pif.gz")"
touch -r "$PIFS_DIR/q.pif.gz" "$tmp/live/q.pif.gz"
run_chain
check "process_chain_file: nor is one that kept the cached PIF's date" "$before" "$(stat -c %i "$tmp/live/q.pif.gz")"
rm "$tmp/live/q.pif.gz.csi"
run_chain
check "process_chain_file: a missing index is copied without a rebuild" "new newidx builds=0" "$(live)"
echo "pif v1" >"$PIFS_DIR/q.pif.gz.format"
run_chain
check "process_chain_file: another format's PIF is rebuilt and copied" "rebuilt rebuiltidx builds=1" "$(live)"
eval "$real_create_pif"
unset -f run_chain live

# One failing chain must not stop the ones after it, and must fail the batch.
mkdir "$tmp/batch"
process_chain_file() {
  [ "$2" = bad.chain.gz ] && log_error "bad chain"
  echo "$2" >>"$tmp/batch/done"
}
urls=$'https://x/a.chain.gz\nhttps://x/bad.chain.gz\nhttps://x/c.chain.gz'
process_chain_urls .chain.gz "$tmp/batch" "$urls" 2>/dev/null
check "process_chain_urls: a failed chain fails the batch" "1" "$?"
check "process_chain_urls: later chains still run" "a.chain.gz c.chain.gz" \
  "$(paste -sd ' ' "$tmp/batch/done")"
process_chain_urls .chain.gz "$tmp/batch" $'https://x/a.chain.gz\nhttps://x/c.chain.gz' 2>/dev/null
check "process_chain_urls: all chains passing returns 0" "0" "$?"
unset -f process_chain_file

# The callers run under set -e, and a chain's unchecked failure has to end
# that chain, not slip past because the loop sits in a function.
: >"$tmp/batch/ran"
out=$(bash -c '
  set -euo pipefail
  source "$1/chainpif.sh"
  dest=$2
  process_chain_file() { false; echo "$2" >>"$dest/ran"; }
  process_chain_urls .chain.gz "$dest" "https://x/a.chain.gz"
  echo after
' _ "$(cd "$(dirname "$0")" && pwd)" "$tmp/batch" 2>/dev/null)
check "process_chain_urls: errexit holds inside a chain under set -e" "" \
  "$(cat "$tmp/batch/ran")"
check "process_chain_urls: and the failed batch stops a set -e caller" "" "$out"

unset -f chain2paf download_file
rm -r "$tmp"

[[ $fail -eq 0 ]] && echo "All tests passed" || echo "Some tests failed"
exit $fail
