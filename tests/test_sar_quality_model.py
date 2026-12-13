"""Unit tests for non-identifying SAR scene-quality features and XGBoost training."""
from __future__ import annotations

import csv
import hashlib
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

from src.ml.sar_quality import (
    FEATURE_COLUMNS,
    MODEL_FEATURE_COLUMNS,
    assess_rules,
    extract_scene_pixel_quality,
    model_feature_vector,
    validate_scene_features,
)
from src.ml.train_sar_quality import load_reviewed_rows, split_groups, train_model
from src.backend.sar_quality_service import SarSceneQualityService


def good_features() -> dict:
    return {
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


def make_reviewed_csv(path: Path) -> None:
    columns = ["scene_group_sha256", "usable_label", *FEATURE_COLUMNS]
    with path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=columns)
        writer.writeheader()
        for group_index in range(40):
            quality = group_index / 39
            label = int(quality >= 0.48)
            for replicate in range(2):
                valid = 0.65 + 0.34 * quality
                row = {
                    "scene_group_sha256": hashlib.sha256(
                        f"synthetic-test-group-{group_index}".encode()
                    ).hexdigest(),
                    "usable_label": label,
                    "valid_pixel_fraction": valid,
                    "nodata_fraction": 1.0 - valid,
                    "saturation_fraction": 0.001,
                    "incidence_angle_deg": 25.0 + 20.0 * quality,
                    "geolocation_rmse_m": 40.0 - 35.0 * quality,
                    "range_pixel_spacing_m": 10.0,
                    "azimuth_pixel_spacing_m": 10.0,
                    "signal_to_noise_db": -2.0 + 22.0 * quality,
                    "speckle_cv": 4.0 - 2.8 * quality,
                    "polarization_count": 2,
                    "radiometric_calibrated": quality >= 0.25,
                    "thermal_noise_removed": True,
                    "terrain_corrected": quality >= 0.20,
                    "metadata_completeness": 0.60 + 0.39 * quality,
                    "acquisition_age_hours": 12 + replicate,
                }
                writer.writerow(row)


def test_feature_vector_tracks_missingness_and_fixed_order() -> None:
    values = good_features()
    values["signal_to_noise_db"] = None
    vector = model_feature_vector(values)
    assert len(vector) == len(MODEL_FEATURE_COLUMNS)
    assert np.isnan(vector[FEATURE_COLUMNS.index("signal_to_noise_db")])
    missing_index = len(FEATURE_COLUMNS) + FEATURE_COLUMNS.index("signal_to_noise_db")
    assert vector[missing_index] == 1.0


def test_scene_pixel_extractor_returns_only_scene_wide_quality_fractions() -> None:
    scene = np.ones((512, 512), dtype=np.int16)
    scene[0, 0] = -999
    scene[0, 1] = 32767
    result = extract_scene_pixel_quality(
        scene, nodata_value=-999, saturation_value=32767
    )
    assert result["valid_pixel_fraction"] == pytest.approx(1 - 1 / scene.size)
    assert result["nodata_fraction"] == pytest.approx(1 / scene.size, abs=1e-8)
    assert result["saturation_fraction"] == pytest.approx(1 / scene.size, abs=1e-8)
    assert set(result) == {
        "valid_pixel_fraction",
        "nodata_fraction",
        "saturation_fraction",
    }


def test_scene_pixel_extractor_rejects_small_crops_and_multiband_arrays() -> None:
    with pytest.raises(ValueError):
        extract_scene_pixel_quality(np.ones((128, 128), dtype=np.float32))
    with pytest.raises(ValueError):
        extract_scene_pixel_quality(np.ones((2, 512, 512), dtype=np.float32))


def test_rules_fallback_is_bounded_and_explicitly_nonprobabilistic() -> None:
    result = assess_rules(good_features())
    assert result["data_sufficiency"] == "sufficient"
    assert result["quality_score"] > 80
    assert result["quality_band"] == "high"
    assert result["missing_fields"] == []


