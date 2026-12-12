import audit_historical_sources as audit
from datetime import datetime, timezone
import json
sources=[
("doj-2010-legacy","https://www.justice.gov/archive/opa/pr/2010/February/10-enrd-168.html",b"cosco busan"),
("doj-2011-legacy","https://www.justice.gov/archive/opa/pr/2011/September/11-enrd-1209.html",b"cosco busan")
]
rows=[audit.capture(s) for s in sources]
p=audit.OUT/"legacy-doj-attempt.json"
if not p.exists():
    p.write_text(json.dumps({"attemptedAt":datetime.now(timezone.utc).isoformat(),"scope":"Legacy URL candidates; capture alone does not establish identical publication","sources":rows},indent=2),encoding="utf-8")
for row in rows:
    print(row["id"],row["status"],row.get("error",row.get("sha256","")),flush=True)
print("VERIFIED",audit.verify(rows),"OF",len(rows),flush=True)
