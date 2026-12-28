"""Check the Atlas phone layouts with Playwright and Chromium."""
from contextlib import closing
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import re
from threading import Thread

from playwright.sync_api import expect, sync_playwright


def check_viewport(page, view):
    heading = page.locator("main h1")
    expect(heading).to_be_visible()
    assert page.evaluate("document.documentElement.scrollWidth === innerWidth"), view
    controls = page.locator('input:not([type="checkbox"]):visible, select:visible')
    for control in controls.all():
        font_size = control.evaluate("el => parseFloat(getComputedStyle(el).fontSize)")
        assert font_size >= 16, (view, control.get_attribute("id"), font_size)


def check_phone(browser, url, width, height):
    with closing(browser.new_context(
        viewport={"width": width, "height": height}, is_mobile=True, has_touch=True
    )) as context:
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(url)

        nav = page.locator("#nav")
        expect(nav.locator("#people-count")).to_have_text(re.compile(r"\d+"))
        expect(nav.locator("#issue-count")).to_have_text(re.compile(r"\d+"))
        expect(page.locator(".top-search kbd")).to_be_hidden()
        for button in nav.get_by_role("button").all():
            assert_touch_target(button)

        for view in ("tree", "people", "timeline", "research", "sources"):
            button = nav.locator(f'[data-view="{view}"]')
            button.click()
            expect(button).to_have_attribute("aria-current", "page")
            check_viewport(page, view)

        nav.locator('[data-view="people"]').click()
        expect(page.locator(".people-table tbody tr").first).to_have_css("display", "block")
        expect(page.locator("#filter-from")).to_have_attribute("placeholder", "From")
        expect(page.locator("#filter-to")).to_have_attribute("placeholder", "To")
        clear = page.locator("#clear-filters")
        expect(clear).to_be_hidden()
        page.locator("#filter-query").fill("zzz-no-matching-record")
        expect(clear).to_be_visible()
        clear.click()
        expect(clear).to_be_hidden()

        person = page.locator(".people-table .table-name").first
        assert_touch_target(person)
        person.click()
        inspector = page.get_by_role("dialog")
        expect(inspector).to_be_visible()
        expect(inspector).to_have_attribute("aria-modal", "true")
        expect(page.locator("#backdrop")).to_be_visible()
        expect(page.locator("body")).to_have_css("overflow", "hidden")
        close = inspector.get_by_role("button", name="Close details")
        assert_touch_target(close)
        expect(close).to_be_focused()

        page.go_back()
        expect(inspector).to_be_hidden()
        expect(page.locator("#backdrop")).to_be_hidden()
        expect(person).to_be_focused()
        expect(nav.locator('[data-view="people"]')).to_have_attribute("aria-current", "page")
        check_viewport(page, "people after Back")
        assert not errors, errors


def assert_touch_target(locator):
    box = locator.bounding_box()
    assert box and min(box["width"], box["height"]) >= 44, box


if __name__ == "__main__":
    handler = partial(SimpleHTTPRequestHandler, directory=str(Path(__file__).resolve().parent))
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server, sync_playwright() as pw:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            with closing(pw.chromium.launch()) as browser:
                for width, height in ((375, 667), (390, 844)):
                    check_phone(browser, f"http://127.0.0.1:{server.server_port}/", width, height)
                    print(f"Atlas mobile checks passed at {width} × {height}")
        finally:
            server.shutdown()
