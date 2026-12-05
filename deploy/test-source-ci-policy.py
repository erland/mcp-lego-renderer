#!/usr/bin/env python3
import subprocess
import tempfile
import unittest
from pathlib import Path
from source_ci_policy import VERIFIED_INVENTORY, changed_paths, decision


class SourcePolicyTest(unittest.TestCase):
    def test_allowed_paths_and_exact_inventory(self):
        for paths in [
            ["compose.yaml", "docs/deployment.md", ".system-builder/work-status.yaml"],
            ["service/src/files/storage.ts", "renderer/worker.py"],
        ]:
            with self.subTest(paths=paths):
                self.assertEqual(decision("pull_request", paths, VERIFIED_INVENTORY),
                                 (False, "safe_paths_and_previously_verified_inventory"))

    def test_full_for_unknown_and_source_changes(self):
        for path in [
            "service/package-lock.json", "service/package.json", "service/Dockerfile",
            "worker/deps.Dockerfile", "worker/Dockerfile.dockerignore",
            "deploy/build-renderer.sh", "deploy/public-source.py",
            "deploy/source_ci_policy.py", "deploy/notices/LICENSE",
            ".github/workflows/dev004-worker.yml", "new-file", "renderer/vendor.zip",
            "docs/license/vendor.txt", "LICENSE", "service/src/vendor.js",
        ]:
            with self.subTest(path=path):
                self.assertTrue(decision("pull_request", ["compose.yaml", path],
                                         VERIFIED_INVENTORY)[0])

    def test_fail_closed_and_manual(self):
        for paths, digest in [(None, VERIFIED_INVENTORY), ([], VERIFIED_INVENTORY),
                              (["compose.yaml"], None), (["compose.yaml"], "0"*64)]:
            self.assertTrue(decision("pull_request", paths, digest)[0])
        self.assertTrue(decision("workflow_dispatch", ["compose.yaml"], VERIFIED_INVENTORY)[0])

    def test_real_git_diff_and_rename(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            def git(*args):
                return subprocess.check_output(["git", *args], cwd=d, text=True,
                                               stderr=subprocess.STDOUT).strip()
            git("init", "-q")
            git("config", "user.name", "CI")
            git("config", "user.email", "ci@example.test")
            (root/"compose.yaml").write_text("services: {}\n")
            (root/"Dockerfile").write_text("FROM scratch\n")
            git("add", ".")
            git("commit", "-qm", "base")
            base = git("rev-parse", "HEAD")
            (root/"compose.yaml").write_text("services: {} # edit\n")
            git("commit", "-qam", "compose only")
            self.assertEqual(changed_paths(base, d), ["compose.yaml"])
            git("reset", "--hard", base)
            git("mv", "Dockerfile", "README.md")
            git("commit", "-qm", "rename source-relevant file")
            paths = changed_paths(base, d)
            self.assertEqual(set(paths), {"Dockerfile", "README.md"})
            self.assertTrue(decision("pull_request", paths, VERIFIED_INVENTORY)[0])
            with self.assertRaises(ValueError):
                changed_paths("0"*40, d)


if __name__ == "__main__":
    unittest.main()
