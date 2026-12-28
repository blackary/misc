"""Optional Playwright regression check for the responsive record inspector."""

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
from threading import Thread

from playwright.sync_api import expect, sync_playwright


def check(browser, base, width, height):
    mobile = width <= 920
    page = browser.new_page(
        viewport={"width": width, "height": height}, is_mobile=mobile, has_touch=mobile
    )
    page.set_default_timeout(6000)
    page.goto(base + "#people")
    person = page.locator(".table-name").first
    expect(person).to_be_visible()
    person_name = person.inner_text()
    inspector = page.get_by_role("dialog", name=person_name)
    close = inspector.get_by_role("button", name="Close details")
    person.focus()
    page.keyboard.press("Enter")
    expect(close).to_be_focused()

    if width <= 630:
        nav = page.get_by_role("navigation", name="Main navigation")
        assert nav.evaluate(
            """nav => {
                const bounds = nav.getBoundingClientRect();
                return nav.scrollWidth === nav.clientWidth &&
                    [...nav.querySelectorAll("button")].every(button => {
                        const box = button.getBoundingClientRect();
                        return box.left >= bounds.left && box.right <= bounds.right &&
                            box.width >= 44 && box.height >= 44 &&
                            (innerWidth < 375 || box.top === nav.firstElementChild.getBoundingClientRect().top);
                    });
            }"""
        )
        expect(nav.locator("#people-count")).to_be_visible()
        expect(nav.locator("#issue-count")).to_be_visible()
        expect(page.locator(".evidence-note")).to_be_visible()

    if mobile:
        backdrop = page.locator("#backdrop")
        expect(backdrop).to_be_visible()
        expect(inspector).to_have_attribute("aria-modal", "true")
        assert page.locator("#main").evaluate("element => element.inert")
        assert page.evaluate("getComputedStyle(document.body).overflow") == "hidden"
        page.keyboard.press("/")
        expect(close).to_be_focused()

        # Shift+Tab from the first control wraps to the end of the drawer.
        copy = inspector.get_by_role("button", name="Copy link")
        page.keyboard.press("Shift+Tab")
        expect(copy).to_be_focused()
        page.keyboard.press("Shift+Tab")
        assert inspector.evaluate("el => el.contains(document.activeElement)")
        page.keyboard.press("Tab")
        expect(copy).to_be_focused()
        page.touchscreen.tap(3, height // 2)
        expect(inspector).to_be_hidden()
        expect(person).to_be_focused()
        assert not page.locator("#main").evaluate("element => element.inert")
        person.press("Enter")
    else:
        assert not page.locator("#main").evaluate("element => element.inert")
        expect(page.locator("#backdrop")).to_be_hidden()

    page.go_back()
    expect(inspector).to_be_hidden()
    expect(person).to_be_focused()
    page.go_forward()
    expect(close).to_be_focused()
    page.keyboard.press("Escape")
    expect(inspector).to_be_hidden()

    for view in ("tree", "people", "timeline", "sources", "research"):
        page.locator(f"#nav button[data-view={view}]").click()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        if view in ("people", "sources"):
            expect(page.locator(".evidence-note")).to_be_visible()

    page.locator("#nav button[data-view=timeline]").click()
    event = page.locator(".timeline-event").first
    event.click()
    expect(page.get_by_role("button", name="Close details")).to_be_focused()
    page.keyboard.press("Escape")
    expect(event).to_be_focused()
    page.close()
    print(f"Inspector and layout checks passed at {width} × {height}")


if __name__ == "__main__":
    handler = partial(SimpleHTTPRequestHandler, directory=str(Path(__file__).resolve().parent))
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server, sync_playwright() as pw:
        Thread(target=server.serve_forever, daemon=True).start()
        browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
        for width, height in ((320, 568), (375, 667), (390, 844), (1280, 900), (1440, 900)):
            check(browser, f"http://127.0.0.1:{server.server_port}/", width, height)
        browser.close()
        server.shutdown()
