"""AIS CSV archive validation, column normalization, deduplication, and SQLite persistence."""

from __future__ import annotations

import csv
import io
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from src.backend.sar_module.ais import ALIASES, _normal, _parse_time

EXTENDED_ALIASES: dict[str, set[str]] = {
    **ALIASES,
    "imo": {"imo", "imo_number"},
    "vessel_type": {"vessel_type", "vessel_class", "shiptype", "ship_type", "type", "category"},
}


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def ensure_ais_archive_tables(db_path: Path) -> None:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(db_path, timeout=30.0) as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS ais_datasets (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                filename TEXT NOT NULL,
                total_rows INTEGER NOT NULL,
                valid_rows INTEGER NOT NULL,
                rejected_rows INTEGER NOT NULL,
                duplicate_rows INTEGER NOT NULL,
                missing_timestamp_count INTEGER NOT NULL,
                detected_columns_json TEXT NOT NULL,
                source TEXT NOT NULL,
                synthetic INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS ais_archive_records (
                id TEXT PRIMARY KEY,
                dataset_id TEXT NOT NULL,
                mmsi TEXT,
                imo TEXT,
                vessel_name TEXT,
                vessel_type TEXT,
                latitude REAL NOT NULL,
                longitude REAL NOT NULL,
                observed_at TEXT,
                speed_knots REAL,
                course_deg REAL,
                row_index INTEGER NOT NULL,
                synthetic INTEGER NOT NULL DEFAULT 0,
                inside_mpa INTEGER NOT NULL DEFAULT 0,
                mpa_name TEXT,
                FOREIGN KEY (dataset_id) REFERENCES ais_datasets(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_ais_archive_dataset
                ON ais_archive_records(dataset_id, observed_at, row_index);
            """
        )


def _normalize_mmsi(raw_val: str | None) -> str | None:
    val = (raw_val or "").strip()
    if not val:
        return None
    if val.endswith(".0") and val[:-2].isdigit():
        val = val[:-2]
    if not val.isdigit() or len(val) < 7 or len(val) > 10:
        raise ValueError(f"invalid MMSI '{val}' (expected 7–10 digits)")
    return val


def parse_and_validate_ais_csv(content: bytes) -> dict[str, Any]:
    """Parse UTF-8 AIS CSV bytes, validate schema/values, and detect duplicate rows."""
    text = content.decode("utf-8-sig")
    reader = csv.DictReader(io.StringIO(text))
    if not reader.fieldnames:
        raise ValueError("CSV file has no header row.")

    normalized_headers = {_normal(h): h for h in reader.fieldnames if h is not None}
    mapped_cols: dict[str, str] = {}
    for canonical, aliases in EXTENDED_ALIASES.items():
        for alias in aliases:
            if alias in normalized_headers:
                mapped_cols[canonical] = normalized_headers[alias]
                break

    if "latitude" not in mapped_cols or "longitude" not in mapped_cols:
        raise ValueError(
            "AIS CSV must contain latitude and longitude columns "
            "(accepted aliases: lat/latitude, lon/lng/longitude)."
        )

    valid_records: list[dict[str, Any]] = []
    errors: list[str] = []
    warnings: list[str] = []
    seen_fingerprints: set[tuple[str, float, float, str]] = set()
    total_rows = 0
    duplicate_rows = 0
    missing_timestamp_count = 0

    for line_no, raw in enumerate(reader, start=2):
        # Skip completely blank lines
        if not any((v or "").strip() for v in raw.values() if v is not None):
            continue
        total_rows += 1
        try:
            lat_raw = (raw.get(mapped_cols["latitude"]) or "").strip()
            lon_raw = (raw.get(mapped_cols["longitude"]) or "").strip()
            if not lat_raw or not lon_raw:
                raise ValueError("missing latitude or longitude")
            lat = float(lat_raw)
            lon = float(lon_raw)
            if not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
                raise ValueError(f"coordinates out of range ({lat}, {lon})")

            mmsi = _normalize_mmsi(raw.get(mapped_cols.get("mmsi", ""), "")) if "mmsi" in mapped_cols else None
            vessel_name = (
                (raw.get(mapped_cols.get("vessel_name", ""), "") or "").strip() or None
                if "vessel_name" in mapped_cols
                else None
            )
            imo = (
                (raw.get(mapped_cols.get("imo", ""), "") or "").strip() or None
                if "imo" in mapped_cols
                else None
            )
            vessel_type = (
                (raw.get(mapped_cols.get("vessel_type", ""), "") or "").strip() or None
                if "vessel_type" in mapped_cols
                else None
            )

            ts_raw = raw.get(mapped_cols.get("observed_at", ""), "") if "observed_at" in mapped_cols else ""
            ts = _parse_time(ts_raw)
            if ts and not ts.endswith("Z") and "+" not in ts:
                ts = ts + "Z"
            if ts_raw and ts_raw.strip() and ts is None:
                raise ValueError(f"unrecognized timestamp '{ts_raw.strip()}'")
            if ts is None:
                missing_timestamp_count += 1
                warnings.append(f"Row {line_no}: timestamp missing; temporal matching will mark Insufficient Data.")

            def _opt_float(key: str, min_v: float, max_v: float) -> float | None:
                if key not in mapped_cols:
                    return None
                s = (raw.get(mapped_cols[key]) or "").strip()
                if not s:
                    return None
                v = float(s)
                if not (min_v <= v <= max_v):
                    raise ValueError(f"{key} value {v} out of valid range [{min_v}, {max_v}]")
                return v

            speed = _opt_float("speed_knots", 0.0, 102.3)
            course = _opt_float("course_deg", 0.0, 360.0)

            fp = (
                mmsi or vessel_name or f"row-{line_no}",
                round(lat, 6),
                round(lon, 6),
                ts or "",
            )
            if fp in seen_fingerprints:
                duplicate_rows += 1
                warnings.append(f"Row {line_no}: duplicate AIS observation skipped ({fp[0]} @ {lat:.4f},{lon:.4f}).")
                continue
            seen_fingerprints.add(fp)

            valid_records.append(
                {
                    "row_index": line_no,
                    "mmsi": mmsi,
                    "imo": imo,
                    "vessel_name": vessel_name,
                    "vessel_type": vessel_type,
                    "latitude": round(lat, 6),
                    "longitude": round(lon, 6),
                    "observed_at": ts,
                    "speed_knots": speed,
                    "course_deg": course,
                }
            )
        except Exception as exc:
            errors.append(f"Row {line_no}: {exc}")

    return {
        "total_rows": total_rows,
        "valid_rows": len(valid_records),
        "rejected_rows": len(errors),
        "duplicate_rows": duplicate_rows,
        "missing_timestamp_count": missing_timestamp_count,
        "detected_columns": mapped_cols,
        "validation_errors": errors,
        "validation_warnings": warnings,
        "records": valid_records,
    }


def persist_ais_dataset(
    db_path: Path,
    *,
    dataset_name: str,
    filename: str,
    source: str,
    synthetic: bool,
    parsed: dict[str, Any],
    mpa_checker: Any = None,
) -> dict[str, Any]:
    """Persist validated AIS dataset summary and deduplicated rows into SQLite."""
    ensure_ais_archive_tables(db_path)
    dataset_id = f"ais-{uuid.uuid4().hex[:12]}"
    created_at = _utc_now_iso()

    import json

    rows_to_insert = []
    for rec in parsed["records"]:
        rec_id = f"aisrec-{uuid.uuid4().hex[:12]}"
        mpa_info = (
            mpa_checker.check_point(rec["latitude"], rec["longitude"])
            if mpa_checker is not None
            else {"inside_mpa": False, "mpa_name": None}
        )
        rows_to_insert.append(
            (
                rec_id,
                dataset_id,
                rec["mmsi"],
                rec["imo"],
                rec["vessel_name"],
                rec["vessel_type"],
                rec["latitude"],
                rec["longitude"],
                rec["observed_at"],
                rec["speed_knots"],
                rec["course_deg"],
                rec["row_index"],
                int(synthetic),
                int(bool(mpa_info.get("inside_mpa"))),
                mpa_info.get("mpa_name"),
            )
        )

    with sqlite3.connect(db_path, timeout=30.0) as conn:
        conn.execute(
            """
            INSERT INTO ais_datasets (
                id, name, filename, total_rows, valid_rows, rejected_rows,
                duplicate_rows, missing_timestamp_count, detected_columns_json,
                source, synthetic, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                dataset_id,
                dataset_name,
                filename,
                parsed["total_rows"],
                parsed["valid_rows"],
                parsed["rejected_rows"],
                parsed["duplicate_rows"],
                parsed["missing_timestamp_count"],
                json.dumps(parsed["detected_columns"]),
                source,
                int(synthetic),
                created_at,
            ),
        )
        conn.executemany(
            """
            INSERT INTO ais_archive_records (
                id, dataset_id, mmsi, imo, vessel_name, vessel_type,
                latitude, longitude, observed_at, speed_knots, course_deg,
                row_index, synthetic, inside_mpa, mpa_name
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            rows_to_insert,
        )
        conn.commit()

    return {
        "dataset_id": dataset_id,
        "name": dataset_name,
        "filename": filename,
        "total_rows": parsed["total_rows"],
        "valid_rows": parsed["valid_rows"],
        "rejected_rows": parsed["rejected_rows"],
        "duplicate_rows": parsed["duplicate_rows"],
        "missing_timestamp_count": parsed["missing_timestamp_count"],
        "detected_columns": parsed["detected_columns"],
        "source": source,
        "synthetic": synthetic,
        "created_at": created_at,
        "validation_errors": parsed["validation_errors"][:100],
        "validation_warnings": parsed["validation_warnings"][:100],
    }


def list_ais_datasets(db_path: Path) -> list[dict[str, Any]]:
    import json

    ensure_ais_archive_tables(db_path)
    with sqlite3.connect(db_path, timeout=30.0) as conn:
        conn.row_factory = sqlite3.Row
        rows = conn.execute(
            "SELECT * FROM ais_datasets ORDER BY created_at DESC"
        ).fetchall()
    return [
        {
            "dataset_id": r["id"],
            "name": r["name"],
            "filename": r["filename"],
            "total_rows": r["total_rows"],
            "valid_rows": r["valid_rows"],
            "rejected_rows": r["rejected_rows"],
            "duplicate_rows": r["duplicate_rows"],
            "missing_timestamp_count": r["missing_timestamp_count"],
            "detected_columns": json.loads(r["detected_columns_json"]),
            "source": r["source"],
            "synthetic": bool(r["synthetic"]),
            "created_at": r["created_at"],
        }
        for r in rows
    ]


def get_ais_dataset_records(db_path: Path, dataset_id: str, limit: int = 1000) -> tuple[dict[str, Any] | None, list[dict[str, Any]]]:
    import json

    ensure_ais_archive_tables(db_path)
    with sqlite3.connect(db_path, timeout=30.0) as conn:
        conn.row_factory = sqlite3.Row
        ds = conn.execute("SELECT * FROM ais_datasets WHERE id = ?", (dataset_id,)).fetchone()
        if not ds:
            return None, []
        recs = conn.execute(
            """
            SELECT * FROM ais_archive_records
            WHERE dataset_id = ?
            ORDER BY row_index ASC
            LIMIT ?
            """,
            (dataset_id, max(1, min(limit, 5000))),
        ).fetchall()
    return (
        {
            "dataset_id": ds["id"],
            "name": ds["name"],
            "filename": ds["filename"],
            "total_rows": ds["total_rows"],
            "valid_rows": ds["valid_rows"],
            "rejected_rows": ds["rejected_rows"],
            "duplicate_rows": ds["duplicate_rows"],
            "missing_timestamp_count": ds["missing_timestamp_count"],
            "detected_columns": json.loads(ds["detected_columns_json"]),
            "source": ds["source"],
            "synthetic": bool(ds["synthetic"]),
            "created_at": ds["created_at"],
        },
        [
            {
                "id": r["id"],
                "dataset_id": r["dataset_id"],
                "mmsi": r["mmsi"],
                "imo": r["imo"],
                "vessel_name": r["vessel_name"],
                "vessel_type": r["vessel_type"],
                "latitude": r["latitude"],
                "longitude": r["longitude"],
                "observed_at": r["observed_at"],
                "speed_knots": r["speed_knots"],
                "course_deg": r["course_deg"],
                "row_index": r["row_index"],
                "synthetic": bool(r["synthetic"]),
                "inside_mpa": bool(r["inside_mpa"]),
                "mpa_name": r["mpa_name"],
            }
            for r in recs
        ],
    )
