#!/usr/bin/env python3
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("private_package", Path(__file__).with_name("check-private-package.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class RegistryTests(unittest.TestCase):
    def run_check(self, responses):
        calls = []
        def get(path, headers):
            calls.append((path, headers))
            return responses.pop(0)
        module.require_denied("owner/package", "pilot-access-check", get)
        return calls

    def test_denied_token(self):
        for code in (401, 403):
            self.assertEqual(len(self.run_check([(code, b"")])), 1)

    def test_denied_manifest(self):
        for code in (401, 403):
            calls = self.run_check([(200, b'{"token":"anonymous"}'), (code, b"")])
            self.assertEqual(len(calls), 2)
            self.assertNotIn("Authorization", calls[0][1])
            self.assertEqual(calls[1][1]["Authorization"], "Bearer anonymous")

    def test_public_and_uncertain_manifest_fail(self):
        for code in (200, 302, 404, 429, 500):
            with self.assertRaises(RuntimeError):
                self.run_check([(200, b'{"token":"anonymous"}'), (code, b"")])

    def test_uncertain_token_fails(self):
        for code in (302, 404, 429, 500):
            with self.assertRaises(RuntimeError):
                self.run_check([(code, b"")])

    def test_invalid_token_fails(self):
        for body in (b'{}', b'{"token":""}', b'{"token":"bad token"}'):
            with self.assertRaises(RuntimeError):
                self.run_check([(200, body)])

    def test_invalid_repo_fails(self):
        with self.assertRaises(ValueError):
            module.require_denied("https://example.com", "pilot-access-check",
                                  lambda *_: self.fail("unexpected request"))


if __name__ == "__main__":
    unittest.main()
