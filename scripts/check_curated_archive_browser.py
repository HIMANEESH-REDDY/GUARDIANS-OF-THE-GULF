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
        page.goto(url+"?feed=demo&view=evidence")
        page.get_by_role("button",name="Load documented historical case").click()
        expect(page.get_by_text("8 source records / 4 claim groups")).to_be_visible()
        expect(page.get_by_text("3 / 5 source snapshots captured",exact=False)).to_be_visible()
        print("PASS Cosco Busan records and snapshot coverage",flush=True)
        assert any("MAR0901.pdf" in (a.get_attribute("href") or "") for a in page.get_by_role("link",name="Official source").all())
        print("PASS NTSB report reference",flush=True)
        page.get_by_role("button",name="Load coral restoration case").click()
        expect(page.get_by_text("5 source records / 4 claim groups")).to_be_visible()
        expect(page.get_by_text("2 / 2 source snapshots captured",exact=False)).to_be_visible()
        expect(page.get_by_text("Contradicted in supplied records",exact=True)).to_be_visible()
        print("PASS second case and explicit contradiction",flush=True)
        with page.expect_download() as d:
            page.get_by_role("button",name="Export review JSON").click()
        data=json.loads(d.value.path().read_text(encoding="utf-8"))
        assert data["independentExpertReview"]=="Pending" and len(data["sourceSnapshots"])==2 and all(len(s["sha256"])==64 for s in data["sourceSnapshots"])
        print("PASS export includes snapshot hashes and pending review",flush=True)
        page.get_by_role("button",name="Reset example").click()
        expect(page.get_by_text("SYNTHETIC EXAMPLE",exact=False)).to_be_visible()
        assert not errors,errors
        print("PASS reset and zero JS exceptions",flush=True)
        browser.close()
finally:
    server.shutdown()
    server.server_close()
