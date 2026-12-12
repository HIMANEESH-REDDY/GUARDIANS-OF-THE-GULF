from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from functools import partial
from threading import Thread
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
        page.goto(url+"?feed=demo&view=evidence")
        overview=page.locator(".ce-overview")
        expect(overview.get_by_role("heading",name="Evidence at a glance")).to_be_visible()
        expect(overview.get_by_text("The supplied records disagree.",exact=False)).to_be_visible()
        print("PASS synthetic conflict remains unresolved",flush=True)
        page.get_by_role("button",name="Load documented historical case").click()
        expect(overview.get_by_text("3 of 5 captured",exact=True)).to_be_visible()
        expect(overview.get_by_role("heading",name="a $10 million criminal monetary penalty was imposed on the operator")).to_be_visible()
        expect(overview.get_by_text("Record references: CB-3, CB-4")).to_be_visible()
        print("PASS documented outcome references and source coverage",flush=True)
        page.get_by_role("button",name="Load coral restoration case").click()
        expect(overview.get_by_text("The supplied records contradict this proposition.",exact=False)).to_be_visible()
        expect(overview.get_by_text("2 of 2 captured",exact=True)).to_be_visible()
        print("PASS contrasting case and explicit uncertainty",flush=True)
        page.set_viewport_size({"width":390,"height":844})
        assert page.evaluate("document.querySelector('.evidence-fusion').scrollWidth <= document.querySelector('.evidence-fusion').clientWidth+1")
        print("PASS mobile layout",flush=True)
        page.locator("input[type=file]").set_input_files({"name":"empty.json","mimeType":"application/json","buffer":b'{"title":"Empty","synthetic":false,"records":[]}'})
        expect(overview.get_by_text("No supplied evidence.")).to_be_visible()
        expect(overview.get_by_text("Not assessed",exact=True)).to_have_count(2)
        assert not errors,errors
        print("PASS empty archive and no JavaScript exceptions",flush=True)
        browser.close()
finally:
    server.shutdown()
    server.server_close()
