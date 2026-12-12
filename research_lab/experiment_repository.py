"""Local SQLite history of completed benign educational CNN runs only."""
import json
import os
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

LIMIT = 20

class ExperimentRepository:
    def __init__(self, path):
        self.path = Path(path)

    @contextmanager
    def connect(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        db = sqlite3.connect(self.path, timeout=5)
        try:
            with db:
                db.execute("""CREATE TABLE IF NOT EXISTS completed_experiments (
                    id TEXT PRIMARY KEY, created_at TEXT NOT NULL, report TEXT NOT NULL
                )""")
                yield db
        finally:
            db.close()

    def save_completed(self, job_id, loss, counts, metrics):
        created = datetime.now(timezone.utc).isoformat()
        report = {"id": job_id, "createdAt": created, "epochs": len(loss),
                  "loss": list(loss), "metrics": metrics, "counts": list(counts),
                  "engine": "Compact CNN / CPU"}
        encoded = json.dumps(report, allow_nan=False, separators=(",", ":"))
        if len(encoded) > 65536:
            raise ValueError("Experiment report exceeds storage limit")
        with self.connect() as db:
            db.execute("INSERT OR IGNORE INTO completed_experiments VALUES (?, ?, ?)",
                       (job_id, created, encoded))
            db.execute("""DELETE FROM completed_experiments WHERE id NOT IN
                (SELECT id FROM completed_experiments ORDER BY created_at DESC, id DESC LIMIT ?)""", (LIMIT,))

    def list_completed(self):
        with self.connect() as db:
            rows = db.execute("SELECT report FROM completed_experiments ORDER BY created_at DESC, id DESC LIMIT ?", (LIMIT,)).fetchall()
        return [json.loads(row[0]) for row in rows]

    def clear(self):
        with self.connect() as db:
            db.execute("DELETE FROM completed_experiments")

def local_repository():
    override = os.environ.get("STARFORGE_RESEARCH_DB")
    path = Path(override) if override else Path(__file__).resolve().parents[1] / "data" / "research_experiments.sqlite3"
    return ExperimentRepository(path)
