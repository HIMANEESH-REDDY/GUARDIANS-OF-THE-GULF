"""Inference and confidence assessment module for OceanSentinel AI."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd

from src.ml.features import build_unsupervised_matrix, engineer_features

DEFAULT_MODEL_PATH = Path("models/oceansentinel_model.joblib")


def load_model_bundle(model_path: Path = DEFAULT_MODEL_PATH) -> dict[str, Any]:
    """Load the serialized OceanSentinel AI model bundle."""
    return joblib.load(model_path)


def _assess_confidence(
    probs: np.ndarray,
    threshold: float,
    hours: np.ndarray,
    positions: np.ndarray,
) -> tuple[np.ndarray, np.ndarray]:
    """Assign observation status and confidence level (High / Medium / Low)."""
    insufficient = (hours < 10.0) | (positions < 20.0)
    is_anomaly = probs >= threshold

    status = np.where(
        insufficient,
        "Insufficient Data",
        np.where(is_anomaly, "Potential Anomaly", "Consistent Observation"),
    )

    margin = np.abs(probs - threshold)
    confidence = np.where(
        insufficient,
        "Low",
        np.where(margin >= 0.25, "High", np.where(margin >= 0.10, "Medium", "Low")),
    )
    return status, confidence


def score_vessels(
    df: pd.DataFrame,
    bundle: dict[str, Any] | None = None,
    model_path: Path = DEFAULT_MODEL_PATH,
) -> pd.DataFrame:
    """Score vessel records with supervised risk probability, unsupervised anomaly score, and confidence."""
    if bundle is None:
        bundle = load_model_bundle(model_path)

    engineered = engineer_features(df)
    feature_cols = bundle["feature_columns"]
    X = engineered[feature_cols]

    sup_model = bundle["supervised_pipeline"]
    unsup_model = bundle["unsupervised_pipeline"]
    threshold = float(bundle["decision_threshold"])

    risk_prob = sup_model.predict_proba(X)[:, 1]
    X_unsup = build_unsupervised_matrix(df, engineered)
    unsup_decision = unsup_model.decision_function(X_unsup)
    unsup_flag = unsup_model.predict(X_unsup) == -1

    hours = engineered["hours"].to_numpy()
    positions = engineered["positions"].to_numpy()
    status, confidence = _assess_confidence(risk_prob, threshold, hours, positions)

    results = pd.DataFrame(index=df.index)
    if "mmsi" in df.columns:
        results["mmsi"] = df["mmsi"]
    if "vessel_class" in df.columns:
        results["vessel_class"] = df["vessel_class"]
    results["disabling_risk_prob"] = np.round(risk_prob, 4)
    results["unsupervised_anomaly_score"] = np.round(-unsup_decision, 4)
    results["unsupervised_anomaly_flag"] = unsup_flag
    results["observation_status"] = status
    results["confidence"] = confidence
    return results
