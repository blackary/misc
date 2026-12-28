"""Validate an atlas data file before publishing: python genealogy/validate.py."""
from __future__ import annotations

import argparse
from datetime import date, datetime
from urllib.parse import unquote, urlsplit
import json
import re
from pathlib import Path


GOOGLE_DOCUMENT_LINK = re.compile(
    r"\b(?:docs\.google\.com/(?:document|spreadsheets|presentation|forms|drawings)/"
    r"|drive\.google\.com/(?:file/|drive/|(?:open|uc)\?))",
    re.IGNORECASE,
)


def validate(data: dict, public: bool = True) -> None:
    def require(condition: bool, message: str) -> None:
        if not condition:
            raise ValueError(message)

    require(data.get("schemaVersion") == 1, "Unsupported schema version")
    for key in ("people", "links", "sources", "events", "issues", "branches"):
        require(isinstance(data.get(key), list), f"Invalid {key} list")
    statuses = {"supported", "tentative", "conflict"}
    people = {p["id"]: p for p in data["people"]}
    sources = {s["id"]: s for s in data["sources"]}
    require(len(people) == len(data["people"]), "Duplicate person IDs")
    require(len(sources) == len(data["sources"]), "Duplicate source IDs")

    date.fromisoformat(data["updated"])
    require(bool(re.fullmatch(r"\d{4}-\d{2}-\d{2}", data["updated"])), "Invalid updated date")
    if data.get("sourceModified"):
        stamp = data["sourceModified"]
        require(isinstance(stamp, str) and re.fullmatch(
            r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]+)?Z", stamp
        ), "Expected UTC sourceModified")
        datetime.fromisoformat(stamp[:-1] + "+00:00")
    if "sourceSha256" in data:
        require(bool(re.fullmatch("[0-9a-fA-F]{64}", data["sourceSha256"])), "Invalid source checksum")
    for source in sources.values():
        if source.get("url"):
            raw = source["url"]
            require(isinstance(raw, str) and raw.isprintable() and "\\" not in raw
                    and not any(c.isspace() for c in raw), "Invalid source URL")
            try:
                url = urlsplit(raw)
                # urlsplit defers port parsing and range checks until access.
                port = url.port
            except ValueError:
                raise ValueError("Invalid source URL") from None
            require(url.scheme == "https" and url.hostname and url.username is None
                    and port != 0, "Invalid source URL")
    used = set()
    def source_refs(item: dict) -> None:
        require(bool(item.get("sources")), "Missing source references")
        used.update(item["sources"])
        require(set(item["sources"]) <= sources.keys(), "Unknown source")

    for p in people.values():
        require(p["name"] and p["branch"], f"Missing name/branch: {p['id']}")
        require(p["status"] in statuses, f"Invalid status: {p['id']}")
        source_refs(p)
        if public and p.get("private"):
            require(not any(p.get(k) for k in ("birth", "death", "place", "aliases")), f"Private details in {p['id']}")
            require("private" in p["name"].lower() or p["id"] == "family", f"Non-anonymous private name: {p['id']}")
        if public and not p.get("private"):
            birth = re.search(r"\b(19\d{2}|20\d{2})\b", p.get("birth", ""))
            require(not birth or int(birth[0]) < 1920 or p.get("death"), f"Possibly living person: {p['id']}")
    graph = {key: [] for key in people}
    seen = set()
    for l in data["links"]:
        a, b, kind = l["from"], l["to"], l["type"]
        require(a in people and b in people and a != b, "Invalid relationship")
        require(kind in ("parent", "spouse") and l["status"] in statuses, "Invalid link")
        key = (a, b, kind) if kind == "parent" else (*sorted((a, b)), kind)
        require(key not in seen, f"Duplicate link: {key}")
        seen.add(key)
        source_refs(l)
        if kind == "parent":
            graph[a].append(b)
    visiting, done = set(), set()

    def visit(k: str) -> None:
        require(k not in visiting, f"Parentage cycle involving {k}")
        if k in done:
            return
        visiting.add(k)
        for child in graph[k]:
            visit(child)
        visiting.remove(k)
        done.add(k)

    for k in graph:
        visit(k)
    for section in ("events", "issues"):
        for x in data[section]:
            require(bool(x["title"]) and set(x["people"]) <= people.keys(), "Invalid event or issue")
            source_refs(x)
            if section == "events":
                require(type(x["year"]) is int and 1 <= x["year"] <= 2200, "Invalid event year")
                if public:
                    require(not any(people[k].get("private", False) for k in x["people"]),
                            "Private connector in public timeline")
            else:
                require(x["status"] in ("open", "conflict", "resolved"), "Invalid research status")
    require(bool(data["branches"]), "No branches")
    branches = set()
    for b in data["branches"]:
        require(b["root"] in people and b["label"], "Invalid branch")
        require(b["label"] not in branches, "Duplicate branch label")
        branches.add(b["label"])
    if public:
        require(used == set(sources), "Unused source")
        connected = {l[k] for l in data["links"] for k in ("from", "to")}
        require(connected == set(people), "Unconnected person")
        require(all(p["branch"] in branches for p in people.values()), "Unknown branch")
        serialized = json.dumps(data, ensure_ascii=False)
        # The release gate cannot verify sharing settings for Google documents.
        require(not GOOGLE_DOCUMENT_LINK.search(unquote(serialized)),
                "Google document or Drive link in public data")
        phone = r"(?<!\d)(?:\+?1[-.\s]*)?(?:\(\d{3}\)[-.\s]*|\(?\d{3}\)?[-.\s]+)\d{3}[-.\s]+\d{4}\b"
        require(not re.search(phone, re.sub(r"\\[tnr]", " ", serialized)), "Possible phone number")
        require(not re.search(r"\b\d{3}-\d{2}-\d{4}\b", serialized), "Possible US Social Security number")
        require(not re.search(r"[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}", serialized), "Possible email address")
    print(f"Validated {len(people)} people, {len(data['links'])} links, {len(sources)} sources, "
          f"{len(data['events'])} events, {len(data['issues'])} research questions.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("path", type=Path, nargs="?", default=Path(__file__).with_name("tree.json"))
    parser.add_argument("--private", action="store_true", help="Validate a local-only file; never commit it")
    args = parser.parse_args()
    validate(json.loads(args.path.read_text()), public=not args.private)
