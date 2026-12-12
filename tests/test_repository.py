"""Tests for modular repository factory and SQLite persistence."""

from __future__ import annotations

from pathlib import Path

import pytest

from src.backend.config import Settings
from src.backend.repository import create_repository
from src.backend.schemas import (
    ReviewItemSchema,
    ScoredVesselResult,
    TrackPointSchema,
    VesselObservationSchema,
)
from src.backend.sqlite_repository import SQLiteMaritimeRepository


def test_repository_factory_supports_sqlite_and_guards_future_backends(tmp_path: Path) -> None:
    repo = create_repository(Settings(db_backend="sqlite", sqlite_path=tmp_path / "m.db"))
    assert isinstance(repo, SQLiteMaritimeRepository)

    with pytest.raises(NotImplementedError):
        create_repository(Settings(db_backend="supabase"))

    with pytest.raises(NotImplementedError):
        create_repository(Settings(db_backend="firebase"))


def test_sqlite_persistence_roundtrip(tmp_path: Path) -> None:
    db_path = tmp_path / "roundtrip.db"
    repo = SQLiteMaritimeRepository(db_path)
    repo.initialize()

    obs = VesselObservationSchema(
        id="v-100",
        name="TEST VESSEL",
        mmsi="419000100",
        category="fishing",
        flag="IN",
        latitude=9.5,
        longitude=76.1,
        speedKnots=5.2,
        courseDeg=180.0,
        observedAt="2026-12-12T08:00:00Z",
        source="Unit Test",
        synthetic=True,
    )
    repo.upsert_vessel_observation(obs, feature_payload={"vessel_class": "trawlers", "hours": 100.0, "positions": 250.0})
    repo.replace_track_points(
        "v-100",
        [
            TrackPointSchema(latitude=9.4, longitude=76.1, observedAt="2026-12-12T07:00:00Z"),
            TrackPointSchema(latitude=9.5, longitude=76.1, observedAt="2026-12-12T08:00:00Z"),
        ],
    )

    pred = ScoredVesselResult(
        mmsi="419000100",
        vessel_id="v-100",
        vessel_class="trawlers",
        disabling_risk_prob=0.12,
        decision_threshold=0.9089,
        supervised_disabling_flagged=False,
        unsupervised_anomaly_score=-0.11,
        unsupervised_anomaly_flag=False,
        observation_status="Consistent Observation",
        confidence="High",
        model_scope="test",
    )
    pred_id = repo.save_prediction(
        vessel_id="v-100",
        mmsi="419000100",
        feature_payload={"hours": 100.0},
        prediction=pred,
        scored_at="2026-12-12T08:01:00Z",
    )
    assert pred_id > 0

    review = ReviewItemSchema(
        id="rev-v-100",
        vesselId="v-100",
        kind="reporting_gap",
        summary="Test gap review",
        confidence=0.12,
        observedAt="2026-12-12T08:00:00Z",
        source="Unit Test",
        evidenceRefs=["obs:v-100"],
        status="new",
        synthetic=True,
        notes="",
    )
    repo.upsert_review(review)

    updated = repo.update_review("rev-v-100", status="reviewing", notes="Checking coastal receiver logs.")
    assert updated is not None
    assert updated.status == "reviewing"
    assert updated.notes == "Checking coastal receiver logs."

    # Re-open fresh repository instance to confirm disk persistence
    repo2 = SQLiteMaritimeRepository(db_path)
    snapshot = repo2.get_snapshot()
    assert len(snapshot.vessels) == 1
    assert snapshot.vessels[0].mlPrediction is not None
    assert snapshot.vessels[0].mlPrediction.disablingRiskProb == 0.12
    assert len(snapshot.tracks["v-100"]) == 2
    assert snapshot.reviews[0].status == "reviewing"
    assert snapshot.reviews[0].notes == "Checking coastal receiver logs."
