"""Regression test: mock cloud provider only, no credits or secrets required."""
import json
import threading
import urllib.request
import urllib.error
from playwright.sync_api import sync_playwright, expect
from academic_report_server import make_server, fixed_summary

calls = []
state = {"fail": False, "ready": True}
def fake_provider():
    calls.append(1)
    if state["fail"]:
        raise RuntimeError("simulated failure")
    return "Mock academic draft: external validation remains unverified."

server = make_server(0, provider=fake_provider, ready=lambda:state["ready"], cooldown=0)
threading.Thread(target=server.serve_forever, daemon=True).start()
origin = f"http://127.0.0.1:{server.server_port}"
checks = []
def passed(name):
    checks.append(name)
    print("PASS", name, flush=True)

def request(body=b"{}", request_origin=None, extra=None):
    headers = {"Origin": request_origin or origin, "Content-Type": "application/json", "X-Academic-Report": "1"}
    headers.update(extra or {})
    req = urllib.request.Request(origin+"/__academic_report", data=body, headers=headers)
    try:
        with urllib.request.urlopen(req,timeout=5) as response:
            return response.status
    except urllib.error.HTTPError as exc:
        return exc.code

try:
    summary = fixed_summary()
    assert set(summary) == {"sample_count","accuracy","precision","recall","f1","fpr","units","scope","external_validation","split_independence"}
    passed("fixed aggregate allowlist")
    assert request(request_origin="https://example.invalid")==403
    assert request(extra={"X-Academic-Report":"0"})==403
    assert request(extra={"Host":"example.invalid"})==403
    passed("cross-origin, missing marker, invalid host rejected")
    assert request(body=b'{"input":"arbitrary"}')==400 and request(body=b"[]")==400 and not calls
    passed("arbitrary payload rejected")
    state["ready"]=False
    assert request()==503 and not calls
    state["ready"]=True
    passed("missing configuration blocks provider")
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",headless=True)
        context=browser.new_context(viewport={"width":390,"height":844})
        outbound=[]
        def route(r):
            if r.request.url.startswith(origin+"/"): r.continue_()
            else:
                outbound.append(1)
                r.abort()
        context.route("**/*",route)
        page=context.new_page()
        errors=[]
        page.on("pageerror",lambda error:errors.append(str(error)))
        page.goto(origin+"/?view=historical&feed=demo")
        button=page.get_by_role("button",name="Generate cloud draft")
        expect(button).to_be_visible(timeout=15000)
        assert not calls
        passed("no provider request until explicit click")
        button.click()
        expect(page.get_by_role("heading",name="New cloud draft - unreviewed")).to_be_visible()
        expect(page.get_by_text("Mock academic draft: external validation remains unverified.",exact=True)).to_be_visible()
        assert len(calls)==1
        passed("one explicit request and draft rendering")
        state["fail"]=True
        button.click()
        expect(page.get_by_text("Cloud generation unsuccessful. The saved report remains available. No automatic retry.",exact=True)).to_be_visible()
        expect(page.get_by_text("Saved cloud-generated draft; not a new evaluation.",exact=True)).to_be_visible()
        assert len(calls)==2
        passed("provider failure preserves saved report without retry")
        state["fail"]=False
        server.cooldown=30
        assert request()==429 and len(calls)==2
        passed("cooldown blocks repeat requests")
        server.generation_lock.acquire()
        try:
            assert request()==429 and len(calls)==2
        finally:
            server.generation_lock.release()
        passed("concurrent provider calls blocked")
        assert not outbound and not errors,(outbound,errors)
        assert page.evaluate("document.querySelector('.historical-benchmark').scrollWidth <= document.querySelector('.historical-benchmark').clientWidth+1")
        passed("mobile layout and no browser errors or external browser requests")
        browser.close()
finally:
    server.shutdown()
    server.server_close()
    print("CHECKS",len(checks),flush=True)
