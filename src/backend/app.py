"""FastAPI application factory with startup model loading, CORS, and SQLite seeding."""

from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from src.backend.ais_ingestion import ensure_ais_archive_tables
from src.backend.config import Settings, get_settings
from src.backend.correlation_service import ensure_correlation_tables
from src.backend.fusion_routes import fusion_router
from src.backend.ml_service import OceanSentinelMLService
from src.backend.mpa import MpaCatalogService
from src.backend.repository import create_repository
from src.backend.routes import router
from src.backend.sar_routes import _ensure_sar_table, sar_router
from src.backend.security import SlidingWindowRateLimiter
from src.backend.seed import seed_initial_data
from src.sar_ml.predict_sar import SarYoloInferenceService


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

        ml_service = OceanSentinelMLService(
            model_path=cfg.model_path,
            metrics_path=cfg.metrics_path,
        )
        ml_service.load()

        sar_service = SarYoloInferenceService(
            model_path=cfg.sar_model_path,
            metrics_path=cfg.sar_metrics_path,
        )
        if cfg.sar_model_path.exists():
            sar_service.load()

        mpa_service = MpaCatalogService(
            custom_path=cfg.uploads_dir / "mpa_custom.geojson",
        )
        mpa_service.load()

        app.state.settings = cfg
        app.state.repository = repo
        app.state.ml_service = ml_service
        app.state.sar_service = sar_service
        app.state.mpa_service = mpa_service
        app.state.rate_limiter = SlidingWindowRateLimiter(max_requests=60, window_seconds=60)

        if cfg.seed_on_startup:
            seed_initial_data(repo, ml_service)

        yield

    app = FastAPI(
        title="OceanSentinel AI Backend",
        description=(
            "Maritime behavioral anomaly, YOLOv8 SAR detection, AIS-SAR correlation, "
            "MPA context, and investigation API with SQLite persistence."
        ),
        version="0.2.0",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=cfg.cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
        allow_headers=["*"],
    )

    app.include_router(router)
    app.include_router(sar_router)
    app.include_router(fusion_router)
    return app
