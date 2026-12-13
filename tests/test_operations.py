"""Tests for migrations, persisted jobs, backups, retention, and webhooks."""

from __future__ import annotations

import hashlib
import hmac
import json
import sqlite3
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from fastapi.testclient import TestClient

from src.backend.app import create_app
from src.backend.config import Settings
from src.backend.database import backup_database, cleanup_retention, run_migrations, utc_now
from src.backend.jobs import JobService
from src.backend.webhooks import WebhookService


def _wait_for(predicate, timeout: float = 5.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        value = predicate()
        if value:
            return value
        time.sleep(0.02)
    raise AssertionError("condition not met before timeout")


def test_migrations_are_idempotent(tmp_path: Path) -> None:
    db = tmp_path / "migrations.db"
    assert run_migrations(db) == [1]
    assert run_migrations(db) == []
    with sqlite3.connect(db) as conn:
        versions = [row[0] for row in conn.execute("SELECT version FROM schema_migrations")]
        tables = {
            row[0]
            for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")
        }
    assert versions == [1]
    assert {"jobs", "webhook_deliveries", "schema_migrations"} <= tables


def test_job_retries_then_succeeds(tmp_path: Path) -> None:
    db = tmp_path / "jobs.db"
    run_migrations(db)
    service = JobService(db, max_workers=1, max_attempts=3, retry_backoff_s=0.0)
    attempts = {"count": 0}

    def handler(payload: dict, job_id: str) -> dict:
        attempts["count"] += 1
        if attempts["count"] < 3:
            raise RuntimeError("transient failure")
        return {"echo": payload["value"], "job": job_id}

    service.register("demo", handler)
    service.start()
    job = service.submit("demo", {"value": 42})
    finished = _wait_for(lambda: (service.get(job["id"]) or {}).get("status") == "succeeded" and service.get(job["id"]))
    assert finished["attempts"] == 3
    assert finished["result"]["echo"] == 42
    service.shutdown(wait=True)


def test_job_exhausts_retries_and_persists_error(tmp_path: Path) -> None:
    db = tmp_path / "jobs_fail.db"
    run_migrations(db)
    service = JobService(db, max_workers=1, max_attempts=2, retry_backoff_s=0.0)
    service.register("always_fail", lambda payload, job_id: (_ for _ in ()).throw(RuntimeError("broken")))
    service.start()
    job = service.submit("always_fail", {})
    finished = _wait_for(lambda: (service.get(job["id"]) or {}).get("status") == "failed" and service.get(job["id"]))
    assert finished["attempts"] == 2
    assert "broken" in finished["error"]
    assert service.stats()["failed"] == 1
    service.shutdown(wait=True)


def test_backup_and_retention(tmp_path: Path) -> None:
    db = tmp_path / "backup.db"
    run_migrations(db)
    with sqlite3.connect(db) as conn:
        conn.execute(
            "INSERT INTO jobs (id, kind, payload_json, status, attempts, max_attempts, created_at) "
            "VALUES ('old-job', 'demo', '{}', 'succeeded', 1, 1, '2020-01-01T00:00:00Z')"
        )
    result = backup_database(db, tmp_path / "backups")
    backup_path = Path(result["path"])
    assert backup_path.is_file() and backup_path.stat().st_size > 0
    with sqlite3.connect(backup_path) as conn:
        assert conn.execute("SELECT COUNT(*) FROM jobs").fetchone()[0] == 1

    removed = cleanup_retention(db, job_retention_days=1, webhook_retention_days=1)
    assert removed["jobs"] == 1
    with sqlite3.connect(db) as conn:
        assert conn.execute("SELECT COUNT(*) FROM jobs").fetchone()[0] == 0


class _WebhookReceiver(BaseHTTPRequestHandler):
    calls: list[dict] = []
    fail_first = True

    def do_POST(self) -> None:  # noqa: N802 - http.server contract
        length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(length)
        type(self).calls.append(
            {
                "body": body,
                "event": self.headers.get("X-STARFORGE-Event"),
                "signature": self.headers.get("X-STARFORGE-Signature"),
            }
        )
        if type(self).fail_first and len(type(self).calls) == 1:
            self.send_response(500)
            self.end_headers()
            return
        self.send_response(200)
        self.end_headers()

    def log_message(self, *args) -> None:  # silence test output
        return


def test_webhook_signature_and_retry(tmp_path: Path) -> None:
    _WebhookReceiver.calls = []
    _WebhookReceiver.fail_first = True
    server = ThreadingHTTPServer(("127.0.0.1", 0), _WebhookReceiver)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        db = tmp_path / "webhooks.db"
        run_migrations(db)
        service = WebhookService(
            db,
            url=f"http://127.0.0.1:{server.server_port}/hook",
            secret="test-secret",
            max_attempts=3,
            retry_backoff_s=0.01,
        )
        service.start()
        delivery = service.emit("review.escalated", {"review_id": "rev-1", "status": "escalated"})
        assert delivery is not None
        finished = _wait_for(
            lambda: (service.get(delivery["id"]) or {}).get("status") == "succeeded"
            and service.get(delivery["id"])
        )
        assert finished["attempts"] == 2
        assert len(_WebhookReceiver.calls) == 2
        call = _WebhookReceiver.calls[-1]
        expected = hmac.new(b"test-secret", call["body"], hashlib.sha256).hexdigest()
        assert call["signature"] == f"sha256={expected}"
        assert call["event"] == "review.escalated"
        assert json.loads(call["body"])["review_id"] == "rev-1"
        service.shutdown(wait=True)
    finally:
        server.shutdown()
        server.server_close()


def test_report_job_api_returns_pollable_result(tmp_path: Path, monkeypatch) -> None:
    app = create_app(
        Settings(
            db_backend="sqlite",
            sqlite_path=tmp_path / "report_jobs.db",
            uploads_dir=tmp_path / "uploads",
            seed_on_startup=True,
            jobs_retry_backoff_seconds=0.0,
        )
    )
    with TestClient(app) as client:
        from src.intelligence.schemas import IntelligenceAnswer

        def fake_answer(case, question):
            return IntelligenceAnswer(
                mode="rules",
                model=None,
                answer=f"Test assessment for {case.case_id}.",
                key_findings=["Synthetic test finding."],
                citations=[],
            )

        monkeypatch.setattr(app.state.intelligence, "answer", fake_answer)
        submitted = client.post("/api/intelligence/report/jobs", json={})
        assert submitted.status_code == 202
        job_id = submitted.json()["job"]["id"]
        finished = _wait_for(
            lambda: (
                client.get(f"/api/jobs/{job_id}").json().get("status") == "succeeded"
                and client.get(f"/api/jobs/{job_id}").json()
            ),
            timeout=10.0,
        )
        assert finished["result"]["markdown"].startswith("# STARFORGE Intelligence Report")
        assert "Test assessment" in finished["result"]["markdown"]


def test_admin_backup_requires_admin_role(tmp_path: Path) -> None:
    from src.backend.auth import parse_api_keys

    keys = parse_api_keys(
        "alice:analyst:" + "a" * 40 + ";root:admin:" + "r" * 40 + ";victor:viewer:" + "v" * 40
    )
    app = create_app(
        Settings(
            db_backend="sqlite",
            sqlite_path=tmp_path / "admin.db",
            uploads_dir=tmp_path / "uploads",
            seed_on_startup=False,
            auth_required=True,
            api_keys=keys,
            backup_dir=tmp_path / "backups",
        )
    )
    with TestClient(app) as client:
        assert client.post("/api/admin/backup").status_code == 401
        assert (
            client.post("/api/admin/backup", headers={"X-API-Key": "a" * 40}).status_code
            == 403
        )
        response = client.post("/api/admin/backup", headers={"X-API-Key": "r" * 40})
        assert response.status_code == 201
        assert Path(response.json()["path"]).is_file()
