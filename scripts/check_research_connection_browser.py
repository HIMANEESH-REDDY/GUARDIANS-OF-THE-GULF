"""Deterministic offline browser checks using intercepted local research responses."""
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect
import json

dist=Path(__file__).resolve().parents[1]/"frontend"/"dist"
origin="http://127.0.0.1:4176"
health={"engine":"PyTorch CNN","torch":"fixture","device":"CPU","labels":["fruit","leaves"],"max_images":128}
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",headless=True)
    ctx=browser.new_context(viewport={"width":1280,"height":900})
    state={"mode":"offline","checks":0,"posts":0,"polls":0}
    def serve(route):
        u=urlparse(route.request.url)
        if u.scheme!="http" or u.netloc!="127.0.0.1:4176":return route.abort()
        if u.path=="/api/research/health":
            state["checks"]+=1
            if state["mode"]=="offline":return route.fulfill(status=503,json={"detail":"Unavailable"})
            if state["mode"]=="malformed":return route.fulfill(status=200,content_type="text/html",body="<html/>")
            return route.fulfill(json=health)
        if u.path=="/api/research/train":
            state["posts"]+=1
            return route.fulfill(status=202,json={"id":"fixture-job"})
        if u.path=="/api/research/jobs/fixture-job":
            state["polls"]+=1
            if state["polls"]<=4:return route.fulfill(status=503,json={"detail":"Unavailable"})
            return route.fulfill(json={"state":"completed","progress":1,"loss":[0.4],"counts":[],"metrics":None,"message":"Completed synthetic fixture"})
        if u.path.startswith("/api/"):return route.fulfill(status=404,json={"detail":"Not found"})
        path=dist/(u.path.lstrip("/") or "index.html")
        if path.is_file():return route.fulfill(path=str(path))
        return route.abort()
    ctx.route("**/*",serve)
    page=ctx.new_page()
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    page.goto(origin+"/?view=overview&feed=demo")
    nav=page.locator("[data-research-panel]:not([hidden]) .research-nav")
    connection=nav.locator(".research-connection")
    retry=nav.get_by_role("button",name="Check connection")
    expect(connection).to_have_attribute("data-connection","offline")
    expect(nav.get_by_role("link",name="Evidence fusion")).to_be_visible()
    print("PASS offline state leaves research navigation available",flush=True)
    state["mode"]="online"
    retry.click()
    expect(connection).to_have_attribute("data-connection","online")
    before=state["checks"]
    nav.get_by_role("link",name="PyTorch Lab").click()
    expect(connection).to_have_attribute("data-connection","online")
    expect(page.get_by_text("PyTorch fixture",exact=True)).to_be_visible()
    assert state["checks"]==before
    print("PASS manual reconnection and shared monitor across navigation",flush=True)
    state["mode"]="malformed"
    retry.click()
    expect(connection).to_have_attribute("data-connection","offline")
    state["mode"]="online"
    page.evaluate("window.dispatchEvent(new Event('online'))")
    expect(connection).to_have_attribute("data-connection","online")
    print("PASS malformed response rejection and connection event recovery",flush=True)
    page.evaluate("""async()=>{for(const label of ['Training set','Holdout set']){const canvas=document.createElement('canvas');canvas.width=16;canvas.height=16;const blob=await new Promise(r=>canvas.toBlob(r,'image/png'));const f=new File([blob],label+'.png',{type:'image/png'});Object.defineProperty(f,'webkitRelativePath',{value:'split/fruit/'+label+'.png'});const dt=new DataTransfer();dt.items.add(f);const input=document.querySelector('input[aria-label="'+label+'"]');input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));}}""")
    start=page.get_by_role("button",name="Validate & train CNN")
    expect(start).to_be_enabled()
    start.click()
    reconnect=page.get_by_role("button",name="Reconnect to existing job")
    expect(reconnect).to_be_visible(timeout=15000)
    expect(start).to_be_disabled()
    assert state["posts"]==1 and state["polls"]==4,state
    reconnect.click()
    expect(page.get_by_text("Completed synthetic fixture",exact=True)).to_be_visible()
    assert state["posts"]==1 and state["polls"]==5,state
    print("PASS bounded polling retries and existing-job recovery without duplicate POST",flush=True)
    page.set_viewport_size({"width":390,"height":844})
    assert nav.evaluate("(el)=>el.scrollWidth<=el.clientWidth+1")
    assert not errors,errors
    print("PASS mobile health status and no JavaScript exceptions",flush=True)
    browser.close()
