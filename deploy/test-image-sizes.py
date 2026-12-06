#!/usr/bin/env python3
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("sizes", Path(__file__).with_name("measure-image-sizes.py"))
sizes = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sizes)

class Measurements(unittest.TestCase):
    def test_numeric_history_and_redaction(self):
        rows = sizes.normalize_history([
            {"Size": 0, "CreatedBy": "ENV PRIVATE=secret"},
            {"Size": 1234567, "CreatedBy": "COPY complete.zip /tmp/complete.zip"},
            {"Size": 42, "CreatedBy": "RUN apt-get install x"}])
        self.assertEqual([x["bytes"] for x in rows], [0, 1234567, 42])
        self.assertEqual(rows[1]["kind"], "ldraw_archive_copy")
        self.assertNotIn("secret", str(rows))
        for bad in (-1, "42", True):
            with self.assertRaises(ValueError):
                sizes.normalize_history([{"Size": bad}])

    def test_package_sizes_and_order(self):
        self.assertEqual(sizes.package_rows("small\\t1\\t1\\nbig\\t2\\t100\\nunknown\\t3\\t".replace("\\t", "\t").replace("\\n", "\n")),
            [{"name":"big","version":"2","installedKiB":100},
             {"name":"small","version":"1","installedKiB":1},
             {"name":"unknown","version":"3","installedKiB":None}])

    def test_shared_layer_ids_not_sizes(self):
        self.assertEqual(sizes.shared_layers({"api":{"rootfsDiffIds":["a","b"]},
            "dispatcher":{"rootfsDiffIds":["a","c"]}}),
            [{"diffId":"a","images":["api","dispatcher"]},
             {"diffId":"b","images":["api"]},{"diffId":"c","images":["dispatcher"]}])

if __name__ == "__main__":
    unittest.main()
