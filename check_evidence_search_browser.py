from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from functools import partial
from threading import Thread
from playwright.sync_api import sync_playwright, expect
import json
root=Path(__file__).resolve().parent
server=ThreadingHTTPServer(("127.0.0.1",0),partial(SimpleHTTPRequestHandler,directory=str(root/"frontend"/"dist")))
Thread(target=server.serve_forever,daemon=True).start()
url=f"http://127.0.0.1:{server.server_port}/"
try:
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",headless=True)
        ctx=browser.new_context(accept_downloads=True,viewport={"width":1280,"height":800})
        ctx.route("**/*",lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
        page=ctx.new_page()
        errors=[]
        page.on("pageerror",lambda e:errors.append(str(e)))
        page.goto(url+"?feed=demo&view=evidence")
        search=page.get_by_role("searchbox",name="Search evidence")
        status=page.get_by_role("status")
        cards=page.locator(".hb-grid .ef-source-record")
        search.fill("original-a")
        expect(cards).to_have_count(3)
        expect(page.locator(".hb-grid").get_by_text("Conflicting records",exact=True)).to_be_visible()
        print("PASS search preserves conflicting evidence",flush=True)
        page.get_by_label("Proposition status").select_option("supported")
        expect(status).to_have_text("Showing 0 of 1 claim groups.")
        expect(page.get_by_text("No matching claim groups.",exact=False)).to_be_visible()
        print("PASS combined status filter and empty state",flush=True)
        page.get_by_role("button",name="Open record C").click()
        expect(search).to_have_value("")
        expect(page.get_by_label("Proposition status")).to_have_value("all")
        expect(page.locator("#ef-record-2")).to_be_focused()
        print("PASS direct record navigation clears filters and moves focus",flush=True)
        page.get_by_role("button",name="Load documented historical case").click()
        search.fill("CB-3")
        expect(cards).to_have_count(2)
        expect(status).to_have_text("Showing 1 of 4 claim groups.")
        with page.expect_download() as d:
            page.get_by_role("button",name="Export review JSON").click()
        report=json.loads(d.value.path().read_text(encoding="utf-8"))
        assert len(report["archive"]["records"])==8 and len(report["claims"])==4
        print("PASS full archive export while filtered",flush=True)
        page.get_by_role("button",name="Load coral restoration case").click()
        expect(search).to_have_value("")
        page.get_by_label("Proposition status").select_option("contradicted")
        expect(cards).to_have_count(1)
        expect(page.locator(".hb-grid").get_by_text("Record MG-3",exact=True)).to_be_visible()
        print("PASS archive switching resets filters",flush=True)
        page.set_viewport_size({"width":390,"height":844})
        assert page.evaluate("document.querySelector('.evidence-fusion').scrollWidth <= document.querySelector('.evidence-fusion').clientWidth+1")
        page.get_by_role("button",name="Clear filters").click()
        expect(cards).to_have_count(5)
        assert not errors,errors
        print("PASS mobile width, clear filters and no JavaScript errors",flush=True)
        browser.close()
finally:
    server.shutdown()
    server.server_close()
