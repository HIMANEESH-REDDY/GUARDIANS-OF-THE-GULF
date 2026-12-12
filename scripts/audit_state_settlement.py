"""Capture the state government's historical announcement as a separate reference."""
import audit_historical_sources as audit
from datetime import datetime, timezone
import json
url="https://oag.ca.gov/news/press-releases/attorney-general-kamala-d-harris-joins-federal-state-and-local-officials"
row=audit.capture(("ca-ag-2011-settlement",url,b"cosco busan"))
row["relatedSourceId"]="doj-2011"
row["relation"]="Separate state government publication on the same settlement, not the original DOJ page."
if row["status"]=="captured":
    data=(audit.OUT/row["file"]).read_bytes().lower()
    if b"44.4 million" not in data:
        row={"id":row["id"],"url":url,"status":"failed","error":"Expected settlement amount not found","relatedSourceId":"doj-2011"}
path=audit.OUT/"state-settlement-manifest.json"
if path.exists():
    raise SystemExit("Preserve existing manifest")
path.write_text(json.dumps({"capturedAt":datetime.now(timezone.utc).isoformat(),"scope":"Separate official publication; byte integrity only","sources":[row]},indent=2),encoding="utf-8")
print(row,flush=True)
print("VERIFIED",audit.verify([row]),flush=True)
