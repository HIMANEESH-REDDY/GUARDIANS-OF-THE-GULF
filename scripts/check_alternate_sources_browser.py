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
        ctx=browser.new_context(accept_downloads=True)
        ctx.route("**/*",lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
        page=ctx.new_page()
        errors=[]
        page.on("pageerror",lambda e:errors.append(str(e)))
        page.goto(url+"?feed=demo&view=evidence")
        page.get_by_role("button",name="Load documented historical case").click()
        expect(page.get_by_text("3 / 5 source snapshots captured",exact=False)).to_be_visible()
        expect(page.get_by_text("3 separately captured alternate official publications",exact=False)).to_be_visible()
        print("PASS original coverage and alternate coverage remain separate",flush=True)
        urls=set(a.get_attribute("href") for a in page.get_by_role("link",name="Alternate official publication").all())
        assert urls=={"https://www.epa.gov/sites/default/files/documents/oceft-overview-2011.pdf","https://response.restoration.noaa.gov/about/media/36-million-natural-resource-damages-settlement-cosco-busan.html","https://oag.ca.gov/news/press-releases/attorney-general-kamala-d-harris-joins-federal-state-and-local-officials"},urls
        print("PASS alternate source references",flush=True)
        with page.expect_download() as d:
            page.get_by_role("button",name="Export review JSON").click()
        data=json.loads(d.value.path().read_text(encoding="utf-8"))
        assert len(data["sourceSnapshots"])==5
        assert len(data["alternatePublications"])==3
        assert all(a["status"]=="captured" and len(a["sha256"])==64 for a in data["alternatePublications"])
        assert data["independentExpertReview"]=="Pending"
        print("PASS export preserves provenance and pending review",flush=True)
        page.get_by_role("button",name="Load coral restoration case").click()
        expect(page.get_by_role("link",name="Alternate official publication")).to_have_count(0)
        assert not errors,errors
        print("PASS alternate records isolated to relevant case and no JS exceptions",flush=True)
        browser.close()
finally:
    server.shutdown()
    server.server_close()
