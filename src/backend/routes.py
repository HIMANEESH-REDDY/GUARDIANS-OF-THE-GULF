"""FastAPI REST API routes for OceanSentinel AI."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request, status

from src.backend.config import Settings
from src.backend.ml_service import (
    InferenceError,
    ModelNotLoadedError,
    OceanSentinelMLService,
)
from src.backend.repository import MaritimeRepository
from src.backend.schemas import (
    FeedStatusSchema,
    MaritimeSnapshotSchema,
    PredictRequest,
    PredictResponse,
    ReviewItemSchema,
    ReviewStatus,
    ReviewUpdateRequest,
    ScoredVesselResult,
    VesselCategory,
    VesselFeatureInput,
    VesselObservationSchema,
)
from src.backend.seed import build_review_for_prediction

router = APIRouter(prefix="/api", tags=["OceanSentinel API"])


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _infer_category(vessel_class: str, explicit: VesselCategory | None) -> VesselCategory:
    if explicit is not None:
        return explicit
    vc = vessel_class.lower()
    if any(k in vc for k in ("trawl", "longline", "gillnet", "purse", "fishing", "driftnet")):
        return "fishing"
    if "tanker" in vc:
        return "tanker"
    if "cargo" in vc or "container" in vc:
        return "cargo"
    if "passenger" in vc or "ferry" in vc:
        return "passenger"
    if vc in {"unknown", ""}:
        return "unknown"
    return "other"


def _get_services(
    request: Request,
) -> tuple[Settings, MaritimeRepository, OceanSentinelMLService]:
    settings: Settings = request.app.state.settings
    repo: MaritimeRepository = request.app.state.repository
    ml_service: OceanSentinelMLService = request.app.state.ml_service
    return settings, repo, ml_service


@router.get("/health")
def get_health(request: Request) -> dict[str, Any]:
    """Backend health check reporting model readiness and storage backend."""
    settings, repo, ml_service = _get_services(request)
    sar_service = getattr(request.app.state, "sar_service", None)
    mpa_service = getattr(request.app.state, "mpa_service", None)
    import sqlite3

    sar_count = 0
    ais_ds_count = 0
    corr_count = 0
    try:
        with sqlite3.connect(settings.sqlite_path, timeout=10.0) as conn:
            for tbl, target in (
                ("sar_analyses", "sar"),
                ("ais_datasets", "ais"),
                ("sar_correlations", "corr"),
            ):
                row = conn.execute(
                    "SELECT name FROM sqlite_master WHERE type='table' AND name=?",
                    (tbl,),
                ).fetchone()
                if row:
                    cnt = int(conn.execute(f"SELECT COUNT(*) FROM {tbl}").fetchone()[0])
                    if target == "sar":
                        sar_count = cnt
                    elif target == "ais":
                        ais_ds_count = cnt
                    else:
                        corr_count = cnt
    except Exception:
        pass

    return {
        "status": "ok" if ml_service.is_loaded else "degraded",
        "model_loaded": ml_service.is_loaded,
        "sar_model_loaded": bool(sar_service and sar_service.is_loaded),
        "mpa_loaded": bool(mpa_service and mpa_service.available),
        "mpa_features_count": int(
            mpa_service.get_boundaries_payload()["metadata"].get("feature_count", 0)
        )
        if mpa_service
        else 0,
        "database_backend": settings.db_backend,
        "vessels_count": repo.count_vessels(),
        "predictions_count": repo.count_predictions(),
        "sar_analyses_count": sar_count,
        "ais_datasets_count": ais_ds_count,
        "correlations_count": corr_count,
        "timestamp": _utc_now_iso(),
    }


@router.get("/status", response_model=FeedStatusSchema)
def get_status(request: Request) -> FeedStatusSchema:
    """Feed status endpoint preserving the frontend ApiMaritimeAdapter contract."""
    settings, repo, ml_service = _get_services(request)
    snapshot = repo.get_snapshot()
    has_vessels = len(snapshot.vessels) > 0
    all_synthetic = has_vessels and all(v.synthetic for v in snapshot.vessels)

    # Keep synthetic/demo data explicitly labeled as 'demo' so the UI displays DEMO badges honestly.
    mode = "demo" if (all_synthetic or not has_vessels) else "live"
    if not ml_service.is_loaded:
        mode = "offline"

    msg = (
        "Backend API active (SQLite + OceanSentinel ML). "
        "Seeded/scored demo records are explicitly labeled synthetic."
        if mode == "demo"
        else "Backend API active (SQLite + OceanSentinel ML)."
    )

    return FeedStatusSchema(
        mode=mode,
        source=settings.feed_source_name,
        latestObservedAt=snapshot.latestObservedAt,
        receivedAt=_utc_now_iso(),
        message=msg,
        modelLoaded=ml_service.is_loaded,
        databaseBackend=settings.db_backend,
        scoredVesselsCount=repo.count_predictions(),
    )


@router.get("/vessels", response_model=MaritimeSnapshotSchema)
def get_vessels(request: Request) -> MaritimeSnapshotSchema:
    """Return MaritimeSnapshot compatible with frontend ApiMaritimeAdapter.getSnapshot()."""
    _, repo, _ = _get_services(request)
    return repo.get_snapshot(
        attribution=(
            "OceanSentinel AI Backend · Behavioral AIS/registry ML scoring "
            "(not raw SAR imagery detection); synthetic demo profiles labeled synthetic=true"
        )
    )


@router.post("/predict", response_model=PredictResponse)
def predict_vessels(payload: PredictRequest, request: Request) -> PredictResponse:
    """Score one or more vessel behavioral profiles using the trained score_vessels() pipeline."""
    limiter = getattr(request.app.state, "rate_limiter", None)
    if limiter is not None:
        limiter.check(request, "ais_predict")
    _, repo, ml_service = _get_services(request)
    try:
        predictions = ml_service.score(payload.vessels)
    except ModelNotLoadedError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc
    except InferenceError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc

    scored_at = _utc_now_iso()
    if payload.persist:
        for inp, pred in zip(payload.vessels, predictions):
            feat_dict = inp.model_dump()
            vessel_id = inp.vessel_id
            if inp.latitude is not None and inp.longitude is not None:
                vessel_id = vessel_id or (f"api-{inp.mmsi}" if inp.mmsi else f"api-{abs(hash(scored_at)) % 100000}")
                obs = VesselObservationSchema(
                    id=vessel_id,
                    name=inp.name or inp.ais_shipname or vessel_id,
                    mmsi=str(inp.mmsi) if inp.mmsi is not None else None,
                    imo=str(inp.ais_imo) if inp.ais_imo is not None else None,
                    category=_infer_category(inp.vessel_class, inp.category),
                    flag=inp.best_flag or inp.ais_flag,
                    latitude=inp.latitude,
                    longitude=inp.longitude,
                    speedKnots=inp.speed_knots,
                    courseDeg=inp.course_deg,
                    observedAt=inp.observed_at or scored_at,
                    receivedAt=scored_at,
                    source=payload.source,
                    synthetic=payload.synthetic,
                )
                repo.upsert_vessel_observation(obs, feature_payload=feat_dict)
                review = build_review_for_prediction(obs, pred, feat_dict)
                if review is not None:
                    repo.upsert_review(review)

            pred.vessel_id = vessel_id
            repo.save_prediction(
                vessel_id=vessel_id,
                mmsi=pred.mmsi,
                feature_payload=feat_dict,
                prediction=pred,
                scored_at=scored_at,
            )

    return PredictResponse(
        count=len(predictions),
        persisted=payload.persist,
        model_info=ml_service.get_model_info(),
        predictions=predictions,
    )


@router.post("/vessels/{vessel_id}/score", response_model=ScoredVesselResult)
def score_persisted_vessel(
    vessel_id: str,
    request: Request,
    override_features: VesselFeatureInput | None = None,
) -> ScoredVesselResult:
    """Re-score a persisted vessel using stored behavioral features (or supplied override)."""
    _, repo, ml_service = _get_services(request)

    if override_features is not None:
        feat_input = override_features.model_copy(update={"vessel_id": vessel_id})
    else:
        stored = repo.get_vessel_features(vessel_id)
        if stored is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"No behavioral features stored for vessel '{vessel_id}'",
            )
        stored["vessel_id"] = vessel_id
        feat_input = VesselFeatureInput(**stored)

    try:
        pred = ml_service.score([feat_input])[0]
    except ModelNotLoadedError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except InferenceError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    scored_at = _utc_now_iso()
    pred.vessel_id = vessel_id
    repo.save_prediction(
        vessel_id=vessel_id,
        mmsi=pred.mmsi,
        feature_payload=feat_input.model_dump(),
        prediction=pred,
        scored_at=scored_at,
    )
    return pred


@router.get("/predictions")
def list_predictions(
    request: Request,
    vessel_id: str | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
) -> dict[str, Any]:
    """Retrieve persisted ML prediction history."""
    _, repo, _ = _get_services(request)
    items = repo.list_predictions(limit=limit, vessel_id=vessel_id)
    return {"count": len(items), "predictions": items}


@router.get("/model/metrics")
def get_model_metrics(request: Request) -> dict[str, Any]:
    """Return preserved evaluation metrics from models/metrics.json and model metadata."""
    _, _, ml_service = _get_services(request)
    return {
        "model_info": ml_service.get_model_info(),
        "metrics": ml_service.get_metrics(),
    }


@router.get("/reviews", response_model=list[ReviewItemSchema])
def list_reviews(
    request: Request,
    status_filter: ReviewStatus | None = Query(default=None, alias="status"),
    vessel_id: str | None = Query(default=None),
) -> list[ReviewItemSchema]:
    """Retrieve persisted analyst review items."""
    _, repo, _ = _get_services(request)
    return repo.list_reviews(status=status_filter, vessel_id=vessel_id)


@router.patch("/reviews/{review_id}", response_model=ReviewItemSchema)
def update_review(
    review_id: str,
    patch: ReviewUpdateRequest,
    request: Request,
) -> ReviewItemSchema:
    """Persist analyst status and/or notes updates for a review item."""
    _, repo, _ = _get_services(request)
    updated = repo.update_review(review_id, status=patch.status, notes=patch.notes)
    if updated is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Review '{review_id}' not found",
        )
    return updated
