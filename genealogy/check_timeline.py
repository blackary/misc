"""Optional timeline regression check. Run with Playwright and Chromium installed."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
from threading import Thread

from playwright.sync_api import expect, sync_playwright


def check(browser, base, width, height):
    with browser.new_context(
        viewport={"width": width, "height": height},
        has_touch=width <= 630,
    ) as context:
        page = context.new_page()
        page.set_default_timeout(6000)
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(f"{base}#timeline")

        slider = page.locator("#time-slider")
        first = int(slider.get_attribute("min"))
        last = int(slider.get_attribute("max"))
        step = int(slider.get_attribute("step"))
        assert last > first

        earlier = page.get_by_role("button", name="← Earlier", exact=True)
        later = page.get_by_role("button", name="Later →", exact=True)
        earlier.click()
        expect(slider).to_have_value(str(first))
        later.click()
        expect(slider).to_have_value(str(first + step))
        expect(page.locator("#time-label")).to_have_text(str(first + step))
        assert page.locator("#timeline-scroll").evaluate(
            "scroll => scroll.scrollLeft === scroll.querySelector('.era').offsetWidth"
        )
        earlier.click()
        expect(slider).to_have_value(str(first))

        page.get_by_role("button", name="End", exact=True).click()
        later.click()
        expect(slider).to_have_value(str(last))
        assert page.evaluate("document.documentElement.scrollWidth === innerWidth")

        last_era = page.locator(f'.era[data-year="{last}"]')
        event = last_era.locator("button").first
        title = event.locator("h3").inner_text()
        event.click()
        expect(page.locator("#inspector h2")).to_have_text(title)
        event_url = page.url

        page.go_back()
        expect(page.locator("#inspector")).to_be_hidden()
        expect(slider).to_have_value(str(last))
        expect(event).to_be_in_viewport()

        page.go_forward()
        expect(page.locator("#inspector h2")).to_have_text(title)
        expect(slider).to_have_value(str(last))

        shared = context.new_page()
        shared.goto(event_url)
        expect(shared.locator("#inspector h2")).to_have_text(title)
        expect(shared.locator("#time-slider")).to_have_value(str(last))
        shared.get_by_role("button", name="Close details").click()
        expect(shared.locator("#inspector")).to_be_hidden()
        expect(shared.locator("#time-slider")).to_have_value(str(last))
        shared_event = shared.locator(f'.era[data-year="{last}"] button').first
        assert shared_event.evaluate(
            """event => {
                const viewport = event.closest('.timeline-scroll').getBoundingClientRect();
                const card = event.getBoundingClientRect();
                return card.left >= viewport.left && card.right <= viewport.right;
            }"""
        )
        if width <= 630:
            assert shared.locator("#timeline-kind").evaluate(
                "select => parseFloat(getComputedStyle(select).fontSize) >= 16"
            )
            assert shared.locator("#timeline-scroll").evaluate(
                "scroll => scroll.scrollHeight === scroll.clientHeight"
            )
        assert not errors, errors
    print(f"Timeline navigation passed at {width}×{height}")


if __name__ == "__main__":
    handler = partial(SimpleHTTPRequestHandler, directory=str(Path(__file__).resolve().parent))
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server, sync_playwright() as pw:
        Thread(target=server.serve_forever, daemon=True).start()
        browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
        try:
            for width, height in ((375, 667), (390, 844), (1280, 900), (1440, 900)):
                check(browser, f"http://127.0.0.1:{server.server_port}/", width, height)
        finally:
            browser.close()
            server.shutdown()
