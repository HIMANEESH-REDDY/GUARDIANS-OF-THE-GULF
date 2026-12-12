"""FastAPI application factory with startup model loading, CORS, and SQLite seeding."""

from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from src.backend.config import Settings, get_settings
from src.backend.ml_service import OceanSentinelMLService
from src.backend.repository import create_repository
from src.backend.routes import router
from src.backend.seed import seed_initial_data


def create_app(settings: Settings | None = None) -> FastAPI:
    """Create and configure the OceanSentinel AI FastAPI application."""
    cfg = settings or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        repo = create_repository(cfg)
        repo.initialize()

        ml_service = OceanSentinelMLService(
            model_path=cfg.model_path,
            metrics_path=cfg.metrics_path,
        )
        ml_service.load()

        app.state.settings = cfg
        app.state.repository = repo
        app.state.ml_service = ml_service

        if cfg.seed_on_startup:
            seed_initial_data(repo, ml_service)

        yield

    app = FastAPI(
        title="OceanSentinel AI Backend",
        description=(
            "Maritime behavioral anomaly & AIS-disabling risk API integrating "
            "the pre-trained OceanSentinel AI ML pipeline with SQLite persistence."
        ),
        version="0.1.0",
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
    return app
