#!/bin/bash
#
# upload.test.sh
#
# upload.sh against a bucket that is a folder: it uploads what changed, and
# refuses, sending nothing, where another checkout has uploaded since, or where a
# config would start to read a graph file that is out of date.
# Run: ./upload.test.sh
#
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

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

mkdir -p "$tmp/bin" "$tmp/repo/lib" "$tmp/repo/scripts" "$tmp/repo/website/pangenome-config/dog"
cp "$here"/../../lib/*.sh "$tmp/repo/lib/"
cp "$here/upload.sh" "$tmp/repo/website/pangenome-config/"
cat >"$tmp/bin/aws" <<'STUB'
#!/bin/bash
case "$1 $2" in
"s3api list-objects-v2")
  [ -z "${LIST_FAILS:-}" ] || exit 255
  cd "$BUCKET" && find pangenome -type f | while read -r f; do printf '%s\t"%s"\n' "$f" "$(md5sum <"$f" | cut -d' ' -f1)"; done
  ;;
"s3 cp") mkdir -p "$(dirname "$BUCKET/${4#s3://jbrowse.org/}")" && cp "$3" "$BUCKET/${4#s3://jbrowse.org/}" ;;
"cloudfront create-invalidation")
  [ -z "${INVALIDATION_FAILS:-}" ] || exit 255
  echo x >>"$BUCKET/invalidations"
  ;;
*) exit 9 ;;
esac
STUB
chmod +x "$tmp/bin/aws"
# scripts/hostedFiles.test.mjs plants what this check itself refuses
echo 'process.exit(process.argv[2] === "--upload" && !process.env.OUT_OF_DATE ? 0 : 1)' \
  >"$tmp/repo/scripts/checkHostedFiles.mjs"
export PATH="$tmp/bin:$PATH" BUCKET="$tmp/bucket"
mkdir -p "$BUCKET/pangenome/other"
echo other >"$BUCKET/pangenome/other/config.json"
cd "$tmp/repo/website/pangenome-config" || exit 1
livecfg="$BUCKET/pangenome/dog/config.json"
run() {
  ./upload.sh "$@" >"$tmp/out" 2>&1
  echo $?
}
invalidations() { cat "$BUCKET/invalidations" 2>/dev/null | wc -l | tr -d ' '; }

echo one >dog.json
echo sizes >dog/a.chrom.sizes
check "new files upload" "0 one sizes 1" "$(run) $(cat "$livecfg") $(cat "$BUCKET/pangenome/dog/a.chrom.sizes") $(invalidations)"
check "an unchanged run uploads nothing" "0 1" "$(run) $(invalidations)"
echo two >dog.json
check "a changed config uploads" "0 two 2" "$(run) $(cat "$livecfg") $(invalidations)"
echo "two again" >dog.json
check "a failed invalidation fails the run" "255 two again 2" "$(INVALIDATION_FAILS=1 run) $(cat "$livecfg") $(invalidations)"
check "the next run invalidates for it, with nothing to upload" "0 3" "$(run) $(invalidations)"
check "and the run after that does not" "0 3" "$(run) $(invalidations)"
echo two >dog.json
check "back to the config the cases below start from" "0 two" "$(run) $(cat "$livecfg")"

echo theirs >"$livecfg"
echo three >dog.json
echo new >dog/b.chrom.sizes
check "another checkout's upload is refused" "1 theirs" "$(run) $(cat "$livecfg")"
check "the refusal names the file" 1 "$(grep -c '^  dog.json$' "$tmp/out")"
check "a refusal sends no other file either" no "$([ -e "$BUCKET/pangenome/dog/b.chrom.sizes" ] && echo yes || echo no)"
echo two >dog.json
check "a stamp that wrongly says uploaded is refused too" "1 theirs" "$(run) $(cat "$livecfg")"
check "--check only reports, override or not" "1 theirs" "$(UPLOAD_OVER_LIVE=1 run --check) $(cat "$livecfg")"
check "the override replaces it" "0 two" "$(UPLOAD_OVER_LIVE=1 run) $(cat "$livecfg")"
check "--check passes after" 0 "$(run --check)"
echo four >dog.json
cp dog.json "$livecfg"
check "the same bytes uploaded elsewhere are no collision" 0 "$(run)"
echo five >dog.json
check "a config that starts to read a file out of date is refused" "1 four" "$(OUT_OF_DATE=1 run) $(cat "$livecfg")"
check "that refusal sends nothing by --check either" "0 four" "$(OUT_OF_DATE=1 run --check) $(cat "$livecfg")"
check "its own override uploads it" "0 five" "$(OUT_OF_DATE=1 UPLOAD_OUT_OF_DATE=1 run) $(cat "$livecfg")"
echo four >dog.json
check "a config that reads the same files uploads" "0 four" "$(run) $(cat "$livecfg")"
echo five >dog.json
check "a failed listing uploads nothing" "255 four" "$(LIST_FAILS=1 run) $(cat "$livecfg")"
mv "$BUCKET/pangenome" "$BUCKET/gone" && mkdir "$BUCKET/pangenome"
check "an empty listing uploads nothing" 1 "$(run)"

exit $fail
