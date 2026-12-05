#!/usr/bin/env python3
"""Source references only; registry-free tests with explicit fake network/evidence."""
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("public_source", Path(__file__).with_name("public-source.py"))
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)


class Tests(unittest.TestCase):
    def index(self):
        b = m.baseline()
        ids = {n: "sha256:" + "a"*64 for n in m.NAMES}
        scan = {"status": "NO_HIGH_CRITICAL_REPORTED", "highCriticalTotal": 0,
                "images": {n: {"imageId": v} for n,v in ids.items()}}
        index = {"status": m.REFERENCE_STATUS, "revision": "a"*40, "imageIds": ids,
                 "ubuntuSourcePackages": 178, "ldviewRevision": m.LDVIEW_REV,
                 "ldviewBinarySha256": m.LDVIEW_SHA, "nodeVersion": m.NODE_VERSION,
                 "ldrawSha256": m.LDRAW_SHA, "sourceInventorySha256": b["sourceInventorySha256"],
                 "nodeBinarySha256": b["nodeBinarySha256"], "baselineTag": b["tag"],
                 "baselineIndexSha256": b["indexSha256"], "accessMode": b["accessMode"],
                 "sourceAccessSha256": m.sha(m.BASELINE_PATH),
                 "assets": [{"name": n, "size": 12, "sha256": "a"*64} for n in m.SMALL_ASSETS]}
        return b, index, scan

    def test_inventory(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp)/"source.tsv"
            p.write_text("source\tversion\nacl\t1:2.3.2-1\nldview\t4.7\n")
            self.assertEqual(m.pairs_from_inventory(p), {("acl","1:2.3.2-1"),("ldview","4.7")})
            p.write_text("source\tversion\nacl\t1:2.3.2-1\nldview\t4.7\nldview\t4.7\n")
            with self.assertRaises(ValueError): m.pairs_from_inventory(p)

    def test_published_baseline_and_missing_asset(self):
        b = m.baseline()
        i = {"status":"CORRESPONDING_SOURCE_COLLECTED", "revision":b["revision"],
             "sourceInventorySha256":b["sourceInventorySha256"],"nodeBinarySha256":b["nodeBinarySha256"],
             "ldviewRevision":m.LDVIEW_REV,"ldviewBinarySha256":m.LDVIEW_SHA,
             "nodeVersion":m.NODE_VERSION,"ldrawSha256":m.LDRAW_SHA,"assets":b["assets"]}
        records = {a["name"]:{"state":"uploaded","size":a["size"],"digest":"sha256:"+a["sha256"]} for a in b["assets"]}
        records["public-source-index.json"]={"state":"uploaded","size":b["indexSize"],"digest":"sha256:"+b["indexSha256"]}
        with patch.object(m,"anonymous_assets",return_value=records), patch.object(m,"download_index") as dl, \
             patch.object(m,"sha",return_value=b["indexSha256"]), patch.object(m,"read",return_value=i), \
             patch.object(m,"public_head") as head:
            dl.side_effect=lambda url,p:p.write_bytes(b"x"*b["indexSize"])
            self.assertEqual(m.verify_baseline(b),i)
            self.assertEqual(head.call_count,len(b["assets"]))
            records.pop(b["assets"][0]["name"])
            with self.assertRaises(ValueError):m.verify_baseline(b)

    def test_reference_index_only_and_current_revision(self):
        b,i,s = self.index()
        m.check_index(i,s,"a"*40)
        with self.assertRaises(ValueError): m.check_index(i,s,"b"*40)
        for key,value in [("status","CORRESPONDING_SOURCE_COLLECTED"),
                          ("baselineTag","v0.0.1"),("sourceAccessSha256","0"*64),
                          ("assets",[{"name":"third-party-source.tar.part-000","size":12,"sha256":"a"*64}])]:
            with self.subTest(key=key):
                with self.assertRaises(ValueError):m.check_index({**i,key:value},s,"a"*40)

    def test_dependency_changes_stop_no_archive_fallback(self):
        b = m.baseline()
        with tempfile.TemporaryDirectory() as tmp:
            dist = Path(tmp);(dist/"source-versions.tsv").write_text("changed")
            self.assertFalse(m.compatible(dist,dist,{},b))
            dest=dist/"dest"
            with patch.object(m,"current_evidence",return_value=(dist,dist,{}, {}, set())), \
                 patch.object(m,"compatible",return_value=False),patch.object(m,"verify_access") as access:
                with self.assertRaisesRegex(ValueError,"no source archive"):
                    m.prepare(dist,dest)
                access.assert_not_called()
                self.assertFalse(dest.exists())
        self.assertFalse(hasattr(m,"collect"))
        self.assertFalse(hasattr(m,"check_dscs"))

    def test_reviewed_upstream_mode_metadata_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);(root/"deploy").mkdir()
            review=root/"deploy/source-access-review.md"
            review.write_text("Fixture only. Specific reviewed source availability arrangements for all affected packages. " * 2)
            b={"accessMode":"reviewed-upstream","reviewSha256":m.sha(review),
               "reviewedAccessUrls":["https://example.test/acl-source"]}
            with patch.object(m,"run") as run:
                m.verify_access(root,b)
                self.assertIn("--head",run.call_args.args)
                self.assertEqual(run.call_args.args[-1],b["reviewedAccessUrls"][0])
                with self.assertRaises(ValueError):m.verify_access(root,{**b,"reviewSha256":"0"*64})
                with self.assertRaises(ValueError):m.verify_access(root,{**b,"reviewedAccessUrls":["http://example.test/"]})
                review.unlink()
                with self.assertRaises(ValueError):m.verify_access(root,b)

    def test_prepare_only_three_small_files_and_no_source_get(self):
        b=m.baseline()
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);out=root/"worker/output/deployment";dist=out/"distribution"
            dist.mkdir(parents=True);(dist/"source-versions.tsv").write_text("source\tversion\nacl\t1\nldview\t4.7\n")
            (root/"deploy/notices").mkdir(parents=True);(root/"service").mkdir()
            (root/"service/package-lock.json").write_text("{}")
            pairs={("acl","1"),("ldview","4.7")}
            report={"revision":"a"*40,"images":{n:{"imageId":"sha256:"+"a"*64} for n in m.NAMES}}
            with patch.object(m,"current_evidence",return_value=(out,dist,{},report,pairs)), \
                 patch.object(m,"compatible",return_value=True),patch.object(m,"verify_access"), \
                 patch.object(m,"download_index") as dl:
                dest=root/"dest";m.prepare(root,dest)
                self.assertEqual({p.name for p in dest.iterdir()},set(m.SMALL_ASSETS)|{"public-source-index.json"})
                self.assertEqual(m.read(dest/"public-source-index.json")["status"],m.REFERENCE_STATUS)
                dl.assert_not_called()
                self.assertIn("https://launchpad.net/ubuntu/+source/acl/1",(dest/m.SMALL_ASSETS[0]).read_text())

    def test_no_collection_command_or_legacy_workflow(self):
        root=Path(__file__).resolve().parent.parent
        for path in (root/".github/workflows/release-images.yml",root/".github/workflows/dev004-worker.yml"):
            self.assertNotIn("public-source.py collect",path.read_text())
        self.assertNotIn("apt-get",Path(m.__file__).read_text())
        self.assertNotIn("def collect(",Path(m.__file__).read_text())

if __name__=="__main__":unittest.main()
