"""API and persistence tests for the isolated Model 3 scene-quality workflow."""
from __future__ import annotations

import hashlib
from pathlib import Path

from fastapi.testclient import TestClient

from src.backend.app import create_app
from src.backend.config import PROJECT_ROOT, Settings


def _test_app(tmp_path: Path):
    settings = Settings(
        model_path=PROJECT_ROOT / "models" / "oceansentinel_model.joblib",
        metrics_path=PROJECT_ROOT / "models" / "metrics.json",
        sar_quality_model_path=tmp_path / "not-trained.json",
        sar_quality_metrics_path=tmp_path / "not-trained.metrics.json",
        db_backend="sqlite",
        sqlite_path=tmp_path / "model3_test.db",
        seed_on_startup=False,
    )
    return create_app(settings)


def _payload() -> dict:
    return {
        "scene_token": hashlib.sha256(b"opaque-scene-token").hexdigest(),
        "valid_pixel_fraction": 0.99,
        "nodata_fraction": 0.01,
        "saturation_fraction": 0.001,
        "incidence_angle_deg": 35.0,
        "geolocation_rmse_m": 5.0,
        "range_pixel_spacing_m": 10.0,
        "azimuth_pixel_spacing_m": 10.0,
        "signal_to_noise_db": 12.0,
        "speckle_cv": 1.2,
        "polarization_count": 2,
        "radiometric_calibrated": True,
        "thermal_noise_removed": True,
        "terrain_corrected": True,
        "metadata_completeness": 0.98,
        "acquisition_age_hours": 24.0,
    }


def test_model3_status_uses_rules_fallback_when_no_checkpoint_exists(tmp_path: Path) -> None:
    app = _test_app(tmp_path)
    with TestClient(app) as client:
        health = client.get("/api/health")
        assert health.status_code == 200
        assert health.json()["status"] == "ok"
        assert health.json()["sar_quality_engine_ready"] is True
        response = client.get("/api/model3/sar-quality/status")
        assert response.status_code == 200
        body = response.json()
        assert body["model_loaded"] is False
        assert body["inference_mode"] == "rules_fallback"
        assert body["training_status"] == "awaiting_independently_reviewed_scene_labels"


def test_assessment_is_persisted_and_human_review_can_be_completed(tmp_path: Path) -> None:
    app = _test_app(tmp_path)
    with TestClient(app) as client:
        response = client.post("/api/model3/sar-quality/assess", json=_payload())
        assert response.status_code == 200
        assessment = response.json()
        assert assessment["score_method"] == "rules_fallback"
        assert assessment["model_probability"] is None
        assert assessment["review_required"] is True
        assert assessment["review_id"]

        retrieved = client.get(
            f"/api/model3/sar-quality/assessments/{assessment['assessment_id']}"
        )
        assert retrieved.status_code == 200
        assert retrieved.json()["assessment_id"] == assessment["assessment_id"]
        assert "scene_token" not in retrieved.json()

        queue = client.get("/api/model3/sar-quality/reviews", params={"status": "pending"})
        assert queue.status_code == 200
        assert queue.json()["count"] == 1
        review = queue.json()["reviews"][0]
        assert review["review_id"] == assessment["review_id"]

        updated = client.patch(
            f"/api/model3/sar-quality/reviews/{review['review_id']}",
            json={"status": "accepted", "notes": "Technical scene QA completed."},
        )
        assert updated.status_code == 200
        assert updated.json()["status"] == "accepted"
        assert updated.json()["notes"] == "Technical scene QA completed."

        accepted = client.get(
            "/api/model3/sar-quality/reviews", params={"status": "accepted"}
        )
        assert accepted.json()["count"] == 1


def test_model3_api_rejects_vessel_identifiers_and_coordinates(tmp_path: Path) -> None:
    app = _test_app(tmp_path)
    payload = _payload()
    payload["mmsi"] = "123456789"
    payload["latitude"] = 12.5
    with TestClient(app) as client:
        response = client.post("/api/model3/sar-quality/assess", json=payload)
        assert response.status_code == 422


def test_model3_api_rejects_nonopaque_scene_token(tmp_path: Path) -> None:
    app = _test_app(tmp_path)
    payload = _payload()
    payload["scene_token"] = "scene-name-or-path"
    with TestClient(app) as client:
        response = client.post("/api/model3/sar-quality/assess", json=payload)
        assert response.status_code == 422


def test_review_queue_survives_application_restart(tmp_path: Path) -> None:
    app = _test_app(tmp_path)
    with TestClient(app) as client:
        created = client.post("/api/model3/sar-quality/assess", json=_payload())
        assert created.status_code == 200
        review_id = created.json()["review_id"]

    restarted_app = _test_app(tmp_path)
    with TestClient(restarted_app) as client:
        queue = client.get("/api/model3/sar-quality/reviews", params={"status": "pending"})
        assert queue.status_code == 200
        assert queue.json()["count"] == 1
        assert queue.json()["reviews"][0]["review_id"] == review_id
