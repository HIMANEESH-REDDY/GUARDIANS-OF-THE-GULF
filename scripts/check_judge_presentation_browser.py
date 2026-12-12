from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from functools import partial
from threading import Thread
from time import perf_counter
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright, expect
root=Path(__file__).resolve().parents[1]
server=ThreadingHTTPServer(("127.0.0.1",0),partial(SimpleHTTPRequestHandler,directory=str(root/"frontend"/"dist")))
Thread(target=server.serve_forever,daemon=True).start()
url=f"http://127.0.0.1:{server.server_port}/"
try:
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",headless=True)
        ctx=browser.new_context(viewport={"width":1280,"height":800})
        ctx.route("**/*",lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
        page=ctx.new_page()
        errors=[]
        page.on("pageerror",lambda e:errors.append(str(e)))
        start=perf_counter()
        page.goto(url+"?feed=demo&view=evidence")
        page.get_by_role("link",name="Judge demo").click()
        expect(page.get_by_role("heading",name="Evidence intelligence briefing")).to_be_visible()
        expect(page.get_by_role("button",name="Previous")).to_be_disabled()
        print("PASS offline entry and introduction",flush=True)
        page.get_by_role("button",name="Next step").click()
        panel=page.locator(".jp-content")
        expect(panel.get_by_text("3/5",exact=True)).to_be_visible()
        expect(panel.get_by_role("heading",name="a $10 million criminal monetary penalty was imposed on the operator")).to_be_visible()
        expect(panel.get_by_text("Original snapshot missing")).to_have_count(2)
        panel.locator("details summary").first.click()
        expect(panel.locator("details[open] .jp-record").first).to_be_visible()
        print("PASS historical documented outcomes and expandable provenance",flush=True)
        page.get_by_role("button",name="Next step").click()
        expect(panel.get_by_text("Contradicted in supplied records",exact=True)).to_be_visible()
        expect(panel.get_by_text("2/2",exact=True)).to_be_visible()
        print("PASS contrasting historical case",flush=True)
        page.get_by_role("button",name="Next step").click()
        expect(panel.get_by_text("Conflicting records",exact=True)).to_be_visible()
        expect(panel.get_by_text("not a real maritime incident",exact=False)).to_be_visible()
        print("PASS synthetic contradiction and disclaimer",flush=True)
        page.get_by_role("button",name="Next step").click()
        page.evaluate("window.print=()=>{window.__printed=true}")
        page.get_by_role("button",name="Print / Save as PDF").click()
        assert page.evaluate("window.__printed") is True
        print("PASS print control",flush=True)
        page.emulate_media(media="print")
        expect(page.locator(".jp-body")).to_be_hidden()
        expect(page.locator(".jp-print")).to_be_visible()
        assert page.locator(".jp-print .jp-record:visible").count()==16
        assert page.locator(".jp-print details[open]").count()==9
        with TemporaryDirectory() as tmp:
            pdf=Path(tmp)/"report.pdf"
            page.pdf(path=pdf,prefer_css_page_size=True,print_background=True)
            data=pdf.read_bytes()
            assert data.startswith(b"%PDF") and len(data)>10000
            print("PASS printable report includes 13 historical and 3 synthetic records; generated PDF bytes",len(data),flush=True)
        page.emulate_media(media="screen")
        page.get_by_role("button",name="Restart demo").click()
        expect(page.get_by_role("heading",name="Evidence should be traceable, not assumed.")).to_be_visible()
        print("PASS restart",flush=True)
        page.set_viewport_size({"width":390,"height":844})
        page.get_by_role("button",name="Next step").click()
        assert page.evaluate("document.querySelector('.jp').scrollWidth <= document.querySelector('.jp').clientWidth+1")
        print("PASS mobile layout",flush=True)
        page.get_by_role("link",name="Open evidence workspace").click()
        expect(page.get_by_role("heading",name="Evidence fusion",exact=True)).to_be_visible()
        assert "feed=demo" in page.url and not errors,errors
        print("PASS return to workspace and zero JS errors",flush=True)
        print("AUTOMATED_REHEARSAL_SECONDS",round(perf_counter()-start,2),flush=True)
        browser.close()
finally:
    server.shutdown()
    server.server_close()
