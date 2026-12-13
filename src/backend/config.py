"""Environment-driven backend configuration for STARFORGE Maritime Evidence Intelligence."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

from src.backend.auth import Principal, parse_api_keys

PROJECT_ROOT = Path(__file__).resolve().parents[2]


def _load_dotenv(path: Path) -> None:
    """Load KEY=VALUE pairs from a local .env without overriding real env vars."""
    if not path.is_file():
        return
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in {"'", '"'}:
            value = value[1:-1]
        if key and key not in os.environ:
            os.environ[key] = value


_load_dotenv(PROJECT_ROOT / ".env")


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


def _parse_sar_quality_reviewer_keys(value: str | None) -> dict[str, str]:
    """Parse case-insensitive analyst handles mapped to long bearer tokens."""
    keys: dict[str, str] = {}
    if not value or not value.strip():
        return keys
    for entry in value.split(";"):
        if not entry.strip():
            continue
        handle, separator, token = entry.partition("=")
        handle = handle.strip()
        token = token.strip()
        if (
            not separator
            or not handle
            or len(handle) > 40
            or not handle.isascii()
            or any(char.isspace() for char in handle)
            or len(token) < 32
            or not token.isascii()
            or any(char.isspace() for char in token)
        ):
            raise ValueError(
                "SAR quality reviewer keys must use ASCII handle=token pairs with whitespace-free tokens at least 32 characters long."
            )
        normalized = handle.casefold()
        if normalized in keys:
            raise ValueError("SAR quality reviewer handles must be unique.")
        if token in keys.values():
            raise ValueError("Each SAR quality reviewer must have a unique bearer token.")
        keys[normalized] = token
    return keys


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
    sar_quality_model_path: Path = field(
        default_factory=lambda: Path(
            os.getenv(
                "OCEANSENTINEL_SAR_QUALITY_MODEL_PATH",
                str(PROJECT_ROOT / "models" / "sar_scene_quality_xgb.json"),
            )
        )
    )
    sar_quality_metrics_path: Path = field(
        default_factory=lambda: Path(
            os.getenv(
                "OCEANSENTINEL_SAR_QUALITY_METRICS_PATH",
                str(PROJECT_ROOT / "models" / "sar_scene_quality_metrics.json"),
            )
        )
    )
    sar_quality_uploads_dir: Path = field(
        default_factory=lambda: Path(
            os.getenv(
                "OCEANSENTINEL_SAR_QUALITY_UPLOADS_DIR",
                str(PROJECT_ROOT / "data" / "sar_workspace" / "uploads"),
            )
        )
    )
    sar_quality_previews_dir: Path = field(
        default_factory=lambda: Path(
            os.getenv(
                "OCEANSENTINEL_SAR_QUALITY_PREVIEWS_DIR",
                str(PROJECT_ROOT / "data" / "sar_workspace" / "previews"),
            )
        )
    )
    sar_quality_exports_dir: Path = field(
        default_factory=lambda: Path(
            os.getenv(
                "OCEANSENTINEL_SAR_QUALITY_EXPORTS_DIR",
                str(PROJECT_ROOT / "data" / "sar_workspace" / "exports"),
            )
        )
    )
    sar_quality_max_upload_bytes: int = field(
        default_factory=lambda: int(
            os.getenv("OCEANSENTINEL_SAR_QUALITY_MAX_UPLOAD_BYTES", str(512 * 1024 * 1024))
        )
    )
    sar_quality_reviewer_keys: dict[str, str] = field(
        default_factory=lambda: _parse_sar_quality_reviewer_keys(
            os.getenv("OCEANSENTINEL_SAR_QUALITY_REVIEWER_KEYS")
        ),
        repr=False,
    )
    auth_required: bool = field(
        default_factory=lambda: _parse_bool(os.getenv("STARFORGE_AUTH_REQUIRED"), False)
    )
    api_keys: dict[str, Principal] = field(
        default_factory=lambda: parse_api_keys(os.getenv("STARFORGE_API_KEYS")),
        repr=False,
    )
    jobs_max_workers: int = field(
        default_factory=lambda: max(1, int(os.getenv("STARFORGE_JOBS_MAX_WORKERS", "2")))
    )
    jobs_max_attempts: int = field(
        default_factory=lambda: max(1, int(os.getenv("STARFORGE_JOBS_MAX_ATTEMPTS", "3")))
    )
    jobs_retry_backoff_seconds: float = field(
        default_factory=lambda: max(0.0, float(os.getenv("STARFORGE_JOBS_RETRY_BACKOFF_SECONDS", "1")))
    )
    job_retention_days: int = field(
        default_factory=lambda: max(1, int(os.getenv("STARFORGE_JOB_RETENTION_DAYS", "7")))
    )
    webhook_url: str = field(
        default_factory=lambda: os.getenv("STARFORGE_WEBHOOK_URL", "").strip()
    )
    webhook_secret: str = field(
        default_factory=lambda: os.getenv("STARFORGE_WEBHOOK_SECRET", "").strip(),
        repr=False,
    )
    webhook_timeout_seconds: float = field(
        default_factory=lambda: max(1.0, float(os.getenv("STARFORGE_WEBHOOK_TIMEOUT_SECONDS", "10")))
    )
    webhook_max_attempts: int = field(
        default_factory=lambda: max(1, int(os.getenv("STARFORGE_WEBHOOK_MAX_ATTEMPTS", "4")))
    )
    webhook_retry_backoff_seconds: float = field(
        default_factory=lambda: max(
            0.0, float(os.getenv("STARFORGE_WEBHOOK_RETRY_BACKOFF_SECONDS", "1"))
        )
    )
    webhook_retention_days: int = field(
        default_factory=lambda: max(1, int(os.getenv("STARFORGE_WEBHOOK_RETENTION_DAYS", "30")))
    )
    backup_dir: Path = field(
        default_factory=lambda: Path(
            os.getenv(
                "STARFORGE_BACKUP_DIR",
                str(PROJECT_ROOT / "data" / "backups"),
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
