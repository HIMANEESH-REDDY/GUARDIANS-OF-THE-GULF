"""Core maritime API routes with legacy ML endpoints retained as explicit deprecation responses."""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request, status

from src.backend.auth import auth_status_payload, require_roles
from src.backend.config import Settings
from src.backend.repository import MaritimeRepository
from src.backend.schemas import (
    FeedStatusSchema,
    MaritimeSnapshotSchema,
    ReviewItemSchema,
    ReviewStatus,
    ReviewUpdateRequest,
)

router = APIRouter(prefix="/api", tags=["STARFORGE Maritime API"])

logger = logging.getLogger(__name__)


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _get_services(request: Request) -> tuple[Settings, MaritimeRepository]:
    settings: Settings = request.app.state.settings
    repo: MaritimeRepository = request.app.state.repository
    return settings, repo


@router.get("/health")
def get_health(request: Request) -> dict[str, Any]:
    """Report application, deterministic detector, data-store, and optional LLM readiness."""
    settings, repo = _get_services(request)
    sar_service = getattr(request.app.state, "sar_service", None)
    sar_quality_service = getattr(request.app.state, "sar_quality_service", None)
    intelligence_engine = getattr(request.app.state, "intelligence", None)
    mpa_service = getattr(request.app.state, "mpa_service", None)

    sar_count = 0
    ais_dataset_count = 0
    correlation_count = 0
    try:
        import sqlite3

        with sqlite3.connect(settings.sqlite_path, timeout=10.0) as conn:
            for table, target in (
                ("sar_analyses", "sar"),
                ("ais_datasets", "ais"),
                ("sar_correlations", "correlation"),
            ):
                exists = conn.execute(
                    "SELECT name FROM sqlite_master WHERE type='table' AND name=?",
                    (table,),
                ).fetchone()
                if not exists:
                    continue
                count = int(conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0])
                if target == "sar":
                    sar_count = count
                elif target == "ais":
                    ais_dataset_count = count
                else:
                    correlation_count = count
    except Exception:
        # Health still reports service readiness; database-specific endpoints expose storage errors.
        pass

    mpa_metadata = mpa_service.get_boundaries_payload()["metadata"] if mpa_service else {}
    job_stats = {}
    jobs = getattr(request.app.state, "jobs", None)
    if jobs is not None:
        try:
            job_stats = jobs.stats()
        except Exception:
            job_stats = {}
    return {
        "status": "ok",
        "version": request.app.version,
        "auth_required": settings.auth_required,
        "configured_api_keys": len(settings.api_keys),
        "jobs": job_stats,
        "webhooks_configured": bool(
            getattr(getattr(request.app.state, "webhooks", None), "configured", False)
        ),
        "model_loaded": False,
        "sar_model_loaded": False,
        "sar_detector_ready": bool(sar_service and sar_service.is_ready),
        "sar_quality_engine_ready": bool(sar_quality_service),
        "ais_engine_ready": True,
        "llm_configured": bool(
            getattr(getattr(intelligence_engine, "config", None), "configured", False)
        ),
        "mpa_loaded": bool(mpa_service and mpa_service.available),
        "mpa_features_count": int(mpa_metadata.get("feature_count", 0)),
        "database_backend": settings.db_backend,
        "vessels_count": repo.count_vessels(),
        "predictions_count": repo.count_predictions(),
        "sar_analyses_count": sar_count,
        "ais_datasets_count": ais_dataset_count,
        "correlations_count": correlation_count,
        "timestamp": _utc_now_iso(),
    }


@router.get("/auth/status")
def get_auth_status(request: Request) -> dict[str, Any]:
    """Report whether API-key authentication is enforced and who is calling."""
    settings, _ = _get_services(request)
    return auth_status_payload(
        required=settings.auth_required,
        api_keys=settings.api_keys,
        principal=request.state.principal,
    )


@router.get("/status", response_model=FeedStatusSchema)
def get_status(request: Request) -> FeedStatusSchema:
    """Feed status is independent of optional AI providers and trained model files."""
    settings, repo = _get_services(request)
    snapshot = repo.get_snapshot()
    has_vessels = len(snapshot.vessels) > 0
    all_synthetic = has_vessels and all(v.synthetic for v in snapshot.vessels)
    mode = "demo" if (all_synthetic or not has_vessels) else "live"
    return FeedStatusSchema(
        mode=mode,
        source=settings.feed_source_name,
        latestObservedAt=snapshot.latestObservedAt,
        receivedAt=_utc_now_iso(),
        message=(
            "STARFORGE API active. SAR candidate detection and AIS rule analysis are deterministic; "
            "cloud LLM investigation is optional. Synthetic demo records are labelled synthetic=true."
        ),
        modelLoaded=False,
        databaseBackend=settings.db_backend,
        scoredVesselsCount=repo.count_predictions(),
    )


