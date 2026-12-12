"""Tests for SAR image preprocessing, GeoTIFF tag extraction, and /api/sar/analyze."""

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
from src.backend.config import PROJECT_ROOT, Settings
from src.sar_ml.predict_sar import (
    extract_geotiff_bounds,
    preprocess_sar_image_to_rgb,
)


def _make_png_bytes(width: int = 128, height: int = 128) -> bytes:
    arr = np.full((height, width), 25, dtype=np.uint8)
    # Bright target patch
    arr[48:64, 52:68] = 240
    buf = io.BytesIO()
    Image.fromarray(arr, mode="L").save(buf, format="PNG")
    return buf.getvalue()


def _make_geotiff(path: Path, width: int = 128, height: int = 128) -> None:
    arr = np.full((height, width), 120, dtype=np.uint16)
    arr[40:56, 60:76] = 45000
    # ModelPixelScaleTag (33550) & ModelTiepointTag (33922) in WGS84 degrees
    extratags = [
        (33550, "d", 3, (0.002, 0.002, 0.0), False),
        (33922, "d", 6, (0.0, 0.0, 0.0, 79.5, 7.2, 0.0), False),
    ]
    tifffile.imwrite(path, arr, extratags=extratags)


def test_preprocess_and_geotiff_bounds(tmp_path: Path) -> None:
    tif_path = tmp_path / "sample_sar.tif"
    _make_geotiff(tif_path, 128, 128)

    bounds, meta = extract_geotiff_bounds(tif_path)
    assert bounds is not None
    assert bounds["minLon"] == pytest.approx(79.5, abs=1e-4)
    assert bounds["maxLat"] == pytest.approx(7.2, abs=1e-4)
    assert "tiff_shape" in meta

    rgb, w, h = preprocess_sar_image_to_rgb(tif_path)
    assert (w, h) == (128, 128)
    assert rgb.mode == "RGB"


def test_sar_analyze_validation_and_inference(tmp_path: Path) -> None:
    sar_model = PROJECT_ROOT / "models" / "sar_ship_yolov8n.pt"
    settings = Settings(
        model_path=PROJECT_ROOT / "models" / "oceansentinel_model.joblib",
        metrics_path=PROJECT_ROOT / "models" / "metrics.json",
        sar_model_path=sar_model,
        sar_metrics_path=PROJECT_ROOT / "models" / "sar_metrics.json",
        db_backend="sqlite",
        sqlite_path=tmp_path / "sar_api_test.db",
        uploads_dir=tmp_path / "uploads",
        seed_on_startup=False,
    )
    app = create_app(settings)
    with TestClient(app) as client:
        # Reject .SAFE archive clearly
        safe_res = client.post(
            "/api/sar/analyze",
            files={"file": ("S1A_IW_GRDH.SAFE.zip", b"zipbytes", "application/zip")},
        )
        assert safe_res.status_code == 415
        assert ".SAFE" in safe_res.json()["detail"]

        # Reject unsupported text format
        txt_res = client.post(
            "/api/sar/analyze",
            files={"file": ("readme.txt", b"hello", "text/plain")},
        )
        assert txt_res.status_code == 415

        if not sar_model.exists():
            pytest.skip("Trained SAR weights not yet generated")

        # Real inference on PNG with bounds
        png_bytes = _make_png_bytes(160, 160)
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
        assert body["status"] in {"completed", "no_detections"}
        assert body["model_info"]["model_loaded"] is True

        # Preview endpoint serves PNG
        prev = client.get(body["preview_image_url"])
        assert prev.status_code == 200
        assert prev.headers["content-type"] == "image/png"

        # Persisted in /api/sar/analyses
        listed = client.get("/api/sar/analyses").json()
        assert listed["count"] == 1
        assert listed["analyses"][0]["analysis_id"] == body["analysis_id"]
