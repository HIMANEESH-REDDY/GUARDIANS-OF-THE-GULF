"""Train the apparent-fishing-activity model on GFW labeled training data.

Splits by vessel (MMSI) so no vessel appears in both train and test.
Trains a HistGradientBoostingClassifier (same style as src/ml/train.py)
and saves a joblib bundle + metrics JSON next to the existing model artifacts.
Does not touch the OceanSentinel AIS-disabling model.
"""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import joblib
import numpy as np
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.model_selection import GroupShuffleSplit

from src.ml.fishing import (
    DEFAULT_FISHING_MODEL_PATH,
    FISHING_FEATURES,
    load_labeled_points,
)
from src.ml.train import (
    _compute_classification_metrics,
    _find_best_f1_threshold,
)

DEFAULT_DATA_DIR = Path("../training-data/data/labeled")
DEFAULT_METRICS_PATH = Path("models/gfw_fishing_metrics.json")


def train_fishing(
    data_dir: Path,
    model_path: Path,
    metrics_path: Path,
    max_per_file: int = 100_000,
) -> dict:
    """Train, evaluate by vessel split, and save the fishing model bundle."""
    t0 = time.perf_counter()
    print(f"Loading labeled GFW points from {data_dir} ...")
    X, y, files = load_labeled_points(data_dir, max_per_file=max_per_file)
    print(f"Loaded {len(X):,} rows from {len(files)} files "
          f"({int(y.sum()):,} fishing, {float(y.mean()):.2%}).")

    splitter = GroupShuffleSplit(n_splits=1, test_size=0.20, random_state=42)
    train_idx, test_idx = next(splitter.split(X, y, groups=X["mmsi"].to_numpy()))
    feature_cols = FISHING_FEATURES
    X_train, X_test = X[feature_cols].iloc[train_idx], X[feature_cols].iloc[test_idx]
    y_train, y_test = y[train_idx], y[test_idx]
    print(f"Vessel-disjoint split: train={len(X_train):,} test={len(X_test):,} "
          f"vessels_test={X['mmsi'].iloc[test_idx].nunique():,}")

    clf = HistGradientBoostingClassifier(
        max_iter=300,
        learning_rate=0.06,
        max_leaf_nodes=63,
        min_samples_leaf=30,
        l2_regularization=1.0,
        class_weight="balanced",
        early_stopping=True,
        validation_fraction=0.1,
        random_state=42,
    )
    t_fit = time.perf_counter()
    clf.fit(X_train, y_train)
    train_seconds = time.perf_counter() - t_fit

    y_prob = clf.predict_proba(X_test)[:, 1]
    best_threshold = _find_best_f1_threshold(y_test, y_prob)
    metrics_default = _compute_classification_metrics(y_test, y_prob, threshold=0.5)
    metrics_tuned = _compute_classification_metrics(y_test, y_prob, threshold=best_threshold)

    metrics = {
        "dataset": {
            "source": "Global Fishing Watch training-data "
                      "(github.com/GlobalFishingWatch/training-data)",
            "data_dir": str(data_dir),
            "files": files,
            "total_rows": int(len(X)),
            "train_rows": int(len(X_train)),
            "test_rows": int(len(X_test)),
            "positive_count": int(y.sum()),
            "positive_rate": round(float(y.mean()), 4),
            "split": "GroupShuffleSplit by mmsi, test_size=0.20",
        },
        "model": {
            "type": "HistGradientBoostingClassifier",
            "n_features": len(feature_cols),
            "feature_columns": feature_cols,
        },
        "supervised_default_0_5": metrics_default,
        "supervised_f1_tuned": metrics_tuned,
        "performance": {
            "train_time_seconds": round(train_seconds, 2),
            "total_pipeline_seconds": round(time.perf_counter() - t0, 2),
        },
    }

    model_path.parent.mkdir(parents=True, exist_ok=True)
    metrics_path.parent.mkdir(parents=True, exist_ok=True)
    bundle = {
        "model": clf,
        "decision_threshold": best_threshold,
        "feature_columns": feature_cols,
        "metrics": metrics,
    }
    joblib.dump(bundle, model_path)
    metrics_path.write_text(json.dumps(metrics, indent=2), encoding="utf-8")

    print(f"Saved fishing model bundle to {model_path}")
    print(f"Saved evaluation metrics to {metrics_path}")
    print(json.dumps(metrics_tuned, indent=2))
    return metrics


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Train apparent-fishing model on GFW labeled data."
    )
    parser.add_argument("--data-dir", type=Path, default=DEFAULT_DATA_DIR,
                        help="Directory with *.measures.labels.npz files.")
    parser.add_argument("--model-out", type=Path, default=DEFAULT_FISHING_MODEL_PATH,
                        help="Output path for trained joblib bundle.")
    parser.add_argument("--metrics-out", type=Path, default=DEFAULT_METRICS_PATH,
                        help="Output path for JSON evaluation metrics.")
    parser.add_argument("--max-per-file", type=int, default=100_000,
                        help="Max rows sampled per labeled file.")
    args = parser.parse_args()
    train_fishing(args.data_dir, args.model_out, args.metrics_out, args.max_per_file)


if __name__ == "__main__":
    main()
