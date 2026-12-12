"""Capture and verify fixed historical public-source documents; not publisher signature verification."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.request import Request, urlopen
from urllib.parse import urlsplit
import hashlib, json, sys
from datetime import datetime, timezone

ROOT = Path(__file__).resolve().parents[1]
# Keep original documents outside the checkout; only the manifest is versionable.
OUT = ROOT.parent / "starforge-historical-source-snapshots"
OUT.mkdir(exist_ok=True)
MANIFEST = OUT / "manifest.json"
SOURCES = [
("doj-2010", "https://www.justice.gov/archives/opa/pr/shipping-firm-sentenced-pay-10-million-causing-cosco-busan-oil-spill-and-coverup", b"cosco busan"),
("doj-2011", "https://www.justice.gov/archives/opa/pr/ship-owners-and-operators-pay-44-million-damages-and-penalties-2007-san-francisco-oakland-bay", b"cosco busan"),
("noaa-2017-assessment", "https://darrp.noaa.gov/oil-spills/assessing-cosco-busan-damage-10-years-ago", b"cosco busan"),
("noaa-2017-overview", "https://darrp.noaa.gov/oil-spills/remembering-cosco-busan-overview-2007-oil-spill", b"cosco busan"),
("ntsb-2009", "https://www.ntsb.gov/investigations/AccidentReports/Reports/MAR0901.pdf", b"%PDF"),
("noaa-2019-margara", "https://darrp.noaa.gov/ship-groundings/45m-primary-restoration-tv-margara-ship-grounding-site-puerto-rico", b"margara"),
("noaa-2021-margara", "https://darrp.noaa.gov/ship-groundings/trustees-release-final-compensatory-restoration-plan-tv-margara-incident", b"margara")
]
def digest(data):
    return hashlib.sha256(data).hexdigest()

def capture(source):
    ident, url, marker = source
    try:
        with urlopen(Request(url, headers={"User-Agent":"STARFORGE historical source audit/1.0"}), timeout=10) as r:
            final = r.geturl()
            assert r.status == 200 and urlsplit(final).scheme == "https" and urlsplit(final).hostname == urlsplit(url).hostname, "unexpected redirect or status"
            kind = r.headers.get_content_type()
            data = r.read(20_000_001)
            assert len(data) <= 20_000_000, "source exceeds size limit"
            if marker == b"%PDF":
                assert kind == "application/pdf" and data.startswith(marker), "not expected PDF"
            else:
                assert kind == "text/html" and marker in data.lower(), "not expected HTML"
            sha = digest(data)
            file = ident + "-" + sha + (".pdf" if marker == b"%PDF" else ".html")
            path = OUT / file
            if not path.exists():
                path.write_bytes(data)
            return {"id":ident,"url":url,"finalUrl":final,"status":"captured","contentType":kind,"bytes":len(data),"sha256":sha,"file":file}
    except Exception as e:
        return {"id":ident,"url":url,"status":"failed","error":str(e)}

def verify(entries):
    count=0
    for row in entries:
        if row["status"] != "captured":
            continue
        path=OUT / row["file"]
        if not path.is_file() or digest(path.read_bytes()) != row["sha256"]:
            raise ValueError("Integrity mismatch: "+row["id"])
        count+=1
    return count

if __name__=="__main__":
    if "--verify" in sys.argv:
        rows=json.loads(MANIFEST.read_text(encoding="utf-8"))["sources"]
    else:
        if MANIFEST.exists():
            raise SystemExit("Manifest exists; use --verify to avoid overwriting baseline.")
        with ThreadPoolExecutor(max_workers=7) as pool:
            rows=list(pool.map(capture,SOURCES))
        MANIFEST.write_text(json.dumps({"capturedAt":datetime.now(timezone.utc).isoformat(),"scope":"Snapshot byte integrity only; not publisher signature or expert review","sources":rows},indent=2),encoding="utf-8")
    for row in rows:
        print(row["id"],row["status"],row.get("sha256",row.get("error","")),flush=True)
    print("VERIFIED",verify(rows),"OF",len(SOURCES),flush=True)
    sys.exit(0 if all(row["status"]=="captured" for row in rows) else 2)
