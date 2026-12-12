from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from functools import partial
from threading import Thread
from urllib.parse import urlparse
import re
from playwright.sync_api import sync_playwright, expect

root=Path(__file__).resolve().parents[1]
dist=root/"frontend"/"dist"
entry=re.search(r'<script[^>]+src="(/assets/[^"]+\.js)"', (dist/"index.html").read_text(encoding="utf-8")).group(1)
assert (dist/entry.lstrip("/")).stat().st_size < 500_000
print("PASS entry size", (dist/entry.lstrip("/")).stat().st_size,flush=True)
server=ThreadingHTTPServer(("127.0.0.1",0),partial(SimpleHTTPRequestHandler,directory=str(dist)))
Thread(target=server.serve_forever,daemon=True).start()
url=f"http://127.0.0.1:{server.server_port}/"
try:
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",headless=True)
        for view,heading in [("evidence","Evidence fusion"),("historical","Historical model evaluation"),("presentation","Evidence intelligence briefing")]:
            ctx=browser.new_context()
            ctx.route("**/*",lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
            page=ctx.new_page()
            requested=set()
            errors=[]
            page.on("request",lambda r:requested.add(urlparse(r.url).path))
            page.on("pageerror",lambda e:errors.append(str(e)))
            page.goto(url+"?feed=demo&view="+view)
            expect(page.get_by_role("heading",name=heading,exact=True)).to_be_visible()
            page.wait_for_load_state("networkidle")
            scripts=[dist/s.lstrip("/") for s in requested if s.startswith("/assets/") and s.endswith(".js")]
            assert scripts and all(s.is_file() for s in scripts)
            assert not any(s.name.startswith(("App-","RoomEnvironment-","CoastalMap-","three-core-","three-webgl-")) for s in scripts),scripts
            total=sum(s.stat().st_size for s in scripts)
            assert total<350_000,total
            assert not errors,errors
            print("PASS",view,"requested JS bytes",total,flush=True)
            ctx.close()
        browser.close()
finally:
    server.shutdown()
    server.server_close()
