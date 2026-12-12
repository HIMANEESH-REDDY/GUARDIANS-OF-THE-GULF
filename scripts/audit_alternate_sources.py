"""Capture official alternate publications; retain original failed snapshot status."""
import audit_historical_sources as audit
from datetime import datetime, timezone
import json
from pathlib import Path

SOURCES=[
("epa-2011-enforcement","https://www.epa.gov/sites/default/files/documents/oceft-overview-2011.pdf",b"%PDF"),
("noaa-2011-settlement","https://response.restoration.noaa.gov/about/media/36-million-natural-resource-damages-settlement-cosco-busan.html",b"cosco busan")
]
out=audit.OUT/"alternate-manifest.json"
if out.exists():
    raise SystemExit("Alternate manifest already exists; preserve it.")
rows=[audit.capture(s) for s in SOURCES]
for row,related in zip(rows,["doj-2010","doj-2011"]):
    row["relatedSourceId"]=related
    row["relation"]="Separate official publication discussing the same historical outcome; not a copy of the original DOJ page."
out.write_text(json.dumps({"capturedAt":datetime.now(timezone.utc).isoformat(),"scope":"Alternate source byte integrity, not original DOJ snapshot or publisher signature","sources":rows},indent=2),encoding="utf-8")
for row in rows:
    print(row["id"],row["status"],row.get("sha256",row.get("error","")),flush=True)
print("ALTERNATE_VERIFIED",audit.verify(rows),"OF",len(rows),flush=True)