def test_critical_missing_metadata_caps_fallback_and_requires_review() -> None:
    values = good_features()
    values["geolocation_rmse_m"] = None
    values["radiometric_calibrated"] = None
    result = assess_rules(values)
    assert result["data_sufficiency"] == "insufficient"
    assert result["quality_score"] <= 49
    assert "missing_critical_geolocation_rmse_m" in result["quality_flags"]
    assert "missing_critical_radiometric_calibrated" in result["quality_flags"]


def test_uploaded_scene_assessment_extracts_full_scene_quality_and_requires_review(tmp_path: Path) -> None:
    image_path = tmp_path / "full_scene.png"
    pixels = np.full((512, 512), 100, dtype=np.uint8)
    pixels[0, 0] = 255
    Image.fromarray(pixels).save(image_path)

    metadata = {
        "incidence_angle_deg": 35.0,
        "geolocation_rmse_m": 5.0,
        "range_pixel_spacing_m": 10.0,
        "azimuth_pixel_spacing_m": 10.0,
        "signal_to_noise_db": 15.0,
        "speckle_cv": 1.2,
        "polarization_count": 2,
        "radiometric_calibrated": True,
        "thermal_noise_removed": True,
        "terrain_corrected": True,
    }
    service = SarSceneQualityService(tmp_path / "missing.json", tmp_path / "missing-metrics.json")
    service.load()
    result = service.assess_file(
        image_path,
        metadata_features=metadata,
        acquisition_timestamp=datetime.now(timezone.utc).isoformat(),
    )

    assert result["score_method"] == "rules_fallback"
    assert result["pixel_quality_status"] == "computed_full_scene"
    assert result["features"]["valid_pixel_fraction"] == pytest.approx(1.0)
    assert result["features"]["nodata_fraction"] == pytest.approx(0.0)
    assert result["features"]["saturation_fraction"] == pytest.approx(1 / pixels.size, abs=1e-8)
    assert result["features"]["metadata_completeness"] == pytest.approx(1.0)
    assert result["data_sufficiency"] == "sufficient"
    assert result["human_review_required"] is True
    assert result["review_required"] is True


def test_feature_contract_rejects_identity_and_location_fields() -> None:
    values = good_features()
    values["mmsi"] = "123456789"
    with pytest.raises(ValueError):
        validate_scene_features(values)


def test_training_csv_requires_reviewed_labels_and_disjoint_groups(tmp_path: Path) -> None:
    csv_path = tmp_path / "reviewed.csv"
    make_reviewed_csv(csv_path)
    rows = load_reviewed_rows(csv_path)
    train_idx, calibration_idx, test_idx = split_groups(rows, seed=42)
    groups = [
        {rows[i]["scene_group_sha256"] for i in indices}
        for indices in (train_idx, calibration_idx, test_idx)
    ]
    assert not groups[0] & groups[1]
    assert not groups[0] & groups[2]
    assert not groups[1] & groups[2]


def test_xgboost_training_calibrates_and_exports_only_after_heldout_gates(
    tmp_path: Path,
) -> None:
    pytest.importorskip("xgboost")
    csv_path = tmp_path / "reviewed.csv"
    model_path = tmp_path / "model.json"
    metrics_path = tmp_path / "metrics.json"
    make_reviewed_csv(csv_path)
    result = train_model(csv_path, model_path, metrics_path, seed=42)
    assert result["dataset"]["rows"] == 80
    assert result["promotion"]["passed"] is True
    assert result["checkpoint_exported"] is True
    assert model_path.is_file()
    assert metrics_path.is_file()
    assert len(result["model_sha256"]) == 64
    assert result["calibration"]["method"] == "platt_sigmoid"

    service = SarSceneQualityService(model_path, metrics_path)
    service.load()
    assert service.is_model_loaded is True
    assessed = service.assess(good_features())
    assert assessed["score_method"] == "xgboost_calibrated"
    assert 0.0 <= assessed["model_probability"] <= 1.0


def test_training_rejects_missing_scene_qa_dataset(tmp_path: Path) -> None:
    with pytest.raises(FileNotFoundError):
        load_reviewed_rows(tmp_path / "not-present.csv")
