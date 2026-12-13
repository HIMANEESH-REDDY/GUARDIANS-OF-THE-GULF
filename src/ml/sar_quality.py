"""Non-identifying SAR scene-quality feature contract and conservative fallback.

This module evaluates scene metadata and image-quality summaries only. It does not
accept vessel identifiers, coordinates, tracks, ship detections, or AIS records.
"""
from __future__ import annotations

import math
from typing import Any, Callable

FEATURE_COLUMNS = (
    "valid_pixel_fraction",
    "nodata_fraction",
    "saturation_fraction",
    "incidence_angle_deg",
    "geolocation_rmse_m",
    "range_pixel_spacing_m",
    "azimuth_pixel_spacing_m",
    "signal_to_noise_db",
    "speckle_cv",
    "polarization_count",
    "radiometric_calibrated",
    "thermal_noise_removed",
    "terrain_corrected",
    "metadata_completeness",
    "acquisition_age_hours",
)
BOOLEAN_COLUMNS = frozenset(
    {"radiometric_calibrated", "thermal_noise_removed", "terrain_corrected"}
)
MODEL_FEATURE_COLUMNS = FEATURE_COLUMNS + tuple(
    f"{name}_missing" for name in FEATURE_COLUMNS
)
CRITICAL_COLUMNS = frozenset(
    {
        "valid_pixel_fraction",
        "nodata_fraction",
        "incidence_angle_deg",
        "geolocation_rmse_m",
        "radiometric_calibrated",
        "terrain_corrected",
    }
)
FEATURE_BOUNDS: dict[str, tuple[float, float]] = {
    "valid_pixel_fraction": (0.0, 1.0),
    "nodata_fraction": (0.0, 1.0),
    "saturation_fraction": (0.0, 1.0),
    "incidence_angle_deg": (0.0, 70.0),
    "geolocation_rmse_m": (0.0, 1000.0),
    "range_pixel_spacing_m": (0.001, 1000.0),
    "azimuth_pixel_spacing_m": (0.001, 1000.0),
    "signal_to_noise_db": (-100.0, 150.0),
    "speckle_cv": (0.0, 50.0),
    "polarization_count": (1.0, 4.0),
    "metadata_completeness": (0.0, 1.0),
    "acquisition_age_hours": (0.0, 200000.0),
}


def validate_scene_features(values: dict[str, Any]) -> dict[str, float | bool | None]:
    """Validate the strict, non-identifying feature allowlist."""
    if not isinstance(values, dict):
        raise ValueError("Scene quality features must be an object")
    unexpected = set(values) - set(FEATURE_COLUMNS)
    if unexpected:
        raise ValueError(f"Unsupported scene-quality fields: {sorted(unexpected)}")

    clean: dict[str, float | bool | None] = {}
    for name in FEATURE_COLUMNS:
        value = values.get(name)
        if value is None:
            clean[name] = None
            continue
        if name in BOOLEAN_COLUMNS:
            if type(value) is not bool:
                raise ValueError(f"{name} must be a boolean or null")
            clean[name] = value
            continue
        if name == "polarization_count" and type(value) is not int:
            raise ValueError("polarization_count must be an integer or null")
        if type(value) not in (int, float) or not math.isfinite(float(value)):
            raise ValueError(f"{name} must be a finite number or null")
        number = float(value)
        low, high = FEATURE_BOUNDS[name]
        if not low <= number <= high:
            raise ValueError(f"{name} must be between {low} and {high}")
        clean[name] = int(number) if name == "polarization_count" else number

    valid = clean["valid_pixel_fraction"]
    nodata = clean["nodata_fraction"]
    saturated = clean["saturation_fraction"]
    if valid is not None and nodata is not None and abs(float(valid) + float(nodata) - 1.0) > 0.08:
        raise ValueError("valid_pixel_fraction and nodata_fraction must approximately sum to 1")
    if valid is not None and saturated is not None and float(saturated) > float(valid):
        raise ValueError("saturation_fraction cannot exceed valid_pixel_fraction")
    return clean


def model_feature_vector(values: dict[str, Any]) -> list[float]:
    """Return stable XGBoost features, preserving missingness explicitly."""
    clean = validate_scene_features(values)
    vector: list[float] = []
    missing: list[float] = []
    for name in FEATURE_COLUMNS:
        value = clean[name]
        missing.append(1.0 if value is None else 0.0)
        if value is None:
            vector.append(float("nan"))
        else:
            vector.append(float(value))
    return vector + missing


