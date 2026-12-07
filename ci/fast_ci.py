#!/usr/bin/env python3
"""Read-only, fail-closed reuse of actual GitHub full CI; never a release gate.
Executed from the exact base commit, not from mutable PR source.
"""
import base64
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import time
import urllib.request
import urllib.parse

REPO = "erland/mcp-lego-renderer"
REPO_ID = 1478863774
SHA = re.compile(r"[a-f0-9]{40}\Z")
MAX_AGE = dt.timedelta(hours=24)
MAX_FILE = 512 * 1024
MAX_REPLY = 8 * 1024 * 1024
WORKFLOWS = {
  ".github/workflows/dev001-render.yml": {
    "job": "render",
    "steps": [
      "Acquire and record dependencies",
      "Cache Ubuntu dependency image only",
      "Restore or build dependency layers",
      "Build and execute",
      "Upload evidence"
    ]
  },
  ".github/workflows/dev002-pdf.yml": {
    "job": "pdf",
    "steps": [
      "Acquire and record dependencies",
      "Cache Ubuntu dependency image only",
      "Restore or build dependency layers",
      "Build and execute PDF proof of concept",
      "DEV-003 core unit tests and real Linux regression",
      "Upload evidence"
    ]
  },
  ".github/workflows/dev004-worker.yml": {
    "job": "worker",
    "steps": [
      "IMP-002C classify historical renderer comparison",
      "Acquire locked inputs",
      "Cache Ubuntu dependency image only",
      "Restore or build dependency layers",
      "Build worker offline from locked inputs",
      "Unit tests in worker image",
      "Real isolated CLI regression",
      "IMP-001E compare actual archive-free renderer against locked reference",
      "DEV-007 transfer regression and DEV-010 MCP portal dispatch E2E",
      "DEV-011 build production images and exercise Compose",
      "DEV-012A scan actual local images (report, no publish)",
      "DEV-012A collect actual distribution notices and source inventory",
      "IMP-001A measure existing production image sizes (no rebuild or publish)",
      "Compare dispatcher size with IMP-001A",
      "Compare API size with IMP-001B",
      "Compare compact index API size with IMP-001C",
      "Compare archive-free renderer size with IMP-001D",
      "Verify source references and notices (no source archives or publication)",
      "Upload evidence"
    ]
  },
  ".github/workflows/dev005-service.yml": {
    "job": "service",
    "steps": [
      "Install committed npm lock",
      "Provision isolated runtime database role",
      "TypeScript build",
      "Offline Python Modal controller tests (no credentials or compute)",
      "Real PostgreSQL, HTTP MCP, OAuth, TLS, Modal accounts, dispatcher and lifecycle tests",
      "Real WebKit HTML-form regression over local HTTPS",
      "Verify dependency lock unchanged",
      "Upload evidence"
    ]
  },
  ".github/workflows/release-control.yml": {
    "job": "release-control",
    "steps": [
      "Verify release orchestration without registry writes",
      "Verify Coolify-compatible Compose contract without deployment",
      "IMP-002A verify advisory change classifier",
      "IMP-002A observe change classification (never skips checks)",
      "IMP-002B verify revision-bound fast CI",
      "IMP-002C verify targeted renderer regression"
    ]
  }
}
# Explicit non-live technical steps only. Additions require reviewed policy
# on main. Final steps with a different handoff remain FULL.
COMPLETION = {"IMP-002B": "IMP-002C", "IMP-002C": "IMP-002D",
              "IMP-002D": "IMP-002E"}
STATUS = ".system-builder/work-status.yaml"
EVIDENCE_DOC = "docs/imp-002-ci-optimization.md"
MARKER = re.compile(r"FULL_EVIDENCE_V1 pr=([1-9][0-9]*) base=([a-f0-9]{40}) head=([a-f0-9]{40}) merge=([a-f0-9]{40})\Z")


class Reject(ValueError):
    pass


def require(condition, reason):
    if not condition:
        raise Reject(reason)


def sha(s):
    return isinstance(s, str) and SHA.fullmatch(s) is not None


def git(*args):
    return subprocess.check_output(["git", *args], stderr=subprocess.DEVNULL,
                                   timeout=5)


def local_commit(rev):
    require(sha(rev), "bad_revision")
    header = git("cat-file", "-p", rev).split(b"\n\n", 1)[0].splitlines()
    trees = [x[5:].decode("ascii") for x in header if x.startswith(b"tree ")]
    parents = [x[7:].decode("ascii") for x in header if x.startswith(b"parent ")]
    require(len(trees)==1 and sha(trees[0]) and all(map(sha,parents)), "bad_commit")
    return trees[0], parents