@router.get("/vessels", response_model=MaritimeSnapshotSchema)
def get_vessels(request: Request) -> MaritimeSnapshotSchema:
    """Return the persisted vessel snapshot with explicit source and synthetic-data attribution."""
    _, repo = _get_services(request)
    return repo.get_snapshot(
        attribution=(
            "STARFORGE deterministic AIS/SAR evidence pipeline. Legacy ML predictions, if present, "
            "are historical records only and are not used by current assessments. Synthetic demo "
            "profiles are explicitly labelled synthetic=true."
        )
    )


@router.post("/predict")
def retired_predict_endpoint() -> None:
    """Keep the old route discoverable while preventing legacy ML inference."""
    raise HTTPException(
        status_code=status.HTTP_410_GONE,
        detail=(
            "The trained AIS ML scoring endpoint has been retired. Import an AIS CSV and use "
            "GET /api/ais/datasets/{dataset_id}/intelligence for deterministic, evidence-linked rules."
        ),
    )


@router.post("/vessels/{vessel_id}/score")
def retired_vessel_score_endpoint(vessel_id: str) -> None:
    """Prevent a legacy client from silently invoking an archived ML model."""
    raise HTTPException(
        status_code=status.HTTP_410_GONE,
        detail=(
            "Legacy ML re-scoring is retired. Use the AIS dataset intelligence endpoint with "
            "timestamped observations; a single vessel snapshot is insufficient for track analysis."
        ),
    )


@router.get("/predictions")
def list_archived_predictions(
    request: Request,
    vessel_id: str | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
) -> dict[str, Any]:
    """Expose prior prediction records as archived audit data, never as current assessments."""
    _, repo = _get_services(request)
    items = repo.list_predictions(limit=limit, vessel_id=vessel_id)
    return {
        "count": len(items),
        "predictions": items,
        "status": "archived",
        "note": "Historical ML outputs are retained for audit only and are not used by current STARFORGE engines.",
    }


@router.get("/model/metrics")
def get_archived_model_metrics() -> dict[str, Any]:
    """Return an explicit retirement notice instead of presenting old metrics as current performance."""
    return {
        "model_info": {
            "model_loaded": False,
            "status": "archived",
            "scope_note": "Legacy trained AIS models are not loaded or used by the current application.",
        },
        "metrics": {},
    }


@router.get("/reviews", response_model=list[ReviewItemSchema])
def list_reviews(
    request: Request,
    status_filter: ReviewStatus | None = Query(default=None, alias="status"),
    vessel_id: str | None = Query(default=None),
) -> list[ReviewItemSchema]:
    """Retrieve persisted analyst review items."""
    _, repo = _get_services(request)
    return repo.list_reviews(status=status_filter, vessel_id=vessel_id)


@router.patch("/reviews/{review_id}", response_model=ReviewItemSchema)
def update_review(
    review_id: str,
    patch: ReviewUpdateRequest,
    request: Request,
) -> ReviewItemSchema:
    """Persist analyst status and notes updates for a review item."""
    principal = require_roles(request, "analyst")
    _, repo = _get_services(request)
    previous = repo.get_review(review_id)
    updated = repo.update_review(
        review_id,
        status=patch.status,
        notes=patch.notes,
        actor=principal.name,
    )
    if updated is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Review '{review_id}' not found",
        )

    webhooks = getattr(request.app.state, "webhooks", None)
    if webhooks is not None and patch.status is not None:
        event_type = "review.escalated" if patch.status == "escalated" else "review.status_changed"
        try:
            webhooks.emit(
                event_type,
                {
                    "review_id": updated.id,
                    "vessel_id": updated.vesselId,
                    "previous_status": previous.status if previous else None,
                    "status": updated.status,
                    "actor": principal.name,
                    "summary": updated.summary,
                    "source": updated.source,
                    "observed_at": updated.observedAt,
                    "notes": updated.notes,
                    "evidence_refs": updated.evidenceRefs,
                },
            )
        except Exception:
            logger.exception("Webhook enqueue failed for review %s", review_id)
    return updated
