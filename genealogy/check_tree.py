"""Optional browser regression check. Run with Playwright and Chromium installed."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import os
import struct
from threading import Thread

from playwright.sync_api import expect, sync_playwright


def export(page):
    with page.expect_download() as download:
        if page.locator("#copy-tree").count():
            page.click("#copy-tree")
        page.get_by_role("button", name="Download PNG").click()
        page.wait_for_function("!document.body.hasAttribute('data-exporting')")
    png = download.value.path().read_bytes()
    assert png.startswith(b"\x89PNG\r\n\x1a\n")
    assert not page.locator(".png-tree").count()
    return struct.unpack(">II", png[16:24])


def pinch(page, view, readout):
    view.scroll_into_view_if_needed()
    box = view.bounding_box()
    x = box["x"] + box["width"] / 2
    y = box["y"] + box["height"] / 2
    session = page.context.new_cdp_session(page)

    def touch(kind, radius):
        points = [{"x": x + sign * radius, "y": y, "id": i}
                  for i, sign in enumerate((-1, 1))] if radius else []
        session.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": points})

    touch("touchStart", 40)
    touch("touchMove", 80)
    expect(readout).to_have_text("200%")
    touch("touchMove", 30)
    expect(readout).to_have_text("75%")
    touch("touchEnd", 0)
    assert page.evaluate("visualViewport.scale") == 1
    session.detach()
    readout.click()


def check(browser, base, width, height):
    narrow = width <= 630
    context = browser.new_context(
        viewport={"width": width, "height": height},
        is_mobile=narrow,
        has_touch=narrow,
        permissions=["clipboard-read", "clipboard-write"],
    )
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(6000)
    page.goto(base + "#tree/mary-adair?dir=descendants")
    expect(page.locator("[data-dir=descendants]")).to_have_attribute("aria-pressed", "true")
    assert "/descendants" in page.url
    options_toggle = page.locator("#tree-options-toggle")
    depth = page.locator("#depth")
    if narrow:
        expect(options_toggle).to_be_visible()
        expect(depth).to_be_hidden()
        assert options_toggle.bounding_box()["height"] >= 44
        assert page.locator("#tree-viewport").bounding_box()["height"] >= height * .65 - 1
        options_toggle.click()
    else:
        expect(options_toggle).to_be_hidden()
    expect(depth).to_be_visible()
    assert page.input_value("#depth") == "4"
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    length = page.evaluate("history.length")
    page.select_option("#depth", "3")
    expect(depth).to_be_focused()
    assert "depth=3" in page.url
    count = page.locator(".tree-card").count()
    page.uncheck("#hypotheses")
    expect(page.locator("#hypotheses")).to_be_focused()
    assert "hypotheses=0" in page.url
    assert page.locator(".tree-card").count() < count
    page.select_option("#layout", "vertical")
    assert "layout=vertical" in page.url
    view = page.locator("#tree-viewport")
    assert view.evaluate("""v => {
      const [root, child] = v.querySelectorAll('.tree-card')
      return child.getBoundingClientRect().top > root.getBoundingClientRect().bottom
    }""")
    if narrow:
        pinch(page, view, page.locator('[data-zoom="0"]'))
    vertical_size = export(page)
    view.focus()
    page.keyboard.press("=")
    expect(page.locator('[data-zoom="0"]')).to_have_text("110%")
    page.keyboard.press("0")
    view.dispatch_event("wheel", {"ctrlKey": True, "deltaY": -100})
    expect(page.locator('[data-zoom="0"]')).to_have_text("149%")
    page.keyboard.press("f")
    assert "zoom=fit" in page.url
    page.keyboard.press("0")
    page.select_option("#layout", "horizontal")
    assert vertical_size != export(page)
    page.click("[data-zoom='1']")
    assert "zoom=110" in page.url
    assert page.evaluate("history.length") == length
    page.click("#copy-tree")
    page.locator(".share-options").get_by_text("Copy link").click()
    page.get_by_text("Tree link copied").wait_for()
    shared = page.evaluate("navigator.clipboard.readText()")
    assert shared == page.url
    page.evaluate("Object.defineProperty(navigator,'share',{configurable:true,value: async payload => window.shared = payload})")
    page.get_by_role("button", name="Share", exact=True).click()
    expect(page.locator(".share-options")).to_be_visible()
    assert not page.evaluate("window.shared")
    page.keyboard.press("Escape")
    expect(page.locator(".share-options")).to_have_count(0)
    fresh = context.new_page()
    fresh.goto(shared)
    if narrow:
        fresh.click("#tree-options-toggle")
    assert fresh.input_value("#depth") == "3"
    assert not fresh.is_checked("#hypotheses")
    assert fresh.inner_text("[data-zoom='0']") == "110%"
    assert fresh.locator(".tree-card").count() == page.locator(".tree-card").count()
    fresh.close()
    page.bring_to_front()
    page.check("#hypotheses")
    page.locator("#tree-viewport").evaluate("v => v.scrollTo(v.scrollWidth, v.scrollHeight)")
    page.wait_for_function("location.hash.includes('pan=')")
    page.reload()
    if narrow:
        options_toggle.click()
    expect(depth).to_be_visible()
    assert page.locator("#tree-viewport").evaluate(
        "v => Math.abs(v.scrollTop + v.clientHeight - v.scrollHeight) <= 2"
    )
    normal = export(page)
    assert normal[1] > 840
    page.click("[data-fit]")
    assert "zoom=fit" in page.url and "pan=" not in page.url
    page.reload()
    page.wait_for_selector("#tree-viewport")
    assert page.locator("#tree-viewport").evaluate(
        "v => v.scrollWidth <= v.clientWidth && v.scrollHeight <= v.clientHeight"
    )
    smaller = {"width": 320, "height": 568} if narrow else {"width": 1000, "height": 500}
    page.set_viewport_size(smaller)
    page.wait_for_function("""() => {
        const v = document.querySelector('#tree-viewport');
        return v.scrollWidth <= v.clientWidth && v.scrollHeight <= v.clientHeight;
    }""")
    assert "zoom=fit" in page.url
    page.set_viewport_size({"width": width, "height": height})
    assert export(page) == normal
    saved = page.url
    page.click("[data-dir=ancestors]")
    assert "/descendants" not in page.url
    page.go_back()
    page.wait_for_url(saved)
    page.wait_for_function("document.querySelectorAll('.tree-card').length === " + str(count))
    page.goto(base + "#tree/family?depth=500&zoom=0&pan=bad")
    page.wait_for_function("document.querySelector('#depth').value === '4'")
    assert page.inner_text("[data-zoom='0']") == "100%"
    if narrow:
        options_toggle.click()
    page.select_option("#depth", "10")
    w, h = export(page)
    assert w > 1000 and h > 1000 and w * h <= 16_000_000
    page.select_option("#depth", "all")
    expect(page.locator(".more-node")).to_have_count(0)
    assert "depth=all" in page.url
    page.reload()
    expect(depth).to_have_value("all")
    page.click("#connect")
    dialog = page.locator("dialog.connection")
    dialog.locator("#path-from").select_option("rosser-prosser-jr")
    dialog.locator("#path-to").select_option("prosser-graham")
    expect(dialog.locator("li")).to_have_count(2)
    expect(dialog.locator(".path-edge")).to_contain_text("Spouse")
    dialog.locator("#path-to").select_option("ruth-prosser")
    expect(dialog.locator(".path-edge")).to_contain_text("Child")
    expect(dialog.locator(".kin-row")).to_have_count(2)
    expect(dialog.locator(".kin-context")).to_contain_text("Florence")
    assert dialog.locator(".kinship svg path").count() >= 2
    assert dialog.locator(".path-stop").first.bounding_box()["y"] < dialog.locator(".path-stop").last.bounding_box()["y"]
    dialog.locator("#swap-path").click()
    expect(dialog.locator(".path-edge")).to_contain_text("Parent")
    assert dialog.evaluate("el => el.scrollWidth <= el.clientWidth")
    dialog.locator("#path-to").select_option("ruth-prosser")
    expect(dialog.locator("li")).to_have_count(1)
    dialog.locator("#path-from").select_option("family")
    expect(dialog.locator("li").first).to_be_visible()
    dialog.locator("#path-filter-from").fill("no such relative xyz")
    expect(dialog.locator("output").first).to_have_text("0 matches")
    expect(dialog.locator("#path-from")).to_be_disabled()
    dialog.locator("#path-filter-from").fill("Hodson")
    options = dialog.locator("#path-from option").count() - 1
    assert 1 < options < 100
    expect(dialog.locator("output").first).to_have_text(f"{options} matches")
    expect(dialog.locator("#path-from")).not_to_have_attribute("size", "1")
    dialog.locator("#path-filter-from").fill("Minnie Emma Grissom")
    expect(dialog.locator("output").first).to_have_text("1 match")
    dialog.locator("#path-filter-to").fill("Raymond John Allen")
    dialog.locator("#path-hypotheses").check()
    expect(dialog.locator(".path-edge.tentative")).to_have_count(1)
    expect(dialog.locator(".path-stop")).to_have_count(2)
    assert dialog.locator(".path-map").bounding_box()["y"] < dialog.locator("ol").bounding_box()["y"]
    if narrow:
        pinch(page, dialog.locator(".path-map"), dialog.locator(".kin-controls button").nth(1))
    dialog.get_by_role("button", name="Horizontal").click()
    expect(dialog.locator(".kinship.sideways")).to_have_count(1)
    dialog.locator(".path-map").focus()
    page.keyboard.press("0")
    page.keyboard.press("-")
    expect(dialog.locator(".kin-controls button").nth(1)).to_have_text("91%")
    dialog.locator(".path-stop").last.click()
    expect(dialog.locator("li button").last).to_be_focused()
    dialog.locator("#path-hypotheses").uncheck()
    expect(dialog.locator("[role=status]")).to_contain_text("provisional path")
    expect(dialog.locator("li")).to_have_count(0)
    page.keyboard.press("Escape")
    expect(dialog).to_have_count(0)
    page.goto(base + "#person/david-faris-1715")
    source = page.locator('#inspector > .source-link a[href*="Descendants"]')
    assert source.first.get_attribute("href").endswith("Faris.htm")
    page.locator("#inspector [data-copy]").click()
    with page.expect_download() as profile_png:
        page.locator("#inspector .share-options").get_by_text("Download PNG").click()
        page.wait_for_function("!document.body.hasAttribute('data-exporting')")
    assert profile_png.value.suggested_filename.startswith("david-farrie-faris")
    page.click("#inspector [data-close]")
    before = page.url
    pending_data = []
    page.route("**/tree.json", lambda route: pending_data.append(route))
    page.reload(wait_until="domcontentloaded")
    name = "local-" + "family" * 32 + ".json"
    tree_data = Path(__file__).with_name("tree.json")
    page.set_input_files(
        "#import-file",
        {
            "name": name,
            "mimeType": "application/json",
            "buffer": tree_data.read_bytes(),
        },
    )
    banner = page.locator("#local-banner")
    expect(banner).to_be_visible()
    expect(banner.get_by_role("status")).to_contain_text(name)
    reset = banner.get_by_role("button", name="Use public data")
    expect(reset).to_be_disabled()
    pending_data[0].fulfill(path=tree_data)
    expect(reset).to_be_enabled()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    if narrow and not depth.is_visible():
        options_toggle.click()
    page.select_option("#depth", "2")
    assert page.url == before and not page.locator("#copy-tree").count()
    export(page)
    if narrow:
        assert reset.bounding_box()["height"] >= 44
    reset.click()
    expect(banner).to_be_hidden()
    expect(page.locator("#import-button")).to_be_focused()
    expect(page.locator("#copy-tree")).to_be_visible()
    assert not errors, errors
    context.close()
    print("Tree sharing and PNG checks passed at", width)


if __name__ == "__main__":
    handler = partial(SimpleHTTPRequestHandler, directory=str(Path(__file__).resolve().parent))
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server, sync_playwright() as pw:
        Thread(target=server.serve_forever, daemon=True).start()
        browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
        for width, height in ((1440, 900), (375, 667), (390, 844)):
            check(browser, f"http://127.0.0.1:{server.server_port}/", width, height)
        browser.close()
        server.shutdown()

