from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from functools import partial
from threading import Thread
from playwright.sync_api import sync_playwright, expect

root=Path(__file__).resolve().parents[1]
dist=root/"frontend"/"dist"
for name in ("three-core","three-webgl","RoomEnvironment"):
    chunks=list((dist/"assets").glob(name+"-*.js"))
    assert len(chunks)==1 and chunks[0].stat().st_size<500_000,chunks
    print("PASS graphics chunk",name,chunks[0].stat().st_size,flush=True)
server=ThreadingHTTPServer(("127.0.0.1",0),partial(SimpleHTTPRequestHandler,directory=str(dist)))
Thread(target=server.serve_forever,daemon=True).start()
url=f"http://127.0.0.1:{server.server_port}/"
try:
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",headless=True,args=["--enable-webgl","--use-angle=swiftshader","--enable-unsafe-swiftshader"])
        ctx=browser.new_context(viewport={"width":1000,"height":720})
        ctx.route("**/*",lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
        page=ctx.new_page()
        errors=[]
        page.on("pageerror",lambda e:errors.append(str(e)))
        page.goto(url+"?feed=demo&view=ships")
        expect(page.get_by_role("status")).to_have_text("3D mesh loaded",timeout=45000)
        expect(page.locator("canvas[data-model-loaded='container-panamax.glb']")).to_have_count(1)
        assert not errors,errors
        print("PASS standalone illustrative model renders with split chunks",flush=True)
        browser.close()
finally:
    server.shutdown()
    server.server_close()
