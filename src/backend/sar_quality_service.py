"""Runtime service for Model 3 SAR scene-quality assessment."""
from __future__ import annotations

import hashlib
import json
import math
from pathlib import Path
from typing import Any

from src.ml.sar_quality import (
    MODEL_FEATURE_COLUMNS,
    apply_platt_calibration,
    assess_rules,
    model_feature_vector,
    validate_scene_features,
)


class SarSceneQualityService:
    """Loads a reviewed XGBoost checkpoint, otherwise uses an explicit rules fallback."""

    def __init__(self, model_path: Path, metrics_path: Path) -> None:
        self.model_path = Path(model_path)
        self.metrics_path = Path(metrics_path)
        self._booster: Any | None = None
        self._metadata: dict[str, Any] = {}
        self._load_error: str | None = None

    @property
    def is_model_loaded(self) -> bool:
        return self._booster is not None

    def load(self) -> None:
        """Load only a promoted checkpoint with matching schema and calibration metadata."""
        self._booster = None
        self._metadata = {}
        self._load_error = None
        if not self.model_path.is_file():
            self._load_error = "No independently evaluated SAR scene-quality checkpoint is installed."
            return
        if not self.metrics_path.is_file():
            self._load_error = "Model metadata and calibration sidecar are missing."
            return
        try:
            import xgboost as xgb

            metadata = json.loads(self.metrics_path.read_text(encoding="utf-8"))
            expected_model_hash = metadata.get("model_sha256")
            if not isinstance(expected_model_hash, str) or len(expected_model_hash) != 64:
                raise ValueError("Model 3 checkpoint integrity hash is missing")
            actual_model_hash = hashlib.sha256(self.model_path.read_bytes()).hexdigest()
            if actual_model_hash != expected_model_hash:
                raise ValueError("Model 3 checkpoint integrity hash does not match")
            if metadata.get("schema_version") != 1:
                raise ValueError("Unsupported Model 3 metadata schema")
            if metadata.get("checkpoint_exported") is not True:
                raise ValueError("Model 3 checkpoint was not promoted by the training gates")
            if metadata.get("promotion", {}).get("passed") is not True:
                raise ValueError("Model 3 promotion gates are not marked as passed")
            if metadata.get("model_feature_columns") != list(MODEL_FEATURE_COLUMNS):
                raise ValueError("Model 3 feature schema does not match this runtime")
            calibration = metadata.get("calibration", {})
            slope = float(calibration["slope"])
            intercept = float(calibration["intercept"])
            if not math.isfinite(slope) or not math.isfinite(intercept):
                raise ValueError("Model 3 calibration parameters are invalid")
            booster = xgb.Booster()
            booster.load_model(str(self.model_path))
            names = booster.feature_names
            if names is not None and names != list(MODEL_FEATURE_COLUMNS):
                raise ValueError("Model 3 checkpoint feature names do not match this runtime")
            self._booster = booster
            self._metadata = metadata
        except Exception as exc:
            self._booster = None
            self._metadata = {}
            self._load_error = f"Model 3 unavailable; rules fallback active ({type(exc).__name__})."

    def get_status(self) -> dict[str, Any]:
        if self.is_model_loaded:
            training_status = "trained_and_promoted"
        elif self.model_path.is_file():
            training_status = "checkpoint_present_but_not_loadable"
        else:
            training_status = "awaiting_independently_reviewed_scene_labels"
        model_version = self._metadata.get("model_version", "rules-fallback-v1")
        return {
            "model": "Model 3 — SAR Scene Quality",
            "engine": "Model 3 — SAR Scene Quality",
            "version": model_version,
            "model_loaded": self.is_model_loaded,
            "inference_mode": "xgboost_calibrated" if self.is_model_loaded else "rules_fallback",
            "method": "XGBoost calibrated classifier" if self.is_model_loaded else "deterministic metadata and raster-quality rules",
            "score_semantics": (
                "calibrated scene-usability probability"
                if self.is_model_loaded
                else "rule-based scene-quality index from 0 to 100; not a probability"
            ),
            "validation_status": (
                "held_out_promotion_gates_passed"
                if self.is_model_loaded
                else "awaiting_independently_reviewed_scene_labels"
            ),
            "model_version": model_version,
            "calibration_status": "platt_calibrated" if self.is_model_loaded else "not_available",
            "target": "scene-level SAR data quality only",
            "training_status": training_status,
            "message": self._load_error or "Promoted Model 3 checkpoint loaded.",
            "feature_count": len(MODEL_FEATURE_COLUMNS),
            "human_review_policy": "Required for rules fallback, missing critical metadata, low quality, or uncertain model output.",
        }

    def assess(self, raw_features: dict[str, Any]) -> dict[str, Any]:
        """Assess scene metadata; never accepts or emits vessel identity or location."""
        features = validate_scene_features(raw_features)
        fallback = assess_rules(features)
        result: dict[str, Any] = {
            **fallback,
            "model_probability": None,
            "score_method": "rules_fallback",
            "model_loaded": self.is_model_loaded,
            "model_version": self._metadata.get("model_version", "rules-fallback-v1"),
            "calibration_status": "not_available",
            "review_required": True,
            "human_review_required": True,
            "recommended_action": (
                "collect_missing_metadata"
                if fallback["data_sufficiency"] == "insufficient"
                else "manual_scene_quality_review"
            ),
        }

        if not self.is_model_loaded or fallback["data_sufficiency"] != "sufficient":
            return result

        try:
            import numpy as np
            import xgboost as xgb

            vector = np.asarray(
                [model_feature_vector(features)],
                dtype=np.float32,
            )
            matrix = xgb.DMatrix(vector, feature_names=list(MODEL_FEATURE_COLUMNS))
            raw_probability = float(self._booster.predict(matrix)[0])
            calibration = self._metadata["calibration"]
            probability = apply_platt_calibration(
                raw_probability,
                float(calibration["slope"]),
                float(calibration["intercept"]),
            )
            if not math.isfinite(probability):
                raise ValueError("Model returned a non-finite probability")
        except Exception:
            result["quality_flags"] = sorted(
                set(result["quality_flags"] + ["model_inference_failed"])
            )
            result["review_required"] = True
            result["human_review_required"] = True
            result["recommended_action"] = "manual_scene_quality_review"
            return result

        score = round(probability * 100.0, 1)
        band = "high" if probability >= 0.80 else "moderate" if probability >= 0.60 else "low"
        uncertain = 0.35 <= probability <= 0.65
        review_required = probability < 0.80 or uncertain or bool(fallback["quality_flags"])
        return {
            **fallback,
            "quality_score": score,
            "quality_band": band,
            "model_probability": round(probability, 6),
            "score_method": "xgboost_calibrated",
            "model_loaded": True,
            "model_version": self._metadata.get("model_version", "sar-scene-quality-xgb-v1"),
            "calibration_status": "platt_calibrated",
            "review_required": review_required,
            "human_review_required": review_required,
            "recommended_action": (
                "manual_scene_quality_review" if review_required else "provisionally_ready_for_analyst_use"
            ),
        }

    def assess_file(
        self,
        image_path: Path,
        metadata_features: dict[str, Any] | None = None,
        acquisition_timestamp: str | None = None,
    ) -> dict[str, Any]:
        """Assess one uploaded scene using full-scene raster metrics and supplied metadata."""
        from datetime import datetime, timezone

        import numpy as np

        from src.ml.sar_quality import FEATURE_COLUMNS, extract_scene_pixel_quality

        values: dict[str, Any] = {name: None for name in FEATURE_COLUMNS}
        if metadata_features:
            values.update(validate_scene_features(metadata_features))

        if acquisition_timestamp and values.get("acquisition_age_hours") is None:
            try:
                acquired = datetime.fromisoformat(acquisition_timestamp.replace("Z", "+00:00"))
                if acquired.tzinfo is None:
                    acquired = acquired.replace(tzinfo=timezone.utc)
                age_hours = (
                    datetime.now(timezone.utc) - acquired.astimezone(timezone.utc)
                ).total_seconds() / 3600.0
                if age_hours >= 0:
                    values["acquisition_age_hours"] = age_hours
            except ValueError:
                pass

        pixel_quality_status = "not_computed"
        pixel_quality_error: str | None = None
        try:
            suffix = Path(image_path).suffix.lower()
            if suffix in {".tif", ".tiff"}:
                import tifffile

                with tifffile.TiffFile(image_path) as tif:
                    page = tif.pages[0]
                    raw_band = np.asarray(page.asarray())
                    nodata_tag = page.tags.get("GDAL_NODATA")
                    nodata_value: float | int | None = None
                    if nodata_tag is not None:
                        raw_nodata = nodata_tag.value
                        if isinstance(raw_nodata, bytes):
                            raw_nodata = raw_nodata.decode("ascii", errors="ignore")
                        try:
                            parsed_nodata = float(raw_nodata)
                            nodata_value = parsed_nodata
                        except (TypeError, ValueError):
                            nodata_value = None
            else:
                from PIL import Image

                with Image.open(image_path) as image:
                    raw_band = np.asarray(image)
                nodata_value = None

            raw_dtype = raw_band.dtype
            if raw_band.ndim == 3:
                if raw_band.shape[-1] in (3, 4):
                    raw_band = raw_band[..., :3].astype(np.float32).mean(axis=-1)
                elif raw_band.shape[0] in (3, 4):
                    raw_band = raw_band[:3].astype(np.float32).mean(axis=0)
                else:
                    raise ValueError("Unsupported multi-band scene layout.")
            if raw_band.ndim != 2 or not np.issubdtype(raw_band.dtype, np.number):
                raise ValueError("Scene-quality assessment requires one numeric raster band.")

            saturation_value: float | int | None = None
            if np.issubdtype(raw_dtype, np.integer):
                saturation_value = int(np.iinfo(raw_dtype).max)
            pixel_features = extract_scene_pixel_quality(
                raw_band,
                nodata_value=nodata_value,
                saturation_value=saturation_value,
            )
            for name, value in pixel_features.items():
                if values.get(name) is None:
                    values[name] = value
            pixel_quality_status = "computed_full_scene"
        except ValueError as exc:
            if "too small" in str(exc).lower():
                pixel_quality_status = "not_applicable_small_chip"
            else:
                pixel_quality_status = "unavailable"
                pixel_quality_error = str(exc)[:240]
        except Exception as exc:
            pixel_quality_status = "unavailable"
            pixel_quality_error = f"Raster quality extraction failed ({type(exc).__name__})."

        if values.get("metadata_completeness") is None:
            counted = [
                name
                for name in FEATURE_COLUMNS
                if name not in {"metadata_completeness", "acquisition_age_hours"}
                and values.get(name) is not None
            ]
            denominator = len(FEATURE_COLUMNS) - 2
            values["metadata_completeness"] = round(len(counted) / denominator, 4)

        result = self.assess(values)
        result.update(
            {
                "engine": "Model 3 — SAR Scene Quality",
                "version": result.get("model_version", "rules-fallback-v1"),
                "score_semantics": (
                    "calibrated scene-usability probability"
                    if result.get("score_method") == "xgboost_calibrated"
                    else "rule-based scene-quality index from 0 to 100; not a probability"
                ),
                "human_review_required": bool(result.get("review_required", True)),
                "pixel_quality_status": pixel_quality_status,
                "features": values,
            }
        )
        if pixel_quality_error:
            result["pixel_quality_error"] = pixel_quality_error
            result["quality_flags"] = sorted(
                set(result["quality_flags"] + ["pixel_quality_unavailable"])
            )
            result["review_required"] = True
            result["human_review_required"] = True
            result["recommended_action"] = "manual_scene_quality_review"
        return result
