"""Persistence for Sentinel-1 scene annotations and approved dataset snapshots."""
from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator


def _now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


class SarAnnotationRepository:
    """Store scene provenance, immutable annotation revisions and export manifests."""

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
                CREATE TABLE IF NOT EXISTS sar_quality_scenes (
                    scene_id TEXT PRIMARY KEY,
                    file_name TEXT NOT NULL,
                    storage_key TEXT NOT NULL UNIQUE,
                    preview_key TEXT NOT NULL,
                    file_sha256 TEXT NOT NULL UNIQUE,
                    scene_group_sha256 TEXT NOT NULL,
                    file_size_bytes INTEGER NOT NULL,
                    metadata_json TEXT NOT NULL,
                    feature_payload_json TEXT NOT NULL,
                    ingested_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_sar_quality_scenes_time
                    ON sar_quality_scenes(ingested_at DESC);
                CREATE INDEX IF NOT EXISTS idx_sar_quality_scenes_group
                    ON sar_quality_scenes(scene_group_sha256);

                CREATE TABLE IF NOT EXISTS sar_quality_annotations (
                    annotation_id TEXT PRIMARY KEY,
                    scene_id TEXT NOT NULL,
                    revision INTEGER NOT NULL,
                    decision TEXT NOT NULL
                        CHECK(decision IN ('usable', 'unusable', 'needs_more_data')),
                    reviewer_tag TEXT NOT NULL,
                    approver_tag TEXT,
                    criteria_json TEXT NOT NULL,
                    evidence_refs_json TEXT NOT NULL,
                    notes TEXT NOT NULL,
                    reviewed_at TEXT NOT NULL,
                    approved_at TEXT,
                    UNIQUE(scene_id, revision),
                    FOREIGN KEY(scene_id) REFERENCES sar_quality_scenes(scene_id)
                        ON DELETE CASCADE
                );
                CREATE INDEX IF NOT EXISTS idx_sar_quality_annotations_scene
                    ON sar_quality_annotations(scene_id, revision DESC);
                CREATE INDEX IF NOT EXISTS idx_sar_quality_annotations_approved
                    ON sar_quality_annotations(approved_at, decision);

                CREATE TABLE IF NOT EXISTS sar_quality_dataset_versions (
                    version INTEGER PRIMARY KEY AUTOINCREMENT,
                    created_at TEXT NOT NULL,
                    file_name TEXT NOT NULL UNIQUE,
                    sha256 TEXT NOT NULL,
                    row_count INTEGER NOT NULL,
                    usable_count INTEGER NOT NULL,
                    unusable_count INTEGER NOT NULL,
                    group_count INTEGER NOT NULL,
                    training_ready INTEGER NOT NULL,
                    readiness_note TEXT NOT NULL
                );
                """
            )

    @staticmethod
    def _scene(row: sqlite3.Row) -> dict[str, Any]:
        result = {
            "scene_id": row["scene_id"],
            "file_name": row["file_name"],
            "file_sha256": row["file_sha256"],
            "scene_group_sha256": row["scene_group_sha256"],
            "file_size_bytes": row["file_size_bytes"],
            "metadata": json.loads(row["metadata_json"]),
            "features": json.loads(row["feature_payload_json"]),
            "ingested_at": row["ingested_at"],
        }
        return result

    @staticmethod
    def _annotation(row: sqlite3.Row) -> dict[str, Any]:
        return {
            "annotation_id": row["annotation_id"],
            "scene_id": row["scene_id"],
            "revision": row["revision"],
            "decision": row["decision"],
            "reviewer_tag": row["reviewer_tag"],
            "approver_tag": row["approver_tag"],
            "criteria": json.loads(row["criteria_json"]),
            "evidence_refs": json.loads(row["evidence_refs_json"]),
            "notes": row["notes"],
            "reviewed_at": row["reviewed_at"],
            "approved_at": row["approved_at"],
            "approved": row["approved_at"] is not None,
        }

    def create_scene(
        self,
        scene_id: str,
        file_name: str,
        storage_key: str,
        preview_key: str,
        file_sha256: str,
        scene_group_sha256: str,
        file_size_bytes: int,
        metadata: dict[str, Any],
        features: dict[str, Any],
    ) -> None:
        with self._connect() as connection:
            connection.execute(
                """
                INSERT INTO sar_quality_scenes (
                    scene_id, file_name, storage_key, preview_key, file_sha256,
                    scene_group_sha256, file_size_bytes, metadata_json,
                    feature_payload_json, ingested_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    scene_id,
                    file_name,
                    storage_key,
                    preview_key,
                    file_sha256,
                    scene_group_sha256,
                    file_size_bytes,
                    json.dumps(metadata, allow_nan=False),
                    json.dumps(features, allow_nan=False),
                    _now(),
                ),
            )

    def get_scene_by_hash(self, file_sha256: str) -> dict[str, Any] | None:
        with self._connect() as connection:
            row = connection.execute(
                "SELECT * FROM sar_quality_scenes WHERE file_sha256 = ?",
                (file_sha256,),
            ).fetchone()
            return self._scene(row) if row else None

    def list_scenes(self, limit: int = 100) -> list[dict[str, Any]]:
        with self._connect() as connection:
            rows = connection.execute(
                "SELECT * FROM sar_quality_scenes ORDER BY ingested_at DESC LIMIT ?",
                (limit,),
            ).fetchall()
            scenes = [self._scene(row) for row in rows]
            for scene in scenes:
                latest = connection.execute(
                    """
                    SELECT * FROM sar_quality_annotations
                    WHERE scene_id = ? ORDER BY revision DESC LIMIT 1
                    """,
                    (scene["scene_id"],),
                ).fetchone()
                scene["latest_annotation"] = self._annotation(latest) if latest else None
            return scenes

    def get_scene(self, scene_id: str) -> dict[str, Any] | None:
        with self._connect() as connection:
            row = connection.execute(
                "SELECT * FROM sar_quality_scenes WHERE scene_id = ?",
                (scene_id,),
            ).fetchone()
            if row is None:
                return None
            scene = self._scene(row)
            annotations = connection.execute(
                """
                SELECT * FROM sar_quality_annotations
                WHERE scene_id = ? ORDER BY revision DESC
                """,
                (scene_id,),
            ).fetchall()
            scene["annotations"] = [self._annotation(item) for item in annotations]
            scene["latest_annotation"] = scene["annotations"][0] if scene["annotations"] else None
            scene["storage_key"] = row["storage_key"]
            scene["preview_key"] = row["preview_key"]
            return scene

    def create_annotation(
        self,
        annotation_id: str,
        scene_id: str,
        decision: str,
        reviewer_tag: str,
        criteria: dict[str, Any],
        evidence_refs: list[str],
        notes: str,
    ) -> dict[str, Any] | None:
        with self._connect() as connection:
            if not connection.execute(
                "SELECT 1 FROM sar_quality_scenes WHERE scene_id = ?", (scene_id,)
            ).fetchone():
                return None
            revision_row = connection.execute(
                "SELECT COALESCE(MAX(revision), 0) + 1 AS next_revision "
                "FROM sar_quality_annotations WHERE scene_id = ?",
                (scene_id,),
            ).fetchone()
            revision = int(revision_row["next_revision"])
            cursor = connection.execute(
                """
                INSERT INTO sar_quality_annotations (
                    annotation_id, scene_id, revision, decision, reviewer_tag,
                    approver_tag, criteria_json, evidence_refs_json, notes,
                    reviewed_at, approved_at
                ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, NULL)
                """,
                (
                    annotation_id,
                    scene_id,
                    revision,
                    decision,
                    reviewer_tag,
                    json.dumps(criteria, allow_nan=False),
                    json.dumps(evidence_refs, allow_nan=False),
                    notes,
                    _now(),
                ),
            )
            row = connection.execute(
                "SELECT * FROM sar_quality_annotations WHERE annotation_id = ?",
                (annotation_id,),
            ).fetchone()
            return self._annotation(row) if cursor.rowcount else None

    def approve_annotation(
        self, annotation_id: str, approver_tag: str
    ) -> tuple[dict[str, Any] | None, str | None]:
        with self._connect() as connection:
            row = connection.execute(
                "SELECT * FROM sar_quality_annotations WHERE annotation_id = ?",
                (annotation_id,),
            ).fetchone()
            if row is None:
                return None, "not_found"
            if row["reviewer_tag"].casefold() == approver_tag.casefold():
                return None, "independent_approver_required"
            if row["approved_at"] is not None:
                return self._annotation(row), "already_approved"
            connection.execute(
                """
                UPDATE sar_quality_annotations
                SET approver_tag = ?, approved_at = ?
                WHERE annotation_id = ? AND approved_at IS NULL
                """,
                (approver_tag, _now(), annotation_id),
            )
            updated = connection.execute(
                "SELECT * FROM sar_quality_annotations WHERE annotation_id = ?",
                (annotation_id,),
            ).fetchone()
            return self._annotation(updated), None

    def get_approved_training_rows(self) -> list[dict[str, Any]]:
        with self._connect() as connection:
            rows = connection.execute(
                """
                SELECT s.scene_group_sha256, s.feature_payload_json,
                       a.decision, a.annotation_id, a.approver_tag, a.approved_at
                FROM sar_quality_scenes s
                INNER JOIN sar_quality_annotations a ON a.scene_id = s.scene_id
                WHERE a.approved_at IS NOT NULL
                  AND a.decision IN ('usable', 'unusable')
                  AND a.revision = (
                      SELECT MAX(a2.revision)
                      FROM sar_quality_annotations a2
                      WHERE a2.scene_id = s.scene_id
                  )
                ORDER BY s.ingested_at
                """
            ).fetchall()
            return [
                {
                    "scene_group_sha256": row["scene_group_sha256"],
                    "usable_label": 1 if row["decision"] == "usable" else 0,
                    "features": json.loads(row["feature_payload_json"]),
                    "annotation_id": row["annotation_id"],
                    "approver_tag": row["approver_tag"],
                    "approved_at": row["approved_at"],
                }
                for row in rows
            ]

    def create_dataset_version(
        self,
        file_name: str,
        sha256: str,
        row_count: int,
        usable_count: int,
        unusable_count: int,
        group_count: int,
        training_ready: bool,
        readiness_note: str,
    ) -> dict[str, Any]:
        with self._connect() as connection:
            cursor = connection.execute(
                """
                INSERT INTO sar_quality_dataset_versions (
                    created_at, file_name, sha256, row_count, usable_count,
                    unusable_count, group_count, training_ready, readiness_note
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    _now(),
                    file_name,
                    sha256,
                    row_count,
                    usable_count,
                    unusable_count,
                    group_count,
                    int(training_ready),
                    readiness_note,
                ),
            )
            row = connection.execute(
                "SELECT * FROM sar_quality_dataset_versions WHERE version = ?",
                (cursor.lastrowid,),
            ).fetchone()
            return self._dataset_version(row)

    @staticmethod
    def _dataset_version(row: sqlite3.Row) -> dict[str, Any]:
        return {
            "version": row["version"],
            "created_at": row["created_at"],
            "file_name": row["file_name"],
            "sha256": row["sha256"],
            "row_count": row["row_count"],
            "usable_count": row["usable_count"],
            "unusable_count": row["unusable_count"],
            "group_count": row["group_count"],
            "training_ready": bool(row["training_ready"]),
            "readiness_note": row["readiness_note"],
        }

    def list_dataset_versions(self, limit: int = 50) -> list[dict[str, Any]]:
        with self._connect() as connection:
            rows = connection.execute(
                "SELECT * FROM sar_quality_dataset_versions ORDER BY version DESC LIMIT ?",
                (limit,),
            ).fetchall()
            return [self._dataset_version(row) for row in rows]

    def get_dataset_version(self, version: int) -> dict[str, Any] | None:
        with self._connect() as connection:
            row = connection.execute(
                "SELECT * FROM sar_quality_dataset_versions WHERE version = ?",
                (version,),
            ).fetchone()
            return self._dataset_version(row) if row else None
