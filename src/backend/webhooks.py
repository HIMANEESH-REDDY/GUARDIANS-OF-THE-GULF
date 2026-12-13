"""Outbound webhook notifications with signed payloads and persisted retries.

Alerts are only useful if someone hears about them. When
``STARFORGE_WEBHOOK_URL`` is set, review status changes are delivered as JSON
with an HMAC-SHA256 signature. Deliveries are stored in SQLite and retried with
backoff, so a receiver outage does not lose the event.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import logging
import sqlite3
import threading
import time
import urllib.error
import urllib.request
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

from src.backend.database import utc_now

logger = logging.getLogger(__name__)


def _connect(sqlite_path: Path) -> sqlite3.Connection:
    conn = sqlite3.connect(str(sqlite_path), timeout=15.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout = 15000")
    return conn


def _row_to_delivery(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "event_type": row["event_type"],
        "status": row["status"],
        "attempts": int(row["attempts"]),
        "max_attempts": int(row["max_attempts"]),
        "response_status": row["response_status"],
        "error": row["error"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
        "finished_at": row["finished_at"],
        "payload": json.loads(row["payload_json"]),
    }


class WebhookService:
    """Persisted signed webhook delivery with bounded retries."""

    def __init__(
        self,
        sqlite_path: Path,
        *,
        url: str = "",
        secret: str = "",
        timeout_s: float = 10.0,
        max_attempts: int = 4,
        retry_backoff_s: float = 1.0,
        max_workers: int = 1,
    ) -> None:
        self.sqlite_path = Path(sqlite_path)
        self.url = url.strip()
        self.secret = secret.strip()
        self.timeout_s = max(1.0, timeout_s)
        self.max_attempts = max(1, max_attempts)
        self.retry_backoff_s = max(0.0, retry_backoff_s)
        self._executor = ThreadPoolExecutor(
            max_workers=max(1, max_workers), thread_name_prefix="starforge-webhook"
        )
        self._lock = threading.Lock()
        self._started = False

    @property
    def configured(self) -> bool:
        return bool(self.url)

    def start(self) -> int:
        """Reschedule interrupted and queued deliveries."""
        with _connect(self.sqlite_path) as conn:
            conn.execute(
                "UPDATE webhook_deliveries SET status='queued', error=COALESCE(error, 'interrupted by restart'), "
                "updated_at=? WHERE status='running'",
                (utc_now(),),
            )
            rows = conn.execute(
                "SELECT id FROM webhook_deliveries WHERE status='queued' ORDER BY created_at"
            ).fetchall()
        self._started = True
        for row in rows:
            self._schedule(str(row["id"]))
        return len(rows)

    def emit(self, event_type: str, payload: dict[str, Any]) -> dict[str, Any] | None:
        if not self.configured:
            return None
        delivery_id = f"wh-{uuid.uuid4().hex[:16]}"
        now = utc_now()
        with _connect(self.sqlite_path) as conn:
            conn.execute(
                """
                INSERT INTO webhook_deliveries
                    (id, event_type, payload_json, status, attempts, max_attempts,
                     created_at, updated_at)
                VALUES (?, ?, ?, 'queued', 0, ?, ?, ?)
                """,
                (
                    delivery_id,
                    event_type,
                    json.dumps(payload, ensure_ascii=False),
                    self.max_attempts,
                    now,
                    now,
                ),
            )
        if self._started:
            self._schedule(delivery_id)
        return self.get(delivery_id)

    def get(self, delivery_id: str) -> dict[str, Any] | None:
        with _connect(self.sqlite_path) as conn:
            row = conn.execute(
                "SELECT * FROM webhook_deliveries WHERE id = ?", (delivery_id,)
            ).fetchone()
        return _row_to_delivery(row) if row else None

    def list(self, limit: int = 50) -> list[dict[str, Any]]:
        limit = max(1, min(200, limit))
        with _connect(self.sqlite_path) as conn:
            rows = conn.execute(
                "SELECT * FROM webhook_deliveries ORDER BY created_at DESC LIMIT ?", (limit,)
            ).fetchall()
        return [_row_to_delivery(row) for row in rows]

    def shutdown(self, wait: bool = False) -> None:
        self._executor.shutdown(wait=wait, cancel_futures=True)

    def _schedule(self, delivery_id: str) -> None:
        self._executor.submit(self._deliver, delivery_id)

    def _deliver(self, delivery_id: str) -> None:
        while True:
            with _connect(self.sqlite_path) as conn:
                row = conn.execute(
                    "SELECT * FROM webhook_deliveries WHERE id = ?", (delivery_id,)
                ).fetchone()
                if row is None or row["status"] != "queued":
                    return
                attempt = int(row["attempts"]) + 1
                event_type = str(row["event_type"])
                payload_json = str(row["payload_json"])
                updated = conn.execute(
                    "UPDATE webhook_deliveries SET status='running', attempts=?, updated_at=? "
                    "WHERE id=? AND status='queued'",
                    (attempt, utc_now(), delivery_id),
                ).rowcount
            if not updated:
                return

            response_status: int | None = None
            error: str | None = None
            succeeded = False
            try:
                request = urllib.request.Request(
                    self.url,
                    data=payload_json.encode("utf-8"),
                    headers=self._headers(event_type, payload_json.encode("utf-8")),
                    method="POST",
                )
                with urllib.request.urlopen(request, timeout=self.timeout_s) as response:
                    response_status = int(response.status)
                    response.read(4096)
                succeeded = 200 <= response_status < 300
                if not succeeded:
                    error = f"receiver returned HTTP {response_status}"
            except urllib.error.HTTPError as exc:
                response_status = int(exc.code)
                error = f"receiver returned HTTP {exc.code}"
            except (urllib.error.URLError, TimeoutError, OSError) as exc:
                error = f"delivery failed: {exc}"

            if succeeded:
                self._finish(
                    delivery_id,
                    status="succeeded",
                    response_status=response_status,
                    error=None,
                )
                return

            if attempt >= self.max_attempts:
                self._finish(
                    delivery_id,
                    status="failed",
                    response_status=response_status,
                    error=error,
                )
                return
            with _connect(self.sqlite_path) as conn:
                conn.execute(
                    "UPDATE webhook_deliveries SET status='queued', response_status=?, error=?, updated_at=? "
                    "WHERE id=?",
                    (response_status, error, utc_now(), delivery_id),
                )
            time.sleep(self.retry_backoff_s * attempt)

    def _headers(self, event_type: str, body: bytes) -> dict[str, str]:
        headers = {
            "Content-Type": "application/json",
            "User-Agent": "STARFORGE-Webhook/1.0",
            "X-STARFORGE-Event": event_type,
        }
        if self.secret:
            digest = hmac.new(self.secret.encode("utf-8"), body, hashlib.sha256).hexdigest()
            headers["X-STARFORGE-Signature"] = f"sha256={digest}"
        return headers

    def _finish(
        self,
        delivery_id: str,
        *,
        status: str,
        response_status: int | None,
        error: str | None,
    ) -> None:
        with _connect(self.sqlite_path) as conn:
            conn.execute(
                "UPDATE webhook_deliveries SET status=?, response_status=?, error=?, "
                "updated_at=?, finished_at=? WHERE id=?",
                (status, response_status, error, utc_now(), utc_now(), delivery_id),
            )
