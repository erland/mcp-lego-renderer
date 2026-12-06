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
                 "nodeBinarySha256": b["nodeBinarySha256"], "sourceAccessReviewSha256":"b"*64,
                 "accessMode": b["accessMode"],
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

    def test_current_release_metadata_only(self):
        import os
        responses=[json.dumps({"private":False,"visibility":"public"}),
                   json.dumps({"tag_name":"v9.8.7","draft":False,"published_at":"2026-12-06","assets":[]})]
        with patch.dict(os.environ,{"GITHUB_REPOSITORY":m.PUBLIC_REPO}), \
             patch.object(m,"output",side_effect=responses) as out:
            self.assertEqual(m.release_assets("v9.8.7"),{})
            self.assertEqual(out.call_args_list[-1].args,
                             ("gh","api","repos/"+m.PUBLIC_REPO+"/releases/tags/v9.8.7"))
        self.assertFalse(hasattr(m,"anonymous_assets"))
        self.assertFalse(hasattr(m,"verify_baseline"))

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

    def test_missing_or_changed_python_evidence_blocks_release(self):
        b = m.baseline()
        if "dispatcherPythonInventorySha256" not in b:
            self.skipTest("legacy JS-only baseline")
        with tempfile.TemporaryDirectory() as tmp:
            dist = Path(tmp)
            self.assertFalse(m.compatible(dist,dist,{},b))
            (dist/"dispatcher-python-packages.json").write_text("[]")
            self.assertFalse(m.compatible(dist,dist,{},b))
            (dist/"dispatcher-python-notices.tsv").write_text("unreviewed")
            self.assertFalse(m.compatible(dist,dist,{},b))

    def test_source_access_is_local_and_committed(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);(root/"deploy").mkdir()
            review=root/"deploy/source-access-review.md"
            review.write_text("Fixture: documented source access for the exact dependency set. "*3)
            b=m.baseline()
            with patch.object(m,"output",side_effect=["","a"*40,"a"*40]) as out, \
                 patch.object(m,"run",side_effect=AssertionError("network not allowed")):
                self.assertEqual(m.verify_access(root,b),m.sha(review))
                self.assertEqual(out.call_count,3)
            with patch.object(m,"output",return_value=" M deploy/source-access-review.md"):
                with self.assertRaises(ValueError):m.verify_access(root,b)
            review.unlink()
            with self.assertRaises(ValueError):m.verify_access(root,b)

    def test_prepare_only_three_small_files_and_no_source_get(self):
        b=m.baseline()
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);out=root/"worker/output/deployment";dist=out/"distribution"
            dist.mkdir(parents=True);(dist/"source-versions.tsv").write_text("source\tversion\nacl\t1\nldview\t4.7\n")
            (root/"deploy/notices").mkdir(parents=True);(root/"service").mkdir()
            (root/"service/package-lock.json").write_text("{}")
            (root/"service/modal-requirements.txt").write_text("modal==1.4.1\n")
            (root/"deploy/python-source-review.md").write_text("fixture Python dependency review")
            (root/"deploy/source-access-review.md").write_text("fixture")
            pairs={("acl","1"),("ldview","4.7")}
            report={"revision":"a"*40,"images":{n:{"imageId":"sha256:"+"a"*64} for n in m.NAMES}}
            with patch.object(m,"current_evidence",return_value=(out,dist,{},report,pairs)), \
                 patch.object(m,"compatible",return_value=True),patch.object(m,"verify_access",return_value="b"*64), \
                 patch.object(m,"release_assets",side_effect=AssertionError("no release API during prepare")):
                dest=root/"dest";m.prepare(root,dest)
                self.assertEqual({p.name for p in dest.iterdir()},set(m.SMALL_ASSETS)|{"public-source-index.json"})
                self.assertEqual(m.read(dest/"public-source-index.json")["status"],m.REFERENCE_STATUS)
                self.assertIn("https://launchpad.net/ubuntu/+source/acl/1",(dest/m.SMALL_ASSETS[0]).read_text())

    def test_no_collection_command_or_legacy_workflow(self):
        root=Path(__file__).resolve().parent.parent
        for path in (root/".github/workflows/release-images.yml",root/".github/workflows/dev004-worker.yml"):
            self.assertNotIn("public-source.py collect",path.read_text())
        self.assertNotIn("apt-get",Path(m.__file__).read_text())
        self.assertNotIn("def collect(",Path(m.__file__).read_text())

if __name__=="__main__":unittest.main()
