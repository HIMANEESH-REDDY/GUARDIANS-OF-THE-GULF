from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright, expect
import json

root=Path(__file__).resolve().parents[1]
server=ThreadingHTTPServer(("127.0.0.1",0),partial(SimpleHTTPRequestHandler,directory=str(root/"frontend"/"dist")))
Thread(target=server.serve_forever,daemon=True).start()
base=f"http://127.0.0.1:{server.server_port}/"
key="starforge.evidence.draft.v1"
try:
    with TemporaryDirectory() as profile,sync_playwright() as p:
        def launch():
            ctx=p.chromium.launch_persistent_context(profile,executable_path=r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",headless=True)
            ctx.route("**/*",lambda route:route.continue_() if route.request.url.startswith(base) else route.abort())
            page=ctx.pages[0]
            page.goto(base+"?view=evidence&feed=demo")
            expect(page.get_by_role("heading",name="Evidence fusion",exact=True)).to_be_visible()
            return ctx,page
        ctx,page=launch()
        page.get_by_role("button",name="Load documented historical case").click()
        page.get_by_role("searchbox").fill("CB-3")
        page.get_by_label("Proposition status").select_option("supported")
        assert page.evaluate("(k)=>localStorage.getItem(k)",key) is None
        page.get_by_role("button",name="Save evidence draft").click()
        expect(page.locator("[data-evidence-draft-message]")).to_have_text("Evidence draft saved on this device.")
        print("PASS explicit save",flush=True)
        ctx.close()
        ctx,page=launch()
        page.get_by_role("button",name="Restore evidence draft").click()
        expect(page.locator("[data-evidence-draft-message]")).to_have_text("Evidence draft restored.")
        expect(page.get_by_role("searchbox")).to_have_value("CB-3")
        expect(page.get_by_label("Proposition status")).to_have_value("supported")
        expect(page.get_by_text("CURATED HISTORICAL ARCHIVE",exact=False)).to_be_visible()
        print("PASS real browser restart and trusted bundled archive selection",flush=True)
        page.get_by_role("button",name="Reset example").click()
        page.get_by_role("button",name="Restore evidence draft").click()
        expect(page.get_by_role("searchbox")).to_have_value("CB-3")
        print("PASS reset preserves explicit draft",flush=True)
        page.evaluate("(k)=>localStorage.setItem(k,'{')",key)
        page.get_by_role("button",name="Restore evidence draft").click()
        expect(page.locator("[data-evidence-draft-message]")).to_have_text("Saved draft could not be restored. Current archive unchanged.")
        expect(page.get_by_role("searchbox")).to_have_value("CB-3")
        print("PASS corrupt draft leaves current state unchanged",flush=True)
        page.get_by_role("button",name="Clear saved evidence draft").click()
        expect(page.locator("[data-evidence-draft-message]")).to_have_text("Saved evidence draft cleared.")
        page.get_by_role("button",name="Restore evidence draft").click()
        expect(page.locator("[data-evidence-draft-message]")).to_have_text("No saved evidence draft.")
        print("PASS clear and empty restore",flush=True)
        payload={"title":"Synthetic classroom document archive","synthetic":True,"records":[]}
        page.locator("input[type=file]").set_input_files({"name":"example.json","mimeType":"application/json","buffer":json.dumps(payload).encode()})
        expect(page.get_by_role("heading",name=payload["title"],exact=True)).to_be_visible()
        page.get_by_role("button",name="Save evidence draft").click()
        ctx.close()
        ctx,page=launch()
        page.get_by_role("button",name="Restore evidence draft").click()
        expect(page.get_by_role("heading",name=payload["title"],exact=True)).to_be_visible()
        expect(page.get_by_text("SYNTHETIC EXAMPLE - not real evidence",exact=True)).to_be_visible()
        print("PASS imported synthetic archive recovery",flush=True)
        ctx.close()
finally:
    server.shutdown()
    server.server_close()
