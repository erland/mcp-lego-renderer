#!/usr/bin/env bash
# An owner's published release or explicit manual retry is the approval.
# This script is also used in registry-free CI fixtures.
set -euo pipefail
fail(){ echo "Release refused: $1" >&2; exit 1; }
[[ "${GITHUB_REPOSITORY:-}" = erland/mcp-lego-renderer ]] || fail 'wrong repository'
owner="${GITHUB_REPOSITORY%%/*}"
[[ "${GITHUB_ACTOR:-}" = "$owner" && "${GITHUB_TRIGGERING_ACTOR:-}" = "$owner" ]] || fail 'owner action required'
[[ "${RELEASE_TAG:-}" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-rc\.[0-9]+)?$ ]] || fail 'invalid release tag'
[[ "${RELEASE_REVISION:-}" =~ ^[a-f0-9]{40}$ ]] || fail 'invalid release revision'
case "${GITHUB_EVENT_NAME:-}" in
  release)
    [[ "${GITHUB_REF:-}" = "refs/tags/$RELEASE_TAG" && "${GITHUB_SHA:-}" = "$RELEASE_REVISION" ]] || fail 'release ref/revision mismatch' ;;
  workflow_dispatch)
    [[ "${GITHUB_REF:-}" = refs/heads/main ]] || fail 'manual retry must run from main' ;;
  *) fail 'not a release or manual retry' ;;
esac
