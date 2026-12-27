"""Regression tests for data integrity and major evidence distinctions."""
import copy
import json
import unittest
from pathlib import Path

from validate import validate


class AtlasTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = json.loads(Path(__file__).with_name("tree.json").read_text())
        cls.people = {p["id"]: p for p in cls.data["people"]}
        cls.links = {(l["from"], l["to"], l["type"]): l for l in cls.data["links"]}

    def test_valid_public_snapshot(self):
        validate(self.data)

    def test_historical_corrections_and_evidence(self):
        self.assertEqual(self.people["jim-cole"]["name"], "James Andrew Cole")
        self.assertEqual(self.people["jim-cole"]["death"], "2011-04-13")
        self.assertEqual(self.links["luther-cole", "jim-cole", "parent"]["status"], "supported")
        self.assertEqual(self.links["andrew-j-cole", "luther-cole", "parent"]["status"], "tentative")
        self.assertEqual(self.people["samuel-blackwood"]["birth"], "1810")
        self.assertEqual(self.people["nancy-mcclenahan"]["death"], "1902-02-05")
        self.assertEqual(self.people["rosetta-kerr"]["status"], "conflict")
        self.assertEqual(self.links["thomas-blackwood", "samuel-blackwood", "parent"]["status"], "supported")
        self.assertEqual(self.links["andrew-blackwood", "thomas-blackwood", "parent"]["status"], "tentative")
        self.assertEqual(self.links["isaiah-faris", "henry-faris", "parent"]["status"], "tentative")
        self.assertEqual(self.links["gw-hodson", "john-hodson", "parent"]["status"], "tentative")
        self.assertEqual(self.links["john-hodson", "mary-hodson", "parent"]["status"], "supported")

    def test_no_dangling_source(self):
        d = copy.deepcopy(self.data)
        d["people"][0]["sources"].append("does-not-exist")
        with self.assertRaises(ValueError):
            validate(d)

    def test_release_guards(self):
        for section, field, value in [
            ("people", "branch", "Unknown family line"),
            ("sources", "url", "http://example.org"),
            ("people", "notes", "Call (317) 555-0100"),
        ]:
            with self.subTest(field=field), self.assertRaises(ValueError):
                d = copy.deepcopy(self.data)
                d[section][0][field] = value
                validate(d)
        for section in ("sources", "people"):
            with self.subTest(section=section), self.assertRaises(ValueError):
                d = copy.deepcopy(self.data)
                d[section].append(dict(d[section][-1], id="orphan"))
                validate(d)

    def test_no_cycles(self):
        d = copy.deepcopy(self.data)
        d["links"].append(dict(**{"from": "family", "to": "blackwood-parent"}, type="parent",
                               status="supported", note="", sources=["research"]))
        with self.assertRaises(ValueError):
            validate(d)

    def test_private_details_fail(self):
        d = copy.deepcopy(self.data)
        d["people"][0]["birth"] = "2020"
        with self.assertRaises(ValueError):
            validate(d)

if __name__ == "__main__":
    unittest.main()
