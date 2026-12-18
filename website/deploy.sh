#!/bin/bash
#
# website/deploy.sh
#
# Publish website/dist to the EC2 origin without taking the site down.
#
# Unpacks into a fresh release directory, verifies it, then moves the webroot
# symlink onto it, so a request is served entirely by the old release or the
# new one. It deletes nothing until the new release serves. Rationale:
# agent-docs/reference/WEBSITE.md.

set -euo pipefail

SSH_HOST=myserver
RELEASES_ROOT=/var/www/releases
KEEP_RELEASES=2

target=production
webroot=/var/www/html
distribution=E12EBG02P68TDO
rollback=0

while [[ $# -gt 0 ]]; do
  case "$1" in
  --staging)
    target=staging
    webroot=/var/www/staging
    distribution=E3IPPUV528KQIX
    ;;
  --rollback) rollback=1 ;;
  -h | --help)
    echo "usage: $0 [--staging] [--rollback]"
    echo "  --rollback  serve the newest release older than the current one;"
    echo "              refuses when the current release is not the newest,"
    echo "              i.e. after a rollback, rather than rolling forward"
    exit 0
    ;;
  *)
    echo "unknown argument: $1" >&2
    exit 2
    ;;
  esac
  shift
done

cd "$(dirname "$0")"

invalidate() {
  echo "==> invalidating CloudFront $distribution"
  # Waits until the edge serves the new release, so what runs after a deploy
  # (postsync's load-time check) reads it and not a cached page of the old one
  local id
  id=$(aws cloudfront create-invalidation --distribution-id "$distribution" --paths '/*' \
    --query Invalidation.Id --output text)
  aws cloudfront wait invalidation-completed --distribution-id "$distribution" --id "$id" ||
    echo "WARNING: invalidation $id had not completed when the wait gave up" >&2
}

if [[ $rollback -eq 1 ]]; then
  echo "==> rolling back $target"
  ssh "$SSH_HOST" bash -s -- "$RELEASES_ROOT/$target" "$webroot" <<'REMOTE'
set -euo pipefail
releases_dir=$1
webroot=$2

# Plain readlink, not -f: the symlink holds the path exactly as find prints it,
# and -f would resolve any symlink above it (a /var/www on another volume) into
# a path that no longer compares equal.
current=$(readlink "$webroot")
newest=$(find "$releases_dir" -mindepth 1 -maxdepth 1 -type d | sort | tail -1)
previous=$(find "$releases_dir" -mindepth 1 -maxdepth 1 -type d | sort | awk -v cur="$current" '$0 < cur' | tail -1)

# Release names are timestamps, so "previous" is older-than-current, not
# newest-other-than-current: a second --rollback would otherwise land back on
# the release the first one backed out of.
if [[ $current != "$newest" ]]; then
  echo "$webroot already serves $current, which is older than $newest — a rollback is in effect; deploy to move forward" >&2
  exit 1
fi
if [[ -z $previous ]]; then
  echo "no release older than $current to roll back to in $releases_dir" >&2
  exit 1
fi

ln -sfn "$previous" "$webroot.tmp"
mv -T "$webroot.tmp" "$webroot"
echo "rolled back to $previous"
REMOTE
  invalidate
  exit 0
fi

# Preflight: a truncated or missing build must not reach the origin at all.
if [[ ! -f dist/index.html || ! -f dist/404.html ]]; then
  echo "dist/ is missing index.html or 404.html — run 'pnpm build' first" >&2
  exit 1
fi

# run.sh deploys production and then builds staging into the same dist/, so a
# bare ./deploy.sh afterwards would publish the staging build to production.
# A staging build marks its pages noindex, which is how to tell them apart.
if grep -q 'name="robots" content="noindex"' dist/index.html; then
  built=staging
else
  built=production
fi
if [[ $built != "$target" ]]; then
  echo "dist/ holds a $built build, not a $target one — deploy through 'pnpm run deploy' or 'pnpm run deploy:staging', which build first" >&2
  exit 1
fi

local_files=$(find dist -type f | wc -l)
echo "==> deploying $local_files files to $target ($SSH_HOST:$webroot)"

