#!/usr/bin/env python3
"""Real Git histories with isolated, mocked GitHub read API; no network."""
import base64
import copy
import datetime as dt
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
import fast_ci as f

NOW=dt.datetime(2026,12,7,12,0,tzinfo=dt.timezone.utc)
STAMP="2026-12-07T11:00:00Z"
STATE=b"""schema_version: 1
project: mcp-lego-renderer
mode: IMPROVE
status: in_progress
selected_step: IMP-002C
in_progress: IMP-002C
completed_steps:
- IMP-002A
- IMP-002B
verification:
  imp001f:
    status: IN_PROGRESS
    live_phase: PENDING_OWNER_AUTHORIZATION
    production_readiness: BLOCKED
    live_release_authorized: false
    paid_retry_authorized: false
    release_readiness_blocked: true
  imp002c:
    status: PENDING_CI
    scope: technical CI
    live_release_authorized: false
    paid_retry_authorized: false
next:
  recommended: IMP-002C
  reason: Verify C
execution:
  next_action: IMP-002C
steps:
  DEV-012:
    status: IN_PROGRESS
    dependencies: []
  IMP-001F:
    status: IN_PROGRESS
    dependencies: []
  IMP-002A:
    status: COMPLETE
    dependencies: []
  IMP-002B:
    status: COMPLETE
    dependencies:
    - IMP-002A
  IMP-002C:
    status: IN_PROGRESS
    dependencies:
    - IMP-002B
  IMP-002D:
    status: PENDING
    dependencies:
    - IMP-002C
"""
def success(name):
    return {"name":name,"status":"completed","conclusion":"success"}

class Fixture:
    def __init__(self):
        self.temp=tempfile.TemporaryDirectory()
        self.original=Path.cwd()
        self.root=Path(self.temp.name)
        os.chdir(self.root)
        self.git("init","-q","-b","main")
        self.git("config","user.name","CI fixture")
        self.git("config","user.email","ci@example.invalid")
        for path,raw in {"README.md":b"base readme\n","ci/fast_ci.py":b"trusted policy\n",
                         ".github/workflows/dev004-worker.yml":b"trusted workflow\n",
                         "service/src/app.ts":b"old code\n",
                         f.STATUS:STATE,f.EVIDENCE_DOC:b"# Evidence\n"}.items():
            self.write(path,raw)
        self.commit("base")
        self.base=self.git("rev-parse","HEAD")
        self.number=31
        self.runs=[]
        self.jobs={}
        self.pulls=[]
        self.git("checkout","-qb","feature")

    def close(self):
        os.chdir(self.original)
        self.temp.cleanup()

    def git(self,*args):
        return subprocess.check_output(["git",*args],stderr=subprocess.DEVNULL,text=True).strip()

    def write(self,path,raw):
        p=self.root/path
        p.parent.mkdir(parents=True,exist_ok=True)
        p.write_bytes(raw)

    def commit(self,msg):
        self.git("add","-A")
        self.git("commit","--allow-empty","-qm",msg)
        return self.git("rev-parse","HEAD")

    def merge(self,base,head):
        return self.git("commit-tree",f.local_commit(head)[0],"-p",base,"-p",head,"-m","synthetic merge")

    def evidence(self,number,base,head):
        merge=self.merge(base,head)
        tree=f.local_commit(merge)[0]
        self.runs=[]; self.jobs={}
        selected={}
        for i,(path,spec) in enumerate(f.WORKFLOWS.items()):
            rid=100+i; jid=200+i
            self.runs.append({"id":rid,"path":path,"head_sha":head,"event":"pull_request",
                "repository":{"id":f.REPO_ID},"head_repository":{"id":f.REPO_ID},
                "run_attempt":1,"status":"completed","conclusion":"success",
                "created_at":STAMP,"updated_at":STAMP})
            names=list(spec["steps"])+["Run actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683"]
            if spec["job"]!="release-control":
                names.append("Verify reusable full CI evidence")
            if spec["job"] in ("worker","service"):
                names.append("Run actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020")
            names.append(f"FULL_EVIDENCE_V1 pr={number} base={base} head={head} merge={merge}")
            self.jobs[rid]={"total_count":1,"jobs":[{"id":jid,"name":spec["job"],"head_sha":head,
                "run_attempt":1,"status":"completed","conclusion":"success",
                "steps":[success(n) for n in names]}]}
            selected[path]={"runId":rid,"attempt":1,"jobId":jid}
        self.proof={"pr":number,"base":base,"head":head,"merge":merge,"tree":tree,"runs":selected}
        return self.proof

    def current(self):
        self.head=self.git("rev-parse","HEAD")
        self.checkout=self.merge(self.base,self.head)
        self.event={"number":self.number,"repository":{"id":f.REPO_ID},
                    "pull_request":{"base":{"sha":self.base,"ref":"main","repo":{"id":f.REPO_ID}},
                                    "head":{"sha":self.head,"repo":{"id":f.REPO_ID}}}}
        return self

    def completion(self):
        self.write("service/src/app.ts",b"new code\n")
        prior=self.commit("implementation")
        self.evidence(self.number,self.base,prior)
        self.write(f.STATUS,f.completion_transition(STATE,self.proof))
        self.write(f.EVIDENCE_DOC,b"# Evidence\n\nFull CI verified.\n")
        self.commit("completion")
        return self.current()

    def docs(self):
        self.write("service/src/app.ts",b"previous merged implementation\n")
        prior=self.commit("prior PR")
        self.evidence(30,self.base,prior)
        oldbase=self.base
        self.base=self.proof["merge"]
        self.pulls=[{"number":30,"merged_at":STAMP,"merge_commit_sha":self.base,
                     "base":{"ref":"main","sha":oldbase,"repo":{"id":f.REPO_ID}},
                     "head":{"sha":prior,"repo":{"id":f.REPO_ID}}}]
        self.git("reset","--hard",self.base)
        self.write("README.md",b"edited documentation\n")
        self.commit("docs only")
        return self.current()

    def api(self,path):
        if path=="git/ref/heads/main":
            return {"object":{"sha":self.base}}
        if path.startswith("commits/") and path.endswith("/pulls?per_page=100"):
            return copy.deepcopy(self.pulls)
        if path.startswith("actions/runs?"):
            return {"total_count":len(self.runs),"workflow_runs":copy.deepcopy(self.runs)}
        if path.startswith("actions/runs/"):
            _,_,rid,_,attempt,tail=path.split("/")
            d=copy.deepcopy(self.jobs[int(rid)])
            assert tail=="jobs?per_page=100" and int(attempt)==d["jobs"][0]["run_attempt"]
            return d
        if path.startswith("git/commits/"):
            rev=path.split("/")[-1]; tree,parents=f.local_commit(rev)
            return {"sha":rev,"tree":{"sha":tree},"parents":[{"sha":p} for p in parents]}
        if path.startswith("git/trees/"):
            tree=path.split("/")[-1].split("?")[0]
            rows=f.local_tree(tree)
            return {"sha":tree,"truncated":False,"tree":[
                {"path":p,"mode":v[0],"type":v[1],"sha":v[2]} for p,v in rows.items()]}
        if path.startswith("git/blobs/"):
            oid=path.split("/")[-1]; raw=f.git("cat-file","blob",oid)
            return {"sha":oid,"encoding":"base64","size":len(raw),"content":base64.b64encode(raw).decode()}
        raise AssertionError("Unexpected API path")

    def evaluate(self,**kw):
        args={"api":self.api,"event":self.event,"checkout":self.checkout,
              "github_ref":f"refs/pull/{self.number}/merge","repo":f.REPO,
              "current_run":1000,"now":NOW}
        args.update(kw)
        return f.evaluate(**args)

