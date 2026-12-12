from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from functools import partial
from threading import Thread
from playwright.sync_api import sync_playwright, expect
import json

root = Path(__file__).resolve().parents[1]
server = ThreadingHTTPServer(("127.0.0.1",0),partial(SimpleHTTPRequestHandler,directory=str(root/"frontend"/"dist")))
Thread(target=server.serve_forever,daemon=True).start()
url=f"http://127.0.0.1:{server.server_port}/"
checks=[]
def passed(name):
    checks.append(name)
    print("PASS",name,flush=True)
try:
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",headless=True)
        context=browser.new_context(viewport={"width":1280,"height":800},accept_downloads=True)
        context.route("**/*",lambda route: route.continue_() if route.request.url.startswith(url) else route.abort())
        page=context.new_page()
        errors=[]
        page.on("pageerror",lambda error:errors.append(str(error)))
        page.goto(url+"?feed=demo&view=historical")
        expect(page.get_by_role("heading",name="Historical model evaluation")).to_be_visible(timeout=15000)
        passed("production historical route")
        expect(page.get_by_text("HISTORICAL ONLY — NOT LIVE")).to_be_visible()
        passed("historical scope banner")
        for value in ["99.88%","100.00%","99.53%","99.77%","0.00%"]:
            expect(page.get_by_text(value,exact=True)).to_be_visible()
        passed("five historical metrics")
        rows=page.locator("table tbody tr").all_inner_texts()
        assert len(rows)==2 and "589" in rows[0] and "214" in rows[1],rows
        passed("confusion matrix")
        expect(page.get_by_text("Errors missed by abstention",exact=True)).to_be_visible()
        expect(page.get_by_text("External dataset and geographic generalization are unverified.",exact=True)).to_be_visible()
        passed("uncertainty and external validation limitations")
        with page.expect_download() as d:
            page.get_by_role("button",name="Export aggregate JSON").click()
        data=json.loads(d.value.path().read_text(encoding="utf-8"))
        assert data["samples"]==804 and data["correct"]==803 and data["errorsNotAbstained"]==1
        assert data["matrix"]==[[589,0],[1,214]]
        passed("JSON report download and contents")
        page.screenshot(path=str(root/"historical-benchmark-desktop.png"),full_page=True)
        page.set_viewport_size({"width":390,"height":844})
        assert page.evaluate("document.querySelector('.historical-benchmark').scrollWidth <= document.querySelector('.historical-benchmark').clientWidth+1")
        passed("mobile width without horizontal overflow")
        page.screenshot(path=str(root/"historical-benchmark-mobile.png"),full_page=True)
        assert not errors,errors
        passed("zero historical route JavaScript exceptions")
        page.set_viewport_size({"width":1280,"height":800})
        page.get_by_role("link",name="Back to dashboard").click()
        expect(page.get_by_role("button",name="Historical benchmark")).to_be_visible(timeout=15000)
        assert "feed=demo" in page.url and "view=historical" not in page.url
        passed("back navigation preserves demo mode")
        page.get_by_role("button",name="Historical benchmark").click()
        expect(page.get_by_role("heading",name="Historical model evaluation")).to_be_visible(timeout=15000)
        passed("dashboard navigation to benchmark")
        browser.close()
finally:
    server.shutdown()
    server.server_close()
    print("BROWSER_CHECKS",len(checks),json.dumps(checks),flush=True)
