"""SQLite persistence isolated from vessel observations and vessel-review tables."""
from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


class SarSceneQualityRepository:
    """Persist anonymized scene assessments and a separate human-review queue."""

    def __init__(self, db_path: Path) -> None:
        self.db_path = Path(db_path)

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(self.db_path, timeout=30.0)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys = ON")
        try:
            yield connection
            connection.commit()
        except Exception:
            connection.rollback()
            raise
        finally:
            connection.close()

    def initialize(self) -> None:
        with self._connect() as connection:
            connection.executescript(
                """
                CREATE TABLE IF NOT EXISTS sar_scene_assessments (
                    id TEXT PRIMARY KEY,
                    scene_token_sha256 TEXT NOT NULL,
                    feature_payload_json TEXT NOT NULL,
                    assessment_json TEXT NOT NULL,
                    assessed_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_sar_scene_assessments_time
                    ON sar_scene_assessments(assessed_at DESC);

                CREATE TABLE IF NOT EXISTS sar_scene_quality_reviews (
                    id TEXT PRIMARY KEY,
                    assessment_id TEXT NOT NULL UNIQUE,
                    status TEXT NOT NULL DEFAULT 'pending'
                        CHECK(status IN ('pending', 'accepted', 'rejected', 'needs_more_data')),
                    notes TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    FOREIGN KEY (assessment_id)
                        REFERENCES sar_scene_assessments(id) ON DELETE CASCADE
                );
                CREATE INDEX IF NOT EXISTS idx_sar_scene_quality_reviews_status
                    ON sar_scene_quality_reviews(status, created_at DESC);
                """
            )

    def create_assessment(
        self,
        assessment_id: str,
        review_id: str,
        scene_token_sha256: str,
        features: dict[str, Any],
        assessment: dict[str, Any],
    ) -> None:
        now = _utc_now()
        with self._connect() as connection:
            connection.execute(
                """
                INSERT INTO sar_scene_assessments (
                    id, scene_token_sha256, feature_payload_json, assessment_json, assessed_at
                ) VALUES (?, ?, ?, ?, ?)
                """,
                (
                    assessment_id,
                    scene_token_sha256,
                    json.dumps(features, allow_nan=False),
                    json.dumps(assessment, allow_nan=False),
                    now,
                ),
            )
            if assessment.get("review_required"):
                connection.execute(
                    """
                    INSERT INTO sar_scene_quality_reviews (
                        id, assessment_id, status, notes, created_at, updated_at
                    ) VALUES (?, ?, 'pending', '', ?, ?)
                    """,
                    (review_id, assessment_id, now, now),
                )

    def get_assessment(self, assessment_id: str) -> dict[str, Any] | None:
        with self._connect() as connection:
            row = connection.execute(
                """
                SELECT id, assessment_json, assessed_at
                FROM sar_scene_assessments WHERE id = ?
                """,
                (assessment_id,),
            ).fetchone()
            if row is None:
                return None
            result = json.loads(row["assessment_json"])
            result["assessment_id"] = row["id"]
            result["assessed_at"] = row["assessed_at"]
            return result

    def list_reviews(
        self, status: str | None = None, limit: int = 100
    ) -> list[dict[str, Any]]:
        sql = """
            SELECT r.id AS review_id, r.assessment_id, r.status, r.notes,
                   r.created_at, r.updated_at, a.assessment_json
            FROM sar_scene_quality_reviews r
            INNER JOIN sar_scene_assessments a ON a.id = r.assessment_id
        """
        params: list[Any] = []
        if status is not None:
            sql += " WHERE r.status = ?"
            params.append(status)
        sql += " ORDER BY r.created_at DESC LIMIT ?"
        params.append(limit)
        with self._connect() as connection:
            rows = connection.execute(sql, params).fetchall()
            output: list[dict[str, Any]] = []
            for row in rows:
                output.append(
                    {
                        "review_id": row["review_id"],
                        "assessment_id": row["assessment_id"],
                        "status": row["status"],
                        "notes": row["notes"],
                        "created_at": row["created_at"],
                        "updated_at": row["updated_at"],
                        "assessment": json.loads(row["assessment_json"]),
                    }
                )
            return output

    def update_review(
        self, review_id: str, status: str, notes: str | None = None
    ) -> dict[str, Any] | None:
        now = _utc_now()
        with self._connect() as connection:
            if notes is None:
                cursor = connection.execute(
                    """
                    UPDATE sar_scene_quality_reviews
                    SET status = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (status, now, review_id),
                )
            else:
                cursor = connection.execute(
                    """
                    UPDATE sar_scene_quality_reviews
                    SET status = ?, notes = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (status, notes, now, review_id),
                )
            if cursor.rowcount == 0:
                return None
            row = connection.execute(
                """
                SELECT r.id AS review_id, r.assessment_id, r.status, r.notes,
                       r.created_at, r.updated_at, a.assessment_json
                FROM sar_scene_quality_reviews r
                INNER JOIN sar_scene_assessments a ON a.id = r.assessment_id
                WHERE r.id = ?
                """,
                (review_id,),
            ).fetchone()
            if row is None:
                return None
            return {
                "review_id": row["review_id"],
                "assessment_id": row["assessment_id"],
                "status": row["status"],
                "notes": row["notes"],
                "created_at": row["created_at"],
                "updated_at": row["updated_at"],
                "assessment": json.loads(row["assessment_json"]),
            }
