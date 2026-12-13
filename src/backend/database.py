"""Small, idempotent SQLite migrations for operational tables.

The original application creates its domain tables at startup. This module adds
a versioned migrations ledger plus the operational tables that need to survive
restarts: background jobs, webhook deliveries, and schema history.
"""

from __future__ import annotations

import sqlite3
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

_MIGRATIONS: list[tuple[int, str, str]] = [
    (
        1,
        "operations_tables",
        """
        CREATE TABLE IF NOT EXISTS schema_migrations (
            version INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            applied_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS jobs (
            id TEXT PRIMARY KEY,
            kind TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            status TEXT NOT NULL CHECK (status IN ('queued','running','succeeded','failed')),
            attempts INTEGER NOT NULL DEFAULT 0,
            max_attempts INTEGER NOT NULL DEFAULT 3,
            result_json TEXT,
            error TEXT,
            created_at TEXT NOT NULL,
            started_at TEXT,
            finished_at TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_jobs_status_created ON jobs(status, created_at);

        CREATE TABLE IF NOT EXISTS webhook_deliveries (
            id TEXT PRIMARY KEY,
            event_type TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            status TEXT NOT NULL CHECK (status IN ('queued','running','succeeded','failed')),
            attempts INTEGER NOT NULL DEFAULT 0,
            max_attempts INTEGER NOT NULL DEFAULT 4,
            response_status INTEGER,
            error TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            finished_at TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_webhook_status_created
            ON webhook_deliveries(status, created_at);
        """,
    )
]


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _connect(sqlite_path: Path) -> sqlite3.Connection:
    conn = sqlite3.connect(str(sqlite_path), timeout=15.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout = 15000")
    return conn


def run_migrations(sqlite_path: Path) -> list[int]:
    """Apply pending migrations and return the versions applied this run."""
    sqlite_path = Path(sqlite_path)
    sqlite_path.parent.mkdir(parents=True, exist_ok=True)
    applied_now: list[int] = []
    with _connect(sqlite_path) as conn:
        conn.execute(
            "CREATE TABLE IF NOT EXISTS schema_migrations ("
            "version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)"
        )
        applied = {int(row["version"]) for row in conn.execute("SELECT version FROM schema_migrations")}
        for version, name, statements in _MIGRATIONS:
            if version in applied:
                continue
            conn.executescript(statements)
            conn.execute(
                "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
                (version, name, utc_now()),
            )
            applied_now.append(version)
    return applied_now


def backup_database(sqlite_path: Path, backup_dir: Path) -> dict[str, Any]:
    """Create a consistent online backup using SQLite's backup API."""
    sqlite_path = Path(sqlite_path)
    backup_dir = Path(backup_dir)
    backup_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    destination = backup_dir / f"oceansentinel-{stamp}.db"
    suffix = 1
    while destination.exists():
        destination = backup_dir / f"oceansentinel-{stamp}-{suffix}.db"
        suffix += 1

    source = sqlite3.connect(str(sqlite_path), timeout=30.0)
    target = sqlite3.connect(str(destination))
    try:
        source.backup(target)
        target.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    finally:
        target.close()
        source.close()
    return {
        "path": str(destination),
        "filename": destination.name,
        "bytes": destination.stat().st_size,
        "created_at": utc_now(),
        "source": str(sqlite_path),
    }


def cleanup_retention(
    sqlite_path: Path,
    *,
    job_retention_days: int = 7,
    webhook_retention_days: int = 30,
) -> dict[str, int]:
    """Delete finished operational records older than the retention windows."""
    cutoff_jobs = (
        datetime.now(timezone.utc) - timedelta(days=max(1, job_retention_days))
    ).isoformat().replace("+00:00", "Z")
    cutoff_webhooks = (
        datetime.now(timezone.utc) - timedelta(days=max(1, webhook_retention_days))
    ).isoformat().replace("+00:00", "Z")
    removed = {"jobs": 0, "webhook_deliveries": 0}
    with _connect(sqlite_path) as conn:
        removed["jobs"] = conn.execute(
            "DELETE FROM jobs WHERE status IN ('succeeded','failed') AND created_at < ?",
            (cutoff_jobs,),
        ).rowcount
        removed["webhook_deliveries"] = conn.execute(
            "DELETE FROM webhook_deliveries "
            "WHERE status IN ('succeeded','failed') AND created_at < ?",
            (cutoff_webhooks,),
        ).rowcount
    return removed
