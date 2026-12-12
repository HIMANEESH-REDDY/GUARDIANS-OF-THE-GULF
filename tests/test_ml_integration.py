"""Tests for OceanSentinel ML model loading, scoring, and error handling."""

from __future__ import annotations

from pathlib import Path

import pytest
from pydantic import ValidationError

from src.backend.config import PROJECT_ROOT
from src.backend.ml_service import (
    ModelNotLoadedError,
    OceanSentinelMLService,
)
from src.backend.schemas import PredictRequest, VesselFeatureInput

MODEL_PATH = PROJECT_ROOT / "models" / "oceansentinel_model.joblib"
METRICS_PATH = PROJECT_ROOT / "models" / "metrics.json"


def test_model_bundle_loads_and_exposes_metadata() -> None:
    svc = OceanSentinelMLService(MODEL_PATH, METRICS_PATH)
    assert not svc.is_loaded
    svc.load()
    assert svc.is_loaded
    assert 0.0 < svc.decision_threshold < 1.0
    assert len(svc.feature_columns) == 36
    info = svc.get_model_info()
    assert info["model_loaded"] is True
    assert "not detect vessels from raw SAR imagery" in info["scope_note"]
    metrics = svc.get_metrics()
    assert metrics["supervised_f1_tuned"]["roc_auc"] > 0.9


def test_scoring_without_loading_raises() -> None:
    svc = OceanSentinelMLService(MODEL_PATH)
    with pytest.raises(ModelNotLoadedError):
        svc.score([VesselFeatureInput(vessel_class="trawlers", hours=50.0, positions=120.0)])


def test_missing_model_file_raises(tmp_path: Path) -> None:
    svc = OceanSentinelMLService(tmp_path / "does_not_exist.joblib")
    with pytest.raises(FileNotFoundError):
        svc.load()


def test_score_vessels_distinguishes_statuses_and_models() -> None:
    svc = OceanSentinelMLService(MODEL_PATH, METRICS_PATH)
    svc.load()

    consistent = VesselFeatureInput(
        mmsi="470100211",
        vessel_class="tanker",
        is_fishing=False,
        ais_shipname="GULF HORIZON",
        registry_shipname="GULF HORIZON",
        ais_imo="9411022",
        registry_imo="9411022",
        best_flag="ARE",
        top_port_state="ARE",
        hours=420.0,
        positions=1480.0,
        active_hours=395.0,
        active_positions=1410.0,
        average_voyage_duration_hours=84.0,
        number_voyages=5.0,
        gaps_count=1.0,
    )
    insufficient = VesselFeatureInput(
        mmsi="130000053",
        vessel_class="trawlers",
        is_fishing=True,
        hours=4.5,
        positions=14.0,
        active_hours=4.5,
        active_positions=14.0,
    )
    high_risk = VesselFeatureInput(
        mmsi="918000019",
        vessel_class="drifting_longlines",
        is_fishing=True,
        hours=4581.0,
        positions=11845.0,
        active_hours=4498.0,
        active_positions=11660.0,
        average_voyage_duration_hours=4581.0,
        number_voyages=1.0,
        gaps_count=105.0,
        disabling_over_12_hours=20.0,
        disabling_over_24_hours=13.0,
        overlap_hours_multinames=271.0,
    )

    results = svc.score([consistent, insufficient, high_risk])
    assert len(results) == 3

    assert results[0].observation_status == "Consistent Observation"
    assert results[0].supervised_disabling_flagged is False

    assert results[1].observation_status == "Insufficient Data"
    assert results[1].confidence == "Low"

    assert results[2].observation_status == "Potential Anomaly"
    assert results[2].supervised_disabling_flagged is True
    assert results[2].disabling_risk_prob >= results[2].decision_threshold
    assert results[2].unsupervised_anomaly_flag is True


def test_invalid_inputs_rejected_by_schema() -> None:
    with pytest.raises(ValidationError):
        VesselFeatureInput(vessel_class="", hours=10.0, positions=20.0)
    with pytest.raises(ValidationError):
        VesselFeatureInput(vessel_class="trawlers", hours=-5.0, positions=20.0)
    with pytest.raises(ValidationError):
        VesselFeatureInput(vessel_class="trawlers", hours=10.0, positions=20.0, active_hours=25.0)
    with pytest.raises(ValidationError):
        PredictRequest.model_validate({})
