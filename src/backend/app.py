"""FastAPI application factory for deterministic maritime engines and Model 3 workflows."""

from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from src.backend.ais_ingestion import ensure_ais_archive_tables
from src.backend.auth import is_public_path, resolve_principal
from src.backend.config import Settings, get_settings
from src.backend.correlation_service import ensure_correlation_tables
from src.backend.database import cleanup_retention, run_migrations
from src.backend.fusion_routes import fusion_router
from src.backend.intelligence_routes import build_report_for_app
from src.backend.intelligence_routes import router as intelligence_router
from src.backend.jobs import JobService
from src.backend.mpa import MpaCatalogService
from src.backend.operations_routes import router as operations_router
from src.backend.webhooks import WebhookService
from src.backend.repository import create_repository
from src.backend.routes import router
from src.backend.sar_annotation_repository import SarAnnotationRepository
from src.backend.sar_quality_repository import SarSceneQualityRepository
from src.backend.sar_quality_routes import router as sar_quality_router
from src.backend.sar_quality_service import SarSceneQualityService
from src.backend.sar_routes import _ensure_sar_table, sar_router
from src.backend.security import SlidingWindowRateLimiter
from src.backend.seed import seed_initial_data
from src.backend.sar_detector import SarCfarInferenceService
from src.intelligence.llm.engine import MaritimeIntelligenceEngine


def create_app(settings: Settings | None = None) -> FastAPI:
    """Create and configure the OceanSentinel AI FastAPI application."""
    cfg = settings or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        repo = create_repository(cfg)
        repo.initialize()
        _ensure_sar_table(cfg.sqlite_path)
        ensure_ais_archive_tables(cfg.sqlite_path)
        ensure_correlation_tables(cfg.sqlite_path)
        run_migrations(cfg.sqlite_path)
        cleanup_retention(
            cfg.sqlite_path,
            job_retention_days=cfg.job_retention_days,
            webhook_retention_days=cfg.webhook_retention_days,
        )

        jobs = JobService(
            cfg.sqlite_path,
            max_workers=cfg.jobs_max_workers,
            max_attempts=cfg.jobs_max_attempts,
            retry_backoff_s=cfg.jobs_retry_backoff_seconds,
        )
        webhooks = WebhookService(
            cfg.sqlite_path,
            url=cfg.webhook_url,
            secret=cfg.webhook_secret,
            timeout_s=cfg.webhook_timeout_seconds,
            max_attempts=cfg.webhook_max_attempts,
            retry_backoff_s=cfg.webhook_retry_backoff_seconds,
        )

        # Current AIS and SAR analysis paths are deterministic. Historical ML
        # artifacts remain archived but are not loaded or used for live decisions.
        sar_service = SarCfarInferenceService()
        sar_service.load()

        sar_quality_repository = SarSceneQualityRepository(cfg.sqlite_path)
        sar_quality_repository.initialize()
        sar_quality_service = SarSceneQualityService(
            model_path=cfg.sar_quality_model_path,
            metrics_path=cfg.sar_quality_metrics_path,
        )
        sar_quality_service.load()

        sar_annotation_repository = SarAnnotationRepository(cfg.sqlite_path)
        sar_annotation_repository.initialize()
        cfg.sar_quality_uploads_dir.mkdir(parents=True, exist_ok=True)
        cfg.sar_quality_previews_dir.mkdir(parents=True, exist_ok=True)
        cfg.sar_quality_exports_dir.mkdir(parents=True, exist_ok=True)

        mpa_service = MpaCatalogService(
            custom_path=cfg.uploads_dir / "mpa_custom.geojson",
        )
        mpa_service.load()

        app.state.settings = cfg
        app.state.repository = repo
        app.state.intelligence = MaritimeIntelligenceEngine()
        app.state.sar_quality_repository = sar_quality_repository
        app.state.sar_quality_service = sar_quality_service
        app.state.sar_annotation_repository = sar_annotation_repository
        app.state.sar_service = sar_service
        app.state.mpa_service = mpa_service
        app.state.rate_limiter = SlidingWindowRateLimiter(max_requests=60, window_seconds=60)
        app.state.jobs = jobs
        app.state.webhooks = webhooks

        jobs.register(
            "intelligence_report",
            lambda payload, _job_id: build_report_for_app(app, payload),
        )
        jobs.start()
        webhooks.start()

        if cfg.seed_on_startup:
            seed_initial_data(repo)

        try:
            yield
        finally:
            jobs.shutdown(wait=False)
            webhooks.shutdown(wait=False)

    app = FastAPI(
        title="STARFORGE Maritime Evidence Intelligence",
        description=(
            "Deterministic SAR candidate detection, AIS rule analysis, spatial-temporal "
            "correlation, marine protected-area context, optional citation-bound LLM reasoning, "
            "and independently reviewed Model 3 SAR scene-quality training."
        ),
        version="0.4.0",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=cfg.cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
        allow_headers=["*"],
    )

    @app.middleware("http")
    async def authenticate_request(request: Request, call_next):
        """Attach a principal and enforce API keys when authentication is enabled."""
        required = (
            cfg.auth_required
            and request.method != "OPTIONS"
            and not is_public_path(request.url.path)
        )
        try:
            request.state.principal = resolve_principal(
                request,
                auth_required=required,
                api_keys=cfg.api_keys,
            )
        except HTTPException as exc:
            return JSONResponse(
                status_code=exc.status_code,
                content={"detail": exc.detail},
                headers=exc.headers,
            )
        return await call_next(request)

    app.include_router(router)
    app.include_router(sar_router)
    app.include_router(fusion_router)
    app.include_router(sar_quality_router)
    app.include_router(intelligence_router)
    app.include_router(operations_router)
    return app
