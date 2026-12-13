# Model 3 — SAR Scene Quality

## Scope

Model 3 is a separate, non-identifying quality-assurance stage for SAR scene metadata. It estimates whether a complete scene has sufficient technical quality for downstream analyst use. It does not detect or classify ships, associate SAR detections with AIS records, rank vessels, infer vessel intent, or determine legality.

Models 1 and 2 are unchanged. Model 3 does not consume their vessel-level predictions.

## Runtime behavior

The FastAPI application loads a promoted XGBoost checkpoint only when both the model JSON and its metrics/calibration sidecar exist and pass schema checks. Until then, it runs a deterministic rules fallback.

The rules fallback is not a trained model and its 0–100 score is not a probability. It always requires human review. Missing critical metadata caps the fallback score and prevents an ML probability from being returned.

## Feature contract

All inputs are scene-wide technical metadata or quality summaries:

| Field | Meaning | Range |
|---|---|---:|
| valid_pixel_fraction | Fraction of valid raster pixels | 0–1 |
| nodata_fraction | Fraction of no-data pixels | 0–1 |
| saturation_fraction | Fraction of saturated pixels, if known | 0–1 |
| incidence_angle_deg | Scene incidence angle | 0–70 |
| geolocation_rmse_m | Geolocation RMSE in metres | 0–1000 |
| range_pixel_spacing_m | Range pixel spacing in metres | greater than 0–1000 |
| azimuth_pixel_spacing_m | Azimuth pixel spacing in metres | greater than 0–1000 |
| signal_to_noise_db | Independently computed scene SNR | -100–150 |
| speckle_cv | Reviewed scene-level speckle coefficient of variation | 0–50 |
| polarization_count | Number of available polarization channels | 1–4 |
| radiometric_calibrated | Whether radiometric calibration is confirmed | true/false |
| thermal_noise_removed | Whether thermal-noise removal is confirmed | true/false |
| terrain_corrected | Whether terrain correction is confirmed | true/false |
| metadata_completeness | Fraction of required metadata present | 0–1 |
| acquisition_age_hours | Age of acquisition metadata in hours | 0–200000 |

Blank CSV values are represented as missing values and are preserved by explicit missingness indicators. Unknown fields are rejected. The API requires an opaque lowercase SHA-256 scene token and rejects extra properties such as vessel identifiers, coordinates, raw paths, and AIS attributes.

The pixel utility in src/ml/sar_quality.py accepts only one 2D full-scene raster band and emits valid-pixel, no-data, and optional saturation fractions. It rejects small crops. SNR, speckle, geolocation, and processing flags must come from trusted scene metadata or a separately reviewed scene-wide measurement process; they are not fabricated by this utility.

## Training data

Training requires a CSV containing exactly:

- scene_group_sha256
- usable_label
- every feature in the feature contract

usable_label must be an independent human QA decision: 1 means the scene meets the documented technical-quality criteria for downstream analyst use; 0 means it does not. Do not derive the label from these same feature values, from Model 1 or 2 predictions, from vessel identity, or from an operational outcome.

scene_group_sha256 must be a lowercase SHA-256 digest representing the acquisition group. All tiles or derivative records from the same source acquisition must share one group digest so they cannot leak across splits. Do not include raw scene names, source paths, coordinates, vessel identifiers, reviewer names, or credentials.

A header-only CSV template is provided at research/sar_scene_quality_labels.template.csv. The trainer requires at least 30 reviewed rows, at least 15 acquisition groups, and both labels; each of the three group-disjoint partitions must also contain at least ten rows. In practice, this may require substantially more than 30 rows depending on how many records belong to each acquisition group. It makes deterministic 60/20/20 train/calibration/test splits by acquisition group. The test split is never used to fit the classifier or calibrator. A sigmoid/Platt calibrator is fit only on the separate calibration split.

A checkpoint is exported only if held-out ROC AUC exceeds 0.5 and calibrated Brier score improves on the train-prior baseline. The metrics sidecar records the dataset and checkpoint SHA-256 digests, split counts, calibration parameters, and promotion gates. These checks do not independently certify label provenance; that remains a human data-governance responsibility.

## Training

From the app directory, install requirements and run:

    python -m pip install -r requirements.txt
    python -m src.ml.train_sar_quality --data data/sar_scene_quality_labels.csv

The default outputs are:

- models/sar_scene_quality_xgb.json
- models/sar_scene_quality_metrics.json

If no suitable reviewed CSV exists, training must remain blocked. Do not substitute the Global Fishing Watch AIS activity labels or synthetic fixtures. Tests may use synthetic fixtures to verify the software, but they must never be promoted or described as real model training.

## API

- GET /api/model3/sar-quality/status — model/fallback and calibration status.
- POST /api/model3/sar-quality/assess — assess one scene's feature summary and persist the assessment.
- GET /api/model3/sar-quality/assessments/{assessment_id} — retrieve a stored assessment.
- GET /api/model3/sar-quality/reviews — list the human-review queue.
- PATCH /api/model3/sar-quality/reviews/{review_id} — record accepted, rejected, or needs_more_data with optional notes.

A rules-only assessment is always queued for human review. With a trained model, low-quality, uncertain, or flagged assessments are queued. Human decisions are stored in separate SAR-quality tables and do not alter the existing vessel review workflow.

## Current evidence and open gate

The inspected local training-data directory contains Global Fishing Watch labeled AIS activity files, not independently reviewed SAR scene-quality labels. The adjacent acquisition review also records that the inspected GFW package has no paired satellite imagery and that MMDEC provenance and independent reference labels are not established. Those sources are not valid substitutes for SAR scene-quality targets. Therefore the software, API, fallback, review persistence, and training pipeline can be implemented and tested now, but a production XGBoost checkpoint must remain absent until the required independently reviewed scene labels are supplied.

## Existing Model 1 compatibility note

The local verification environment exposes a pre-existing compatibility issue in the Model 1 joblib bundle: it records scikit-learn 1.10.0, while the available package index provides 1.9.1. The existing bundle is not rewritten. Application startup now degrades gracefully if Model 1 cannot load, reports the failure through GET /api/health, skips model-dependent demo seeding, and keeps the separate Model 3 routes available. Vessel-model inference remains unavailable until the original model's compatible runtime is restored or Model 1 is separately rebuilt and revalidated.
