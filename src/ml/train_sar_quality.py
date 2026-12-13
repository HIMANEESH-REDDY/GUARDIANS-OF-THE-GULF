"""Train Model 3 on independently reviewed, scene-level SAR quality labels.

The CSV must contain anonymized group digests and independent human QA labels.
Synthetic fixtures are used only by tests and are never accepted as production data.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
import random
from pathlib import Path
from typing import Any

from src.ml.sar_quality import (
    FEATURE_COLUMNS,
    MODEL_FEATURE_COLUMNS,
    apply_platt_calibration,
    model_feature_vector,
    validate_scene_features,
)

DEFAULT_DATA = Path("data/sar_scene_quality_labels.csv")
DEFAULT_MODEL = Path("models/sar_scene_quality_xgb.json")
DEFAULT_METRICS = Path("models/sar_scene_quality_metrics.json")
REQUIRED_COLUMNS = {"scene_group_sha256", "usable_label", *FEATURE_COLUMNS}


def _parse_value(name: str, raw: str) -> Any:
    value = raw.strip()
    if not value:
        return None
    if name in {"radiometric_calibrated", "thermal_noise_removed", "terrain_corrected"}:
        lowered = value.lower()
        if lowered in {"true", "1", "yes"}:
            return True
        if lowered in {"false", "0", "no"}:
            return False
        raise ValueError(f"{name} must be true, false, or blank")
    if name == "polarization_count":
        return int(value)
    return float(value)


def load_reviewed_rows(path: Path) -> list[dict[str, Any]]:
    """Load a strict CSV schema; raw scene IDs, coordinates and vessel data are rejected."""
    if not path.is_file():
        raise FileNotFoundError(f"Reviewed scene-quality CSV not found: {path}")
    rows: list[dict[str, Any]] = []
    with path.open("r", newline="", encoding="utf-8-sig") as handle:
        reader = csv.DictReader(handle)
        if reader.fieldnames is None or set(reader.fieldnames) != REQUIRED_COLUMNS:
            raise ValueError(
                "CSV columns must be exactly scene_group_sha256, usable_label, and the documented scene-quality features"
            )
        for line_number, raw in enumerate(reader, start=2):
            digest = (raw.get("scene_group_sha256") or "").strip()
            if (
                len(digest) != 64
                or any(char not in "0123456789abcdef" for char in digest)
            ):
                raise ValueError(f"Line {line_number}: scene_group_sha256 must be a lowercase SHA-256 digest")
            label_raw = (raw.get("usable_label") or "").strip()
            if label_raw not in {"0", "1"}:
                raise ValueError(f"Line {line_number}: usable_label must be 0 or 1")
            features = {
                name: _parse_value(name, raw.get(name, ""))
                for name in FEATURE_COLUMNS
            }
            clean = validate_scene_features(features)
            rows.append(
                {
                    "scene_group_sha256": digest,
                    "usable_label": int(label_raw),
                    "features": clean,
                }
            )
    if len(rows) < 30:
        raise ValueError("At least 30 independently reviewed scene rows are required")
    groups = {row["scene_group_sha256"] for row in rows}
    labels = {row["usable_label"] for row in rows}
    if len(groups) < 15:
        raise ValueError("At least 15 distinct scene-group digests are required for group-disjoint evaluation")
    if labels != {0, 1}:
        raise ValueError("Reviewed labels must contain both usable and not-usable scenes")
    return rows


def split_groups(
    rows: list[dict[str, Any]], seed: int = 42
) -> tuple[list[int], list[int], list[int]]:
    """Create deterministic group-disjoint train/calibration/test row indices."""
    groups = sorted({row["scene_group_sha256"] for row in rows})
    rng = random.Random(seed)
    for attempt in range(1000):
        shuffled = groups[:]
        rng.shuffle(shuffled)
        train_count = max(2, int(round(len(shuffled) * 0.60)))
        calibration_count = max(2, int(round(len(shuffled) * 0.20)))
        train_groups = set(shuffled[:train_count])
        calibration_groups = set(shuffled[train_count : train_count + calibration_count])
        test_groups = set(shuffled[train_count + calibration_count :])
        if len(test_groups) < 2:
            continue
        partitions = [
            [i for i, row in enumerate(rows) if row["scene_group_sha256"] in group_set]
            for group_set in (train_groups, calibration_groups, test_groups)
        ]
        if any(len(indices) < 10 for indices in partitions):
            continue
        if all({rows[i]["usable_label"] for i in indices} == {0, 1} for indices in partitions):
            return partitions[0], partitions[1], partitions[2]
    raise ValueError("Could not form group-disjoint splits with both labels and at least ten rows in each partition")


def _logit(probability: float) -> float:
    p = max(1e-7, min(1.0 - 1e-7, float(probability)))
    return math.log(p / (1.0 - p))


def fit_platt_calibrator(probabilities: list[float], labels: list[int]) -> tuple[float, float]:
    """Fit a two-parameter sigmoid calibrator using only the held-out calibration split."""
    if len(probabilities) != len(labels) or len(labels) < 10 or set(labels) != {0, 1}:
        raise ValueError("Calibration requires at least ten held-out rows and both labels")
    xs = [_logit(p) for p in probabilities]
    slope, intercept = 1.0, 0.0
    regularization = 0.01
    for _ in range(100):
        g_slope = regularization * slope
        g_intercept = 0.0
        h_ss = regularization
        h_si = 0.0
        h_ii = 1e-9
        for x, y in zip(xs, labels):
            p = 1.0 / (1.0 + math.exp(-max(-60.0, min(60.0, slope * x + intercept))))
            weight = p * (1.0 - p)
            error = p - y
            g_slope += error * x
            g_intercept += error
            h_ss += weight * x * x
            h_si += weight * x
            h_ii += weight
        determinant = h_ss * h_ii - h_si * h_si
        if determinant <= 1e-12:
            break
        delta_slope = (g_slope * h_ii - g_intercept * h_si) / determinant
        delta_intercept = (g_intercept * h_ss - g_slope * h_si) / determinant
        slope -= max(-2.0, min(2.0, delta_slope))
        intercept -= max(-2.0, min(2.0, delta_intercept))
        if max(abs(delta_slope), abs(delta_intercept)) < 1e-6:
            break
    return float(slope), float(intercept)


def _auc(labels: list[int], probabilities: list[float]) -> float:
    positives = sum(labels)
    negatives = len(labels) - positives
    if positives == 0 or negatives == 0:
        raise ValueError("ROC AUC requires both labels")
    ordered = sorted(zip(probabilities, labels), key=lambda pair: pair[0])
    rank_sum = 0.0
    index = 0
    while index < len(ordered):
        end = index + 1
        while end < len(ordered) and ordered[end][0] == ordered[index][0]:
            end += 1
        average_rank = ((index + 1) + end) / 2.0
        rank_sum += average_rank * sum(label for _, label in ordered[index:end])
        index = end
    return (rank_sum - positives * (positives + 1) / 2.0) / (positives * negatives)


def _classification_metrics(labels: list[int], probabilities: list[float]) -> dict[str, float]:
    predictions = [int(p >= 0.5) for p in probabilities]
    tp = sum(y == 1 and p == 1 for y, p in zip(labels, predictions))
    tn = sum(y == 0 and p == 0 for y, p in zip(labels, predictions))
    fp = sum(y == 0 and p == 1 for y, p in zip(labels, predictions))
    fn = sum(y == 1 and p == 0 for y, p in zip(labels, predictions))
    precision = tp / (tp + fp) if tp + fp else 0.0
    recall = tp / (tp + fn) if tp + fn else 0.0
    f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
    return {
        "accuracy": (tp + tn) / len(labels),
        "precision": precision,
        "recall": recall,
        "f1": f1,
        "roc_auc": _auc(labels, probabilities),
        "brier": sum((p - y) ** 2 for y, p in zip(labels, probabilities)) / len(labels),
    }


def train_model(
    data_path: Path,
    model_path: Path = DEFAULT_MODEL,
    metrics_path: Path = DEFAULT_METRICS,
    seed: int = 42,
) -> dict[str, Any]:
    """Train, calibrate, evaluate and promote only when held-out gates pass."""
    rows = load_reviewed_rows(Path(data_path))
    train_idx, calibration_idx, test_idx = split_groups(rows, seed=seed)

    def matrix(indices: list[int]):
        import numpy as np
        return np.asarray(
            [model_feature_vector(rows[i]["features"]) for i in indices],
            dtype=np.float32,
        )

    train_x, calibration_x, test_x = matrix(train_idx), matrix(calibration_idx), matrix(test_idx)
    train_y = [rows[i]["usable_label"] for i in train_idx]
    calibration_y = [rows[i]["usable_label"] for i in calibration_idx]
    test_y = [rows[i]["usable_label"] for i in test_idx]
    train_groups = {rows[i]["scene_group_sha256"] for i in train_idx}
    calibration_groups = {rows[i]["scene_group_sha256"] for i in calibration_idx}
    test_groups = {rows[i]["scene_group_sha256"] for i in test_idx}
    if train_groups & calibration_groups or train_groups & test_groups or calibration_groups & test_groups:
        raise RuntimeError("Internal error: scene groups leaked across evaluation splits")

    try:
        import xgboost as xgb
    except ImportError as exc:
        raise RuntimeError("Install xgboost to train Model 3: pip install xgboost>=2.1") from exc

    train_matrix = xgb.DMatrix(train_x, label=train_y, feature_names=list(MODEL_FEATURE_COLUMNS))
    calibration_matrix = xgb.DMatrix(
        calibration_x, label=calibration_y, feature_names=list(MODEL_FEATURE_COLUMNS)
    )
    test_matrix = xgb.DMatrix(test_x, label=test_y, feature_names=list(MODEL_FEATURE_COLUMNS))
    positives = sum(train_y)
    negatives = len(train_y) - positives
    booster = xgb.train(
        {
            "objective": "binary:logistic",
            "eval_metric": "logloss",
            "max_depth": 4,
            "eta": 0.04,
            "subsample": 0.85,
            "colsample_bytree": 0.85,
            "lambda": 2.0,
            "min_child_weight": 2.0,
            "scale_pos_weight": negatives / max(1, positives),
            "tree_method": "hist",
            "nthread": 1,
            "seed": seed,
        },
        train_matrix,
        num_boost_round=180,
        evals=[(train_matrix, "train"), (calibration_matrix, "calibration")],
        verbose_eval=False,
    )

    calibration_raw = [float(p) for p in booster.predict(calibration_matrix)]
    slope, intercept = fit_platt_calibrator(calibration_raw, calibration_y)
    test_raw = [float(p) for p in booster.predict(test_matrix)]
    test_calibrated = [
        apply_platt_calibration(p, slope, intercept) for p in test_raw
    ]
    metrics = _classification_metrics(test_y, test_calibrated)
    baseline_probability = sum(train_y) / len(train_y)
    baseline_brier = sum((baseline_probability - y) ** 2 for y in test_y) / len(test_y)
    metrics["constant_baseline_brier"] = baseline_brier

    promoted = metrics["roc_auc"] > 0.5 and metrics["brier"] < baseline_brier
    dataset_sha256 = hashlib.sha256(Path(data_path).read_bytes()).hexdigest()
    metadata: dict[str, Any] = {
        "schema_version": 1,
        "model_version": "sar-scene-quality-xgb-v1",
        "scope": "non-identifying SAR scene quality triage only",
        "target": "independently reviewed scene usability for downstream analysis",
        "algorithm": "XGBoost binary classifier with held-out Platt calibration",
        "feature_columns": list(FEATURE_COLUMNS),
        "model_feature_columns": list(MODEL_FEATURE_COLUMNS),
        "calibration": {"slope": slope, "intercept": intercept, "method": "platt_sigmoid"},
        "evaluation": metrics,
        "dataset": {
            "sha256": dataset_sha256,
            "rows": len(rows),
            "distinct_groups": len({row["scene_group_sha256"] for row in rows}),
            "train_rows": len(train_idx),
            "calibration_rows": len(calibration_idx),
            "test_rows": len(test_idx),
            "split": "60/20/20 by scene_group_sha256; groups disjoint",
            "label_requirement": "independent human QA labels; provenance must be reviewed externally",
        },
        "promotion": {
            "passed": promoted,
            "gates": [
                "held-out ROC AUC greater than 0.5",
                "held-out calibrated Brier score better than train-prior baseline",
            ],
        },
        "checkpoint_exported": promoted,
    }

    if promoted:
        Path(model_path).parent.mkdir(parents=True, exist_ok=True)
        Path(metrics_path).parent.mkdir(parents=True, exist_ok=True)
        booster.save_model(str(model_path))
        metadata["model_sha256"] = hashlib.sha256(
            Path(model_path).read_bytes()
        ).hexdigest()
        Path(metrics_path).write_text(json.dumps(metadata, indent=2), encoding="utf-8")
    return metadata


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, default=DEFAULT_DATA)
    parser.add_argument("--model-out", type=Path, default=DEFAULT_MODEL)
    parser.add_argument("--metrics-out", type=Path, default=DEFAULT_METRICS)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()
    result = train_model(args.data, args.model_out, args.metrics_out, args.seed)
    print(json.dumps(result, indent=2))
    if not result["checkpoint_exported"]:
        raise SystemExit("Model 3 did not pass promotion gates; no checkpoint was exported.")


if __name__ == "__main__":
    main()
