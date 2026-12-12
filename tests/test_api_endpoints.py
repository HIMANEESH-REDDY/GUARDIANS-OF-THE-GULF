"""End-to-end FastAPI endpoint tests for OceanSentinel AI."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from src.backend.app import create_app
from src.backend.config import PROJECT_ROOT, Settings


def _make_test_app(tmp_path: Path):
    settings = Settings(
        model_path=PROJECT_ROOT / "models" / "oceansentinel_model.joblib",
        metrics_path=PROJECT_ROOT / "models" / "metrics.json",
        db_backend="sqlite",
        sqlite_path=tmp_path / "api_test.db",
        seed_on_startup=True,
    )
    return create_app(settings)


def test_status_health_and_vessels_contract(tmp_path: Path) -> None:
    app = _make_test_app(tmp_path)
    with TestClient(app) as client:
        health = client.get("/api/health")
        assert health.status_code == 200
        assert health.json()["model_loaded"] is True
        assert health.json()["vessels_count"] >= 8

        status_res = client.get("/api/status")
        assert status_res.status_code == 200
        st = status_res.json()
        assert st["mode"] == "demo"
        assert st["modelLoaded"] is True
        assert "synthetic" in st["message"].lower()

        vessels_res = client.get("/api/vessels")
        assert vessels_res.status_code == 200
        snap = vessels_res.json()
        assert len(snap["vessels"]) >= 8
        assert len(snap["reviews"]) >= 1
        assert all(v["synthetic"] is True for v in snap["vessels"])
        assert all(v["mlPrediction"] is not None for v in snap["vessels"])
        assert "not raw SAR imagery" in snap["attribution"]


def test_cors_headers_allow_vite_origin(tmp_path: Path) -> None:
    app = _make_test_app(tmp_path)
    with TestClient(app) as client:
        res = client.options(
            "/api/vessels",
            headers={
                "Origin": "http://localhost:5173",
                "Access-Control-Request-Method": "GET",
            },
        )
        assert res.status_code == 200
        assert res.headers.get("access-control-allow-origin") == "http://localhost:5173"


def test_predict_endpoint_persists_and_handles_invalid_payloads(tmp_path: Path) -> None:
    app = _make_test_app(tmp_path)
    with TestClient(app) as client:
        # Invalid payload -> 422
        bad = client.post("/api/predict", json={"vessels": [{"vessel_class": "trawlers", "hours": -1, "positions": 10}]})
        assert bad.status_code == 422

        # Missing required fields -> 422
        empty = client.post("/api/predict", json={})
        assert empty.status_code == 422

        # Valid prediction with persistence + spatial coords
        payload = {
            "persist": True,
            "synthetic": True,
            "vessels": [
                {
                    "vessel_id": "custom-1",
                    "name": "CUSTOM TEST LONGLINER",
                    "mmsi": "918000019",
                    "vessel_class": "drifting_longlines",
                    "is_fishing": True,
                    "latitude": 12.2,
                    "longitude": 64.4,
                    "hours": 4581.0,
                    "positions": 11845.0,
                    "active_hours": 4498.0,
                    "active_positions": 11660.0,
                    "average_voyage_duration_hours": 4581.0,
                    "number_voyages": 1.0,
                    "gaps_count": 105.0,
                    "disabling_over_12_hours": 20.0,
                    "disabling_over_24_hours": 13.0,
                    "overlap_hours_multinames": 271.0,
                }
            ],
        }
        res = client.post("/api/predict", json=payload)
        assert res.status_code == 200
        body = res.json()
        assert body["count"] == 1
        assert body["persisted"] is True
        pred = body["predictions"][0]
        assert pred["observation_status"] == "Potential Anomaly"
        assert pred["supervised_disabling_flagged"] is True
        assert pred["unsupervised_anomaly_flag"] is True

        # Confirm persisted in /api/vessels and /api/predictions
        snap = client.get("/api/vessels").json()
        assert any(v["id"] == "custom-1" for v in snap["vessels"])
        preds = client.get("/api/predictions", params={"vessel_id": "custom-1"}).json()
        assert preds["count"] == 1


def test_review_update_and_rescore_endpoints(tmp_path: Path) -> None:
    app = _make_test_app(tmp_path)
    with TestClient(app) as client:
        reviews = client.get("/api/reviews").json()
        assert len(reviews) >= 1
        rev_id = reviews[0]["id"]

        patch = client.patch(
            f"/api/reviews/{rev_id}",
            json={"status": "escalated", "notes": "Escalated for coastal verification."},
        )
        assert patch.status_code == 200
        assert patch.json()["status"] == "escalated"
        assert patch.json()["notes"] == "Escalated for coastal verification."

        missing = client.patch("/api/reviews/nonexistent-id", json={"status": "dismissed"})
        assert missing.status_code == 404

        rescore = client.post("/api/vessels/os-vessel-4/score")
        assert rescore.status_code == 200
        assert rescore.json()["observation_status"] == "Potential Anomaly"

        metrics = client.get("/api/model/metrics")
        assert metrics.status_code == 200
        assert metrics.json()["model_info"]["model_loaded"] is True
