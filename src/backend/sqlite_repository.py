"""SQLite implementation of MaritimeRepository."""

from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

from src.backend.repository import MaritimeRepository
from src.backend.schemas import (
    MaritimeSnapshotSchema,
    MlPredictionSummary,
    ReviewItemSchema,
    ReviewStatus,
    ScoredVesselResult,
    TrackPointSchema,
    VesselObservationSchema,
)

MODEL_SCOPE_NOTE = (
    "Behavioral AIS/registry anomaly & disabling-risk model "
    "(does not detect vessels from raw SAR imagery)."
)


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


class SQLiteMaritimeRepository(MaritimeRepository):
    """Persistent SQLite storage for vessels, tracks, ML predictions, and analyst reviews."""

    def __init__(self, db_path: Path) -> None:
        self.db_path = Path(db_path)

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(self.db_path, timeout=30.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def initialize(self) -> None:
        with self._connect() as conn:
            conn.executescript(
                """
                PRAGMA journal_mode = WAL;

                CREATE TABLE IF NOT EXISTS vessel_observations (
                    id TEXT PRIMARY KEY,
                    name TEXT,
                    mmsi TEXT,
                    imo TEXT,
                    category TEXT NOT NULL,
                    flag TEXT,
                    latitude REAL NOT NULL,
                    longitude REAL NOT NULL,
                    speed_knots REAL,
                    course_deg REAL,
                    heading_deg REAL,
                    observed_at TEXT NOT NULL,
                    received_at TEXT,
                    source TEXT NOT NULL,
                    synthetic INTEGER NOT NULL DEFAULT 1,
                    destination TEXT,
                    eta TEXT,
                    call_sign TEXT,
                    length_m REAL,
                    beam_m REAL,
                    draught_m REAL,
                    nav_status INTEGER,
                    feature_payload_json TEXT,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS vessel_tracks (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    vessel_id TEXT NOT NULL,
                    latitude REAL NOT NULL,
                    longitude REAL NOT NULL,
                    observed_at TEXT NOT NULL,
                    speed_knots REAL,
                    course_deg REAL,
                    gap_before INTEGER,
                    FOREIGN KEY (vessel_id) REFERENCES vessel_observations(id) ON DELETE CASCADE
                );
                CREATE INDEX IF NOT EXISTS idx_tracks_vessel_obs
                    ON vessel_tracks(vessel_id, observed_at);

                CREATE TABLE IF NOT EXISTS ml_predictions (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    vessel_id TEXT,
                    mmsi TEXT,
                    vessel_class TEXT NOT NULL,
                    disabling_risk_prob REAL NOT NULL,
                    decision_threshold REAL NOT NULL,
                    supervised_disabling_flagged INTEGER NOT NULL,
                    unsupervised_anomaly_score REAL NOT NULL,
                    unsupervised_anomaly_flag INTEGER NOT NULL,
                    observation_status TEXT NOT NULL,
                    confidence TEXT NOT NULL,
                    feature_payload_json TEXT NOT NULL,
                    scored_at TEXT NOT NULL,
                    FOREIGN KEY (vessel_id) REFERENCES vessel_observations(id) ON DELETE SET NULL
                );
                CREATE INDEX IF NOT EXISTS idx_predictions_vessel_scored
                    ON ml_predictions(vessel_id, scored_at DESC, id DESC);

                CREATE TABLE IF NOT EXISTS reviews (
                    id TEXT PRIMARY KEY,
                    vessel_id TEXT,
                    kind TEXT NOT NULL,
                    summary TEXT NOT NULL,
                    confidence REAL,
                    observed_at TEXT NOT NULL,
                    source TEXT NOT NULL,
                    evidence_refs_json TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'new',
                    synthetic INTEGER NOT NULL DEFAULT 1,
                    notes TEXT DEFAULT '',
                    alternative_explanations_json TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    source_type TEXT NOT NULL DEFAULT 'ais',
                    sar_analysis_id TEXT,
                    sar_detection_id TEXT,
                    correlation_run_id TEXT,
                    ais_dataset_id TEXT,
                    mpa_name TEXT,
                    latitude REAL,
                    longitude REAL,
                    FOREIGN KEY (vessel_id) REFERENCES vessel_observations(id) ON DELETE SET NULL
                );
                CREATE INDEX IF NOT EXISTS idx_reviews_status
                    ON reviews(status, observed_at DESC);

                CREATE TABLE IF NOT EXISTS review_audit_log (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    review_id TEXT NOT NULL,
                    action TEXT NOT NULL,
                    status TEXT,
                    note TEXT DEFAULT '',
                    actor TEXT NOT NULL DEFAULT 'analyst',
                    created_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_review_audit_review
                    ON review_audit_log(review_id, id DESC);
                """
            )
            # Safely add new columns if upgrading an existing SQLite DB
            existing_cols = {
                str(r["name"]) for r in conn.execute("PRAGMA table_info(reviews)").fetchall()
            }
            migrations = {
                "source_type": "ALTER TABLE reviews ADD COLUMN source_type TEXT NOT NULL DEFAULT 'ais'",
                "sar_analysis_id": "ALTER TABLE reviews ADD COLUMN sar_analysis_id TEXT",
                "sar_detection_id": "ALTER TABLE reviews ADD COLUMN sar_detection_id TEXT",
                "correlation_run_id": "ALTER TABLE reviews ADD COLUMN correlation_run_id TEXT",
                "ais_dataset_id": "ALTER TABLE reviews ADD COLUMN ais_dataset_id TEXT",
                "mpa_name": "ALTER TABLE reviews ADD COLUMN mpa_name TEXT",
                "latitude": "ALTER TABLE reviews ADD COLUMN latitude REAL",
                "longitude": "ALTER TABLE reviews ADD COLUMN longitude REAL",
            }
            for col_name, alter_sql in migrations.items():
                if col_name not in existing_cols:
                    conn.execute(alter_sql)

    def count_vessels(self) -> int:
        with self._connect() as conn:
            row = conn.execute("SELECT COUNT(*) AS cnt FROM vessel_observations").fetchone()
            return int(row["cnt"]) if row else 0

    def count_predictions(self) -> int:
        with self._connect() as conn:
            row = conn.execute("SELECT COUNT(*) AS cnt FROM ml_predictions").fetchone()
            return int(row["cnt"]) if row else 0

    def get_latest_observed_at(self) -> str | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT MAX(observed_at) AS latest FROM vessel_observations"
            ).fetchone()
            return str(row["latest"]) if row and row["latest"] else None

    def get_vessel_features(self, vessel_id: str) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT feature_payload_json FROM vessel_observations WHERE id = ?",
                (vessel_id,),
            ).fetchone()
            if not row or not row["feature_payload_json"]:
                return None
            return json.loads(row["feature_payload_json"])

    def upsert_vessel_observation(
        self,
        vessel: VesselObservationSchema,
        feature_payload: dict[str, Any] | None = None,
    ) -> None:
        now_iso = _utc_now_iso()
        feature_json = json.dumps(feature_payload) if feature_payload is not None else None
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO vessel_observations (
                    id, name, mmsi, imo, category, flag, latitude, longitude,
                    speed_knots, course_deg, heading_deg, observed_at, received_at,
                    source, synthetic, destination, eta, call_sign, length_m, beam_m,
                    draught_m, nav_status, feature_payload_json, updated_at
                ) VALUES (
                    ?, ?, ?, ?, ?, ?, ?, ?,
                    ?, ?, ?, ?, ?,
                    ?, ?, ?, ?, ?, ?, ?,
                    ?, ?, ?, ?
                )
                ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    mmsi = excluded.mmsi,
                    imo = excluded.imo,
                    category = excluded.category,
                    flag = excluded.flag,
                    latitude = excluded.latitude,
                    longitude = excluded.longitude,
                    speed_knots = excluded.speed_knots,
                    course_deg = excluded.course_deg,
                    heading_deg = excluded.heading_deg,
                    observed_at = excluded.observed_at,
                    received_at = excluded.received_at,
                    source = excluded.source,
                    synthetic = excluded.synthetic,
                    destination = excluded.destination,
                    eta = excluded.eta,
                    call_sign = excluded.call_sign,
                    length_m = excluded.length_m,
                    beam_m = excluded.beam_m,
                    draught_m = excluded.draught_m,
                    nav_status = excluded.nav_status,
                    feature_payload_json = COALESCE(
                        excluded.feature_payload_json,
                        vessel_observations.feature_payload_json
                    ),
                    updated_at = excluded.updated_at
                """,
                (
                    vessel.id,
                    vessel.name,
                    vessel.mmsi,
                    vessel.imo,
                    vessel.category,
                    vessel.flag,
                    vessel.latitude,
                    vessel.longitude,
                    vessel.speedKnots,
                    vessel.courseDeg,
                    vessel.headingDeg,
                    vessel.observedAt,
                    vessel.receivedAt,
                    vessel.source,
                    int(vessel.synthetic),
                    vessel.destination,
                    vessel.eta,
                    vessel.callSign,
                    vessel.lengthM,
                    vessel.beamM,
                    vessel.draughtM,
                    vessel.navStatus,
                    feature_json,
                    now_iso,
                ),
            )

    def replace_track_points(self, vessel_id: str, points: list[TrackPointSchema]) -> None:
        sorted_points = sorted(points, key=lambda p: p.observedAt)
        with self._connect() as conn:
            conn.execute("DELETE FROM vessel_tracks WHERE vessel_id = ?", (vessel_id,))
            conn.executemany(
                """
                INSERT INTO vessel_tracks (
                    vessel_id, latitude, longitude, observed_at,
                    speed_knots, course_deg, gap_before
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                [
                    (
                        vessel_id,
                        pt.latitude,
                        pt.longitude,
                        pt.observedAt,
                        pt.speedKnots,
                        pt.courseDeg,
                        None if pt.gapBefore is None else int(pt.gapBefore),
                    )
                    for pt in sorted_points
                ],
            )

    def save_prediction(
        self,
        vessel_id: str | None,
        mmsi: str | None,
        feature_payload: dict[str, Any],
        prediction: ScoredVesselResult,
        scored_at: str,
    ) -> int:
        with self._connect() as conn:
            cursor = conn.execute(
                """
                INSERT INTO ml_predictions (
                    vessel_id, mmsi, vessel_class, disabling_risk_prob,
                    decision_threshold, supervised_disabling_flagged,
                    unsupervised_anomaly_score, unsupervised_anomaly_flag,
                    observation_status, confidence, feature_payload_json, scored_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    vessel_id,
                    mmsi,
                    prediction.vessel_class,
                    prediction.disabling_risk_prob,
                    prediction.decision_threshold,
                    int(prediction.supervised_disabling_flagged),
                    prediction.unsupervised_anomaly_score,
                    int(prediction.unsupervised_anomaly_flag),
                    prediction.observation_status,
                    prediction.confidence,
                    json.dumps(feature_payload),
                    scored_at,
                ),
            )
            return int(cursor.lastrowid)

    def list_predictions(
        self,
        limit: int = 100,
        vessel_id: str | None = None,
    ) -> list[dict[str, Any]]:
        query = """
            SELECT id, vessel_id, mmsi, vessel_class, disabling_risk_prob,
                   decision_threshold, supervised_disabling_flagged,
                   unsupervised_anomaly_score, unsupervised_anomaly_flag,
                   observation_status, confidence, scored_at
            FROM ml_predictions
        """
        params: list[Any] = []
        if vessel_id is not None:
            query += " WHERE vessel_id = ?"
            params.append(vessel_id)
        query += " ORDER BY id DESC LIMIT ?"
        params.append(limit)

        with self._connect() as conn:
            rows = conn.execute(query, params).fetchall()
            return [
                {
                    "id": row["id"],
                    "vessel_id": row["vessel_id"],
                    "mmsi": row["mmsi"],
                    "vessel_class": row["vessel_class"],
                    "disabling_risk_prob": row["disabling_risk_prob"],
                    "decision_threshold": row["decision_threshold"],
                    "supervised_disabling_flagged": bool(row["supervised_disabling_flagged"]),
                    "unsupervised_anomaly_score": row["unsupervised_anomaly_score"],
                    "unsupervised_anomaly_flag": bool(row["unsupervised_anomaly_flag"]),
                    "observation_status": row["observation_status"],
                    "confidence": row["confidence"],
                    "scored_at": row["scored_at"],
                }
                for row in rows
            ]

    def upsert_review(self, review: ReviewItemSchema) -> None:
        now_iso = _utc_now_iso()
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO reviews (
                    id, vessel_id, kind, summary, confidence, observed_at,
                    source, evidence_refs_json, status, synthetic, notes,
                    alternative_explanations_json, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    vessel_id = excluded.vessel_id,
                    kind = excluded.kind,
                    summary = excluded.summary,
                    confidence = excluded.confidence,
                    observed_at = excluded.observed_at,
                    source = excluded.source,
                    evidence_refs_json = excluded.evidence_refs_json,
                    synthetic = excluded.synthetic,
                    alternative_explanations_json = excluded.alternative_explanations_json,
                    updated_at = excluded.updated_at
                """,
                (
                    review.id,
                    review.vesselId,
                    review.kind,
                    review.summary,
                    review.confidence,
                    review.observedAt,
                    review.source,
                    json.dumps(review.evidenceRefs),
                    review.status,
                    int(review.synthetic),
                    review.notes or "",
                    json.dumps(review.alternativeExplanations)
                    if review.alternativeExplanations is not None
                    else None,
                    now_iso,
                    now_iso,
                ),
            )

    @staticmethod
    def _load_audit_map(conn: sqlite3.Connection, review_ids: list[str] | None = None) -> dict[str, list[dict[str, Any]]]:
        if review_ids is not None and not review_ids:
            return {}
        if review_ids is not None:
            placeholders = ",".join("?" for _ in review_ids)
            rows = conn.execute(
                f"SELECT review_id, action, status, note, actor, created_at FROM review_audit_log WHERE review_id IN ({placeholders}) ORDER BY id DESC",
                review_ids,
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT review_id, action, status, note, actor, created_at FROM review_audit_log ORDER BY id DESC"
            ).fetchall()
        out: dict[str, list[dict[str, Any]]] = {}
        for r in rows:
            out.setdefault(str(r["review_id"]), []).append(
                {
                    "action": r["action"],
                    "status": r["status"],
                    "note": r["note"],
                    "actor": r["actor"],
                    "created_at": r["created_at"],
                }
            )
        return out

    @staticmethod
    def _row_to_review(
        row: sqlite3.Row,
        audit_history: list[dict[str, Any]] | None = None,
    ) -> ReviewItemSchema:
        alt_raw = row["alternative_explanations_json"]
        keys = set(row.keys())
        return ReviewItemSchema(
            id=row["id"],
            vesselId=row["vessel_id"],
            kind=row["kind"],
            summary=row["summary"],
            confidence=row["confidence"],
            observedAt=row["observed_at"],
            source=row["source"],
            evidenceRefs=json.loads(row["evidence_refs_json"]),
            status=row["status"],
            synthetic=bool(row["synthetic"]),
            notes=row["notes"] if row["notes"] is not None else "",
            alternativeExplanations=json.loads(alt_raw) if alt_raw else None,
            sourceType=row["source_type"] if "source_type" in keys and row["source_type"] in {"ais", "sar"} else "ais",
            sarAnalysisId=row["sar_analysis_id"] if "sar_analysis_id" in keys else None,
            sarDetectionId=row["sar_detection_id"] if "sar_detection_id" in keys else None,
            correlationRunId=row["correlation_run_id"] if "correlation_run_id" in keys else None,
            aisDatasetId=row["ais_dataset_id"] if "ais_dataset_id" in keys else None,
            mpaName=row["mpa_name"] if "mpa_name" in keys else None,
            latitude=row["latitude"] if "latitude" in keys else None,
            longitude=row["longitude"] if "longitude" in keys else None,
            auditHistory=audit_history if audit_history is not None else [],
        )

    def list_reviews(
        self,
        status: ReviewStatus | None = None,
        vessel_id: str | None = None,
    ) -> list[ReviewItemSchema]:
        clauses: list[str] = []
        params: list[Any] = []
        if status is not None:
            clauses.append("status = ?")
            params.append(status)
        if vessel_id is not None:
            clauses.append("vessel_id = ?")
            params.append(vessel_id)

        sql = "SELECT * FROM reviews"
        if clauses:
            sql += " WHERE " + " AND ".join(clauses)
        sql += " ORDER BY observed_at DESC, id ASC"

        with self._connect() as conn:
            rows = conn.execute(sql, params).fetchall()
            audits = self._load_audit_map(conn, [str(r["id"]) for r in rows])
            return [self._row_to_review(row, audits.get(str(row["id"]), [])) for row in rows]

    def get_review(self, review_id: str) -> ReviewItemSchema | None:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM reviews WHERE id = ?", (review_id,)).fetchone()
            if not row:
                return None
            audits = self._load_audit_map(conn, [review_id])
            return self._row_to_review(row, audits.get(review_id, []))

    def update_review(
        self,
        review_id: str,
        status: ReviewStatus | None = None,
        notes: str | None = None,
        actor: str = "analyst",
    ) -> ReviewItemSchema | None:
        updates: list[str] = []
        params: list[Any] = []
        if status is not None:
            updates.append("status = ?")
            params.append(status)
        if notes is not None:
            updates.append("notes = ?")
            params.append(notes)
        if not updates:
            return self.get_review(review_id)

        now_iso = _utc_now_iso()
        updates.append("updated_at = ?")
        params.append(now_iso)
        params.append(review_id)

        with self._connect() as conn:
            existing = conn.execute("SELECT status, notes FROM reviews WHERE id = ?", (review_id,)).fetchone()
            if not existing:
                return None
            conn.execute(
                f"UPDATE reviews SET {', '.join(updates)} WHERE id = ?",
                params,
            )
            action_parts: list[str] = []
            if status is not None:
                action_parts.append(f"status->{status}")
            if notes is not None:
                action_parts.append("notes_updated")
            conn.execute(
                """
                INSERT INTO review_audit_log (review_id, action, status, note, actor, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    review_id,
                    ", ".join(action_parts) or "updated",
                    status or str(existing["status"]),
                    (notes if notes is not None else str(existing["notes"] or ""))[:500],
                    actor,
                    now_iso,
                ),
            )
            row = conn.execute("SELECT * FROM reviews WHERE id = ?", (review_id,)).fetchone()
            if not row:
                return None
            audits = self._load_audit_map(conn, [review_id])
            return self._row_to_review(row, audits.get(review_id, []))

    def get_snapshot(self, attribution: str | None = None) -> MaritimeSnapshotSchema:
        with self._connect() as conn:
            vessel_rows = conn.execute(
                "SELECT * FROM vessel_observations ORDER BY observed_at DESC, id ASC"
            ).fetchall()

            # Latest ML prediction per vessel_id
            pred_rows = conn.execute(
                """
                SELECT p.*
                FROM ml_predictions p
                INNER JOIN (
                    SELECT vessel_id, MAX(id) AS max_id
                    FROM ml_predictions
                    WHERE vessel_id IS NOT NULL
                    GROUP BY vessel_id
                ) latest ON p.id = latest.max_id
                """
            ).fetchall()
            preds_by_vessel: dict[str, MlPredictionSummary] = {}
            for prow in pred_rows:
                preds_by_vessel[prow["vessel_id"]] = MlPredictionSummary(
                    disablingRiskProb=float(prow["disabling_risk_prob"]),
                    decisionThreshold=float(prow["decision_threshold"]),
                    supervisedDisablingFlagged=bool(prow["supervised_disabling_flagged"]),
                    unsupervisedAnomalyScore=float(prow["unsupervised_anomaly_score"]),
                    unsupervisedAnomalyFlag=bool(prow["unsupervised_anomaly_flag"]),
                    observationStatus=str(prow["observation_status"]),
                    confidence=str(prow["confidence"]),
                    modelScopeNote=MODEL_SCOPE_NOTE,
                    scoredAt=str(prow["scored_at"]),
                )

            vessels: list[VesselObservationSchema] = []
            latest_obs: str | None = None
            for row in vessel_rows:
                obs_at = str(row["observed_at"])
                if latest_obs is None or obs_at > latest_obs:
                    latest_obs = obs_at
                vessels.append(
                    VesselObservationSchema(
                        id=row["id"],
                        name=row["name"],
                        mmsi=row["mmsi"],
                        imo=row["imo"],
                        category=row["category"],
                        flag=row["flag"],
                        latitude=float(row["latitude"]),
                        longitude=float(row["longitude"]),
                        speedKnots=row["speed_knots"],
                        courseDeg=row["course_deg"],
                        headingDeg=row["heading_deg"],
                        observedAt=obs_at,
                        receivedAt=row["received_at"],
                        source=row["source"],
                        synthetic=bool(row["synthetic"]),
                        destination=row["destination"],
                        eta=row["eta"],
                        callSign=row["call_sign"],
                        lengthM=row["length_m"],
                        beamM=row["beam_m"],
                        draughtM=row["draught_m"],
                        navStatus=row["nav_status"],
                        mlPrediction=preds_by_vessel.get(row["id"]),
                    )
                )

            track_rows = conn.execute(
                "SELECT * FROM vessel_tracks ORDER BY vessel_id ASC, observed_at ASC, id ASC"
            ).fetchall()
            tracks: dict[str, list[TrackPointSchema]] = {}
            for trow in track_rows:
                vid = str(trow["vessel_id"])
                tracks.setdefault(vid, []).append(
                    TrackPointSchema(
                        latitude=float(trow["latitude"]),
                        longitude=float(trow["longitude"]),
                        observedAt=str(trow["observed_at"]),
                        speedKnots=trow["speed_knots"],
                        courseDeg=trow["course_deg"],
                        gapBefore=None if trow["gap_before"] is None else bool(trow["gap_before"]),
                    )
                )

            review_rows = conn.execute(
                "SELECT * FROM reviews ORDER BY observed_at DESC, id ASC"
            ).fetchall()
            audits = self._load_audit_map(conn, [str(rrow["id"]) for rrow in review_rows])
            reviews = [self._row_to_review(rrow, audits.get(str(rrow["id"]), [])) for rrow in review_rows]

            return MaritimeSnapshotSchema(
                vessels=vessels,
                reviews=reviews,
                tracks=tracks,
                latestObservedAt=latest_obs,
                attribution=attribution,
            )
