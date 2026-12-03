#!/usr/bin/env bash
# Real Git history/tag resolution, fake read-only release API. No network.
set -euo pipefail
script_dir="$(cd "$(dirname "$0")" && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
git init -q --bare "$work/remote.git"
git init -q -b main "$work/project"
cd "$work/project"
git config user.name CI
git config user.email ci@example.test
git commit --allow-empty -qm 'older release'
old="$(git rev-parse HEAD)"
git tag -a v0.5.0 -m 'published older release'
git commit --allow-empty -qm 'release workflow repair'
main="$(git rev-parse HEAD)"
git tag v0.6.0
git switch -qc unmerged "$old"
git commit --allow-empty -qm 'unmerged'
git tag v9.9.9
git switch -q main
git remote add origin "$work/remote.git"
git push -q origin main --tags
mkdir "$work/bin"
cat > "$work/bin/gh" <<'SH'
#!/usr/bin/env bash
set -eu
[[ "$1 $2" = "release view" ]]
case "${FAKE_RELEASE:-published}" in
  absent) exit 1 ;;
  draft) printf '{"tagName":"%s","isDraft":true,"publishedAt":null}\n' "$3" ;;
  *) printf '{"tagName":"%s","isDraft":false,"publishedAt":"2026-12-02T18:54:33Z"}\n' "$3" ;;
esac
SH
chmod 700 "$work/bin/gh"
export PATH="$work/bin:$PATH" GITHUB_REPOSITORY=erland/mcp-lego-renderer GITHUB_ACTOR=erland GITHUB_TRIGGERING_ACTOR=erland
export GITHUB_EVENT_NAME=workflow_dispatch GITHUB_REF=refs/heads/main GITHUB_SHA="$main" GITHUB_OUTPUT="$work/output"
bash "$script_dir/resolve-release.sh" v0.5.0
grep -qx 'tag=v0.5.0' "$GITHUB_OUTPUT"
grep -qx "revision=$old" "$GITHUB_OUTPUT"
: > "$GITHUB_OUTPUT"
GITHUB_EVENT_NAME=release GITHUB_REF=refs/tags/v0.6.0 GITHUB_SHA="$main" bash "$script_dir/resolve-release.sh" v0.6.0
grep -qx "revision=$main" "$GITHUB_OUTPUT"
: > "$GITHUB_OUTPUT"
for mode in draft absent; do
  if FAKE_RELEASE="$mode" bash "$script_dir/resolve-release.sh" v0.5.0; then exit 1; fi
done
if bash "$script_dir/resolve-release.sh" latest; then exit 1; fi
if bash "$script_dir/resolve-release.sh" v9.9.9; then exit 1; fi
if GITHUB_ACTOR=other bash "$script_dir/resolve-release.sh" v0.5.0; then exit 1; fi
if GITHUB_REF=refs/heads/feature bash "$script_dir/resolve-release.sh" v0.5.0; then exit 1; fi
if EXPECTED_RELEASE_REVISION="$main" bash "$script_dir/resolve-release.sh" v0.5.0; then exit 1; fi
if GITHUB_EVENT_NAME=release GITHUB_REF=refs/tags/v0.5.0 GITHUB_SHA="$main" bash "$script_dir/resolve-release.sh" v0.5.0; then exit 1; fi
test ! -s "$GITHUB_OUTPUT"
echo 'Published tag resolution, annotated tag, older release retry, exact revision and negative gates: PASS'
