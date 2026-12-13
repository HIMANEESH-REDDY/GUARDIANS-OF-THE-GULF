"""Apparent fishing activity model: GFW-format AIS point features + scoring.

Retrained from Global Fishing Watch's public labeled training data
(github.com/GlobalFishingWatch/training-data). Feature set follows the
model_6 window configuration documented by the GinaE/Detecting-fishing-activity
reproduction: base course/speed/daylight plus speed/course window statistics
at 1800s..86400s. Lat/lon and distance-to-land features are excluded.

Note: window `measure_*` features are precomputed by the GFW pipeline.
Scoring new raw AIS tracks requires computing the same windows upstream.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd

DEFAULT_FISHING_MODEL_PATH = Path("models/gfw_fishing_model.joblib")

_BASE_FEATURES = ["course", "measure_daylight", "speed"]

_FEATURE_GROUPS: dict[str, list[str]] = {
    "course_norm_sin_cos": [
        "measure_course",
        "measure_cos_course",
        "measure_sin_course",
    ],
    "window_1800": [
        "measure_coursestddev_1800_log",
        "measure_daylightavg_1800",
        "measure_speedstddev_1800",
        "measure_count_1800",
        "measure_courseavg_1800",
        "measure_coursestddev_1800",
        "measure_speedavg_1800",
        "measure_speedstddev_1800_log",
    ],
    "window_3600": [
        "measure_count_3600",
        "measure_speedstddev_3600",
        "measure_speedavg_3600",
        "measure_courseavg_3600",
        "measure_daylightavg_3600",
        "measure_coursestddev_3600",
        "measure_speedstddev_3600_log",
        "measure_coursestddev_3600_log",
    ],
    "window_10800": [
        "measure_coursestddev_10800_log",
        "measure_speedstddev_10800",
        "measure_speedavg_10800",
        "measure_daylightavg_10800",
        "measure_courseavg_10800",
        "measure_count_10800",
        "measure_speedstddev_10800_log",
        "measure_coursestddev_10800",
    ],
    "window_21600": [
        "measure_coursestddev_21600",
        "measure_speedavg_21600",
        "measure_count_21600",
        "measure_coursestddev_21600_log",
        "measure_speedstddev_21600_log",
        "measure_speedstddev_21600",
        "measure_daylightavg_21600",
        "measure_courseavg_21600",
    ],
    "window_43200": [
        "measure_coursestddev_43200",
        "measure_courseavg_43200",
        "measure_daylightavg_43200",
        "measure_coursestddev_43200_log",
        "measure_speedavg_43200",
        "measure_count_43200",
        "measure_speedstddev_43200_log",
        "measure_speedstddev_43200",
    ],
    "window_86400": [
        "measure_speedavg_86400",
        "measure_count_86400",
        "measure_speedstddev_86400_log",
        "measure_speedstddev_86400",
        "measure_coursestddev_86400_log",
        "measure_coursestddev_86400",
        "measure_daylightavg_86400",
        "measure_courseavg_86400",
    ],
}

FISHING_FEATURES: list[str] = list(
    dict.fromkeys(
        _BASE_FEATURES
        + [col for group in _FEATURE_GROUPS.values() for col in group]
    )
)

TARGET_COLUMN = "is_fishing"


def load_labeled_points(
    data_dir: Path, max_per_file: int = 100_000, seed: int = 42
) -> tuple[pd.DataFrame, np.ndarray, list[str]]:
    """Load GFW labeled `*.measures.labels.npz` files into one feature frame.

    Returns (X, y, source_files). Rows with non-finite label/timestamp/speed/
    course are dropped, matching the reference pipeline. Each file is capped
    at `max_per_file` rows via random subsampling.
    """
    rng = np.random.default_rng(seed)
    frames: list[pd.DataFrame] = []
    labels: list[np.ndarray] = []
    files: list[str] = []
    for path in sorted(data_dir.glob("*.measures.labels.npz")):
        arr = np.load(path)["x"]
        keep = (
            np.isfinite(arr["is_fishing"])
            & np.isfinite(arr["timestamp"])
            & np.isfinite(arr["speed"])
            & np.isfinite(arr["course"])
        )
        arr = arr[keep]
        if len(arr) == 0:
            continue
        if len(arr) > max_per_file:
            idx = rng.choice(len(arr), size=max_per_file, replace=False)
            arr = arr[idx]
        frame = pd.DataFrame({c: arr[c].astype(np.float32) for c in FISHING_FEATURES})
        frame["mmsi"] = arr["mmsi"]
        frame = frame.replace([np.inf, -np.inf], np.nan)
        frames.append(frame)
        labels.append((arr["is_fishing"] > 0.5).astype(np.int8))
        files.append(path.name)
        del arr
    if not frames:
        raise ValueError(f"No usable labeled rows found under {data_dir}")
    X = pd.concat(frames, ignore_index=True)
    y = np.concatenate(labels)
    return X, y, files


def load_fishing_bundle(
    model_path: Path = DEFAULT_FISHING_MODEL_PATH,
) -> dict[str, Any]:
    """Load the serialized fishing model bundle."""
    return joblib.load(model_path)


def score_fishing_points(
    df: pd.DataFrame,
    bundle: dict[str, Any] | None = None,
    model_path: Path = DEFAULT_FISHING_MODEL_PATH,
) -> pd.DataFrame:
    """Score AIS points with fishing probability and binary prediction.

    Input `df` must carry the GFW `measure_*` feature columns (see
    FISHING_FEATURES); missing columns are filled with NaN.
    """
    if bundle is None:
        bundle = load_fishing_bundle(model_path)

    feature_cols = bundle["feature_columns"]
    X = df.reindex(columns=feature_cols).apply(pd.to_numeric, errors="coerce")
    prob = bundle["model"].predict_proba(X)[:, 1]

    results = pd.DataFrame(index=df.index)
    if "mmsi" in df.columns:
        results["mmsi"] = df["mmsi"]
    results["fishing_prob"] = np.round(prob, 4)
    results["is_fishing_pred"] = (prob >= float(bundle["decision_threshold"])).astype(int)
    return results
