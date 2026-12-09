#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
out="$PWD/worker/output/deployment/security"
# Optional audit directory contains only the exact published release lock and manifest.
audit_dir="${1:-$PWD/service}"
[[ "$#" -le 1 && -f "$audit_dir/package-lock.json" && -f "$audit_dir/package.json" ]]
mkdir -p "$out"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
version=0.76.2
archive=trivy_0.76.2_Linux-64bit.tar.gz
curl -fsSL --retry 3 --retry-all-errors --max-time 180 "https://github.com/aquasecurity/trivy/releases/download/v$version/$archive" -o "$work/$archive"
echo "bc0fc726e017b8927a62b2d3531d7a84ee01769daf5c99ed866dced54089fdbf  $work/$archive" | sha256sum -c -
tar -xzf "$work/$archive" -C "$work" trivy
export TRIVY_CACHE_DIR="$work/cache"
export TRIVY_DISABLE_VEX_NOTICE=true
"$work/trivy" --version > "$out/scanner-version.txt"
"$work/trivy" image --download-db-only --timeout 5m
for image in lego-api:dev011 lego-dispatch:dev011 lego-worker:dev004; do
  name="${image/:/-}"
  "$work/trivy" image --image-src docker --skip-db-update --scanners vuln --list-all-pkgs --format json --output "$out/$name.json" --timeout 5m "$image"
  docker image inspect "$image" --format "{{.Id}}" > "$out/$name.id"
done
# Audit the exact npm lock even if an image scanner cannot identify every Node package.
lock_before="$(sha256sum "$audit_dir/package-lock.json")"
audit_rc=0
(cd "$audit_dir" && npm audit --ignore-scripts --omit=dev --package-lock-only --registry=https://registry.npmjs.org --fetch-retries=2 --fetch-timeout=30000 --json) > "$out/npm-audit.json" || audit_rc=$?
test "$audit_rc" -le 1
test "$(sha256sum "$audit_dir/package-lock.json")" = "$lock_before"
"$work/trivy" --version > "$out/scanner-version.txt"
python3 - "$out" <<'PY'
import collections,json,pathlib,sys
root=pathlib.Path(sys.argv[1]); images={}; actionable=[]
for name in ("lego-api-dev011","lego-dispatch-dev011","lego-worker-dev004"):
    data=json.loads((root/(name+".json")).read_text())
    assert data.get("Results"), f"Empty scan: {name}"
    assert data.get("Metadata",{}).get("OS"), f"No OS inventory: {name}"
    counts=collections.Counter(); findings=[]
    for result in data["Results"]:
        for v in result.get("Vulnerabilities") or []:
            severity=v.get("Severity","UNKNOWN"); counts[severity]+=1
            if severity in ("HIGH","CRITICAL"):
                finding={k:v.get(k,"") for k in ("VulnerabilityID","PkgName","InstalledVersion","FixedVersion","Severity","Status")}
                finding["target"]=result.get("Target","")
                findings.append(finding)
                actionable.append(dict(finding,image=name))
    image_id=(root/(name+".id")).read_text().strip()
    assert data.get("Metadata",{}).get("ImageID")==image_id, f"Image mismatch: {name}"
    images[name]={"imageId":image_id,"counts":dict(counts),"highCritical":findings}
audit=json.loads((root/"npm-audit.json").read_text())
assert "error" not in audit and "metadata" in audit and "vulnerabilities" in audit["metadata"], "npm audit did not return valid results"
npm_counts=audit["metadata"]["vulnerabilities"]
assert all(k in npm_counts and isinstance(npm_counts[k],int) and npm_counts[k]>=0 for k in ("high","critical"))
total=len(actionable)+npm_counts["high"]+npm_counts["critical"]
result={"status":"REVIEW_REQUIRED" if total else "NO_HIGH_CRITICAL_REPORTED","scanner":"Trivy 0.76.2 plus npm audit","images":images,"npmAuditCounts":npm_counts,"highCriticalTotal":total}

(root/"scan-summary.json").write_text(json.dumps(result,indent=2)+"\n")
print(json.dumps({"status":result["status"],"counts":{k:v["counts"] for k,v in images.items()},"npm":npm_counts},indent=2))
PY
# CI collects findings; release separately fails closed unless all high/critical findings are resolved.
