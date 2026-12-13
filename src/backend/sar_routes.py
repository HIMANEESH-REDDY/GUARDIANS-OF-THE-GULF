"""FastAPI routes for deterministic SAR candidate extraction and scene-quality assessment."""

from __future__ import annotations

import hashlib
import json
import logging
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile, status
from fastapi.responses import FileResponse

from src.backend.config import Settings
from src.backend.correlation_service import ensure_correlation_tables, list_correlation_runs
from src.backend.security import safe_child_path, validate_sar_upload
from src.backend.sar_detector import (
    SarCfarInferenceService,
    extract_geotiff_bounds,
)
from src.ml.sar_quality import validate_scene_features

logger = logging.getLogger(__name__)

sar_router = APIRouter(prefix="/api/sar", tags=["SAR Candidate Detection & Quality"])

ALLOWED_SAR_EXTENSIONS = {".tif", ".tiff", ".png", ".jpg", ".jpeg", ".webp"}


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _ensure_sar_table(db_path: Path) -> None:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(db_path, timeout=30.0) as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS sar_analyses (
                id TEXT PRIMARY KEY,
                filename TEXT NOT NULL,
                file_format TEXT NOT NULL,
                file_size_bytes INTEGER NOT NULL,
                sha256 TEXT NOT NULL,
                width INTEGER NOT NULL,
                height INTEGER NOT NULL,
                acquisition_timestamp TEXT,
                region TEXT,
                source TEXT,
                bounds_json TEXT,
                georeferenced INTEGER NOT NULL DEFAULT 0,
                status TEXT NOT NULL,
                number_of_detections INTEGER NOT NULL,
                detections_json TEXT NOT NULL,
                model_info_json TEXT NOT NULL,
                stored_path TEXT NOT NULL,
                preview_path TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
            """
        )
        conn.commit()


def _parse_bounds(raw: str | None) -> dict[str, float] | None:
    if not raw or not raw.strip():
        return None
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Geographic bounds must be valid JSON.",
        ) from exc

    required = ("minLat", "minLon", "maxLat", "maxLon")
    if not isinstance(parsed, dict) or any(k not in parsed for k in required):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Bounds JSON must contain minLat, minLon, maxLat, and maxLon.",
        )
    try:
        min_lat = float(parsed["minLat"])
        min_lon = float(parsed["minLon"])
        max_lat = float(parsed["maxLat"])
        max_lon = float(parsed["maxLon"])
    except (TypeError, ValueError) as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Geographic bounds values must be numeric.",
        ) from exc

    if not (-90.0 <= min_lat < max_lat <= 90.0) or not (-180.0 <= min_lon < max_lon <= 180.0):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Bounds must satisfy -90 <= minLat < maxLat <= 90 and -180 <= minLon < maxLon <= 180.",
        )
    return {
        "minLat": min_lat,
        "minLon": min_lon,
        "maxLat": max_lat,
        "maxLon": max_lon,
    }


def _get_sar_state(request: Request) -> tuple[Settings, SarCfarInferenceService]:
    settings: Settings = request.app.state.settings
    sar_service: SarCfarInferenceService = request.app.state.sar_service
    return settings, sar_service


@sar_router.get("/metrics")
def get_sar_metrics(request: Request) -> dict[str, Any]:
    """Return deterministic SAR detector metadata; no trained weights or model metrics are loaded."""
    _, sar_service = _get_sar_state(request)
    quality_service = getattr(request.app.state, "sar_quality_service", None)
    return {
        "model_info": sar_service.get_info(),
        "scene_quality_engine": quality_service.get_status() if quality_service else None,
        "metrics": {},
        "validation_note": (
            "Candidate extraction and scene-quality rules are experimental. Evaluate against "
            "labelled SAR scenes and reviewed metadata before operational use."
        ),
    }


@sar_router.get("/analyses")
def list_sar_analyses(request: Request, limit: int = 25) -> dict[str, Any]:
    """Return persisted SAR analysis runs from SQLite."""
    settings, _ = _get_sar_state(request)
    _ensure_sar_table(settings.sqlite_path)
    with sqlite3.connect(settings.sqlite_path, timeout=30.0) as conn:
        conn.row_factory = sqlite3.Row
        rows = conn.execute(
            """
            SELECT id, filename, file_format, file_size_bytes, width, height,
                   acquisition_timestamp, region, source, bounds_json, georeferenced,
                   status, number_of_detections, detections_json, model_info_json, created_at
            FROM sar_analyses
            ORDER BY created_at DESC
            LIMIT ?
            """,
            (max(1, min(limit, 100)),),
        ).fetchall()
    items = [
        {
            "analysis_id": r["id"],
            "filename": r["filename"],
            "file_format": r["file_format"],
            "file_size_bytes": r["file_size_bytes"],
            "image_width": r["width"],
            "image_height": r["height"],
            "acquisition_timestamp": r["acquisition_timestamp"],
            "region": r["region"],
            "source": r["source"],
            "geographic_bounds": json.loads(r["bounds_json"]) if r["bounds_json"] else None,
            "georeferenced": bool(r["georeferenced"]),
            "status": r["status"],
            "number_of_detections": r["number_of_detections"],
            "detections": json.loads(r["detections_json"]),
            "model_info": json.loads(r["model_info_json"]),
            "preview_image_url": f"/api/sar/analyses/{r['id']}/preview",
            "message": (
                f"Persisted SAR analysis ({r['number_of_detections']} detection(s), status: {r['status']})."
            ),
            "created_at": r["created_at"],
        }
        for r in rows
    ]
    return {"count": len(items), "analyses": items}


@sar_router.get("/analyses/{analysis_id}")
def get_sar_analysis_detail(analysis_id: str, request: Request) -> dict[str, Any]:
    """Return full details of a persisted SAR analysis run and any linked correlation runs."""
    settings, _ = _get_sar_state(request)
    _ensure_sar_table(settings.sqlite_path)
    ensure_correlation_tables(settings.sqlite_path)
    with sqlite3.connect(settings.sqlite_path, timeout=30.0) as conn:
        conn.row_factory = sqlite3.Row
        r = conn.execute(
            """
            SELECT id, filename, file_format, file_size_bytes, width, height,
                   acquisition_timestamp, region, source, bounds_json, georeferenced,
                   status, number_of_detections, detections_json, model_info_json, created_at
            FROM sar_analyses WHERE id = ?
            """,
            (analysis_id,),
        ).fetchone()
    if not r:
        raise HTTPException(status_code=404, detail="SAR analysis not found.")
    correlations = list_correlation_runs(settings.sqlite_path, sar_analysis_id=analysis_id, limit=10)
    return {
        "analysis_id": r["id"],
        "filename": r["filename"],
        "file_format": r["file_format"],
        "file_size_bytes": r["file_size_bytes"],
        "image_width": r["width"],
        "image_height": r["height"],
        "acquisition_timestamp": r["acquisition_timestamp"],
        "region": r["region"],
        "source": r["source"],
        "geographic_bounds": json.loads(r["bounds_json"]) if r["bounds_json"] else None,
        "georeferenced": bool(r["georeferenced"]),
        "status": r["status"],
        "number_of_detections": r["number_of_detections"],
        "detections": json.loads(r["detections_json"]),
        "model_info": json.loads(r["model_info_json"]),
        "preview_image_url": f"/api/sar/analyses/{r['id']}/preview",
        "created_at": r["created_at"],
        "correlations": correlations,
    }


@sar_router.get("/analyses/{analysis_id}/preview")
def get_sar_preview(analysis_id: str, request: Request):
    """Serve stretched 8-bit PNG preview for an uploaded SAR scene."""
    settings, _ = _get_sar_state(request)
    _ensure_sar_table(settings.sqlite_path)
    with sqlite3.connect(settings.sqlite_path, timeout=30.0) as conn:
        conn.row_factory = sqlite3.Row
        row = conn.execute(
            "SELECT preview_path FROM sar_analyses WHERE id = ?", (analysis_id,)
        ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="SAR analysis not found.")
    sar_dir = (settings.uploads_dir / "sar_analyses").resolve()
    preview_path = Path(row["preview_path"]).resolve()
    if not preview_path.is_relative_to(sar_dir) or not preview_path.exists():
        raise HTTPException(status_code=404, detail="Preview image file is missing.")
    return FileResponse(preview_path, media_type="image/png")


@sar_router.post("/analyze")
async def analyze_sar_image(
    request: Request,
    file: UploadFile = File(...),
    acquisition_timestamp: str | None = Form(default=None),
    region: str | None = Form(default=None),
    source: str | None = Form(default=None),
    bounds: str | None = Form(default=None),
    sigma_threshold: float = Form(default=3.8),
    quality_features: str | None = Form(default=None),
) -> dict[str, Any]:
    """Validate SAR imagery, generate deterministic bright-target candidates, and persist evidence."""
    settings, sar_service = _get_sar_state(request)
    limiter = getattr(request.app.state, "rate_limiter", None)
    if limiter is not None:
        limiter.check(request, "sar_analyze")

    content = await file.read(settings.max_upload_bytes + 1)
    await file.close()
    filename, suffix = validate_sar_upload(
        file.filename,
        file.content_type,
        content,
        ALLOWED_SAR_EXTENSIONS,
        settings.max_upload_bytes,
    )

    if acquisition_timestamp and acquisition_timestamp.strip():
        try:
            datetime.fromisoformat(acquisition_timestamp.strip().replace("Z", "+00:00"))
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Invalid acquisition_timestamp; expected ISO 8601 format.",
            ) from exc

    parsed_bounds = _parse_bounds(bounds)
    parsed_quality_features: dict[str, Any] | None = None
    if quality_features and quality_features.strip():
        try:
            parsed_quality_features = json.loads(quality_features)
            if not isinstance(parsed_quality_features, dict):
                raise ValueError("Scene quality features must be a JSON object.")
            parsed_quality_features = validate_scene_features(parsed_quality_features)
        except (json.JSONDecodeError, ValueError) as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Invalid scene quality metadata: {exc}",
            ) from exc
    if not (1.5 <= sigma_threshold <= 12.0):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="CFAR sigma_threshold must be between 1.5 and 12.0.",
        )

    analysis_id = f"sar-{uuid.uuid4().hex[:12]}"
    sar_dir = settings.uploads_dir / "sar_analyses"
    stored_path = safe_child_path(sar_dir, f"{analysis_id}{suffix}")
    preview_path = safe_child_path(sar_dir, f"{analysis_id}_preview.png")
    stored_path.write_bytes(content)

    sha256 = hashlib.sha256(content).hexdigest()

    try:
        geotiff_bounds, tiff_meta = extract_geotiff_bounds(stored_path)
        resolved_bounds = parsed_bounds or geotiff_bounds

        detections, width, height = sar_service.predict_image(
            stored_path,
            preview_out=preview_path,
            bounds=resolved_bounds,
            sigma_threshold=sigma_threshold,
        )
        quality_service = getattr(request.app.state, "sar_quality_service", None)
        scene_quality = (
            quality_service.assess_file(
                stored_path,
                metadata_features=parsed_quality_features,
                acquisition_timestamp=acquisition_timestamp,
            )
            if quality_service is not None
            else None
        )
        if scene_quality is not None:
            assessment_id = f"sqa-{uuid.uuid4().hex[:12]}"
            review_id = f"sqr-{uuid.uuid4().hex[:12]}"
            scene_quality["assessment_id"] = assessment_id
            scene_quality["review_id"] = review_id if scene_quality.get("review_required") else None
            scene_quality["assessed_at"] = _utc_now_iso()
            quality_repository = getattr(request.app.state, "sar_quality_repository", None)
            if quality_repository is not None:
                try:
                    quality_repository.create_assessment(
                        assessment_id=assessment_id,
                        review_id=review_id,
                        scene_token_sha256=sha256,
                        features=scene_quality.get("features", {}),
                        assessment=scene_quality,
                    )
                except Exception:
                    # Preserve the SAR detection result while making failed QA persistence explicit.
                    scene_quality["quality_flags"] = sorted(
                        set(scene_quality.get("quality_flags", []) + ["assessment_persistence_failed"])
                    )
                    scene_quality["review_required"] = True
                    scene_quality["human_review_required"] = True
                    scene_quality["recommended_action"] = "manual_scene_quality_review"
                    scene_quality["persistence_status"] = "failed"
            else:
                scene_quality["persistence_status"] = "unavailable"
            if scene_quality.get("persistence_status") is None:
                scene_quality["persistence_status"] = "saved"
    except Exception as exc:
        logger.exception("SAR image preprocessing or deterministic inference failed")
        stored_path.unlink(missing_ok=True)
        preview_path.unlink(missing_ok=True)
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="SAR image preprocessing or deterministic inference failed.",
        ) from exc

    has_geo = resolved_bounds is not None
    if len(detections) == 0:
        analysis_status = "no_detections"
        message = (
            "Adaptive CFAR candidate extraction completed: no bright-target candidates "
            f"exceeded the configured {sigma_threshold:.1f} sigma threshold."
        )
    elif not has_geo:
        analysis_status = "missing_metadata"
        message = (
            f"Adaptive CFAR produced {len(detections)} bright-target candidate(s), "
            "but geographic bounds are missing for latitude/longitude projection."
        )
    else:
        analysis_status = "completed"
        message = (
            f"Adaptive CFAR candidate extraction completed: {len(detections)} candidate(s) "
            f"on {width}×{height} scene. Candidates are not confirmed vessels."
        )

    mpa_service = getattr(request.app.state, "mpa_service", None)
    detections_payload = []
    for d in detections:
        mpa_info = (
            mpa_service.check_point(d.latitude, d.longitude)
            if mpa_service is not None and d.latitude is not None and d.longitude is not None
            else {}
        )
        detections_payload.append(
            {
                "id": d.id,
                "confidence": d.confidence,
                "bbox": d.bbox_xywh,
                "pixel_x": d.pixel_x,
                "pixel_y": d.pixel_y,
                "latitude": d.latitude,
                "longitude": d.longitude,
                "label": d.label,
                "notes": (
                    "Deterministic bright-target candidate from local-background CFAR-like processing. "
                    "Not a confirmed ship; the relative score is not a calibrated probability."
                ),
                "inside_mpa": bool(mpa_info.get("inside_mpa", False)),
                "near_mpa": bool(mpa_info.get("near_mpa", False)),
                "mpa_name": mpa_info.get("mpa_name"),
                "nearest_mpa_name": mpa_info.get("nearest_mpa_name"),
                "mpa_distance_km": mpa_info.get("distance_km"),
            }
        )
    model_info = sar_service.get_info()
    model_info["scene_quality"] = scene_quality
    created_at = _utc_now_iso()

    _ensure_sar_table(settings.sqlite_path)
    with sqlite3.connect(settings.sqlite_path, timeout=30.0) as conn:
        conn.execute(
            """
            INSERT INTO sar_analyses (
                id, filename, file_format, file_size_bytes, sha256,
                width, height, acquisition_timestamp, region, source,
                bounds_json, georeferenced, status, number_of_detections,
                detections_json, model_info_json, stored_path, preview_path, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                analysis_id,
                filename,
                suffix.lstrip(".").upper(),
                len(content),
                sha256,
                width,
                height,
                acquisition_timestamp.strip() if acquisition_timestamp else None,
                region.strip() if region else None,
                source.strip() if source else None,
                json.dumps(resolved_bounds) if resolved_bounds else None,
                int(has_geo),
                analysis_status,
                len(detections_payload),
                json.dumps(detections_payload),
                json.dumps(model_info),
                str(stored_path),
                str(preview_path),
                created_at,
            ),
        )
        conn.commit()

    return {
        "analysis_id": analysis_id,
        "status": analysis_status,
        "number_of_detections": len(detections_payload),
        "detections": detections_payload,
        "image_width": width,
        "image_height": height,
        "preview_image_url": f"/api/sar/analyses/{analysis_id}/preview",
        "geographic_bounds": resolved_bounds,
        "tiff_metadata": tiff_meta,
        "model_info": model_info,
        "scene_quality": scene_quality,
        "message": message,
    }
