"""Training and evaluation pipeline for OceanSentinel AI."""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import HistGradientBoostingClassifier, IsolationForest
from sklearn.impute import SimpleImputer
from sklearn.metrics import (
    average_precision_score,
    confusion_matrix,
    f1_score,
    precision_recall_curve,
    precision_score,
    recall_score,
    roc_auc_score,
)
from sklearn.model_selection import train_test_split
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OrdinalEncoder, StandardScaler

from src.ml.features import (
    CATEGORICAL_FEATURES,
    NUMERIC_FEATURES,
    build_supervised_target,
    build_unsupervised_matrix,
    engineer_features,
)

DEFAULT_CSV = Path("2025_iuu_insights_v1_pipe4.csv")
DEFAULT_MODEL_PATH = Path("models/oceansentinel_model.joblib")
DEFAULT_METRICS_PATH = Path("models/metrics.json")


def _find_best_f1_threshold(y_true: np.ndarray, y_prob: np.ndarray) -> float:
    precisions, recalls, thresholds = precision_recall_curve(y_true, y_prob)
    if len(thresholds) == 0:
        return 0.5
    f1s = 2 * (precisions[:-1] * recalls[:-1]) / (precisions[:-1] + recalls[:-1] + 1e-12)
    best_idx = int(np.argmax(f1s))
    return float(thresholds[best_idx])


def _compute_classification_metrics(
    y_true: np.ndarray, y_prob: np.ndarray, threshold: float
) -> dict[str, float | int]:
    y_pred = (y_prob >= threshold).astype(int)
    tn, fp, fn, tp = confusion_matrix(y_true, y_pred, labels=[0, 1]).ravel()
    fpr = float(fp / (fp + tn)) if (fp + tn) > 0 else 0.0
    return {
        "threshold": round(float(threshold), 4),
        "precision": round(float(precision_score(y_true, y_pred, zero_division=0)), 4),
        "recall": round(float(recall_score(y_true, y_pred, zero_division=0)), 4),
        "f1_score": round(float(f1_score(y_true, y_pred, zero_division=0)), 4),
        "false_positive_rate": round(fpr, 4),
        "roc_auc": round(float(roc_auc_score(y_true, y_prob)), 4),
        "pr_auc": round(float(average_precision_score(y_true, y_prob)), 4),
        "tp": int(tp),
        "fp": int(fp),
        "tn": int(tn),
        "fn": int(fn),
    }


