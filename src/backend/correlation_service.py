"""Deterministic SAR-AIS spatial-temporal correlation, AIS rule context, MPA checks, and alerts."""

from __future__ import annotations

import json
import math
import sqlite3
import uuid
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from src.backend.mpa import MpaCatalogService
from src.backend.sar_module.matching import _time_delta, haversine_km
from src.intelligence.ais_rules import analyse_ais
from src.intelligence.geo import parse_time
from src.intelligence.schemas import AisAnalysisRequest, AisPoint, VesselTrack


def _ais_rule_flag_maps(
    records: list[dict[str, Any]],
) -> tuple[dict[str, bool], dict[str, bool]]:
    """Map deterministic track-rule signals by MMSI and vessel ID; never consult archived ML scores."""
    grouped: dict[str, list[AisPoint]] = defaultdict(list)
    identities: dict[str, dict[str, Any]] = {}

    for record in records:
        observed_at = str(record.get("observed_at") or "").strip()
        mmsi = str(record.get("mmsi") or "").strip() or None
        vessel_id = str(record.get("vessel_id") or "").strip() or None
        key = f"mmsi:{mmsi}" if mmsi else (f"vessel:{vessel_id}" if vessel_id else "")
        if not key or not observed_at:
            continue
        try:
            parse_time(observed_at)
            latitude = float(record["latitude"])
            longitude = float(record["longitude"])
            if not (-90.0 <= latitude <= 90.0 and -180.0 <= longitude <= 180.0):
                continue
        except (KeyError, TypeError, ValueError, OverflowError):
            continue

        def optional_number(value: Any, low: float, high: float) -> float | None:
            try:
                number = float(value)
            except (TypeError, ValueError, OverflowError):
                return None
            return number if math.isfinite(number) and low <= number <= high else None

        point = AisPoint(
            latitude=latitude,
            longitude=longitude,
            observed_at=observed_at,
            speed_knots=optional_number(record.get("speed_knots"), 0.0, 102.3),
            course_deg=optional_number(record.get("course_deg"), 0.0, 359.999999),
        )
        grouped[key].append(point)
        identity = identities.setdefault(
            key,
            {"mmsi": mmsi, "vessel_ids": set(), "name": record.get("vessel_name")},
        )
        if vessel_id:
            identity["vessel_ids"].add(vessel_id)

    if not grouped:
        return {}, {}

    tracks = [
        VesselTrack(
            vessel_id=key,
            name=identities[key].get("name"),
            mmsi=identities[key].get("mmsi"),
            points=points,
        )
        for key, points in grouped.items()
    ]
    analysis = analyse_ais(AisAnalysisRequest(tracks=tracks))
    flagged_track_ids = {alert.vessel_id for alert in analysis.alerts}

    by_mmsi: dict[str, bool] = {}
    by_vessel: dict[str, bool] = {}
    for key, identity in identities.items():
        flagged = key in flagged_track_ids
        if identity.get("mmsi"):
            by_mmsi[str(identity["mmsi"])] = flagged
        for vessel_id in identity["vessel_ids"]:
            by_vessel[str(vessel_id)] = flagged
    return by_mmsi, by_vessel


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def ensure_correlation_tables(db_path: Path) -> None:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(db_path, timeout=30.0) as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS sar_correlations (
                id TEXT PRIMARY KEY,
                sar_analysis_id TEXT NOT NULL,
                ais_source_type TEXT NOT NULL,
                ais_dataset_id TEXT,
                distance_tolerance_km REAL NOT NULL,
                time_tolerance_minutes REAL NOT NULL,
                summary_json TEXT NOT NULL,
                unmatched_ais_json TEXT NOT NULL DEFAULT '[]',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS sar_correlation_items (
                id TEXT PRIMARY KEY,
                correlation_run_id TEXT NOT NULL,
                sar_analysis_id TEXT NOT NULL,
                detection_id TEXT NOT NULL,
                detection_confidence REAL NOT NULL,
                latitude REAL,
                longitude REAL,
                matched_ais_record_id TEXT,
                matched_vessel_id TEXT,
                matched_mmsi TEXT,
                matched_vessel_name TEXT,
                classification TEXT NOT NULL,
                match_confidence REAL NOT NULL,
                distance_km REAL,
                time_delta_minutes REAL,
                inside_mpa INTEGER NOT NULL DEFAULT 0,
                near_mpa INTEGER NOT NULL DEFAULT 0,
                mpa_name TEXT,
                nearest_mpa_name TEXT,
                mpa_distance_km REAL,
                mpa_explanation TEXT,
                linked_behavioral_flag INTEGER NOT NULL DEFAULT 0,
                linked_disabling_risk REAL,
                reason TEXT NOT NULL,
                created_at TEXT NOT NULL,
                FOREIGN KEY (correlation_run_id) REFERENCES sar_correlations(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_corr_items_run
                ON sar_correlation_items(correlation_run_id);
            CREATE INDEX IF NOT EXISTS idx_corr_runs_sar
                ON sar_correlations(sar_analysis_id, created_at DESC);
            """
        )


def run_backend_correlation(
    db_path: Path,
    *,
    sar_analysis_id: str,
    ais_dataset_id: str | None = None,
    distance_tolerance_km: float = 15.0,
    time_tolerance_minutes: float = 120.0,
    mpa_buffer_km: float = 25.0,
    mpa_service: MpaCatalogService | None = None,
    create_alerts: bool = True,
) -> dict[str, Any]:
    """Run server-side spatial-temporal correlation, persist to SQLite, and emit deduplicated SAR alerts."""
    ensure_correlation_tables(db_path)

    with sqlite3.connect(db_path, timeout=30.0) as conn:
        conn.row_factory = sqlite3.Row
        sar_row = conn.execute(
            "SELECT * FROM sar_analyses WHERE id = ?",
            (sar_analysis_id,),
        ).fetchone()
        if not sar_row:
            raise KeyError(f"SAR analysis '{sar_analysis_id}' not found.")

        detections = json.loads(sar_row["detections_json"])
        bounds = json.loads(sar_row["bounds_json"]) if sar_row["bounds_json"] else None
        acq_ts = sar_row["acquisition_timestamp"]

        ais_source_label = "active_vessels"
        ais_rows: list[dict[str, Any]] = []
        if ais_dataset_id:
            ds_row = conn.execute(
                "SELECT * FROM ais_datasets WHERE id = ?",
                (ais_dataset_id,),
            ).fetchone()
            if not ds_row:
                raise KeyError(f"AIS dataset '{ais_dataset_id}' not found.")
            ais_source_label = f"archive_csv:{ds_row['name']}"
            raw_ais = conn.execute(
                "SELECT * FROM ais_archive_records WHERE dataset_id = ? ORDER BY row_index ASC",
                (ais_dataset_id,),
            ).fetchall()
            for r in raw_ais:
                ais_rows.append(
                    {
                        "record_id": r["id"],
                        "vessel_id": None,
                        "mmsi": r["mmsi"],
                        "vessel_name": r["vessel_name"] or r["mmsi"] or f"AIS Row {r['row_index']}",
                        "latitude": float(r["latitude"]),
                        "longitude": float(r["longitude"]),
                        "observed_at": r["observed_at"],
                        "speed_knots": r["speed_knots"],
                        "course_deg": r["course_deg"],
                        "synthetic": bool(r["synthetic"]),
                    }
                )
        else:
            raw_vessels = conn.execute(
                "SELECT * FROM vessel_observations ORDER BY observed_at DESC"
            ).fetchall()
            for v in raw_vessels:
                ais_rows.append(
                    {
                        "record_id": None,
                        "vessel_id": v["id"],
                        "mmsi": v["mmsi"],
                        "vessel_name": v["name"] or v["id"],
                        "latitude": float(v["latitude"]),
                        "longitude": float(v["longitude"]),
                        "observed_at": v["observed_at"],
                        "speed_knots": v["speed_knots"],
                        "course_deg": v["course_deg"],
                        "synthetic": bool(v["synthetic"]),
                    }
                )

    timed_ais = [a for a in ais_rows if a.get("observed_at")]
    ais_rule_by_mmsi, ais_rule_by_vessel = _ais_rule_flag_maps(timed_ais)

    def _rules_for(record: dict[str, Any]) -> bool:
        mmsi = str(record.get("mmsi") or "").strip()
        vessel_id = str(record.get("vessel_id") or "").strip()
        return bool(
            (ais_rule_by_mmsi.get(mmsi, False) if mmsi else False)
            or (ais_rule_by_vessel.get(vessel_id, False) if vessel_id else False)
        )

    run_id = f"corr-{uuid.uuid4().hex[:12]}"
    created_at = _utc_now_iso()

    matched_ais_keys: set[str] = set()
    items: list[dict[str, Any]] = []
    alerts_to_upsert: list[dict[str, Any]] = []

    for det in detections:
        det_id = str(det.get("id"))
        det_conf = float(det.get("confidence", 0.0))
        lat = det.get("latitude")
        lon = det.get("longitude")
        mpa_info = (
            mpa_service.check_point(lat, lon, buffer_km=mpa_buffer_km)
            if mpa_service is not None
            else {
                "available": False,
                "inside_mpa": False,
                "near_mpa": False,
                "mpa_name": None,
                "nearest_mpa_name": None,
                "distance_km": None,
                "explanation": None,
            }
        )

        matched_ais_record_id = None
        matched_vessel_id = None
        matched_mmsi = None
        matched_vessel_name = None
        distance_km = None
        time_delta_min = None
        linked_behavioral_flag = False
        linked_disabling_risk = None

        if lat is None or lon is None:
            classification = "Insufficient Data"
            match_conf = 0.0
            reason = "SAR detection lacks geographic coordinates (upload lacked GeoTIFF bounds or scene bounding box)."
        elif not acq_ts or _time_delta(acq_ts, acq_ts) is None:
            classification = "Insufficient Data"
            match_conf = 0.0
            reason = "SAR acquisition timestamp is missing or invalid; temporal alignment with AIS cannot be verified."
        elif not timed_ais:
            classification = "Insufficient Data"
            match_conf = 0.0
            reason = "No timestamped AIS observations exist in the selected AIS dataset to evaluate correlation."
        else:
            candidates = []
            nearest_any = None
            for a in timed_ais:
                d_km = haversine_km(float(lat), float(lon), a["latitude"], a["longitude"])
                t_min = _time_delta(acq_ts, a["observed_at"])
                if t_min is None:
                    continue
                if nearest_any is None or d_km < nearest_any[0]:
                    nearest_any = (d_km, t_min, a)
                if d_km <= distance_tolerance_km and t_min <= time_tolerance_minutes:
                    score = (d_km / max(distance_tolerance_km, 0.1)) + (t_min / max(time_tolerance_minutes, 1.0))
                    candidates.append((score, d_km, t_min, a))

            if candidates:
                _, best_d, best_t, best_a = min(candidates, key=lambda x: x[0])
                classification = "Matched (Consistent)"
                match_conf = round(
                    max(
                        0.0,
                        min(
                            1.0,
                            1.0
                            - 0.5 * (best_d / max(distance_tolerance_km, 0.1))
                            - 0.5 * (best_t / max(time_tolerance_minutes, 1.0)),
                        ),
                    ),
                    4,
                )
                matched_ais_record_id = best_a.get("record_id")
                matched_vessel_id = best_a.get("vessel_id")
                matched_mmsi = best_a.get("mmsi")
                matched_vessel_name = best_a.get("vessel_name")
                distance_km = round(best_d, 3)
                time_delta_min = round(best_t, 2)
                matched_key = str(matched_ais_record_id or matched_vessel_id or matched_mmsi or matched_vessel_name)
                matched_ais_keys.add(matched_key)

                # A linked AIS rule flag is contextual evidence only, not proof of intent.
                linked_behavioral_flag = _rules_for(best_a)

                extra_cand_note = (
                    f" ({len(candidates)} candidate AIS records fell within tolerance)"
                    if len(candidates) > 1
                    else ""
                )
                reason = (
                    f"Consistent with AIS report '{matched_vessel_name}'"
                    f"{f' (MMSI {matched_mmsi})' if matched_mmsi else ''} within {distance_km:.2f} km "
                    f"and {time_delta_min:.1f} min{extra_cand_note}. Spatial-temporal proximity supports consistency but does not prove vessel identity."
                )
                if (
                    create_alerts
                    and (mpa_info.get("inside_mpa") or mpa_info.get("near_mpa"))
                    and mpa_info.get("mpa_name")
                ):
                    mpa_rev_id = f"rev-mpa-{sar_analysis_id}-{det_id}"
                    dist_desc = (
                        "inside"
                        if mpa_info.get("inside_mpa")
                        else f"within {mpa_info.get('distance_km')} km of"
                    )
                    alerts_to_upsert.append(
                        {
                            "id": mpa_rev_id,
                            "vessel_id": matched_vessel_id,
                            "kind": "other",
                            "summary": (
                                f"MPA contextual proximity: SAR detection {det_id} "
                                f"(matched AIS '{matched_vessel_name}') {dist_desc} MPA '{mpa_info['mpa_name']}'."
                            ),
                            "confidence": None,
                            "observed_at": acq_ts,
                            "source": f"MPA Proximity Check ({sar_row['filename']})",
                            "evidence_refs": [
                                f"sar_analysis:{sar_analysis_id}",
                                f"sar_detection:{det_id}",
                                f"correlation_run:{run_id}",
                                f"mpa:{mpa_info['mpa_name']}",
                            ],
                            "synthetic": bool(all(a.get("synthetic", False) for a in timed_ais) if timed_ais else False),
                            "sar_analysis_id": sar_analysis_id,
                            "sar_detection_id": det_id,
                            "correlation_run_id": run_id,
                            "ais_dataset_id": ais_dataset_id,
                            "mpa_name": mpa_info.get("mpa_name"),
                            "latitude": float(lat),
                            "longitude": float(lon),
                        }
                    )
            else:
                classification = "Unmatched SAR (Potential AIS-Dark)"
                match_conf = round(min(0.95, max(0.35, det_conf)), 4)
                nearest_note = ""
                if nearest_any is not None:
                    nd, nt, na = nearest_any
                    distance_km = round(nd, 3)
                    time_delta_min = round(nt, 2)
                    nearest_mmsi_txt = f", MMSI {na['mmsi']}" if na.get("mmsi") else ""
                    nearest_note = (
                        f" Nearest AIS observation ('{na['vessel_name']}'{nearest_mmsi_txt}) "
                        f"was {nd:.1f} km away ({nt:.0f} min offset)."
                    )
                reason = (
                    f"No AIS transmission within {distance_tolerance_km:.1f} km and ±{time_tolerance_minutes:.0f} min."
                    f"{nearest_note} Classified as Potential AIS-Dark Vessel for analyst review — not confirmed evidence of illegal activity."
                )
                if create_alerts:
                    # Link nearby deterministic AIS rule signals as context, never as proof of intent.
                    linked_vid = None
                    if nearest_any is not None and nearest_any[0] <= 50.0:
                        na = nearest_any[2]
                        if _rules_for(na):
                            linked_vid = na.get("vessel_id")
                            linked_behavioral_flag = True

                    mpa_note = (
                        f" Location falls inside MPA '{mpa_info['mpa_name']}'."
                        if mpa_info.get("inside_mpa")
                        else (
                            f" Within {mpa_info['distance_km']:.1f} km of MPA '{mpa_info['mpa_name']}'."
                            if mpa_info.get("near_mpa") and mpa_info.get("mpa_name")
                            else ""
                        )
                    )
                    review_id = f"rev-sar-{sar_analysis_id}-{det_id}"
                    alerts_to_upsert.append(
                        {
                            "id": review_id,
                            "vessel_id": linked_vid,
                            "kind": "inconsistent_observation",
                            "summary": (
                                f"Unmatched SAR bright-target candidate {det_id} on {sar_row['filename']} "
                                f"(relative CFAR score {det_conf:.2f}) at {float(lat):.4f}, {float(lon):.4f}."
                                f"{mpa_note} Potential AIS-dark contact requiring verification."
                            ),
                            "confidence": None,
                            "observed_at": acq_ts,
                            "source": f"SAR-AIS Correlation ({sar_row['filename']})",
                            "evidence_refs": [
                                f"sar_analysis:{sar_analysis_id}",
                                f"sar_detection:{det_id}",
                                f"correlation_run:{run_id}",
                                *(
                                    [f"ais_dataset:{ais_dataset_id}"]
                                    if ais_dataset_id
                                    else ["ais_source:vessel_observations"]
                                ),
                                *([f"mpa:{mpa_info['mpa_name']}"] if mpa_info.get("mpa_name") else []),
                            ],
                            "synthetic": bool(all(a.get("synthetic", False) for a in timed_ais) if timed_ais else False),
                            "sar_analysis_id": sar_analysis_id,
                            "sar_detection_id": det_id,
                            "correlation_run_id": run_id,
                            "ais_dataset_id": ais_dataset_id,
                            "mpa_name": mpa_info.get("mpa_name"),
                            "latitude": float(lat),
                            "longitude": float(lon),
                        }
                    )

        item_id = f"corri-{uuid.uuid4().hex[:12]}"
        items.append(
            {
                "id": item_id,
                "correlation_run_id": run_id,
                "sar_analysis_id": sar_analysis_id,
                "detection_id": det_id,
                "detection_confidence": det_conf,
                "latitude": lat,
                "longitude": lon,
                "matched_ais_record_id": matched_ais_record_id,
                "matched_vessel_id": matched_vessel_id,
                "matched_mmsi": matched_mmsi,
                "matched_vessel_name": matched_vessel_name,
                "classification": classification,
                "match_confidence": match_conf,
                "distance_km": distance_km,
                "time_delta_minutes": time_delta_min,
                "inside_mpa": bool(mpa_info.get("inside_mpa")),
                "near_mpa": bool(mpa_info.get("near_mpa")),
                "mpa_name": mpa_info.get("mpa_name"),
                "nearest_mpa_name": mpa_info.get("nearest_mpa_name"),
                "mpa_distance_km": mpa_info.get("distance_km"),
                "mpa_explanation": mpa_info.get("explanation"),
                "linked_behavioral_flag": linked_behavioral_flag,
                "linked_ais_rule_flag": linked_behavioral_flag,
                "linked_disabling_risk": linked_disabling_risk,
                "reason": reason,
                "created_at": created_at,
            }
        )

    # Identify unmatched AIS observations within scene bounding box & time window (when bounds + timestamp exist)
    unmatched_ais: list[dict[str, Any]] = []
    if bounds and acq_ts:
        for a in timed_ais:
            a_key = str(a.get("record_id") or a.get("vessel_id") or a.get("mmsi") or a.get("vessel_name"))
            if a_key in matched_ais_keys:
                continue
            in_bounds = (
                bounds["minLat"] <= a["latitude"] <= bounds["maxLat"]
                and bounds["minLon"] <= a["longitude"] <= bounds["maxLon"]
            )
            t_min = _time_delta(acq_ts, a["observed_at"])
            if in_bounds and t_min is not None and t_min <= time_tolerance_minutes:
                unmatched_ais.append(
                    {
                        "ais_record_id": a.get("record_id"),
                        "vessel_id": a.get("vessel_id"),
                        "mmsi": a.get("mmsi"),
                        "vessel_name": a.get("vessel_name"),
                        "latitude": a["latitude"],
                        "longitude": a["longitude"],
                        "observed_at": a["observed_at"],
                        "time_delta_minutes": round(t_min, 2),
                        "note": "AIS report inside the SAR scene footprint with no corresponding CFAR candidate. Small targets, sea clutter, image quality, or timing may explain the difference.",
                    }
                )

    summary = {
        "total_detections": len(items),
        "matched_consistent": sum(1 for i in items if i["classification"] == "Matched (Consistent)"),
        "unmatched_potential_dark": sum(
            1 for i in items if i["classification"] == "Unmatched SAR (Potential AIS-Dark)"
        ),
        "insufficient_data": sum(1 for i in items if i["classification"] == "Insufficient Data"),
        "ais_observations_checked": len(ais_rows),
        "unmatched_ais_in_scene_count": len(unmatched_ais),
        "alerts_created_or_updated": len(alerts_to_upsert),
        "mpa_overlap_count": sum(1 for i in items if i["inside_mpa"] or i["near_mpa"]),
        "ais_rule_flagged_matches": sum(1 for i in items if i["linked_behavioral_flag"]),
    }

    with sqlite3.connect(db_path, timeout=30.0) as conn:
        conn.execute(
            """
            INSERT INTO sar_correlations (
                id, sar_analysis_id, ais_source_type, ais_dataset_id,
                distance_tolerance_km, time_tolerance_minutes,
                summary_json, unmatched_ais_json, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                run_id,
                sar_analysis_id,
                ais_source_label,
                ais_dataset_id,
                distance_tolerance_km,
                time_tolerance_minutes,
                json.dumps(summary),
                json.dumps(unmatched_ais),
                created_at,
            ),
        )
        conn.executemany(
            """
            INSERT INTO sar_correlation_items (
                id, correlation_run_id, sar_analysis_id, detection_id,
                detection_confidence, latitude, longitude,
                matched_ais_record_id, matched_vessel_id, matched_mmsi,
                matched_vessel_name, classification, match_confidence,
                distance_km, time_delta_minutes,
                inside_mpa, near_mpa, mpa_name, nearest_mpa_name,
                mpa_distance_km, mpa_explanation,
                linked_behavioral_flag, linked_disabling_risk, reason, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            [
                (
                    i["id"],
                    i["correlation_run_id"],
                    i["sar_analysis_id"],
                    i["detection_id"],
                    i["detection_confidence"],
                    i["latitude"],
                    i["longitude"],
                    i["matched_ais_record_id"],
                    i["matched_vessel_id"],
                    i["matched_mmsi"],
                    i["matched_vessel_name"],
                    i["classification"],
                    i["match_confidence"],
                    i["distance_km"],
                    i["time_delta_minutes"],
                    int(i["inside_mpa"]),
                    int(i["near_mpa"]),
                    i["mpa_name"],
                    i["nearest_mpa_name"],
                    i["mpa_distance_km"],
                    i["mpa_explanation"],
                    int(i["linked_behavioral_flag"]),
                    i["linked_disabling_risk"],
                    i["reason"],
                    i["created_at"],
                )
                for i in items
            ],
        )

        # Deduplicated investigation creation/update for unmatched SAR contacts
        alt_explanations = json.dumps(
            [
                "AIS signal gap or terrestrial/satellite receiver shadow in this zone",
                "AIS dataset covers a non-overlapping timestamp window or subset of vessels",
                "Small vessel, coastal infrastructure, or sea clutter return above threshold",
                "Potential AIS-dark vessel — requires human verification, not confirmed wrongdoing",
            ]
        )
        for alert in alerts_to_upsert:
            existing = conn.execute("SELECT id, status FROM reviews WHERE id = ?", (alert["id"],)).fetchone()
            conn.execute(
                """
                INSERT INTO reviews (
                    id, vessel_id, kind, summary, confidence, observed_at,
                    source, evidence_refs_json, status, synthetic, notes,
                    alternative_explanations_json, created_at, updated_at,
                    source_type, sar_analysis_id, sar_detection_id,
                    correlation_run_id, ais_dataset_id, mpa_name, latitude, longitude
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    vessel_id = excluded.vessel_id,
                    summary = excluded.summary,
                    confidence = excluded.confidence,
                    observed_at = excluded.observed_at,
                    source = excluded.source,
                    evidence_refs_json = excluded.evidence_refs_json,
                    correlation_run_id = excluded.correlation_run_id,
                    ais_dataset_id = excluded.ais_dataset_id,
                    mpa_name = excluded.mpa_name,
                    latitude = excluded.latitude,
                    longitude = excluded.longitude,
                    updated_at = excluded.updated_at
                """,
                (
                    alert["id"],
                    alert["vessel_id"],
                    alert["kind"],
                    alert["summary"],
                    alert["confidence"],
                    alert["observed_at"],
                    alert["source"],
                    json.dumps(alert["evidence_refs"]),
                    "new",
                    int(alert["synthetic"]),
                    "",
                    alt_explanations,
                    created_at,
                    created_at,
                    "sar",
                    alert["sar_analysis_id"],
                    alert["sar_detection_id"],
                    alert["correlation_run_id"],
                    alert["ais_dataset_id"],
                    alert["mpa_name"],
                    alert["latitude"],
                    alert["longitude"],
                ),
            )
            if existing is None:
                conn.execute(
                    """
                    INSERT INTO review_audit_log (review_id, action, status, note, actor, created_at)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (
                        alert["id"],
                        "created_from_sar_correlation",
                        "new",
                        f"Auto-queued from correlation run {run_id} (Potential AIS-Dark detection {alert['sar_detection_id']}).",
                        "correlation_engine",
                        created_at,
                    ),
                )
        conn.commit()

    return {
        "correlation_run_id": run_id,
        "sar_analysis_id": sar_analysis_id,
        "sar_filename": sar_row["filename"],
        "acquisition_timestamp": acq_ts,
        "ais_source_type": ais_source_label,
        "ais_dataset_id": ais_dataset_id,
        "distance_tolerance_km": distance_tolerance_km,
        "time_tolerance_minutes": time_tolerance_minutes,
        "summary": summary,
        "items": items,
        "unmatched_ais_in_scene": unmatched_ais,
        "created_at": created_at,
    }


def list_correlation_runs(
    db_path: Path,
    *,
    sar_analysis_id: str | None = None,
    limit: int = 20,
) -> list[dict[str, Any]]:
    ensure_correlation_tables(db_path)
    sql = """
        SELECT c.*, s.filename AS sar_filename, s.acquisition_timestamp
        FROM sar_correlations c
        LEFT JOIN sar_analyses s ON s.id = c.sar_analysis_id
    """
    params: list[Any] = []
    if sar_analysis_id:
        sql += " WHERE c.sar_analysis_id = ?"
        params.append(sar_analysis_id)
    sql += " ORDER BY c.created_at DESC LIMIT ?"
    params.append(max(1, min(limit, 100)))

    with sqlite3.connect(db_path, timeout=30.0) as conn:
        conn.row_factory = sqlite3.Row
        rows = conn.execute(sql, params).fetchall()
    return [
        {
            "correlation_run_id": r["id"],
            "sar_analysis_id": r["sar_analysis_id"],
            "sar_filename": r["sar_filename"],
            "acquisition_timestamp": r["acquisition_timestamp"],
            "ais_source_type": r["ais_source_type"],
            "ais_dataset_id": r["ais_dataset_id"],
            "distance_tolerance_km": r["distance_tolerance_km"],
            "time_tolerance_minutes": r["time_tolerance_minutes"],
            "summary": json.loads(r["summary_json"]),
            "created_at": r["created_at"],
        }
        for r in rows
    ]


def get_correlation_run(db_path: Path, run_id: str) -> dict[str, Any] | None:
    ensure_correlation_tables(db_path)
    with sqlite3.connect(db_path, timeout=30.0) as conn:
        conn.row_factory = sqlite3.Row
        r = conn.execute(
            """
            SELECT c.*, s.filename AS sar_filename, s.acquisition_timestamp
            FROM sar_correlations c
            LEFT JOIN sar_analyses s ON s.id = c.sar_analysis_id
            WHERE c.id = ?
            """,
            (run_id,),
        ).fetchone()
        if not r:
            return None
        item_rows = conn.execute(
            "SELECT * FROM sar_correlation_items WHERE correlation_run_id = ? ORDER BY detection_id ASC",
            (run_id,),
        ).fetchall()

    return {
        "correlation_run_id": r["id"],
        "sar_analysis_id": r["sar_analysis_id"],
        "sar_filename": r["sar_filename"],
        "acquisition_timestamp": r["acquisition_timestamp"],
        "ais_source_type": r["ais_source_type"],
        "ais_dataset_id": r["ais_dataset_id"],
        "distance_tolerance_km": r["distance_tolerance_km"],
        "time_tolerance_minutes": r["time_tolerance_minutes"],
        "summary": json.loads(r["summary_json"]),
        "unmatched_ais_in_scene": json.loads(r["unmatched_ais_json"]),
        "items": [
            {
                "id": ir["id"],
                "correlation_run_id": ir["correlation_run_id"],
                "sar_analysis_id": ir["sar_analysis_id"],
                "detection_id": ir["detection_id"],
                "detection_confidence": ir["detection_confidence"],
                "latitude": ir["latitude"],
                "longitude": ir["longitude"],
                "matched_ais_record_id": ir["matched_ais_record_id"],
                "matched_vessel_id": ir["matched_vessel_id"],
                "matched_mmsi": ir["matched_mmsi"],
                "matched_vessel_name": ir["matched_vessel_name"],
                "classification": ir["classification"],
                "match_confidence": ir["match_confidence"],
                "distance_km": ir["distance_km"],
                "time_delta_minutes": ir["time_delta_minutes"],
                "inside_mpa": bool(ir["inside_mpa"]),
                "near_mpa": bool(ir["near_mpa"]),
                "mpa_name": ir["mpa_name"],
                "nearest_mpa_name": ir["nearest_mpa_name"],
                "mpa_distance_km": ir["mpa_distance_km"],
                "mpa_explanation": ir["mpa_explanation"],
                "linked_behavioral_flag": bool(ir["linked_behavioral_flag"]),
                "linked_ais_rule_flag": bool(ir["linked_behavioral_flag"]),
                "linked_disabling_risk": ir["linked_disabling_risk"],
                "reason": ir["reason"],
                "created_at": ir["created_at"],
            }
            for ir in item_rows
        ],
        "created_at": r["created_at"],
    }
