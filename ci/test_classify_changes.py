#!/usr/bin/env python3
"""Real Git histories plus malformed evidence; no network or new dependencies."""
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import classify_changes as classifier


class ClassifierTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.git("init", "-q", "-b", "main")
        self.git("config", "user.email", "ci@example.invalid")
        self.git("config", "user.name", "CI fixture")
        self.write("README.md", "old\n")
        self.write("service/src/app.ts", "old\n")
        self.write("docs/acceptance.md", "old\n")
        self.write(".system-builder/work-status.yaml", "old\n")
        self.git("add", ".")
        self.git("commit", "-qm", "base")
        self.base = self.git("rev-parse", "HEAD")
        self.git("checkout", "-qb", "feature")

    def git(self, *args):
        return subprocess.check_output(["git", "-C", str(self.root), *args],
                                       stderr=subprocess.DEVNULL, text=True).strip()

    def write(self, name, value):
        p = self.root / name
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(value)

    def commit(self):
        self.git("add", "-A")
        self.git("commit", "--allow-empty", "-qm", "fixture")

    def merge(self):
        self.head = self.git("rev-parse", "HEAD")
        self.git("checkout", "-q", "main")
        self.git("merge", "--no-ff", "-qm", "synthetic merge", "feature")
        self.checkout = self.git("rev-parse", "HEAD")
        self.event = {"number": 7, "pull_request": {
            "base": {"sha": self.base, "ref": "main"}, "head": {"sha": self.head}}}

    def result(self, expected, reason=None, **overrides):
        args = {"root": self.root, "event_name": "pull_request",
                "event": self.event, "checkout": self.checkout,
                "github_ref": "refs/pull/7/merge"}
        args.update(overrides)
        actual = classifier.classify(**args)
        self.assertEqual(actual["candidate"], expected, actual)
        self.assertEqual(actual["effectiveProfile"], "FULL")
        self.assertEqual(actual["mode"], "observe")
        if reason:
            self.assertEqual(actual["reason"], reason)
        return actual

    def change_readme(self):
        self.write("README.md", "new\n")
        self.commit()
        self.merge()

    def test_exact_document(self):
        self.change_readme()
        self.assertEqual(self.result("FAST_CANDIDATE", "reviewed_document_only")["changedCount"], 1)

    def test_code_and_doc(self):
        self.write("README.md", "new\n")
        self.write("service/src/app.ts", "new\n")
        self.commit()
        self.merge()
        self.result("FULL", "path_not_allowlisted")

    def test_completion_cumulative_diff(self):
        self.write("service/src/app.ts", "new\n")
        self.commit()
        self.write("README.md", "completion\n")
        self.commit()
        self.merge()
        self.result("FULL", "path_not_allowlisted")

    def test_status(self):
        self.write(".system-builder/work-status.yaml", "complete\n")
        self.commit()
        self.merge()
        self.result("FULL", "path_not_allowlisted")

    def test_acceptance_doc(self):
        self.write("docs/acceptance.md", "weaker\n")
        self.commit()
        self.merge()
        self.result("FULL", "path_not_allowlisted")

    def test_unknown_markdown(self):
        self.write("docs/new.md", "new\n")
        self.commit()
        self.merge()
        self.result("FULL")

    def test_delete(self):
        (self.root/"README.md").unlink()
        self.commit()
        self.merge()
        self.result("FULL", "structural_or_mode_change")

    def test_rename(self):
        self.git("mv", "README.md", "renamed.md")
        self.commit()
        self.merge()
        self.result("FULL", "structural_or_mode_change")

    def test_executable_bit(self):
        (self.root/"README.md").chmod(0o755)
        self.commit()
        self.merge()
        self.result("FULL", "structural_or_mode_change")

    def test_symlink(self):
        (self.root/"README.md").unlink()
        (self.root/"README.md").symlink_to("docs/acceptance.md")
        self.commit()
        self.merge()
        self.result("FULL", "structural_or_mode_change")

    def test_empty(self):
        self.commit()
        self.merge()
        self.result("FULL", "empty_diff")

    def test_other_events(self):
        self.change_readme()
        for name in ("push", "workflow_dispatch", "workflow_call", "release",
                     "pull_request_target", "", "unknown"):
            with self.subTest(name=name):
                self.result("FULL", "non_pr_event", event_name=name)

    def test_bad_event(self):
        self.change_readme()
        for event in (None, {}, {"number": True, "pull_request": self.event["pull_request"]}):
            with self.subTest(event=event):
                self.result("FULL", event=event)

    def test_wrong_checkout(self):
        self.change_readme()
        self.result("FULL", "checkout_mismatch", checkout=self.head)

    def test_wrong_base_or_head(self):
        self.change_readme()
        for side in ("base", "head"):
            event = json.loads(json.dumps(self.event))
            event["pull_request"][side]["sha"] = "0"*40
            self.result("FULL", "merge_parent_mismatch", event=event)

    def test_wrong_ref(self):
        self.change_readme()
        self.result("FULL", "untrusted_revision_context", github_ref="refs/heads/main")

    def test_malformed_sha(self):
        self.change_readme()
        self.result("FULL", "untrusted_revision_context", checkout="HEAD~1")

    def test_missing_git_evidence(self):
        self.change_readme()
        with patch.object(classifier, "git", side_effect=subprocess.CalledProcessError(1, ["git"])):
            self.result("FULL", "classification_uncertain")

    def test_malformed_raw_diff(self):
        self.change_readme()
        for raw in (b"bad\0README.md\0", b"unclosed", b"bad\0", b"x"*(classifier.MAX_DIFF+1)):
            with self.subTest(length=len(raw)):
                with patch.object(classifier, "git", side_effect=[
                    self.checkout.encode(), f"{self.base} {self.head}".encode(), raw]):
                    self.result("FULL", "unsupported_diff")

    def test_non_utf8_path(self):
        self.change_readme()
        raw = b":100644 100644 "+b"1"*40+b" "+b"2"*40+b" M\0\xff\0"
        with patch.object(classifier, "git", side_effect=[
                self.checkout.encode(), f"{self.base} {self.head}".encode(), raw]):
            self.result("FULL", "classification_uncertain")

    def test_event_file(self):
        self.change_readme()
        path = self.root/"event.json"
        env = {"GITHUB_EVENT_NAME": "pull_request", "GITHUB_EVENT_PATH": str(path),
               "GITHUB_SHA": self.checkout, "GITHUB_REF": "refs/pull/7/merge"}
        self.assertEqual(classifier.observe(self.root, env)["candidate"], "FULL")
        path.write_text(json.dumps(self.event))
        self.assertEqual(classifier.observe(self.root, env)["candidate"], "FAST_CANDIDATE")
        self.assertEqual(classifier.observe(self.root, env)["effectiveProfile"], "FULL")
        path.write_bytes(b"{"*(classifier.MAX_EVENT+1))
        self.assertEqual(classifier.observe(self.root, env)["reason"], "event_unavailable")

    def test_security_and_build_paths(self):
        # Even existing ordinary-file modifications are FULL unless the path
        # has been individually reviewed. Unknown path classes are never safe.
        self.change_readme()
        for name in (".github/workflows/release-control.yml", "deploy/third-party.md",
                     "deploy/source-access-baseline.json", "service/package-lock.json",
                     "worker/Dockerfile", "renderer/core.py", "tests/core/test_core.py",
                     "VERSION", "AGENTS.md", "README.MD", "README.md\nother", "x/README.md"):
            raw = b":100644 100644 "+b"1"*40+b" "+b"2"*40+b" M\0"+name.encode()+b"\0"
            with self.subTest(path=name):
                with patch.object(classifier, "git", side_effect=[
                        self.checkout.encode(), f"{self.base} {self.head}".encode(), raw]):
                    self.result("FULL", "path_not_allowlisted")


if __name__ == "__main__":
    unittest.main(verbosity=2)
