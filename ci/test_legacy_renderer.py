#!/usr/bin/env python3
"""Exercise real Git histories and the actual worker size-check program."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import legacy_renderer as g

ROOT = Path(__file__).resolve().parents[1]
WORKFLOW = (ROOT/".github/workflows/dev004-worker.yml").read_text()
SIZE = WORKFLOW.split("      - name: Compare archive-free renderer size with IMP-001D\n",1)[1]
SIZE = SIZE.split("          python3 - <<'PY'\n",1)[1].split("\n          PY",1)[0]
SIZE = "\n".join(line[10:] for line in SIZE.splitlines())


class GitTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.git("init", "-q", "-b", "main")
        self.git("config", "user.name", "Fixture")
        self.git("config", "user.email", "fixture@example.invalid")
        for path in ["README.md", "service/src/ops/health.ts", "renderer/core.py",
                     "service/src/auth/web-ui.ts", "service/package-lock.json",
                     "worker/Dockerfile", "deploy/build-renderer.sh",
                     "tests/worker/linux_regression.py", "ci/legacy_renderer.py",
                     ".github/workflows/dev004-worker.yml", "docs/unknown.md"]:
            self.write(path, "old\n")
        self.base = self.commit()
        self.git("checkout", "-qb", "feature")

    def git(self, *args):
        return subprocess.check_output(["git", "-C", str(self.root), *args],
                                       text=True, stderr=subprocess.DEVNULL).strip()

    def write(self, name, value):
        p = self.root/name
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(value)

    def commit(self):
        self.git("add", "-A")
        self.git("commit", "-qm", "fixture", "--allow-empty")
        return self.git("rev-parse", "HEAD")

    def context(self):
        head = self.commit()
        tree = self.git("rev-parse", head+"^{tree}")
        merge = self.git("commit-tree", tree, "-p", self.base, "-p", head, "-m", "merge")
        self.git("checkout", "-q", "--detach", merge)
        event = {"number": 7, "repository": {"id": g.REPO_ID},
                 "pull_request": {"base": {"sha": self.base, "ref": "main", "repo": {"id": g.REPO_ID}},
                                  "head": {"sha": head, "repo": {"id": g.REPO_ID}}}}
        return event, merge

    def decide(self, event, merge, name="pull_request", ref="refs/pull/7/merge", source=""):
        return g.classify(self.root, name, event, merge, ref, source)[0]

    def test_allowed_health(self):
        self.write("service/src/ops/health.ts", "new\n")
        self.assertTrue(self.decide(*self.context()))

    def test_allowed_readme(self):
        self.write("README.md", "new\n")
        self.assertTrue(self.decide(*self.context()))

    def test_cumulative_mixed_changes(self):
        self.write("renderer/core.py", "new\n")
        self.commit()
        self.write("README.md", "new\n")
        self.assertFalse(self.decide(*self.context()))

    def test_unknown_paths(self):
        self.write("docs/unknown.md", "new\n")
        self.assertFalse(self.decide(*self.context()))

    def test_sensitive_paths(self):
        for name in ["service/src/auth/web-ui.ts", "service/package-lock.json", "worker/Dockerfile",
                     "deploy/build-renderer.sh", "tests/worker/linux_regression.py",
                     "ci/legacy_renderer.py", ".github/workflows/dev004-worker.yml"]:
            with self.subTest(path=name):
                self.git("checkout", "-q", "--detach", self.base)
                self.write(name, "new\n")
                self.assertFalse(self.decide(*self.context()))

    def test_empty(self):
        self.assertFalse(self.decide(*self.context()))

    def test_added(self):
        self.write("service/src/ops/new.ts", "new\n")
        self.assertFalse(self.decide(*self.context()))

    def test_deleted(self):
        (self.root/"README.md").unlink()
        self.assertFalse(self.decide(*self.context()))

    def test_mode(self):
        (self.root/"README.md").chmod(0o755)
        self.assertFalse(self.decide(*self.context()))

    def test_symlink(self):
        (self.root/"README.md").unlink()
        (self.root/"README.md").symlink_to("renderer/core.py")
        self.assertFalse(self.decide(*self.context()))

    def test_renamed(self):
        (self.root/"README.md").rename(self.root/"renamed.md")
        self.assertFalse(self.decide(*self.context()))

    def test_wrong_context(self):
        self.write("README.md", "new\n")
        e,m = self.context()
        self.assertFalse(self.decide(e,m,ref="refs/heads/main"))
        self.assertFalse(self.decide(e,self.base))
        e["pull_request"]["head"]["repo"]["id"] = 1
        self.assertFalse(self.decide(e,m))

    def test_non_pr_explicit(self):
        self.write("README.md", "new\n")
        e,m = self.context()
        for event in ["push","workflow_dispatch","workflow_call","release"]:
            self.assertFalse(self.decide(e,m,name=event))
        self.assertFalse(self.decide(e,m,source=self.base))

    def test_git_failure(self):
        self.write("README.md", "new\n")
        e,m = self.context()
        with patch.object(g,"git",side_effect=OSError) as failing:
            self.assertFalse(self.decide(e,m))
            failing.assert_called_once()

    def test_merge_tree_differs(self):
        self.write("README.md", "new\n")
        e,m = self.context()
        tree = self.git("rev-parse", self.base+"^{tree}")
        other = self.git("commit-tree", tree, "-p", self.base, "-p",
                         e["pull_request"]["head"]["sha"], "-m", "different merge tree")
        self.git("checkout", "-q", "--detach", other)
        self.assertFalse(self.decide(e,other))


class ReportTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.old = Path.cwd()
        self.addCleanup(os.chdir,self.old)
        os.chdir(self.temp.name)
        self.p = Path("worker/output/deployment")
        self.p.mkdir(parents=True)
        self.report = {"revision":"a"*40,"images":{
            "api":{"imageInspectBytes":291804534},
            "renderer":{"imageInspectBytes":1021780516,"imageId":"candidate",
                        "historyEntries":[],"rootfsDiffIds":["x"]*7}}}
        self.eq = {"status":"PASS","candidateId":"candidate","candidateBytes":1021780516,
                   "referenceLayers":9,"candidateLayers":7,"referenceBytes":1159847830,
                   "savedBytes":138067314}

    def run_size(self, skip="", evidence=False):
        (self.p/"image-size-report.json").write_text(json.dumps(self.report))
        if evidence:
            (self.p.parent/"renderer-archive-equivalence.json").write_text(json.dumps(self.eq))
        with patch.dict(os.environ, {"LEGACY_SKIP":skip}):
            exec(compile(SIZE,"actual-worker-size-check","exec"),{})
        return json.loads((self.p/"renderer-size-comparison.json").read_text())

    def test_targeted_honest(self):
        result = self.run_size("true")
        self.assertEqual(result["historicalEquivalence"],"NOT_RUN_TARGETED")
        self.assertNotIn("sameBuildSavedBytes",result)

    def test_targeted_rejects_stale(self):
        with self.assertRaises(AssertionError):
            self.run_size("true",True)

    def test_targeted_rejects_layer_and_excessive_growth(self):
        renderer = self.report["images"]["renderer"]
        renderer["rootfsDiffIds"].append("extra")
        with self.assertRaises(AssertionError):
            self.run_size("true")
        renderer["rootfsDiffIds"].pop()
        renderer["imageInspectBytes"] = 1159847830
        with self.assertRaises(AssertionError):
            self.run_size("true")
        renderer["imageInspectBytes"] = 1050091006
        self.report["images"]["api"]["imageInspectBytes"] = 839686718
        with self.assertRaises(AssertionError):
            self.run_size("true")

    def test_targeted_allows_measured_ubuntu_update_growth(self):
        self.report["images"]["renderer"]["imageInspectBytes"] = 1050091006
        self.report["images"]["api"]["imageInspectBytes"] = 320167204
        result = self.run_size("true")
        self.assertEqual(result["historicalEquivalence"],"NOT_RUN_TARGETED")
        self.assertEqual(result["afterBytes"],1050091006)

    def test_archive_history_fails(self):
        self.report["images"]["renderer"]["historyEntries"]=[{"kind":"ldraw_archive_copy"}]
        with self.assertRaises(AssertionError):
            self.run_size("true")

    def test_full_requires_report(self):
        with self.assertRaises(FileNotFoundError):
            self.run_size()

    def test_full_checks_report(self):
        self.assertEqual(self.run_size("",True)["historicalEquivalence"],"PASS")
        self.eq["candidateId"]="wrong"
        with self.assertRaises(AssertionError):
            self.run_size("",True)

    def test_targeted_cannot_stamp_full_marker(self):
        marker=WORKFLOW.split("      - name: FULL_EVIDENCE_V1",1)[1].split("\n",2)[1]
        self.assertIn("steps.legacy.outputs.skip != 'true'",marker)


if __name__ == "__main__":
    unittest.main()
