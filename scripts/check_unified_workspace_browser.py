"""Browser checks for the unified offline research workspace."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import urlparse, parse_qs
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[1]
dist = root / "frontend" / "dist"
server = ThreadingHTTPServer(("127.0.0.1", 0), partial(SimpleHTTPRequestHandler, directory=str(dist)))
Thread(target=server.serve_forever, daemon=True).start()
base = f"http://127.0.0.1:{server.server_port}/"
views = ["overview", "intake", "datasets", "torch", "archive", "historical", "evidence", "presentation", "ships"]
try:
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe", headless=True)
        context = browser.new_context(viewport={"width": 1280, "height": 900})
        context.route("**/*", lambda route: route.continue_() if route.request.url.startswith(base) else route.abort())
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        visible = page.locator("[data-research-panel]:not([hidden])")
        def check(view):
            expect(visible).to_have_count(1)
            expect(visible).to_have_attribute("data-research-panel", view)
            nav = visible.locator(".research-nav")
            expect(nav).to_be_visible()
            expect(nav.locator("a")).to_have_count(len(views))
            expect(nav.locator("a[aria-current=page]")).to_have_count(1)
            assert parse_qs(urlparse(page.url).query)["view"] == [view]
            assert parse_qs(urlparse(page.url).query)["feed"] == ["demo"]
            assert nav.evaluate("(el) => el.scrollWidth <= el.clientWidth + 1")
            assert page.locator("[data-research-panel][hidden]").evaluate_all("(els) => els.every(el => el.inert && getComputedStyle(el).display === 'none')")
            assert page.evaluate("window.workspaceSentinel") == 42
            print("PASS", view, flush=True)
        def go(view):
            visible.locator(f'.research-nav a[href*="view={view}"]').click()
            check(view)
        page.goto(base + "?feed=demo&view=evidence")
        expect(visible.locator(".research-nav")).to_be_visible()
        page.evaluate("window.workspaceSentinel = 42")
        check("evidence")
        search = visible.get_by_role("searchbox")
        expect(search).to_be_visible()
        search.fill("test retained query")
        for view in ["intake", "datasets", "torch", "archive", "historical", "presentation", "ships", "evidence"]:
            go(view)
        expect(visible.get_by_role("searchbox")).to_have_value("test retained query")
        expect(page.locator('[data-research-panel="ships"]')).to_have_count(0)
        expect(page.locator('[data-research-panel="presentation"]')).to_have_count(0)
        print("PASS retained evidence state and released graphics/briefing", flush=True)
        page.go_back()
        check("ships")
        page.go_forward()
        check("evidence")
        print("PASS browser history", flush=True)
        page.set_viewport_size({"width": 390, "height": 844})
        check("evidence")
        go("intake")
        go("historical")
        go("presentation")
        assert not errors, errors
        print("PASS mobile navigation and zero JavaScript exceptions", flush=True)
        browser.close()
finally:
    server.shutdown()
    server.server_close()