def assess_rules(values: dict[str, Any]) -> dict[str, Any]:
    """Conservative deterministic fallback; its score is not a probability."""
    clean = validate_scene_features(values)
    missing = [name for name in FEATURE_COLUMNS if clean[name] is None]
    missing_critical = sorted(CRITICAL_COLUMNS.intersection(missing))
    if len(missing_critical) >= 2 or len(missing) >= 8:
        sufficiency = "insufficient"
    elif missing:
        sufficiency = "partial"
    else:
        sufficiency = "sufficient"

    score = 100.0 - 2.0 * len(missing)
    flags: list[str] = []

    def penalize(field: str, predicate: Callable[[float], bool], penalty: float, flag: str) -> None:
        nonlocal score
        if clean[field] is not None and predicate(float(clean[field])):
            score -= penalty
            flags.append(flag)

    penalize("valid_pixel_fraction", lambda v: v < 0.95, 5, "valid_pixel_coverage_below_95pct")
    penalize("valid_pixel_fraction", lambda v: v < 0.80, 12, "valid_pixel_coverage_low")
    penalize("nodata_fraction", lambda v: v > 0.05, 5, "nodata_above_5pct")
    penalize("nodata_fraction", lambda v: v > 0.20, 12, "nodata_above_20pct")
    penalize("saturation_fraction", lambda v: v > 0.005, 5, "saturation_detected")
    penalize("saturation_fraction", lambda v: v > 0.03, 10, "saturation_high")
    penalize("incidence_angle_deg", lambda v: v < 20 or v > 50, 5, "incidence_angle_outside_preferred_range")
    penalize("geolocation_rmse_m", lambda v: v > 10, 5, "geolocation_rmse_elevated")
    penalize("geolocation_rmse_m", lambda v: v > 30, 12, "geolocation_rmse_high")
    penalize("signal_to_noise_db", lambda v: v < 3, 10, "signal_to_noise_low")
    penalize("speckle_cv", lambda v: v > 2.5, 8, "speckle_variability_elevated")
    penalize("speckle_cv", lambda v: v > 4.0, 12, "speckle_variability_high")
    penalize("metadata_completeness", lambda v: v < 0.90, 5, "metadata_not_complete")
    penalize("metadata_completeness", lambda v: v < 0.70, 10, "metadata_completeness_low")

    for name in missing_critical:
        flags.append(f"missing_critical_{name}")
    if clean["radiometric_calibrated"] is False:
        score -= 20
        flags.append("radiometric_calibration_not_confirmed")
    if clean["thermal_noise_removed"] is False:
        score -= 8
        flags.append("thermal_noise_removal_not_confirmed")
    if clean["terrain_corrected"] is False:
        score -= 15
        flags.append("terrain_correction_not_confirmed")
    if sufficiency == "insufficient":
        score = min(score, 49.0)
        flags.append("insufficient_scene_metadata")
    elif sufficiency == "partial":
        score = min(score, 69.0)
        flags.append("partial_scene_metadata")

    score = round(max(0.0, min(100.0, score)), 1)
    band = "high" if score >= 85 else "moderate" if score >= 65 else "low"
    return {
        "quality_score": score,
        "quality_band": band,
        "data_sufficiency": sufficiency,
        "missing_fields": missing,
        "quality_flags": sorted(set(flags)),
    }


def sigmoid(value: float) -> float:
    clipped = max(-60.0, min(60.0, value))
    return 1.0 / (1.0 + math.exp(-clipped))


def apply_platt_calibration(probability: float, slope: float, intercept: float) -> float:
    """Apply the persisted sigmoid calibration to an uncalibrated model probability."""
    p = max(1e-7, min(1.0 - 1e-7, float(probability)))
    logit = math.log(p / (1.0 - p))
    return sigmoid(float(slope) * logit + float(intercept))


def extract_scene_pixel_quality(
    scene: Any,
    nodata_value: float | int | None = None,
    saturation_value: float | int | None = None,
    minimum_pixels: int = 262144,
) -> dict[str, float | None]:
    """Extract non-identifying coverage metrics from a full-scene 2D SAR raster.

    Small image chips and multi-band/object crops are rejected. This utility
    deliberately emits only scene-wide validity and saturation fractions.
    """
    try:
        import numpy as np
    except ImportError as exc:
        raise RuntimeError("NumPy is required for SAR raster feature extraction") from exc

    array = np.asarray(scene)
    if array.ndim != 2 or not np.issubdtype(array.dtype, np.number):
        raise ValueError("Expected one numeric 2D SAR scene band")
    if array.size < minimum_pixels or min(array.shape) < 256:
        raise ValueError("Input is too small to be treated as a full-scene quality raster")
    if minimum_pixels < 262144:
        raise ValueError("minimum_pixels cannot be lowered below 262144")

    valid_mask = np.isfinite(array)
    if nodata_value is not None:
        if isinstance(nodata_value, float) and math.isnan(nodata_value):
            valid_mask &= ~np.isnan(array)
        else:
            valid_mask &= array != nodata_value

    total = int(array.size)
    valid_count = int(valid_mask.sum())
    valid_fraction = valid_count / total
    nodata_fraction = 1.0 - valid_fraction

    saturation_fraction: float | None = None
    if saturation_value is not None:
        if not math.isfinite(float(saturation_value)):
            raise ValueError("saturation_value must be finite")
        saturation_count = int((valid_mask & (array == saturation_value)).sum())
        saturation_fraction = saturation_count / total

    return {
        "valid_pixel_fraction": round(valid_fraction, 8),
        "nodata_fraction": round(nodata_fraction, 8),
        "saturation_fraction": (
            round(saturation_fraction, 8) if saturation_fraction is not None else None
        ),
    }
