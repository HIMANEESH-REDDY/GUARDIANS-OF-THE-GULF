"""Regression tests proving the runtime no longer loads trained ML artifacts."""

from pathlib import Path

from fastapi.testclient import TestClient

from src.backend.app import create_app
from src.backend.config import Settings


def test_startup_does_not_require_or_load_trained_model_files(tmp_path: Path):
    settings = Settings(
        model_path=tmp_path / "missing-behavioral-model.joblib",
        metrics_path=tmp_path / "missing-behavioral-metrics.json",
        sar_model_path=tmp_path / "missing-sar-model.pt",
        sar_metrics_path=tmp_path / "missing-sar-metrics.json",
        db_backend="sqlite",
        sqlite_path=tmp_path / "no_ml_runtime.db",
        uploads_dir=tmp_path / "uploads",
        seed_on_startup=True,
    )
    with TestClient(create_app(settings)) as client:
        health = client.get("/api/health")
        assert health.status_code == 200
        body = health.json()
        assert body["model_loaded"] is False
        assert body["sar_model_loaded"] is False
        assert body["sar_detector_ready"] is True
        assert body["sar_quality_engine_ready"] is True
        assert body["ais_engine_ready"] is True
        # LLM readiness is environment-dependent and does not affect local model-free startup.
        assert isinstance(body["llm_configured"], bool)
        assert body["vessels_count"] >= 8

        retired = client.post("/api/predict", json={})
        assert retired.status_code == 410
        rescore = client.post("/api/vessels/os-vessel-4/score")
        assert rescore.status_code == 410

        metrics = client.get("/api/model/metrics")
        assert metrics.status_code == 200
        assert metrics.json()["model_info"]["status"] == "archived"
