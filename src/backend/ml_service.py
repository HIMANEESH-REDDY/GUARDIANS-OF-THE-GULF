"""ML inference service wrapping the trained OceanSentinel AI model bundle."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pandas as pd

from src.backend.schemas import ScoredVesselResult, VesselFeatureInput
from src.ml.predict import load_model_bundle, score_vessels

MODEL_SCOPE_STATEMENT = (
    "Behavioral AIS & registry consistency model (supervised AIS-disabling risk + "
    "unsupervised IsolationForest anomaly score). Does not detect vessels from raw SAR imagery."
)


class ModelNotLoadedError(RuntimeError):
    """Raised when inference is requested before the model bundle is loaded."""


class InferenceError(RuntimeError):
    """Raised when feature engineering or model inference fails."""


class OceanSentinelMLService:
    """Loads the serialized model bundle once and runs validated predictions."""

    def __init__(self, model_path: Path, metrics_path: Path | None = None) -> None:
        self.model_path = Path(model_path)
        self.metrics_path = Path(metrics_path) if metrics_path else None
        self._bundle: dict[str, Any] | None = None
        self._metrics: dict[str, Any] | None = None

    @property
    def is_loaded(self) -> bool:
        return self._bundle is not None

    @property
    def decision_threshold(self) -> float:
        if not self._bundle:
            raise ModelNotLoadedError("Model bundle is not loaded")
        return float(self._bundle["decision_threshold"])

    @property
    def feature_columns(self) -> list[str]:
        if not self._bundle:
            raise ModelNotLoadedError("Model bundle is not loaded")
        return list(self._bundle["feature_columns"])

    def load(self) -> None:
        """Load serialized model bundle and optional training metrics once at startup."""
        if not self.model_path.exists():
            raise FileNotFoundError(f"Trained model bundle not found at {self.model_path}")

        bundle = load_model_bundle(self.model_path)
        required_keys = {
            "supervised_pipeline",
            "unsupervised_pipeline",
            "decision_threshold",
            "feature_columns",
        }
        missing = required_keys - set(bundle.keys())
        if missing:
            raise ValueError(f"Model bundle missing required keys: {sorted(missing)}")

        self._bundle = bundle
        if self.metrics_path and self.metrics_path.exists():
            self._metrics = json.loads(self.metrics_path.read_text(encoding="utf-8"))
        elif isinstance(bundle.get("metrics"), dict):
            self._metrics = bundle["metrics"]

    def get_metrics(self) -> dict[str, Any]:
        if self._metrics is not None:
            return self._metrics
        if self._bundle and isinstance(self._bundle.get("metrics"), dict):
            return self._bundle["metrics"]
        return {}

    def get_model_info(self) -> dict[str, Any]:
        return {
            "model_loaded": self.is_loaded,
            "model_path": self.model_path.name,
            "decision_threshold": self.decision_threshold if self.is_loaded else None,
            "feature_count": len(self.feature_columns) if self.is_loaded else 0,
            "supervised_model": "HistGradientBoostingClassifier (AIS disabling > 12h risk)",
            "unsupervised_model": "IsolationForest (multi-source behavioral anomaly)",
            "scope_note": MODEL_SCOPE_STATEMENT,
        }

    def score(self, records: list[VesselFeatureInput]) -> list[ScoredVesselResult]:
        """Run the existing score_vessels() pipeline on validated behavioral feature inputs."""
        if not self.is_loaded or self._bundle is None:
            raise ModelNotLoadedError("OceanSentinel model bundle is not loaded")
        if not records:
            raise ValueError("At least one vessel record is required for prediction")

        raw_rows = [rec.model_dump() for rec in records]
        df = pd.DataFrame(raw_rows)

        try:
            scored_df = score_vessels(df, bundle=self._bundle)
        except Exception as exc:
            raise InferenceError(f"ML scoring pipeline failed: {exc}") from exc

        threshold = self.decision_threshold
        results: list[ScoredVesselResult] = []
        for idx, row in scored_df.iterrows():
            inp = records[int(idx)]
            prob = float(row["disabling_risk_prob"])
            mmsi_val = row.get("mmsi") if "mmsi" in scored_df.columns else inp.mmsi
            results.append(
                ScoredVesselResult(
                    mmsi=None if pd.isna(mmsi_val) else str(mmsi_val),
                    vessel_id=inp.vessel_id,
                    vessel_class=str(row.get("vessel_class", inp.vessel_class)),
                    disabling_risk_prob=prob,
                    decision_threshold=round(threshold, 4),
                    supervised_disabling_flagged=prob >= threshold,
                    unsupervised_anomaly_score=float(row["unsupervised_anomaly_score"]),
                    unsupervised_anomaly_flag=bool(row["unsupervised_anomaly_flag"]),
                    observation_status=str(row["observation_status"]),
                    confidence=str(row["confidence"]),
                    model_scope=MODEL_SCOPE_STATEMENT,
                )
            )
        return results
