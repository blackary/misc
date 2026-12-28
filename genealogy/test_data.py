"""Regression tests for data integrity and major evidence distinctions."""
import copy
import json
import unittest
from pathlib import Path

from atlas_cli import diff_counts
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

    def test_public_timeline_accepts_omitted_private_flag(self):
        data = copy.deepcopy(self.data)
        event = next(event for event in data["events"] if event["people"])
        person_id = event["people"][0]
        person = next(person for person in data["people"] if person["id"] == person_id)
        person.pop("private", None)
        validate(data)

    def test_public_timeline_rejects_private_connector(self):
        data = copy.deepcopy(self.data)
        connector = next(person for person in data["people"] if person.get("private"))
        data["events"][0]["people"].append(connector["id"])
        with self.assertRaisesRegex(ValueError, "Private connector in public timeline"):
            validate(data)

    def test_duplicate_branch_label_fails(self):
        data = copy.deepcopy(self.data)
        data["branches"].append(data["branches"][0].copy())
        with self.assertRaisesRegex(ValueError, "Duplicate branch label"):
            validate(data)

    def test_diff_summary_counts_records_sharing_a_key(self):
        for section, common in (
            ("issues", {"title": "Record to review"}),
            ("events", {"title": "Record found", "year": 1850, "people": ["example"]}),
        ):
            before = dict(common, sources=["a"])
            other = dict(common, sources=["b"])
            revised = dict(common, sources=["c"])
            with self.subTest(section=section):
                self.assertEqual(diff_counts(section, [before, other], [other, before]), (0, 0, 0))
                self.assertEqual(diff_counts(section, [before, other], [revised, other]), (0, 1, 0))
                self.assertEqual(diff_counts(section, [before], [other, before]), (1, 0, 0))
                self.assertEqual(diff_counts(section, [before, other], [other]), (0, 0, 1))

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

    def test_malformed_source_urls(self):
        for url in (
            "https://example.org:bad/",
            "https://example.org:70000/",
            "https://@example.org/",
            "https://example.org\\path",
            "https://example.org/\x00",
        ):
            with self.subTest(url=url), self.assertRaisesRegex(ValueError, "Invalid source URL"):
                d = copy.deepcopy(self.data)
                d["sources"][0]["url"] = url
                validate(d)

    def test_phone_formats_in_public_text(self):
        for number in (
            "(317)555-0100",
            "+1 (317) 555-0100",
            "317\u00a0555\u00a00100",
            "317  555  0100",
            "317.555.0100",
            "317\t555-0100",
        ):
            with self.subTest(number=number), self.assertRaisesRegex(ValueError, "Possible phone"):
                d = copy.deepcopy(self.data)
                d["sources"][0]["detail"] = f"Call {number} for details."
                validate(d)

    def test_google_document_links_are_rejected_in_public_data(self):
        for section, field, value in (
            ("sources", "url", "https://docs.google.com/document/d/example/edit"),
            ("people", "notes", "See drive.google.com/open?id=example"),
            ("links", "note", "https://DRIVE.GOOGLE.COM/file/d/example/view"),
            ("issues", "detail", "docs.google.com%2Fdocument%2Fd%2Fexample"),
        ):
            with self.subTest(section=section, field=field):
                d = copy.deepcopy(self.data)
                d[section][0][field] = value
                validate(d, public=False)
                with self.assertRaisesRegex(ValueError, r"^Google document or Drive link in public data$"):
                    validate(d)

    def test_checkpoint_format(self):
        for stamp in ("20261227T120000Z", "2026-12-27T12Z", "2026-12-27T12:00:00+01:00Z"):
            with self.subTest(stamp=stamp), self.assertRaises(ValueError):
                validate(dict(self.data, sourceModified=stamp))

    def test_release_errors_keep_rejected_values_out_of_logs(self):
        with self.assertRaisesRegex(ValueError, r"^Invalid updated date$"):
            validate(dict(self.data, updated="synthetic rejected value"))
        with self.assertRaisesRegex(ValueError, r"^Invalid updated date$"):
            validate(dict(self.data, updated="2026-02-30"))
        with self.assertRaisesRegex(ValueError, r"^Invalid sourceModified date or time$"):
            validate(dict(self.data, sourceModified="2026-02-30T00:00:00Z"))

        data = copy.deepcopy(self.data)
        data["people"][0].update(id="synthetic-rejected-id", status="invalid")
        with self.assertRaisesRegex(ValueError, r"^Invalid status: people\[0\]$"):
            validate(data)

        data = copy.deepcopy(self.data)
        index = len(data["links"])
        data["links"].append(data["links"][0].copy())
        with self.assertRaisesRegex(ValueError, rf"^Duplicate link: links\[{index}\]$"):
            validate(data)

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
