#!/usr/bin/env bash
# Private owner-only pilot approval; external distribution is deliberately disabled.
set -euo pipefail
cd "$(dirname "$0")/.."
test "${GITHUB_EVENT_NAME:-}" = release
test "${LEGO_RELEASE_SCOPE:-}" = owner-private-pilot
test "${LEGO_PILOT_APPROVED:-}" = 1
: "${GITHUB_SHA:?}" "${GITHUB_REF_NAME:?}"
test "${LEGO_PILOT_APPROVED_REVISION:-}" = "$GITHUB_SHA"
test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
[[ "$GITHUB_REF_NAME" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-rc\.[0-9]+)?$ ]]
test "$GITHUB_REF_NAME" = "$(cat VERSION)"
