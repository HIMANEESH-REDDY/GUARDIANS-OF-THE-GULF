"""FastAPI routes for AIS CSV archive ingestion, backend SAR-AIS correlation, MPA checks, and reports."""

from __future__ import annotations

import json
import sqlite3
from typing import Any, Literal

from fastapi import APIRouter, File, Form, HTTPException, Query, Request, UploadFile, status
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field

from src.backend.ais_ingestion import (
    ensure_ais_archive_tables,
    get_ais_dataset_records,
    list_ais_datasets,
    parse_and_validate_ais_csv,
    persist_ais_dataset,
)
from src.backend.config import Settings
from src.backend.correlation_service import (
    ensure_correlation_tables,
    get_correlation_run,
    list_correlation_runs,
    run_backend_correlation,
)
from src.backend.mpa import MpaCatalogService
from src.backend.reporting import (
    build_combined_report_payload,
    render_report_csv,
    render_report_text,
)
from src.backend.repository import MaritimeRepository
from src.backend.security import SlidingWindowRateLimiter, sanitize_filename, validate_csv_upload

fusion_router = APIRouter(prefix="/api", tags=["SAR-AIS Fusion, MPA & Reports"])


class BackendCorrelateRequest(BaseModel):
    sar_analysis_id: str = Field(..., min_length=1, max_length=100)
    ais_dataset_id: str | None = Field(default=None, max_length=100)
    distance_tolerance_km: float = Field(default=15.0, gt=0.1, le=500.0)
    time_tolerance_minutes: float = Field(default=120.0, gt=1.0, le=10080.0)
    mpa_buffer_km: float = Field(default=25.0, ge=0.0, le=250.0)
    create_alerts: bool = True


class MpaPointItem(BaseModel):
    id: str = Field(..., min_length=1, max_length=120)
    latitude: float = Field(..., ge=-90.0, le=90.0)
    longitude: float = Field(..., ge=-180.0, le=180.0)


class MpaCheckRequest(BaseModel):
    points: list[MpaPointItem] = Field(..., min_length=1, max_length=2000)
    buffer_km: float = Field(default=25.0, ge=0.0, le=250.0)


def _get_ctx(
    request: Request,
) -> tuple[Settings, MaritimeRepository, MpaCatalogService, SlidingWindowRateLimiter]:
    settings: Settings = request.app.state.settings
    repo: MaritimeRepository = request.app.state.repository
    mpa_service: MpaCatalogService = request.app.state.mpa_service
    limiter: SlidingWindowRateLimiter = request.app.state.rate_limiter
    return settings, repo, mpa_service, limiter


# ---------------- AIS CSV Archive Ingestion ----------------


@fusion_router.post("/ais/datasets/preview")
async def preview_ais_csv(
    request: Request,
    file: UploadFile = File(...),
) -> dict[str, Any]:
    """Validate and preview an AIS CSV file without persisting rows."""
    settings, _, _, limiter = _get_ctx(request)
    limiter.check(request, "ais_preview")
    content = await file.read(settings.max_upload_bytes + 1)
    safe_name = validate_csv_upload(file.filename, content, settings.max_upload_bytes)
    try:
        parsed = parse_and_validate_ais_csv(content)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc

    return {
        "filename": safe_name,
        "total_rows": parsed["total_rows"],
        "valid_rows": parsed["valid_rows"],
        "rejected_rows": parsed["rejected_rows"],
        "duplicate_rows": parsed["duplicate_rows"],
        "missing_timestamp_count": parsed["missing_timestamp_count"],
        "detected_columns": parsed["detected_columns"],
        "validation_errors": parsed["validation_errors"][:100],
        "validation_warnings": parsed["validation_warnings"][:100],
        "preview_rows": parsed["records"][:25],
    }


@fusion_router.post("/ais/datasets/import")
async def import_ais_csv(
    request: Request,
    file: UploadFile = File(...),
    dataset_name: str | None = Form(default=None),
    source: str = Form(default="Historical AIS CSV Upload"),
    synthetic: bool = Form(default=False),
) -> dict[str, Any]:
    """Validate, deduplicate, check MPA overlap, and persist an AIS CSV dataset to SQLite."""
    settings, _, mpa_service, limiter = _get_ctx(request)
    limiter.check(request, "ais_import")
    content = await file.read(settings.max_upload_bytes + 1)
    safe_name = validate_csv_upload(file.filename, content, settings.max_upload_bytes)
    try:
        parsed = parse_and_validate_ais_csv(content)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc

    if parsed["valid_rows"] == 0:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="AIS CSV contained 0 valid rows after schema validation.",
        )

    clean_name = (dataset_name or "").strip()[:120] or safe_name
    clean_source = source.strip()[:120] or "Historical AIS CSV Upload"
    result = persist_ais_dataset(
        settings.sqlite_path,
        dataset_name=clean_name,
        filename=safe_name,
        source=clean_source,
        synthetic=synthetic,
        parsed=parsed,
        mpa_checker=mpa_service,
    )
    _, preview_records = get_ais_dataset_records(settings.sqlite_path, result["dataset_id"], limit=50)
    return {**result, "records_preview": preview_records}


@fusion_router.get("/ais/datasets")
def get_ais_datasets(request: Request) -> dict[str, Any]:
    settings, _, _, _ = _get_ctx(request)
    items = list_ais_datasets(settings.sqlite_path)
    return {"count": len(items), "datasets": items}


