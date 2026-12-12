from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from functools import partial
from threading import Thread
from playwright.sync_api import sync_playwright, expect
import json
root=Path(__file__).resolve().parents[1]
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
        page.goto(url+"?feed=demo&view=historical")
        page.get_by_role("link",name="Evidence fusion").click()
        expect(page.get_by_role("heading",name="Evidence fusion",exact=True)).to_be_visible()
        assert "feed=demo" in page.url
        print("PASS navigation and route",flush=True)
        expect(page.get_by_text("Conflicting records",exact=True)).to_be_visible()
        expect(page.get_by_text("1 supporting / 1 contradicting declared origins.",exact=False)).to_be_visible()
        print("PASS conflict and deduplication display",flush=True)
        with page.expect_download() as d:
            page.get_by_role("button",name="Export review JSON").click()
        data=json.loads(d.value.path().read_text(encoding="utf-8"))
        assert data["archive"]["synthetic"] and data["claims"][0]["supportingOrigins"]==1
        print("PASS report export",flush=True)
        file=page.locator("input[type=file]")
        file.set_input_files({"name":"export.json","mimeType":"application/json","buffer":json.dumps(data).encode("utf-8")})
        expect(page.get_by_text("Conflicting records",exact=True)).to_be_visible()
        print("PASS exported report re-import",flush=True)
        file.set_input_files({"name":"bad.json","mimeType":"application/json","buffer":b"{}"})
        expect(page.get_by_role("alert")).to_be_visible()
        print("PASS invalid input",flush=True)
        file.set_input_files({"name":"empty.json","mimeType":"application/json","buffer":b'{"title":"Empty archive","synthetic":false,"records":[]}'})
        expect(page.get_by_text("No records supplied.",exact=False)).to_be_visible()
        print("PASS valid import and missing evidence",flush=True)
        page.get_by_role("button",name="Reset example").click()
        expect(page.get_by_text("Conflicting records",exact=True)).to_be_visible()
        print("PASS reset",flush=True)
        page.set_viewport_size({"width":390,"height":844})
        assert page.evaluate("document.querySelector('.historical-benchmark').scrollWidth <= document.querySelector('.historical-benchmark').clientWidth+1")
        print("PASS mobile overflow",flush=True)
        page.get_by_role("link",name="Historical benchmark").click()
        assert "feed=demo" in page.url
        expect(page.get_by_role("heading",name="Historical model evaluation")).to_be_visible()
        assert not errors,errors
        print("PASS return navigation and no JS errors",flush=True)
        browser.close()
finally:
    server.shutdown()
    server.server_close()
