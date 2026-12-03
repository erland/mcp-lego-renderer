#!/usr/bin/env bash
# Resolve a real, published tag without trusting target_commitish or mutable main.
set -euo pipefail
script_dir="$(cd "$(dirname "$0")" && pwd)"
tag="${1:?release tag required}"
[[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-rc\.[0-9]+)?$ ]] || { echo 'Invalid release tag' >&2; exit 1; }
# Check exact release (not latest, not a draft, not merely a Git tag).
gh release view "$tag" --repo "$GITHUB_REPOSITORY" --json tagName,isDraft,publishedAt |
  python3 -c 'import json,sys; r=json.load(sys.stdin); assert r["tagName"]==sys.argv[1] and r["isDraft"] is False and r["publishedAt"], "Published release required"' "$tag"
git fetch --no-tags origin refs/heads/main:refs/remotes/origin/main "refs/tags/$tag:refs/tags/$tag"
revision="$(git rev-parse --verify "refs/tags/$tag^{commit}")"
git merge-base --is-ancestor "$revision" origin/main
export RELEASE_TAG="$tag" RELEASE_REVISION="$revision"
bash "$script_dir/check-pilot-approval.sh"
if [[ -n "${EXPECTED_RELEASE_REVISION:-}" && "$revision" != "$EXPECTED_RELEASE_REVISION" ]]; then
  echo 'Release tag moved since verification' >&2; exit 1
fi
printf 'tag=%s\nrevision=%s\n' "$tag" "$revision" >> "${GITHUB_OUTPUT:?}"
echo "Verified published release $tag at $revision"
