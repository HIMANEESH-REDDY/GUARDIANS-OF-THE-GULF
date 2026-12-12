"""Bounded, explicitly saved aggregate browser reports; not server-verified runs."""
import hashlib
import json
import math
from datetime import datetime, timezone
from research_lab.experiment_repository import local_repository

KINDS = {"baseline", "intake", "legacy"}
LIMIT = 20

def normalized_report(value):
    if not isinstance(value, dict) or type(value.get("kind")) is not str or value["kind"] not in KINDS:
        raise ValueError("Unsupported report kind")
    kind = value["kind"]
    def integer(key, maximum, minimum=0):
        n = value.get(key)
        if type(n) is not int or not minimum <= n <= maximum:
            raise ValueError("Invalid " + key)
        return n
    def fraction(key):
        n = value.get(key)
        if type(n) not in (int, float) or not math.isfinite(n) or not 0 <= n <= 1:
            raise ValueError("Invalid " + key)
        return float(n)
    if kind == "intake":
        expected = {"kind", "files", "bytes", "hashed", "duplicateFiles", "emptyFiles"}
        if set(value) != expected:
            raise ValueError("Only aggregate inventory fields are accepted")
        files = integer("files", 20000, 1)
        return {"kind": kind, "files": files, "bytes": integer("bytes", 2**53-1),
                "hashed": integer("hashed", files), "duplicateFiles": integer("duplicateFiles", files),
                "emptyFiles": integer("emptyFiles", files)}
    expected = {"kind", "epochs", "holdoutCount", "accuracy", "precision", "recall", "f1"}
    if set(value) != expected:
        raise ValueError("Only aggregate evaluation fields are accepted")
    return {"kind": kind, "epochs": integer("epochs", 30 if kind == "legacy" else 100, 1),
            "holdoutCount": integer("holdoutCount", 128 if kind == "legacy" else 2000, 1),
            **{k: fraction(k) for k in ("accuracy", "precision", "recall", "f1")}}

def _table(db):
    db.execute("""CREATE TABLE IF NOT EXISTS browser_report_summaries (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, saved_at TEXT NOT NULL, summary TEXT NOT NULL
    )""")

def save_summaries(values):
    if not isinstance(values, list) or not 1 <= len(values) <= LIMIT:
        raise ValueError("Submit 1 to 20 summaries")
    reports = [normalized_report(v) for v in values]
    with local_repository().connect() as db:
        _table(db)
        for summary in reports:
            body = json.dumps(summary, sort_keys=True, separators=(",", ":"), allow_nan=False)
            rid = hashlib.sha256(body.encode("utf-8")).hexdigest()
            db.execute("INSERT OR IGNORE INTO browser_report_summaries VALUES (?, ?, ?, ?)",
                       (rid, summary["kind"], datetime.now(timezone.utc).isoformat(), body))
        for kind in KINDS:
            db.execute("""DELETE FROM browser_report_summaries WHERE kind = ? AND id NOT IN
                (SELECT id FROM browser_report_summaries WHERE kind = ? ORDER BY saved_at DESC,id DESC LIMIT ?)""",
                       (kind, kind, LIMIT))
    return len(reports)

def list_summaries(kind):
    if kind not in KINDS:
        raise ValueError("Unsupported report kind")
    with local_repository().connect() as db:
        _table(db)
        rows = db.execute("SELECT id,saved_at,summary FROM browser_report_summaries WHERE kind=? ORDER BY saved_at DESC,id DESC LIMIT ?", (kind,LIMIT)).fetchall()
    return [{"id": rid, "savedAt": saved, "source": "browser-reported", "summary": json.loads(body)}
            for rid,saved,body in rows]

def clear_summaries(kind):
    if kind not in KINDS:
        raise ValueError("Unsupported report kind")
    with local_repository().connect() as db:
        _table(db)
        db.execute("DELETE FROM browser_report_summaries WHERE kind=?", (kind,))
