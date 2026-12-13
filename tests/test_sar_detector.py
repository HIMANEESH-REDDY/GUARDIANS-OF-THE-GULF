import io
from pathlib import Path

import numpy as np
import pytest
import tifffile
from PIL import Image

from src.backend.sar_detector import SarCfarInferenceService, extract_geotiff_bounds
from src.backend.sar_module.imaging import cfar_candidates, load_image


def _scene(height=128, width=128):
    rng = np.random.default_rng(7)
    scene = rng.normal(24.0, 1.8, (height, width)).astype(np.float32)
    scene[60:70, 60:70] += 160.0
    return scene


def test_cfar_proposes_bright_target_and_preserves_score_semantics():
    detections = cfar_candidates(_scene(), sigma_threshold=3.8)
    assert detections
    top = detections[0]
    assert top["area_pixels"] >= 3
    assert 0.0 < top["relative_score"] < 1.0
    assert top["peak_score"] >= top["mean_score"]


def test_uniform_scene_does_not_create_candidate():
    scene = np.full((128, 128), 20.0, dtype=np.float32)
    assert cfar_candidates(scene) == []


def test_invalid_cfar_window_is_rejected():
    with pytest.raises(ValueError):
        cfar_candidates(_scene(), guard_radius=5, background_radius=5)


def test_service_creates_geolocated_candidates_and_preview(tmp_path: Path):
    scene = _scene()
    image_path = tmp_path / "synthetic_sar.png"
    preview_path = tmp_path / "preview.png"
    Image.fromarray(np.clip(scene, 0, 255).astype(np.uint8), mode="L").save(image_path)

    service = SarCfarInferenceService()
    service.load()
    detections, width, height = service.predict_image(
        image_path,
        preview_out=preview_path,
        bounds={"minLat": 11.9, "minLon": 52.8, "maxLat": 12.5, "maxLon": 53.5},
    )

    assert (width, height) == (128, 128)
    assert detections
    assert detections[0].label == "bright-target candidate"
    assert detections[0].latitude is not None
    assert detections[0].longitude is not None
    assert preview_path.exists()
    assert Image.open(preview_path).format == "PNG"
    info = service.get_info()
    assert info["detector_ready"] is True
    assert info["model_loaded"] is False
    assert "not a probability" in info["score_semantics"]


def test_geotiff_bounds_are_read_without_importing_ml(tmp_path: Path):
    image_path = tmp_path / "scene.tif"
    tags = [
        (33550, "d", 3, (0.002, 0.002, 0.0), False),
        (33922, "d", 6, (0.0, 0.0, 0.0, 79.5, 7.2, 0.0), False),
    ]
    tifffile.imwrite(image_path, _scene().astype(np.uint16), extratags=tags)
    bounds, metadata = extract_geotiff_bounds(image_path)
    assert bounds is not None
    assert bounds["minLon"] == pytest.approx(79.5, abs=1e-4)
    assert bounds["maxLat"] == pytest.approx(7.2, abs=1e-4)
    assert metadata["tiff_shape"] == [128, 128]
    assert load_image(image_path).shape == (128, 128)