release="$RELEASES_ROOT/$target/$(date -u +%Y%m%dT%H%M%SZ)"

# A partial release is removed rather than kept: it would be the newest
# release, and --rollback refuses to move while the newest is not the one
# being served. The prune has already run, so say when nothing is left to roll
# back to.
discard_release() {
  trap - INT TERM HUP
  ssh "$SSH_HOST" bash -s -- "$RELEASES_ROOT/$target" "$webroot" "$release" <<'REMOTE'
set -euo pipefail
releases_dir=$1
webroot=$2
release=$3

current=$(readlink "$webroot" || true)
if [[ $current == "$release" ]]; then
  echo "$webroot already points at $release; keeping it" >&2
else
  echo "leaving $webroot untouched and removing $release" >&2
  rm -rf "$release"
  previous=$(find "$releases_dir" -mindepth 1 -maxdepth 1 -type d | sort | awk -v cur="$current" '$0 < cur' | tail -1)
  if [[ -z $previous ]]; then
    echo "no release older than $current remains, so --rollback has no target until the next deploy succeeds" >&2
  fi
fi
REMOTE
  exit 1
}

interrupted() {
  echo "interrupted" >&2
  discard_release
}

trap interrupted INT TERM HUP

# Prune before transferring rather than after, so peak disk during a deploy is
# the release being served plus the one arriving, not three at once. Each
# release is the full 5.4GB tree.
ssh "$SSH_HOST" bash -s -- "$RELEASES_ROOT/$target" "$webroot" "$release" "$KEEP_RELEASES" <<'REMOTE'
set -euo pipefail
releases_dir=$1
webroot=$2
release=$3
keep=$4

mkdir -p "$releases_dir"

# First run: the webroot is still a real directory. Move it in as a release so
# it is what a rollback lands on, then it is replaced by the symlink below.
if [[ -d $webroot && ! -L $webroot ]]; then
  legacy="$releases_dir/$(date -u -r "$webroot" +%Y%m%dT%H%M%SZ)"
  echo "migrating existing $webroot to $legacy"
  mv "$webroot" "$legacy"
  ln -s "$legacy" "$webroot"
fi

# Retain (keep - 1) of the existing releases -- the one being served plus
# (keep - 2) older -- so that once the incoming release lands there are exactly
# $keep, not $keep + 1.
current=$(readlink "$webroot" 2>/dev/null || true)
find "$releases_dir" -mindepth 1 -maxdepth 1 -type d |
  sort -r |
  awk -v cur="$current" '$0 != cur' |
  tail -n +"$((keep - 1))" |
  while IFS= read -r old; do
    echo "pruning $old"
    rm -rf "$old"
  done

mkdir -p "$release"
REMOTE

echo "==> streaming to $release"
if ! tar -cf - -C dist . |
  zstd -3 -T0 |
  ssh "$SSH_HOST" "bash -o pipefail -c \"zstd -d | tar -xf - -C '$release'\""; then
  echo "transfer failed" >&2
  discard_release
fi

echo "==> verifying $release"
if ! remote_files=$(ssh "$SSH_HOST" "find '$release' -type f | wc -l"); then
  echo "could not count the files in $release" >&2
  discard_release
fi
if [[ $remote_files -ne $local_files ]]; then
  echo "transfer incomplete: $remote_files of $local_files files landed" >&2
  discard_release
fi

echo "==> switching $webroot -> $release"
if ! ssh "$SSH_HOST" bash -s -- "$webroot" "$release" <<'REMOTE'; then
set -euo pipefail
webroot=$1
release=$2

test -s "$release/index.html"
ln -sfn "$release" "$webroot.tmp"
mv -T "$webroot.tmp" "$webroot"
REMOTE
  echo "switch failed" >&2
  discard_release
fi
trap - INT TERM HUP

invalidate

if [[ $target == staging ]]; then
  echo "==> staging now serving $release (roll back with '$0 --staging --rollback')"
else
  echo "==> production now serving $release (roll back with '$0 --rollback')"
fi
