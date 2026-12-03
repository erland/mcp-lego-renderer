#!/usr/bin/env python3
import hashlib
import importlib.util
from pathlib import Path
import tempfile
import unittest
spec=importlib.util.spec_from_file_location("public_source",Path(__file__).with_name("public-source.py"))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)

class Tests(unittest.TestCase):
    def test_exact_dsc_and_hashes(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp);data=b"source bytes"
            (p/"acl_1.tar.xz").write_bytes(data)
            (p/"acl_1.dsc").write_text("Source: acl\nVersion: 1:1.0-1\nChecksums-Sha256:\n "+hashlib.sha256(data).hexdigest()+f" {len(data)} acl_1.tar.xz\n")
            m.check_dscs(p,{("acl","1:1.0-1")})
            with self.assertRaises(ValueError):m.check_dscs(p,{("acl","1.0-2")})
            (p/"acl_1.tar.xz").write_bytes(b"bad")
            with self.assertRaises(ValueError):m.check_dscs(p,{("acl","1:1.0-1")})
    def test_missing_and_unsafe_dsc(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)
            with self.assertRaises(ValueError):m.check_dscs(p,{("acl","1")})
            (p/"acl.dsc").write_text("Source: acl\nVersion: 1\nChecksums-Sha256:\n "+"a"*64+" 1 ../file\n")
            with self.assertRaises(ValueError):m.check_dscs(p,{("acl","1")})
    def test_snapshot_selection_is_exact(self):
        old = ("glibc", "2.39-0ubuntu8.9")
        other = ("glibc", "2.39-0ubuntu8.12")
        acl = ("acl", "2.3.2-1build1.1")
        self.assertEqual(m.source_snapshots({old, other, acl}), {
            m.SNAPSHOT: [acl, other],
            "20260911T000000Z": [old],
        })
        self.assertEqual(m.source_snapshots({acl}), {m.SNAPSHOT: [acl]})
        self.assertEqual(m.source_snapshots(set()), {})

    def test_inventory(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/"source.tsv"
            p.write_text("source\tversion\nacl\t1:2.3.2-1\nldview\t4.7\n")
            self.assertEqual(m.pairs_from_inventory(p),{("acl","1:2.3.2-1"),("ldview","4.7")})
            p.write_text("source\tversion\nacl\t1:2.3.2-1\nldview\t4.7\nldview\t4.7\n")
            with self.assertRaises(ValueError):m.pairs_from_inventory(p)
if __name__=="__main__":unittest.main()
