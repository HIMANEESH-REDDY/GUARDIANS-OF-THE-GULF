"""Tests for deterministic SAR preprocessing, GeoTIFF bounds, and /api/sar/analyze."""

from __future__ import annotations

import io
import json
from pathlib import Path

import numpy as np
import pytest
import tifffile
from fastapi.testclient import TestClient
from PIL import Image

from src.backend.app import create_app
from src.backend.config import Settings
from src.backend.sar_detector import extract_geotiff_bounds
from src.backend.sar_module.imaging import load_image


def _make_png_bytes(width: int = 160, height: int = 160) -> bytes:
    rng = np.random.default_rng(4)
    arr = rng.normal(22.0, 1.5, (height, width)).clip(0, 255).astype(np.uint8)
    arr[74:84, 74:84] = 245
    buf = io.BytesIO()
    Image.fromarray(arr, mode="L").save(buf, format="PNG")
    return buf.getvalue()


def _make_geotiff(path: Path, width: int = 128, height: int = 128) -> None:
    arr = np.full((height, width), 120, dtype=np.uint16)
    arr[40:56, 60:76] = 45000
    extratags = [
        (33550, "d", 3, (0.002, 0.002, 0.0), False),
        (33922, "d", 6, (0.0, 0.0, 0.0, 79.5, 7.2, 0.0), False),
    ]
    tifffile.imwrite(path, arr, extratags=extratags)


def test_image_loading_and_geotiff_bounds(tmp_path: Path) -> None:
    tif_path = tmp_path / "sample_sar.tif"
    _make_geotiff(tif_path, 128, 128)
    bounds, metadata = extract_geotiff_bounds(tif_path)
    assert bounds is not None
    assert bounds["minLon"] == pytest.approx(79.5, abs=1e-4)
    assert bounds["maxLat"] == pytest.approx(7.2, abs=1e-4)
    assert metadata["tiff_shape"] == [128, 128]
    assert load_image(tif_path).shape == (128, 128)


def test_sar_analyze_validation_and_deterministic_inference(tmp_path: Path) -> None:
    settings = Settings(
        db_backend="sqlite",
        sqlite_path=tmp_path / "sar_api_test.db",
        uploads_dir=tmp_path / "uploads",
        seed_on_startup=False,
    )
    with TestClient(create_app(settings)) as client:
        safe_res = client.post(
            "/api/sar/analyze",
            files={"file": ("S1A_IW_GRDH.SAFE.zip", b"zipbytes", "application/zip")},
        )
        assert safe_res.status_code == 415
        assert ".SAFE" in safe_res.json()["detail"]

        txt_res = client.post(
            "/api/sar/analyze",
            files={"file": ("readme.txt", b"hello", "text/plain")},
        )
        assert txt_res.status_code == 415

        png_bytes = _make_png_bytes()
        bounds_json = json.dumps({"minLat": 6.7, "minLon": 79.5, "maxLat": 7.2, "maxLon": 80.1})
        res = client.post(
            "/api/sar/analyze",
            files={"file": ("test_sar.png", png_bytes, "image/png")},
            data={
                "acquisition_timestamp": "2026-12-12T10:00:00Z",
                "region": "Indian Ocean",
                "bounds": bounds_json,
            },
        )
        assert res.status_code == 200
        body = res.json()
        assert body["image_width"] == 160
        assert body["image_height"] == 160
        assert body["status"] == "completed"
        assert body["number_of_detections"] >= 1
        assert body["model_info"]["model_loaded"] is False
        assert body["model_info"]["detector_ready"] is True
        assert body["scene_quality"]["model_loaded"] is False
        assert body["scene_quality"]["score_method"] == "rules_fallback"
        assert body["scene_quality"]["pixel_quality_status"] == "not_applicable_small_chip"
        assert body["scene_quality"]["human_review_required"] is True
        assert body["scene_quality"]["persistence_status"] == "saved"
        assessment = client.get(
            f"/api/model3/sar-quality/assessments/{body['scene_quality']['assessment_id']}"
        )
        assert assessment.status_code == 200
        pending_reviews = client.get(
            "/api/model3/sar-quality/reviews",
            params={"status": "pending"},
        ).json()
        assert pending_reviews["count"] == 1
        assert pending_reviews["reviews"][0]["assessment_id"] == body["scene_quality"]["assessment_id"]
        assert body["detections"][0]["label"] == "bright-target candidate"
        assert "not a confirmed ship" in body["detections"][0]["notes"].lower()

        invalid_threshold = client.post(
            "/api/sar/analyze",
            files={"file": ("threshold.png", png_bytes, "image/png")},
            data={"sigma_threshold": "20"},
        )
        assert invalid_threshold.status_code == 422

        preview = client.get(body["preview_image_url"])
        assert preview.status_code == 200
        assert preview.headers["content-type"] == "image/png"

        listed = client.get("/api/sar/analyses").json()
        assert listed["count"] == 1
        assert listed["analyses"][0]["analysis_id"] == body["analysis_id"]

        metrics = client.get("/api/sar/metrics").json()
        assert metrics["model_info"]["detector_ready"] is True
        assert metrics["model_info"]["model_loaded"] is False
        assert "labelled SAR scenes" in metrics["validation_note"]