def local_tree(rev):
    result = {}
    raw = git("ls-tree", "-r", "-z", rev)
    require(len(raw)<=MAX_REPLY and raw.endswith(b"\0"), "bad_local_tree")
    for entry in raw[:-1].split(b"\0"):
        meta, path = entry.split(b"\t",1)
        mode, kind, oid = meta.decode("ascii").split()
        name = path.decode("utf-8")
        require(name not in result and sha(oid), "bad_local_tree")
        result[name] = (mode, kind, oid)
    return result


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class Api:
    def __init__(self):
        self.deadline = time.monotonic()+35
        self.opener = urllib.request.build_opener(NoRedirect())

    def __call__(self, path):
        # No tokens or user-supplied host. Public read API only. Rate limit,
        # missing data, redirect or timeout => FULL, never a skipped test.
        require(time.monotonic()<self.deadline and not path.startswith("/")
                and ".." not in path, "api_unavailable")
        req = urllib.request.Request("https://api.github.com/repos/"+REPO+"/"+path,
                    headers={"Accept":"application/vnd.github+json",
                             "X-GitHub-Api-Version":"2022-11-28",
                             "User-Agent":"lego-ci-reuse-v1","Cache-Control":"no-cache"})
        with self.opener.open(req,timeout=min(5,max(0.1,self.deadline-time.monotonic()))) as resp:
            raw=resp.read(MAX_REPLY+1)
        require(len(raw)<=MAX_REPLY, "api_response_too_large")
        return json.loads(raw)


def remote_commit(api, rev):
    require(sha(rev), "bad_revision")
    c=api("git/commits/"+rev)
    t=c["tree"]["sha"]; parents=[x["sha"] for x in c["parents"]]
    require(c["sha"]==rev and sha(t) and all(map(sha,parents)), "bad_remote_commit")
    return t,parents


def remote_tree(api, rev):
    require(sha(rev), "bad_tree")
    data=api("git/trees/"+rev+"?recursive=1")
    require(data["sha"]==rev and data["truncated"] is False, "incomplete_tree")
    result={}
    for e in data["tree"]:
        if e["type"]=="tree":
            continue
        p=e["path"]
        require(p not in result and sha(e["sha"]), "bad_remote_tree")
        result[p]=(e["mode"],e["type"],e["sha"])
    return result


def blob(api, oid):
    require(sha(oid), "bad_blob")
    b=api("git/blobs/"+oid)
    require(b["sha"]==oid and b["encoding"]=="base64" and
            type(b["size"]) is int and 0<=b["size"]<=MAX_FILE,"bad_blob")
    raw=base64.b64decode("".join(b["content"].split()),validate=True)
    require(len(raw)==b["size"] and hashlib.sha1(
        b"blob "+str(len(raw)).encode()+b"\0"+raw).hexdigest()==oid,"bad_blob")
    return raw


def policy(tree):
    return {p:v for p,v in tree.items() if p.startswith((".github/","ci/"))}


def delta(a,b):
    return {p for p in a.keys()|b.keys() if a.get(p)!=b.get(p)}


def regular_modifications(a,b,allowed):
    changes=delta(a,b)
    require(bool(changes) and changes<=allowed,"unknown_change")
    require(all(p in a and p in b and a[p][:2]==b[p][:2]==("100644","blob")
                for p in changes),"structural_change")
    return changes


def fresh(value,now):
    t=dt.datetime.fromisoformat(value.replace("Z","+00:00"))
    return dt.timedelta(0)<=now-t<=MAX_AGE


def successful(steps,name):
    matches=[s for s in steps if s["name"]==name]
    return len(matches)==1 and matches[0]["status"]=="completed" and matches[0]["conclusion"]=="success"