def train(csv_path: Path, model_path: Path, metrics_path: Path) -> dict:
    """Train supervised and unsupervised anomaly models and save artifacts."""
    t0 = time.perf_counter()
    print(f"Loading dataset from {csv_path} ...")
    df = pd.read_csv(csv_path, low_memory=False)
    print(f"Loaded {len(df):,} rows and {df.shape[1]} columns.")

    X = engineer_features(df)
    y = build_supervised_target(df).to_numpy()

    feature_cols = NUMERIC_FEATURES + CATEGORICAL_FEATURES
    X = X[feature_cols]

    X_train, X_test, y_train, y_test = train_test_split(
        X, y, test_size=0.20, random_state=42, stratify=y
    )

    preprocessor = ColumnTransformer(
        transformers=[
            ("num", SimpleImputer(strategy="median"), NUMERIC_FEATURES),
            (
                "cat",
                OrdinalEncoder(
                    handle_unknown="use_encoded_value",
                    unknown_value=-1,
                    encoded_missing_value=-1,
                ),
                CATEGORICAL_FEATURES,
            ),
        ],
        remainder="drop",
    )

    clf = HistGradientBoostingClassifier(
        max_iter=250,
        learning_rate=0.06,
        max_leaf_nodes=63,
        min_samples_leaf=30,
        l2_regularization=1.0,
        class_weight="balanced",
        categorical_features=[
            len(NUMERIC_FEATURES) + i for i in range(len(CATEGORICAL_FEATURES))
        ],
        early_stopping=True,
        validation_fraction=0.1,
        random_state=42,
    )

    supervised_pipeline = Pipeline(
        steps=[
            ("preprocess", preprocessor),
            ("classifier", clf),
        ]
    )

    print("Training supervised HistGradientBoostingClassifier (AIS-disabling risk) ...")
    t_fit_start = time.perf_counter()
    supervised_pipeline.fit(X_train, y_train)
    train_seconds = time.perf_counter() - t_fit_start

    t_inf_start = time.perf_counter()
    y_test_prob = supervised_pipeline.predict_proba(X_test)[:, 1]
    inf_seconds = time.perf_counter() - t_inf_start
    latency_ms_per_1k = (inf_seconds / max(len(X_test), 1)) * 1000.0 * 1000.0

    best_threshold = _find_best_f1_threshold(y_test, y_test_prob)
    metrics_default = _compute_classification_metrics(y_test, y_test_prob, threshold=0.5)
    metrics_tuned = _compute_classification_metrics(
        y_test, y_test_prob, threshold=best_threshold
    )

    print("Training unsupervised IsolationForest (multi-source behavioral anomaly) ...")
    X_unsup = build_unsupervised_matrix(df, X)
    unsupervised_pipeline = Pipeline(
        steps=[
            ("scaler", StandardScaler()),
            (
                "iso_forest",
                IsolationForest(
                    n_estimators=150,
                    contamination=0.03,
                    max_samples=min(32768, len(X_unsup)),
                    random_state=42,
                    n_jobs=1,
                ),
            ),
        ]
    )
    unsupervised_pipeline.fit(X_unsup)
    unsup_preds = unsupervised_pipeline.predict(X_unsup)
    unsup_anomaly_rate = float((unsup_preds == -1).mean())

    metrics = {
        "dataset": {
            "path": str(csv_path),
            "total_rows": int(len(df)),
            "train_rows": int(len(X_train)),
            "test_rows": int(len(X_test)),
            "positive_target_count": int(y.sum()),
            "positive_target_rate": round(float(y.mean()), 4),
        },
        "supervised_default_0_5": metrics_default,
        "supervised_f1_tuned": metrics_tuned,
        "unsupervised": {
            "model": "IsolationForest",
            "flagged_anomaly_count": int((unsup_preds == -1).sum()),
            "flagged_anomaly_rate": round(unsup_anomaly_rate, 4),
        },
        "performance": {
            "train_time_seconds": round(train_seconds, 2),
            "test_inference_seconds": round(inf_seconds, 4),
            "latency_ms_per_1k_vessels": round(latency_ms_per_1k, 3),
            "total_pipeline_seconds": round(time.perf_counter() - t0, 2),
        },
    }

    model_path.parent.mkdir(parents=True, exist_ok=True)
    metrics_path.parent.mkdir(parents=True, exist_ok=True)

    bundle = {
        "supervised_pipeline": supervised_pipeline,
        "unsupervised_pipeline": unsupervised_pipeline,
        "decision_threshold": best_threshold,
        "feature_columns": feature_cols,
        "metrics": metrics,
    }
    joblib.dump(bundle, model_path)
    metrics_path.write_text(json.dumps(metrics, indent=2), encoding="utf-8")

    print(f"Saved model bundle to {model_path}")
    print(f"Saved evaluation metrics to {metrics_path}")
    print(json.dumps(metrics, indent=2))
    return metrics


def main() -> None:
    parser = argparse.ArgumentParser(description="Train OceanSentinel AI ML models.")
    parser.add_argument("--csv", type=Path, default=DEFAULT_CSV, help="Path to input CSV.")
    parser.add_argument(
        "--model-out",
        type=Path,
        default=DEFAULT_MODEL_PATH,
        help="Output path for trained joblib model bundle.",
    )
    parser.add_argument(
        "--metrics-out",
        type=Path,
        default=DEFAULT_METRICS_PATH,
        help="Output path for JSON evaluation metrics.",
    )
    args = parser.parse_args()
    train(args.csv, args.model_out, args.metrics_out)


if __name__ == "__main__":
    main()
