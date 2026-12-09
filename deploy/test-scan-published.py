#!/usr/bin/env python3
"""Offline selection and evidence checks; mock only GitHub/Git/Docker/scanner I/O."""
import copy
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("published", Path(__file__).with_name("scan-published.py"))
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

TAG = "v1.2.3"
REV = "a"*40
IMAGE = "sha256:" + "b"*64
INFO = {"tagName": TAG, "isDraft": False, "isPrerelease": False, "publishedAt": "2026-12-01T00:00:00Z"}
MANIFEST = {"version": TAG, "revision": REV, "platform": "linux/amd64",
            "releaseScope": "public-images", "images": {
                role: {"tag": m.PREFIX+"-"+role+":"+TAG, "digest": m.PREFIX+"-"+role+"@"+IMAGE}
                for role in m.LOCAL}}
def refs():
    r = m.references(MANIFEST, TAG, REV)
    for value in r.values():
        value["imageId"] = IMAGE
    return r
def report(count=0):
    return {"status": "REVIEW_REQUIRED" if count else "NO_HIGH_CRITICAL_REPORTED",
            "images": {name.replace(":","-"): {"imageId":IMAGE, "counts":{}, "highCritical":[]}
                       for name in m.LOCAL.values()},
            "npmAuditCounts":{"high":count,"critical":0},"highCriticalTotal":count}

class Tests(unittest.TestCase):
    def test_selection(self):
        self.assertEqual(m.release_tag(INFO, ""), TAG)
        self.assertEqual(m.release_tag(INFO, TAG), TAG)
        for bad in [{"isDraft":True},{"publishedAt":None},{"isPrerelease":True},{"tagName":"latest"}]:
            with self.assertRaises(ValueError):
                m.release_tag({**INFO,**bad},"")
        with self.assertRaises(ValueError):
            m.release_tag(INFO,"v2.0.0")

    def test_exact_references(self):
        self.assertEqual(set(refs()),set(m.LOCAL))
        for field,value in [("revision","c"*40),("version","v9.9.9"),("platform","linux/arm64"),("releaseScope","other"),("images",{})]:
            with self.assertRaises(ValueError):
                m.references({**MANIFEST,field:value},TAG,REV)
        for value in ["ghcr.io/other/image@"+IMAGE,m.PREFIX+"-api:latest",m.PREFIX+"-api@sha256:bad"]:
            bad=copy.deepcopy(MANIFEST); bad["images"]["api"]["digest"]=value
            with self.assertRaises(ValueError):
                m.references(bad,TAG,REV)

    def test_pulled_identity(self):
        d=refs()["api"]["digest"]
        info={"Os":"linux","Architecture":"amd64","Id":IMAGE,"RepoDigests":[d]}
        self.assertEqual(m.inspect_pulled(info,d),IMAGE)
        for field,value in [("Architecture","arm64"),("RepoDigests",[]),("Id","bad")]:
            with self.assertRaises(ValueError):
                m.inspect_pulled({**info,field:value},d)

    def test_scan_identity_and_findings(self):
        self.assertEqual(m.validate_scan(report(),refs()),0)
        self.assertEqual(m.validate_scan(report(2),refs()),2)
        for field,value in [("status","NO_HIGH_CRITICAL_REPORTED"),("highCriticalTotal",0),("images",{})]:
            with self.assertRaises(ValueError):
                m.validate_scan({**report(2),field:value},refs())
        bad=report(); bad["images"]["lego-api-dev011"]["imageId"]="sha256:"+"c"*64
        with self.assertRaises(ValueError):
            m.validate_scan(bad,refs())

    def test_orchestration(self):
        calls=[]
        with tempfile.TemporaryDirectory() as tmp, patch.object(m,"OUT",Path(tmp)/"reports"), patch.dict(m.os.environ,{"GITHUB_STEP_SUMMARY":""}):
            def capture(*args,**kwargs):
                calls.append(args)
                if args[:3]==("gh","release","view"):
                    return json.dumps(INFO).encode()
                if args[:2]==("git","rev-parse"):
                    return (REV+"\n").encode()
                if args[:2]==("git","show"):
                    self.assertTrue(args[2].startswith(REV+":service/"))
                    return b'{}'
                if args[:3]==("docker","image","inspect"):
                    return json.dumps([{"Os":"linux","Architecture":"amd64","Id":IMAGE,"RepoDigests":[args[3]]}]).encode()
                self.fail(str(args))
            def run(*args,**kwargs):
                calls.append(args)
                if args[:3]==("gh","release","download"):
                    (Path(args[-1])/"release-manifest.json").write_text(json.dumps(MANIFEST))
                elif args[:2]==("bash","deploy/scan-images.sh"):
                    self.assertEqual((Path(args[2])/"package-lock.json").read_bytes(),b'{}')
                    (m.OUT/"scan-summary.json").write_text(json.dumps(report(1)))
                elif args[:2] in [("git","fetch"),("docker","pull"),("docker","tag")]:
                    pass
                else:
                    self.fail(str(args))
            with patch.object(m,"capture",side_effect=capture),patch.object(m,"run",side_effect=run):
                self.assertEqual(m.scan_published(),1)
                self.assertEqual(sum(c[:2]==("docker","pull") for c in calls),3)
                self.assertEqual(sum(c[:2]==("bash","deploy/scan-images.sh") for c in calls),1)
                self.assertTrue((m.OUT/"published-target.json").is_file())
                with self.assertRaises(ValueError):
                    m.scan_published()
            self.assertFalse(any(c[:2] in [("docker","push"),("docker","build"),("docker","run")] for c in calls))

if __name__ == "__main__":
    unittest.main()
