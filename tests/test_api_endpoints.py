"""End-to-end API tests for deterministic STARFORGE runtime contracts."""

from pathlib import Path

from fastapi.testclient import TestClient

from src.backend.app import create_app
from src.backend.config import Settings


def _make_test_app(tmp_path: Path):
    settings = Settings(
        db_backend="sqlite",
        sqlite_path=tmp_path / "api_test.db",
        uploads_dir=tmp_path / "uploads",
        seed_on_startup=True,
    )
    return create_app(settings)


def test_status_health_and_vessels_contract(tmp_path: Path) -> None:
    with TestClient(_make_test_app(tmp_path)) as client:
        health = client.get("/api/health")
        assert health.status_code == 200
        assert health.json()["model_loaded"] is False
        assert health.json()["sar_detector_ready"] is True
        assert health.json()["ais_engine_ready"] is True
        assert health.json()["vessels_count"] >= 8

        status_res = client.get("/api/status")
        assert status_res.status_code == 200
        status = status_res.json()
        assert status["mode"] == "demo"
        assert status["modelLoaded"] is False
        assert "synthetic" in status["message"].lower()

        vessels_res = client.get("/api/vessels")
        assert vessels_res.status_code == 200
        snapshot = vessels_res.json()
        assert len(snapshot["vessels"]) >= 8
        assert len(snapshot["reviews"]) >= 1
        assert all(v["synthetic"] is True for v in snapshot["vessels"])
        assert all(v.get("mlPrediction") is None for v in snapshot["vessels"])
        assert "legacy ml predictions" in snapshot["attribution"].lower()


def test_cors_headers_allow_vite_origin(tmp_path: Path) -> None:
    with TestClient(_make_test_app(tmp_path)) as client:
        response = client.options(
            "/api/vessels",
            headers={
                "Origin": "http://localhost:5173",
                "Access-Control-Request-Method": "GET",
            },
        )
        assert response.status_code == 200
        assert response.headers.get("access-control-allow-origin") == "http://localhost:5173"


def test_legacy_ml_endpoints_are_retired_and_history_is_archived(tmp_path: Path) -> None:
    with TestClient(_make_test_app(tmp_path)) as client:
        assert client.post("/api/predict", json={}).status_code == 410
        assert client.post("/api/vessels/os-vessel-4/score").status_code == 410

        predictions = client.get("/api/predictions").json()
        assert predictions["count"] == 0
        assert predictions["status"] == "archived"

        metrics = client.get("/api/model/metrics")
        assert metrics.status_code == 200
        assert metrics.json()["model_info"]["model_loaded"] is False
        assert metrics.json()["model_info"]["status"] == "archived"


def test_review_update_and_missing_review(tmp_path: Path) -> None:
    with TestClient(_make_test_app(tmp_path)) as client:
        reviews = client.get("/api/reviews").json()
        assert len(reviews) >= 1
        review_id = reviews[0]["id"]

        patched = client.patch(
            f"/api/reviews/{review_id}",
            json={"status": "escalated", "notes": "Escalated for coastal verification."},
        )
        assert patched.status_code == 200
        assert patched.json()["status"] == "escalated"
        assert patched.json()["notes"] == "Escalated for coastal verification."

        missing = client.patch("/api/reviews/nonexistent-id", json={"status": "dismissed"})
        assert missing.status_code == 404