def full_proof(api,number,base,head,now,current_run):
    # Latest run for each exact head/path, latest attempt only. No fallback
    # to an older successful rerun if a newer one is failed or still running.
    data=api("actions/runs?event=pull_request&head_sha="+head+"&per_page=100")
    runs=data["workflow_runs"]
    require(data["total_count"]==len(runs) and len(runs)<100,"incomplete_runs")
    chosen={}; merge=None
    for path,spec in WORKFLOWS.items():
        matches=[r for r in runs if r["path"]==path]
        require(bool(matches),"missing_full_run")
        r=max(matches,key=lambda x:x["id"])
        rid,attempt=r["id"],r["run_attempt"]
        require(type(rid) is int and 0<rid<current_run and type(attempt) is int and attempt>=1
                and r["head_sha"]==head and r["event"]=="pull_request"
                and r["repository"]["id"]==r["head_repository"]["id"]==REPO_ID
                and r["status"]=="completed" and r["conclusion"]=="success"
                and fresh(r["created_at"],now) and fresh(r["updated_at"],now),"stale_or_failed_run")
        j=api(f"actions/runs/{rid}/attempts/{attempt}/jobs?per_page=100")
        require(j["total_count"]==1 and len(j["jobs"])==1,"unexpected_jobs")
        job=j["jobs"][0]
        require(job["name"]==spec["job"] and job["head_sha"]==head and
                job["run_attempt"]==attempt and job["status"]=="completed"
                and job["conclusion"]=="success","failed_full_job")
        steps=job["steps"]
        required=list(spec["steps"])+["Run actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683"]
        if spec["job"]!="release-control":
            required.append("Verify reusable full CI evidence")
        if spec["job"] in ("worker","service"):
            required.append("Run actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020")
        require(all(successful(steps,n) for n in required),"missing_full_step")
        markers=[s for s in steps if s["name"].startswith("FULL_EVIDENCE_V1 ")]
        require(len(markers)==1 and successful(steps,markers[0]["name"]),"missing_full_marker")
        m=MARKER.fullmatch(markers[0]["name"])
        require(m is not None and m.groups()[:3]==(str(number),base,head),"wrong_marker")
        candidate=m.group(4)
        require(merge is None or merge==candidate,"mixed_merge_revisions")
        merge=candidate
        chosen[path]={"runId":rid,"attempt":attempt,"jobId":job["id"]}
    tree,parents=remote_commit(api,merge)
    require(parents==[base,head],"wrong_proof_parents")
    head_tree,_=remote_commit(api,head)
    require(head_tree==tree,"proof_merge_differs_from_head")
    return {"pr":number,"base":base,"head":head,"merge":merge,"tree":tree,"runs":chosen}


def text_file(raw):
    require(len(raw)<=MAX_FILE and b"\0" not in raw and b"\r" not in raw,"bad_document")
    return raw.decode("utf-8")


def completion_transition(old,proof):
    """Exact byte-preserving status transition; not a permissive YAML parser.
    Any different formatting, extra field or unreviewed step => full CI.
    """
    s=text_file(old)
    m=re.search(r"(?m)^selected_step: ([A-Z0-9-]+)\nin_progress: \1$",s)
    require(m is not None and m.group(1) in COMPLETION,"unapproved_completion")
    active=m.group(1); next_step=COMPLETION[active]
    key=active.lower().replace("-","")
    def replace_one(a,b):
        nonlocal s
        require(s.count(a)==1,"ambiguous_status")
        s=s.replace(a,b,1)
    completed=s.split("\ncompleted_steps:\n",1)[1].split("\nverification:\n",1)[0]
    names=completed.splitlines()
    require(all(re.fullmatch(r"- [A-Z0-9-]+",n) for n in names)
            and len(names)==len(set(names)) and "- "+active not in names
            and "- "+next_step not in names,"invalid_completed_list")
    require(s.count(f"\n  {next_step}:\n    status: PENDING\n    dependencies:\n    - {active}\n")==1,
            "unapproved_next_step")
    # Only the named technical verification entry may change, and only by
    # inserting canonical server-derived evidence into a PENDING_CI record.
    entry=re.search(r"(?ms)^  "+key+r":\n    status: PENDING_CI\n(.*?)(?=^  [a-zA-Z0-9_-]+:\n|^next:\n)",s)
    require(entry is not None and not re.search(r"(?m)^    (verified_|pr_run_ids:)",entry.group(1)),
            "unapproved_verification_record")
    ids=sorted(x["runId"] for x in proof["runs"].values())
    replacement=(f"  {key}:\n    status: COMPLETE\n    verified_pr: {proof['pr']}\n"
                 f"    verified_head_sha: {proof['head']}\n"
                 f"    verified_ci_revision: {proof['merge']}\n"
                 f"    verified_tree_sha: {proof['tree']}\n"
                 f"    pr_run_ids: [{', '.join(map(str,ids))}]\n")
    replace_one(f"  {key}:\n    status: PENDING_CI\n",replacement)
    replace_one(f"selected_step: {active}\nin_progress: {active}\n",
                f"selected_step: {next_step}\nin_progress: null\n")
    replace_one("\nverification:\n",f"\n- {active}\nverification:\n")
    pattern=r"(?m)^next:\n  recommended: "+active+r"\n  reason: [^\n]+\nexecution:\n  next_action: "+active+r"$"
    match=re.search(pattern,s)
    require(match is not None,"unapproved_handoff")
    replace_one(match.group(0),f"next:\n  recommended: {next_step}\n"
                f"  reason: Verified full CI on PR {proof['pr']}; proceed to {next_step} after merge. Live acceptance remains blocked.\n"
                f"execution:\n  next_action: {next_step}")
    replace_one(f"\n  {active}:\n    status: IN_PROGRESS\n",
                f"\n  {active}:\n    status: COMPLETE\n")
    return s.encode("utf-8")