@fusion_router.get("/ais/datasets/{dataset_id}/records")
def get_ais_dataset_detail(
    dataset_id: str,
    request: Request,
    limit: int = Query(default=500, ge=1, le=5000),
) -> dict[str, Any]:
    settings, _, _, _ = _get_ctx(request)
    ds, recs = get_ais_dataset_records(settings.sqlite_path, dataset_id, limit=limit)
    if ds is None:
        raise HTTPException(status_code=404, detail="AIS dataset not found.")
    return {"dataset": ds, "count": len(recs), "records": recs}


# ---------------- SAR-AIS Backend Correlation ----------------


@fusion_router.post("/sar/correlate")
def correlate_sar_with_ais(payload: BackendCorrelateRequest, request: Request) -> dict[str, Any]:
    """Execute backend spatial-temporal SAR-AIS correlation, persist results, and queue SAR alerts."""
    settings, _, mpa_service, limiter = _get_ctx(request)
    limiter.check(request, "sar_correlate")
    try:
        return run_backend_correlation(
            settings.sqlite_path,
            sar_analysis_id=payload.sar_analysis_id,
            ais_dataset_id=payload.ais_dataset_id,
            distance_tolerance_km=payload.distance_tolerance_km,
            time_tolerance_minutes=payload.time_tolerance_minutes,
            mpa_buffer_km=payload.mpa_buffer_km,
            mpa_service=mpa_service,
            create_alerts=payload.create_alerts,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@fusion_router.get("/sar/correlations")
def get_correlations(
    request: Request,
    sar_analysis_id: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
) -> dict[str, Any]:
    settings, _, _, _ = _get_ctx(request)
    runs = list_correlation_runs(settings.sqlite_path, sar_analysis_id=sar_analysis_id, limit=limit)
    return {"count": len(runs), "correlations": runs}


@fusion_router.get("/sar/correlations/{run_id}")
def get_correlation_detail(run_id: str, request: Request) -> dict[str, Any]:
    settings, _, _, _ = _get_ctx(request)
    run = get_correlation_run(settings.sqlite_path, run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="Correlation run not found.")
    return run


# ---------------- Marine Protected Areas (MPA) ----------------


@fusion_router.get("/mpa/boundaries")
def get_mpa_boundaries(request: Request) -> dict[str, Any]:
    _, _, mpa_service, _ = _get_ctx(request)
    return mpa_service.get_boundaries_payload()


@fusion_router.post("/mpa/upload")
async def upload_mpa_boundaries(
    request: Request,
    file: UploadFile = File(...),
    source_name: str = Form(default="Uploaded GeoJSON MPA Boundaries"),
) -> dict[str, Any]:
    """Upload and validate a WGS84 GeoJSON FeatureCollection of MPA polygons."""
    settings, _, mpa_service, limiter = _get_ctx(request)
    limiter.check(request, "mpa_upload")
    safe_name = sanitize_filename(file.filename, default_name="mpa_boundaries.geojson")
    if not safe_name.lower().endswith((".geojson", ".json")):
        raise HTTPException(
            status_code=415,
            detail="MPA boundary upload must be a .geojson or .json file.",
        )
    content = await file.read(settings.max_upload_bytes + 1)
    if not content:
        raise HTTPException(status_code=400, detail="Uploaded GeoJSON file is empty.")
    if len(content) > settings.max_upload_bytes:
        raise HTTPException(status_code=413, detail="GeoJSON exceeds upload size limit.")
    try:
        parsed = json.loads(content.decode("utf-8"))
        meta = mpa_service.save_custom_geojson(parsed, source_name=source_name.strip()[:140] or safe_name)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Invalid MPA GeoJSON boundary file: {exc}",
        ) from exc
    return {"metadata": meta}


@fusion_router.post("/mpa/check")
def check_points_against_mpa(payload: MpaCheckRequest, request: Request) -> dict[str, Any]:
    _, _, mpa_service, _ = _get_ctx(request)
    results = [
        {"id": pt.id, **mpa_service.check_point(pt.latitude, pt.longitude, buffer_km=payload.buffer_km)}
        for pt in payload.points
    ]
    return {"metadata": mpa_service.get_boundaries_payload()["metadata"], "results": results}


# ---------------- Combined Reports & Exports ----------------


@fusion_router.get("/reports/export")
def export_combined_report(
    request: Request,
    format: Literal["json", "csv", "txt"] = Query(default="json"),
    vessel_id: str | None = Query(default=None),
    sar_analysis_id: str | None = Query(default=None),
    correlation_run_id: str | None = Query(default=None),
    download: bool = Query(default=False),
):
    """Generate reproducible combined AIS + SAR + Correlation + MPA + Review report."""
    settings, repo, mpa_service, _ = _get_ctx(request)
    ensure_ais_archive_tables(settings.sqlite_path)
    ensure_correlation_tables(settings.sqlite_path)
    report = build_combined_report_payload(
        settings.sqlite_path,
        repo,
        mpa_service,
        vessel_id=vessel_id,
        sar_analysis_id=sar_analysis_id,
        correlation_run_id=correlation_run_id,
    )
    rid = report["report_id"]
    if format == "txt":
        body = render_report_text(report)
        headers = {"Content-Disposition": f'attachment; filename="{rid}.txt"'} if download else {}
        return Response(content=body, media_type="text/plain; charset=utf-8", headers=headers)
    if format == "csv":
        body = render_report_csv(report)
        headers = {"Content-Disposition": f'attachment; filename="{rid}.csv"'} if download else {}
        return Response(content=body, media_type="text/csv; charset=utf-8", headers=headers)
    if download:
        return Response(
            content=json.dumps(report, indent=2),
            media_type="application/json",
            headers={"Content-Disposition": f'attachment; filename="{rid}.json"'},
        )
    return JSONResponse(content=report)
