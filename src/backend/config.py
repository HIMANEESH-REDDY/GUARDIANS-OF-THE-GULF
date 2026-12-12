"""Environment-driven backend configuration for OceanSentinel AI."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[2]


def _parse_bool(value: str | None, default: bool) -> bool:
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _parse_origins(value: str | None) -> list[str]:
    if not value or not value.strip():
        return [
            "http://localhost:5173",
            "http://127.0.0.1:5173",
            "http://localhost:4173",
            "http://127.0.0.1:4173",
        ]
    return [origin.strip() for origin in value.split(",") if origin.strip()]


@dataclass(frozen=True)
class Settings:
    """Application settings loaded from environment variables without hardcoded secrets."""

    model_path: Path = field(
        default_factory=lambda: Path(
            os.getenv(
                "OCEANSENTINEL_MODEL_PATH",
                str(PROJECT_ROOT / "models" / "oceansentinel_model.joblib"),
            )
        )
    )
    metrics_path: Path = field(
        default_factory=lambda: Path(
            os.getenv(
                "OCEANSENTINEL_METRICS_PATH",
                str(PROJECT_ROOT / "models" / "metrics.json"),
            )
        )
    )
    sar_model_path: Path = field(
        default_factory=lambda: Path(
            os.getenv(
                "OCEANSENTINEL_SAR_MODEL_PATH",
                str(PROJECT_ROOT / "models" / "sar_ship_yolov8n.pt"),
            )
        )
    )
    sar_metrics_path: Path = field(
        default_factory=lambda: Path(
            os.getenv(
                "OCEANSENTINEL_SAR_METRICS_PATH",
                str(PROJECT_ROOT / "models" / "sar_metrics.json"),
            )
        )
    )
    db_backend: str = field(
        default_factory=lambda: os.getenv("OCEANSENTINEL_DB_BACKEND", "sqlite").strip().lower()
    )
    sqlite_path: Path = field(
        default_factory=lambda: Path(
            os.getenv(
                "OCEANSENTINEL_SQLITE_PATH",
                str(PROJECT_ROOT / "data" / "oceansentinel.db"),
            )
        )
    )
    uploads_dir: Path = field(
        default_factory=lambda: Path(
            os.getenv(
                "OCEANSENTINEL_UPLOADS_DIR",
                str(PROJECT_ROOT / "data" / "uploads"),
            )
        )
    )
    max_upload_bytes: int = 50 * 1024 * 1024
    cors_origins: list[str] = field(
        default_factory=lambda: _parse_origins(os.getenv("OCEANSENTINEL_CORS_ORIGINS"))
    )
    seed_on_startup: bool = field(
        default_factory=lambda: _parse_bool(os.getenv("OCEANSENTINEL_SEED_ON_STARTUP"), True)
    )
    feed_source_name: str = field(
        default_factory=lambda: os.getenv(
            "OCEANSENTINEL_FEED_SOURCE_NAME",
            "OceanSentinel Backend (SQLite + behavioral ML; synthetic demo vessels)",
        )
    )


def get_settings() -> Settings:
    """Build fresh settings from current environment variables."""
    return Settings()
