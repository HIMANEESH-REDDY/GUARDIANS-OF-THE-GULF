"""Abstract maritime persistence repository and backend factory.

Designed so SQLite can be replaced later with a cloud repository (e.g. Supabase or Firebase)
without rewriting FastAPI routes or frontend contracts.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any

from src.backend.config import Settings
from src.backend.schemas import (
    MaritimeSnapshotSchema,
    ReviewItemSchema,
    ReviewStatus,
    ScoredVesselResult,
    TrackPointSchema,
    VesselObservationSchema,
)


class MaritimeRepository(ABC):
    """Persistence contract for observations, tracks, ML predictions, and analyst reviews."""

    @abstractmethod
    def initialize(self) -> None:
        """Ensure underlying storage schema/collections exist."""

    @abstractmethod
    def count_vessels(self) -> int:
        """Return total stored vessel observations."""

    @abstractmethod
    def count_predictions(self) -> int:
        """Return total stored ML prediction records."""

    @abstractmethod
    def get_latest_observed_at(self) -> str | None:
        """Return the latest ISO 8601 observedAt timestamp across stored observations."""

    @abstractmethod
    def get_snapshot(self, attribution: str | None = None) -> MaritimeSnapshotSchema:
        """Return full MaritimeSnapshot payload compatible with GET /api/vessels."""

    @abstractmethod
    def get_vessel_features(self, vessel_id: str) -> dict[str, Any] | None:
        """Return stored behavioral feature payload for a vessel, if available."""

    @abstractmethod
    def upsert_vessel_observation(
        self,
        vessel: VesselObservationSchema,
        feature_payload: dict[str, Any] | None = None,
    ) -> None:
        """Insert or update a vessel observation and optional behavioral feature payload."""

    @abstractmethod
    def replace_track_points(self, vessel_id: str, points: list[TrackPointSchema]) -> None:
        """Persist ordered track points for a vessel."""

    @abstractmethod
    def save_prediction(
        self,
        vessel_id: str | None,
        mmsi: str | None,
        feature_payload: dict[str, Any],
        prediction: ScoredVesselResult,
        scored_at: str,
    ) -> int:
        """Persist an ML prediction record and return its storage ID."""

    @abstractmethod
    def list_predictions(
        self,
        limit: int = 100,
        vessel_id: str | None = None,
    ) -> list[dict[str, Any]]:
        """Retrieve recent ML prediction records."""

    @abstractmethod
    def upsert_review(self, review: ReviewItemSchema) -> None:
        """Insert or update a review item (preserving existing analyst status/notes on re-seed if desired)."""

    @abstractmethod
    def list_reviews(
        self,
        status: ReviewStatus | None = None,
        vessel_id: str | None = None,
    ) -> list[ReviewItemSchema]:
        """List review items, optionally filtered by status or vessel ID."""

    @abstractmethod
    def get_review(self, review_id: str) -> ReviewItemSchema | None:
        """Fetch a single review item by ID."""

    @abstractmethod
    def update_review(
        self,
        review_id: str,
        status: ReviewStatus | None = None,
        notes: str | None = None,
        actor: str = "analyst",
    ) -> ReviewItemSchema | None:
        """Update analyst review status and/or notes and return the updated item."""


def create_repository(settings: Settings) -> MaritimeRepository:
    """Instantiate the configured repository backend without coupling callers to SQLite."""
    backend = settings.db_backend
    if backend == "sqlite":
        from src.backend.sqlite_repository import SQLiteMaritimeRepository

        return SQLiteMaritimeRepository(settings.sqlite_path)
    if backend in {"supabase", "firebase"}:
        raise NotImplementedError(
            f"Database backend '{backend}' adapter is not yet configured. "
            "Set OCEANSENTINEL_DB_BACKEND=sqlite for local persistence."
        )
    raise ValueError(f"Unsupported OCEANSENTINEL_DB_BACKEND: {backend!r}")