class FastTests(unittest.TestCase):
    def setUp(self):
        self.x=Fixture()
        self.addCleanup(self.x.close)

    def reject(self,reason=None,**kw):
        with self.assertRaises((f.Reject,KeyError,ValueError,OSError)) as caught:
            self.x.evaluate(**kw)
        if reason:
            self.assertEqual(str(caught.exception),reason)

    def edit_completion(self,path,raw):
        self.x.write(path,raw)
        self.x.git("add","-A"); self.x.git("commit","--amend","--no-edit","-q")
        self.x.current()

    def test_completion_pass(self):
        x=self.x.completion()
        profile,proof=x.evaluate()
        self.assertEqual(profile,"FAST_COMPLETION")
        self.assertEqual(proof,x.proof)
        self.assertIn(b"live_release_authorized: false",(x.root/f.STATUS).read_bytes())
        self.assertIn(b"  DEV-012:\n    status: IN_PROGRESS",(x.root/f.STATUS).read_bytes())

    def test_readme_pass(self):
        x=self.x.docs()
        self.assertEqual(x.evaluate(),("FAST_DOC",x.proof))

    def test_no_prior_full(self):
        x=self.x.completion(); x.runs=[]
        self.reject("missing_full_run")

    def test_missing_production_build_step(self):
        x=self.x.completion()
        steps=x.jobs[102]["jobs"][0]["steps"]
        next(s for s in steps if s["name"].startswith("DEV-011 build production images"))["conclusion"]="skipped"
        self.reject("missing_full_step")

    def test_missing_marker_fast_cannot_chain(self):
        x=self.x.completion()
        x.jobs[102]["jobs"][0]["steps"].pop()
        self.reject("missing_full_marker")

    def test_stale(self):
        x=self.x.completion(); x.runs[0]["created_at"]="2026-12-05T00:00:00Z"
        self.reject("stale_or_failed_run")

    def test_future_timestamp(self):
        x=self.x.completion(); x.runs[0]["updated_at"]="2026-12-08T00:00:00Z"
        self.reject("stale_or_failed_run")

    def test_latest_run_failure(self):
        x=self.x.completion()
        r=copy.deepcopy(x.runs[0]); r["id"]=999; r["conclusion"]="failure"
        x.runs.append(r)
        self.reject("stale_or_failed_run")

    def test_rerun_not_success(self):
        x=self.x.completion(); x.runs[0]["run_attempt"]=2
        x.jobs[100]["jobs"][0]["run_attempt"]=2
        x.jobs[100]["jobs"][0]["conclusion"]="failure"
        self.reject("failed_full_job")

    def test_wrong_pr_marker(self):
        x=self.x.completion()
        x.jobs[100]["jobs"][0]["steps"][-1]["name"]=x.jobs[100]["jobs"][0]["steps"][-1]["name"].replace("pr=31","pr=32")
        self.reject("wrong_marker")

    def test_mixed_merge_markers(self):
        x=self.x.completion()
        s=x.jobs[100]["jobs"][0]["steps"][-1]
        s["name"]=s["name"].replace(x.proof["merge"],"a"*40)
        self.reject("mixed_merge_revisions")

    def test_wrong_head(self):
        x=self.x.completion(); x.runs[0]["head_sha"]="a"*40
        self.reject("stale_or_failed_run")

    def test_wrong_repo(self):
        x=self.x.completion(); x.runs[0]["head_repository"]["id"]=1
        self.reject("stale_or_failed_run")

    def test_current_fork(self):
        x=self.x.completion(); x.event["pull_request"]["head"]["repo"]["id"]=1
        self.reject("untrusted_context")

    def test_current_ref(self):
        self.x.completion()
        self.reject("untrusted_context",github_ref="refs/heads/main")

    def test_current_base_moved(self):
        x=self.x.completion()
        def api(path):
            if path=="git/ref/heads/main": return {"object":{"sha":"a"*40}}
            return x.api(path)
        self.reject("base_moved",api=api)

    def test_policy_change(self):
        self.x.completion()
        self.edit_completion("ci/fast_ci.py",b"modified gate")
        self.reject("policy_changed")

    def test_code_change(self):
        self.x.completion()
        self.edit_completion("service/src/app.ts",b"unverified code")
        self.reject("unknown_change")

    def test_unknown_doc(self):
        self.x.completion()
        self.edit_completion("docs/other.md",b"unreviewed")
        self.reject("unknown_change")

    def test_forged_evidence(self):
        x=self.x.completion()
        raw=(x.root/f.STATUS).read_bytes().replace(x.proof["head"].encode(),b"a"*40)
        self.edit_completion(f.STATUS,raw)
        self.reject("status_delta_not_canonical")

    def test_live_authorization_change(self):
        x=self.x.completion()
        raw=(x.root/f.STATUS).read_bytes().replace(b"live_release_authorized: false",b"live_release_authorized: true",1)
        self.edit_completion(f.STATUS,raw)
        self.reject("status_delta_not_canonical")

    def test_unrelated_status_change(self):
        x=self.x.completion()
        raw=(x.root/f.STATUS).read_bytes().replace(b"  DEV-012:\n    status: IN_PROGRESS",b"  DEV-012:\n    status: COMPLETE")
        self.edit_completion(f.STATUS,raw)
        self.reject("status_delta_not_canonical")

    def test_evidence_doc_rewrite(self):
        self.x.completion()
        self.edit_completion(f.EVIDENCE_DOC,b"# Changed history\n")
        self.reject("evidence_not_append_only")

    def test_status_mode(self):
        x=self.x.completion()
        (x.root/f.STATUS).chmod(0o755)
        x.git("add","-A"); x.git("commit","--amend","--no-edit","-q"); x.current()
        self.reject("structural_change")

    def test_docs_base_tree_mismatch(self):
        x=self.x.docs(); x.pulls[0]["head"]["sha"]="a"*40
        self.reject()

    def test_docs_no_base_pr(self):
        x=self.x.docs(); x.pulls=[]
        self.reject("no_unique_merged_base_pr")

    def test_api_unavailable(self):
        self.x.completion()
        self.reject(api=lambda _:(_ for _ in ()).throw(OSError("offline")))

    def test_truncated_tree(self):
        x=self.x.completion()
        def api(path):
            r=x.api(path)
            if path.startswith("git/trees/"): r["truncated"]=True
            return r
        self.reject("incomplete_tree",api=api)

    def test_bad_blob(self):
        x=self.x.completion()
        def api(path):
            r=x.api(path)
            if path.startswith("git/blobs/"): r["content"]=base64.b64encode(b"tamper").decode()
            return r
        self.reject("bad_blob",api=api)

    def test_unapproved_live_step(self):
        self.x.completion()
        raw=STATE.replace(b"IMP-002C",b"IMP-001F").replace(b"imp002c",b"imp001f")
        with self.assertRaises(f.Reject): f.completion_transition(raw,self.x.proof)

if __name__=="__main__":
    unittest.main(verbosity=2)
