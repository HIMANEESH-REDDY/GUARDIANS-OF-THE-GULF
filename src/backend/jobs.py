"""Persisted background jobs with bounded retries and restart recovery.

Long LLM/report work runs off the request thread. Jobs are stored in SQLite so
they survive a backend restart; queued or interrupted work is rescheduled at
startup. The worker pool is deliberately small and in-process: this is a
single-node operational queue, not a distributed task system.
"""

from __future__ import annotations

import json
import logging
import sqlite3
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Callable

from src.backend.database import utc_now

logger = logging.getLogger(__name__)

JobHandler = Callable[[dict[str, Any], str], dict[str, Any]]


def _connect(sqlite_path: Path) -> sqlite3.Connection:
    conn = sqlite3.connect(str(sqlite_path), timeout=15.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout = 15000")
    return conn


def _row_to_job(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "kind": row["kind"],
        "status": row["status"],
        "attempts": int(row["attempts"]),
        "max_attempts": int(row["max_attempts"]),
        "payload": json.loads(row["payload_json"]),
        "result": json.loads(row["result_json"]) if row["result_json"] else None,
        "error": row["error"],
        "created_at": row["created_at"],
        "started_at": row["started_at"],
        "finished_at": row["finished_at"],
    }


class JobService:
    """Submit, run, and inspect persisted background jobs."""

    def __init__(
        self,
        sqlite_path: Path,
        *,
        max_workers: int = 2,
        max_attempts: int = 3,
        retry_backoff_s: float = 1.0,
    ) -> None:
        self.sqlite_path = Path(sqlite_path)
        self.max_attempts = max(1, max_attempts)
        self.retry_backoff_s = max(0.0, retry_backoff_s)
        self._handlers: dict[str, JobHandler] = {}
        self._executor = ThreadPoolExecutor(
            max_workers=max(1, max_workers), thread_name_prefix="starforge-job"
        )
        self._lock = threading.Lock()
        self._started = False

    def register(self, kind: str, handler: JobHandler) -> None:
        self._handlers[kind] = handler

    def start(self) -> int:
        """Reschedule interrupted and queued jobs; returns the count rescheduled."""
        with _connect(self.sqlite_path) as conn:
            conn.execute(
                "UPDATE jobs SET status='queued', error=COALESCE(error, 'interrupted by restart') "
                "WHERE status='running'"
            )
            rows = conn.execute(
                "SELECT id, attempts, max_attempts FROM jobs WHERE status='queued' ORDER BY created_at"
            ).fetchall()
        self._started = True
        scheduled = 0
        for row in rows:
            if int(row["attempts"]) >= int(row["max_attempts"]):
                self._finish(row["id"], status="failed", error="retry budget exhausted")
                continue
            self._schedule(row["id"])
            scheduled += 1
        return scheduled

    def submit(self, kind: str, payload: dict[str, Any]) -> dict[str, Any]:
        if kind not in self._handlers:
            raise KeyError(f"No job handler registered for '{kind}'")
        job_id = f"job-{uuid.uuid4().hex[:16]}"
        with _connect(self.sqlite_path) as conn:
            conn.execute(
                """
                INSERT INTO jobs
                    (id, kind, payload_json, status, attempts, max_attempts, created_at)
                VALUES (?, ?, ?, 'queued', 0, ?, ?)
                """,
                (
                    job_id,
                    kind,
                    json.dumps(payload, ensure_ascii=False),
                    self.max_attempts,
                    utc_now(),
                ),
            )
        if self._started:
            self._schedule(job_id)
        return self.get(job_id) or {"id": job_id, "status": "queued"}

    def get(self, job_id: str) -> dict[str, Any] | None:
        with _connect(self.sqlite_path) as conn:
            row = conn.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
        return _row_to_job(row) if row else None

    def list(self, limit: int = 50) -> list[dict[str, Any]]:
        limit = max(1, min(200, limit))
        with _connect(self.sqlite_path) as conn:
            rows = conn.execute(
                "SELECT * FROM jobs ORDER BY created_at DESC LIMIT ?", (limit,)
            ).fetchall()
        return [_row_to_job(row) for row in rows]

    def stats(self) -> dict[str, int]:
        with _connect(self.sqlite_path) as conn:
            rows = conn.execute("SELECT status, COUNT(*) AS count FROM jobs GROUP BY status").fetchall()
        counts = {str(row["status"]): int(row["count"]) for row in rows}
        return {
            "queued": counts.get("queued", 0),
            "running": counts.get("running", 0),
            "succeeded": counts.get("succeeded", 0),
            "failed": counts.get("failed", 0),
        }

    def shutdown(self, wait: bool = False) -> None:
        self._executor.shutdown(wait=wait, cancel_futures=True)

    def _schedule(self, job_id: str) -> None:
        self._executor.submit(self._run, job_id)

    def _run(self, job_id: str) -> None:
        while True:
            with _connect(self.sqlite_path) as conn:
                row = conn.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
                if row is None or row["status"] != "queued":
                    return
                attempt = int(row["attempts"]) + 1
                kind = str(row["kind"])
                payload = json.loads(row["payload_json"])
                updated = conn.execute(
                    "UPDATE jobs SET status='running', attempts=?, started_at=? "
                    "WHERE id=? AND status='queued'",
                    (attempt, utc_now(), job_id),
                ).rowcount
            if not updated:
                return

            handler = self._handlers.get(kind)
            if handler is None:
                self._finish(job_id, status="failed", error=f"No handler for job kind '{kind}'")
                return
            try:
                result = handler(payload, job_id)
                if not isinstance(result, dict):
                    result = {"result": result}
                self._finish(job_id, status="succeeded", result=result)
                return
            except Exception as exc:  # noqa: BLE001 - persist any handler failure
                logger.exception("Job %s (%s) failed on attempt %s", job_id, kind, attempt)
                if attempt >= self.max_attempts:
                    self._finish(job_id, status="failed", error=str(exc)[:800])
                    return
                with _connect(self.sqlite_path) as conn:
                    conn.execute(
                        "UPDATE jobs SET status='queued', error=? WHERE id=?",
                        (str(exc)[:800], job_id),
                    )
                time.sleep(self.retry_backoff_s * attempt)

    def _finish(
        self,
        job_id: str,
        *,
        status: str,
        result: dict[str, Any] | None = None,
        error: str | None = None,
    ) -> None:
        with _connect(self.sqlite_path) as conn:
            conn.execute(
                "UPDATE jobs SET status=?, result_json=?, error=?, finished_at=? WHERE id=?",
                (
                    status,
                    json.dumps(result, ensure_ascii=False) if result is not None else None,
                    error,
                    utc_now(),
                    job_id,
                ),
            )