def evaluate(api,event,checkout,github_ref,repo,current_run,now,
             commit=local_commit,tree=local_tree,read=lambda rev,p:git("show",rev+":"+p)):
    require(repo==REPO and event["repository"]["id"]==REPO_ID,"wrong_repo")
    pr=event["pull_request"]; number=event["number"]
    base,head=pr["base"]["sha"],pr["head"]["sha"]
    require(type(number) is int and number>0 and pr["base"]["ref"]=="main"
            and pr["base"]["repo"]["id"]==pr["head"]["repo"]["id"]==REPO_ID
            and github_ref==f"refs/pull/{number}/merge" and all(map(sha,(base,head,checkout))),
            "untrusted_context")
    current_tree,parents=commit(checkout)
    head_tree,head_parents=commit(head)
    require(parents==[base,head] and current_tree==head_tree,"merge_context_changed")
    require(api("git/ref/heads/main")["object"]["sha"]==base,"base_moved")
    bt=tree(base); ct=tree(checkout)
    require(policy(bt)==policy(ct),"policy_changed")
    # README-only cumulative change can reuse exact merged base proof. Any
    # other change needs direct previous full head in this same PR.
    cumulative=delta(bt,ct)
    if cumulative=={"README.md"}:
        regular_modifications(bt,ct,{"README.md"})
        text_file(read(checkout,"README.md"))
        pulls=api("commits/"+base+"/pulls?per_page=100")
        matches=[p for p in pulls if p["merged_at"] and p["merge_commit_sha"]==base
                 and p["base"]["ref"]=="main" and
                 p["base"]["repo"]["id"]==p["head"]["repo"]["id"]==REPO_ID]
        require(len(matches)==1,"no_unique_merged_base_pr")
        p=matches[0]
        proof=full_proof(api,p["number"],p["base"]["sha"],p["head"]["sha"],now,current_run)
        require(proof["tree"]==commit(base)[0],"base_tree_not_verified")
        return "FAST_DOC",proof
    require(len(head_parents)==1,"not_direct_completion")
    previous=head_parents[0]
    proof=full_proof(api,number,base,previous,now,current_run)
    pt=remote_tree(api,proof["tree"])
    require(policy(bt)==policy(pt),"prior_policy_changed")
    changes=regular_modifications(pt,ct,{STATUS,EVIDENCE_DOC})
    require(STATUS in changes,"no_status_transition")
    before=blob(api,pt[STATUS][2]); after=read(checkout,STATUS)
    require(completion_transition(before,proof)==after,"status_delta_not_canonical")
    if EVIDENCE_DOC in changes:
        old=blob(api,pt[EVIDENCE_DOC][2]); new=read(checkout,EVIDENCE_DOC)
        text_file(new)
        require(new.startswith(old+b"\n") and len(new)>len(old)+1,"evidence_not_append_only")
    return "FAST_COMPLETION",proof


def main():
    report={"profile":"FULL","reason":"non_pr_or_missing_evidence","reuse":False}
    start=time.monotonic()
    try:
        if os.environ.get("GITHUB_EVENT_NAME")=="pull_request":
            with open(os.environ["GITHUB_EVENT_PATH"],"rb") as stream:
                raw=stream.read(MAX_FILE+1)
            require(len(raw)<=MAX_FILE,"event_too_large")
            event=json.loads(raw)
            checkout=os.environ["GITHUB_SHA"]
            require(git("rev-parse","HEAD").decode("ascii").strip()==checkout,"checkout_mismatch")
            profile,proof=evaluate(Api(),event,checkout,os.environ["GITHUB_REF"],
                os.environ["GITHUB_REPOSITORY"],int(os.environ["GITHUB_RUN_ID"]),
                dt.datetime.now(dt.timezone.utc))
            require(Api()("git/ref/heads/main")["object"]["sha"]==event["pull_request"]["base"]["sha"],"base_moved")
            report={"profile":profile,"reason":"verified_full_ci","reuse":True,
                    "checkout":checkout,"proof":proof}
    except Reject as e:
        report["reason"]=str(e)
    except Exception:
        # Never log arbitrary remote data, event fields or file contents.
        report["reason"]="evidence_unavailable_or_invalid"
    report["gateSeconds"]=round(time.monotonic()-start,3)
    print("CI_REUSE "+json.dumps(report,sort_keys=True))
    with open(os.environ["GITHUB_STEP_SUMMARY"],"a",encoding="utf-8") as f:
        f.write("### CI reuse decision\n\n```json\n"+json.dumps(report,indent=2,sort_keys=True)+"\n```\n")
    # Write only after all verification and reporting succeeded.
    with open(os.environ["GITHUB_OUTPUT"],"a",encoding="ascii") as f:
        f.write("reuse="+str(report["reuse"]).lower()+"\n")


if __name__=="__main__":
    main()
