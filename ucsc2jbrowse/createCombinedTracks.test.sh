#!/bin/bash
#
# createCombinedTracks.test.sh
#
# Runs createCombinedTracks.sh over three genomes with rsync and node stubbed:
# once hgdownload stops answering, the genomes after it are not asked for.
# Run: ./createCombinedTracks.test.sh
#

set -uo pipefail
root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
here="$(cd "$(dirname "$0")" && pwd)"

fail=0
check() {
  local desc="$1" expected="$2" actual="$3"
  if [[ "$expected" == "$actual" ]]; then
    echo "ok   - $desc"
  else
    echo "FAIL - $desc"
    echo "       expected: $expected"
    echo "       actual:   $actual"
    cat "$root/log"
    fail=1
  fi
}

# The script reads combinedTracks/ beside itself, so it runs from a copy
mkdir -p "$root/bin" "$root/repo/ucsc2jbrowse/combinedTracks"
ln -s "$here/../lib" "$root/repo/lib"
cp "$here/common.sh" "$here/createCombinedTracks.sh" "$root/repo/ucsc2jbrowse/"
export UCSC_DOWNLOADS_DIR="$root/dl" UCSC_BUILT_DIR="$root/built"
export HGDOWNLOAD_BACKOFF_FILE="$root/state/mark" CALLS="$root/calls"
for db in db1 db2 db3; do
  mkdir -p "$root/built/$db"
  echo '[]' >"$root/repo/ucsc2jbrowse/combinedTracks/$db.json"
  echo '{}' >"$root/built/$db/tracks.json"
done

# One source per genome, and no file to combine
cat >"$root/bin/node" <<'EOF'
#!/bin/bash
[ "$2" = sources ] && printf 'family\tsource\t%s/a.bb\n' "$3"
EOF
cat >"$root/bin/rsync" <<'EOF'
#!/bin/bash
echo x >>"$CALLS"
exit "$RSYNC_EXIT"
EOF
chmod +x "$root/bin/node" "$root/bin/rsync"

# calls <rsync exit status>: how many genomes were asked for, and the script's
# own exit status
calls() {
  local rc=0
  : >"$CALLS"
  rm -f "$HGDOWNLOAD_BACKOFF_FILE"
  RSYNC_EXIT="$1" PATH="$root/bin:$PATH" \
    "$root/repo/ucsc2jbrowse/createCombinedTracks.sh" >"$root/log" 2>&1 || rc=$?
  echo "$(wc -l <"$CALLS") $rc"
}

check "every genome is asked for while hgdownload answers" "3 0" "$(calls 0)"
check "a refusal leaves the genomes after it unasked" "1 0" "$(calls 30)"
check "a failure that is not a refusal goes on" "3 0" "$(calls 23)"

exit $fail
