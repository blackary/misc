"""Optional browser regression check for the Sources reverse index."""

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
from threading import Thread

from playwright.sync_api import expect, sync_playwright


FIXTURE = {
    "schemaVersion": 1,
    "people": [
        {"id": key, "name": name, "branch": "Example", "status": "supported",
         "sources": sources, "private": private}
        for key, name, sources, private in (
            ("direct", "Example Direct", ["record", "record"], False),
            ("event", "Example Event", [], False),
            ("issue", "Example Issue", [], False),
            ("link", "Example Link", [], False),
            ("private", "Private Connector", [], True),
        )
    ],
    "links": [
        {"from": "direct", "to": "link", "type": "parent",
         "status": "supported", "sources": ["record"]},
    ],
    "sources": [
        {"id": "record", "title": "Example record", "kind": "Example"},
        {"id": "unused", "title": "Unattached record", "kind": "Example"},
    ],
    "events": [
        {"year": 1800, "people": ["event", "direct", "private"], "sources": ["record"]},
    ],
    "issues": [
        {"status": "open", "people": ["issue", "private"], "sources": ["record"]},
    ],
    "branches": [{"label": "Example", "root": "direct"}],
}


def check(browser, base, width, height):
    mobile = width <= 630
    with browser.new_context(
        viewport={"width": width, "height": height}, is_mobile=mobile, has_touch=mobile
    ) as context:
        page = context.new_page()
        page.route("**/tree.json", lambda route: route.fulfill(json=FIXTURE))
        page.goto(base + "#sources")
        card = page.locator(".source-item").filter(
            has=page.get_by_role("heading", name="Example record", exact=True)
        )
        expect(card).to_contain_text("4 references (1 person, 1 link, 1 event, 1 issue)")
        people = card.get_by_text("People connected to this source (4)")
        expect(people).to_be_visible()
        if mobile:
            assert people.bounding_box()["height"] >= 44
        people.click()
        expect(card.get_by_role("button")).to_have_text([
            "Example Direct", "Example Event", "Example Issue", "Example Link",
        ])
        card.get_by_role("button", name="Example Event").click()
        expect(page.get_by_role("dialog", name="Example Event")).to_be_visible()
        page.get_by_role("button", name="Close details").click()
        expect(card.get_by_role("button", name="Example Event")).to_be_focused()
        unused = page.locator(".source-item").filter(has_text="Unattached record")
        expect(unused.get_by_text("0 references", exact=True)).to_be_visible()
        expect(unused.locator("summary")).to_have_count(0)
        assert page.evaluate("document.documentElement.scrollWidth === innerWidth")
    print(f"Source citation navigation passed at {width}×{height}")


if __name__ == "__main__":
    handler = partial(SimpleHTTPRequestHandler, directory=str(Path(__file__).resolve().parent))
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server, sync_playwright() as pw:
        Thread(target=server.serve_forever, daemon=True).start()
        browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
        try:
            for width, height in ((375, 667), (390, 844), (1280, 900)):
                check(browser, f"http://127.0.0.1:{server.server_port}/", width, height)
        finally:
            browser.close()
            server.shutdown()
