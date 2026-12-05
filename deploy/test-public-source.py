#!/usr/bin/env python3
import hashlib
import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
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
    def test_published_baseline_and_missing_asset(self):
        b=m.baseline()
        i={"status":"CORRESPONDING_SOURCE_COLLECTED","revision":b["revision"],
           "sourceInventorySha256":b["sourceInventorySha256"],"nodeBinarySha256":b["nodeBinarySha256"],
           "ldviewRevision":m.LDVIEW_REV,"ldviewBinarySha256":m.LDVIEW_SHA,
           "nodeVersion":m.NODE_VERSION,"ldrawSha256":m.LDRAW_SHA,"assets":b["assets"]}
        records={a["name"]:{"state":"uploaded","size":a["size"],"digest":"sha256:"+a["sha256"]} for a in b["assets"]}
        records["public-source-index.json"]={"state":"uploaded","size":b["indexSize"],"digest":"sha256:"+b["indexSha256"]}
        with patch.object(m,"anonymous_assets",return_value=records), patch.object(m,"download") as dl, \
             patch.object(m,"sha",return_value=b["indexSha256"]), patch.object(m,"read",return_value=i), \
             patch.object(m,"public_head") as head:
            dl.side_effect=lambda url,p:p.write_bytes(b"x"*b["indexSize"])
            self.assertEqual(m.verify_baseline(b),i)
            self.assertEqual(head.call_count,len(b["assets"]))
            records.pop(b["assets"][0]["name"])
            with self.assertRaises(ValueError):m.verify_baseline(b)

    def test_reuse_index_rejects_bad_baseline_and_wrong_image(self):
        b=m.baseline(); ids={n:"sha256:"+"a"*64 for n in m.NAMES}
        scan={"images":{n:{"imageId":v} for n,v in ids.items()}}
        index={"status":m.REUSE_STATUS,"revision":"a"*40,"imageIds":ids,
               "ubuntuSourcePackages":178,"ldviewRevision":m.LDVIEW_REV,
               "ldviewBinarySha256":m.LDVIEW_SHA,"nodeVersion":m.NODE_VERSION,
               "ldrawSha256":m.LDRAW_SHA,"sourceInventorySha256":b["sourceInventorySha256"],
               "nodeBinarySha256":b["nodeBinarySha256"],"baselineTag":b["tag"],
               "baselineIndexSha256":b["indexSha256"],
               "assets":[{"name":n,"size":12,"sha256":"a"*64} for n in m.SMALL_ASSETS]}
        m.check_index(index,scan,"a"*40)
        with self.assertRaises(ValueError):m.check_index(index,scan,"b"*40)
        index["baselineTag"]="v0.0.1"
        with self.assertRaises(ValueError):m.check_index(index,scan,"a"*40)

    def test_changed_inventory_forces_full_collection(self):
        b=m.baseline()
        with tempfile.TemporaryDirectory() as tmp:
            dist=Path(tmp);(dist/"source-versions.tsv").write_text("changed")
            self.assertFalse(m.compatible(dist,dist,{},b))
        with patch.object(m,"current_evidence",return_value=(Path("."),Path("."),{}, {}, set())), \
             patch.object(m,"compatible",return_value=False),patch.object(m,"collect") as collect:
            m.prepare(Path("."),Path("dest"))
            collect.assert_called_once_with(Path("."),Path("dest"))
if __name__=="__main__":unittest.main()
