"""Summarize atlas changes or validate and apply a single public person patch."""
import argparse
import json
import subprocess
from collections import Counter, defaultdict
from pathlib import Path

from validate import validate

TREE = Path(__file__).with_name("tree.json")


def index(section, rows):
    def key(row):
        if section == "links":
            pair = (row["from"], row["to"])
            if row["type"] == "spouse":
                pair = tuple(sorted(pair))
            return row["type"], pair
        if section == "events":
            return row["title"], row["year"], tuple(row["people"])
        return row.get("id") or row.get("label") or row["title"]

    groups = defaultdict(Counter)
    for row in rows:
        groups[key(row)][json.dumps(row, sort_keys=True)] += 1
    return groups


def diff_counts(section, old_rows, new_rows):
    old, new = index(section, old_rows), index(section, new_rows)
    added = changed = removed = 0
    for key in old.keys() | new.keys():
        # Match identical records first. Several events or issues can share a key.
        before, after = old[key], new[key]
        unmatched_before = sum((before - after).values())
        unmatched_after = sum((after - before).values())
        paired = min(unmatched_before, unmatched_after)
        changed += paired
        added += unmatched_after - paired
        removed += unmatched_before - paired
    return added, changed, removed


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    diff = commands.add_parser("diff-summary")
    diff.add_argument("--base", type=Path, help="Baseline JSON instead of Git HEAD")
    upsert = commands.add_parser("upsert-person")
    upsert.add_argument("patch", type=Path, help="JSON object with a stable id")
    upsert.add_argument("--write", action="store_true", help="Apply after validation")
    args = parser.parse_args()
    raw = TREE.read_bytes()
    data = json.loads(raw)
    if args.command == "diff-summary":
        old = json.loads(args.base.read_bytes() if args.base else subprocess.check_output(
            ["git", "show", "HEAD:genealogy/tree.json"], cwd=TREE.parent
        ))
        for section in ("people", "links", "sources", "events", "issues", "branches"):
            added, changed, removed = diff_counts(section, old[section], data[section])
            print(f"- {section}: +{added} / ~{changed} / -{removed}")
        return
    patch = json.loads(args.patch.read_bytes())
    if (
        not isinstance(patch, dict)
        or not isinstance(patch.get("id"), str)
        or not patch["id"]
    ):
        parser.error("Expected a person object with id")
    try:
        from check_schema import validate_schema
    except ModuleNotFoundError as error:
        if error.name != "jsonschema":
            raise
        parser.error(
            'Install the Atlas schema validator with python -m pip install "jsonschema==4.26.0"'
        )
    schema = json.loads(TREE.with_name("tree.schema.json").read_text(encoding="utf-8"))
    allowed_fields = schema["properties"]["people"]["items"]["properties"]
    if patch.keys() - allowed_fields.keys():
        parser.error("Unexpected person fields")
    person = next((p for p in data["people"] if p["id"] == patch["id"]), None)
    if person is None:
        person = {}
        data["people"].append(person)
    original = person.copy()
    person.update(sorted(patch.items()))
    try:
        validate_schema(schema, data)
        validate(data)
    except ValueError as error:
        parser.exit(1, f"{error}\n")
    if args.write and person != original:
        if TREE.read_bytes() != raw:
            parser.error("Atlas changed during validation")
        tmp = TREE.with_suffix(".json.tmp")
        with tmp.open("x", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
            f.write("\n")
        tmp.replace(TREE)


if __name__ == "__main__":
    main()
