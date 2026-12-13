# Evaluation

This document covers the two reproducible benchmarks under `scripts/`:

- `scripts/evaluate_cfar.py` scores the deterministic adaptive CFAR detector on synthetic SAR intensity scenes.
- `scripts/correlation_sensitivity.py` measures how SAR-AIS matching changes with distance and time tolerances.

Both write machine-readable results under `models/` and both are synthetic. They are engineering checks, not evidence of field performance.

## Run

From the app root on Windows:

```powershell
.venv313\Scripts\python.exe scripts\evaluate_cfar.py
.venv313\Scripts\python.exe scripts\correlation_sensitivity.py
```

Run the focused tests:

```powershell
.venv313\Scripts\python.exe -m pytest -q tests\test_cfar_evaluation.py tests\test_correlation_sensitivity.py tests\test_safe_ingestion.py
```

Run the full suite with skip reasons:

```powershell
.venv313\Scripts\python.exe -m pytest -q -rs
```

Both scripts overwrite their JSON output by default:

- `models/cfar_evaluation.json`
- `models/correlation_sensitivity.json`

Use `--output` to write elsewhere, and `--help` for the available controls.

## CFAR benchmark

`scripts/evaluate_cfar.py` builds deterministic synthetic scenes with:

- Gamma-distributed speckle and a correlated clutter modulation field.
- Bright rectangular targets at six contrast levels, with known bounding boxes.
- Low-contrast clutter patches.
- A fixed seed (`20261212`), fixed layout, and no external data files.

The production function `src/backend/sar_module/imaging.py::cfar_candidates` is called unchanged with its normal window settings: guard radius 5 px, background radius 24 px, 3 to 2000 px component area, and at most 500 candidates. The sweep covers sigma thresholds 2.5, 3.0, 3.4, 3.8, 4.2, 4.6, and 5.0.

Detections are matched one-to-one to ground-truth boxes by bounding-box IoU. The match threshold is IoU >= 0.3. Detections are visited in the detector's relative-score order. A detection that overlaps an already matched target counts as a false positive.

Metrics per threshold:

| Metric | Definition |
| --- | --- |
| Precision | `TP / (TP + FP)` |
| Recall | `TP / (TP + FN)` |
| F1 | Harmonic mean of precision and recall |
| `mean_matched_iou` | Mean IoU of true-positive matches |

The chosen threshold is not tuned on this benchmark. It is read from the real default `SarCfarInferenceService.predict_image(..., sigma_threshold=3.8)` and written as `chosen_threshold`. The JSON also records `best_f1_threshold` on the synthetic sweep for comparison.

Example result with the default seed and 12 scenes (72 targets):

| Sigma | Precision | Recall | F1 | TP | FP | FN |
| --- | --- | --- | --- | --- | --- | --- |
| 2.50 | 0.889 | 1.000 | 0.941 | 72 | 9 | 0 |
| 3.00 | 0.960 | 1.000 | 0.980 | 72 | 3 | 0 |
| 3.40 | 0.935 | 1.000 | 0.966 | 72 | 5 | 0 |
| 3.80 (default) | 0.783 | 0.903 | 0.839 | 65 | 18 | 7 |
| 4.20 | 0.757 | 0.778 | 0.767 | 56 | 18 | 16 |
| 4.60 | 0.694 | 0.597 | 0.642 | 43 | 19 | 29 |
| 5.00 | 0.723 | 0.472 | 0.571 | 34 | 13 | 38 |

The exact values are in the JSON. The lower thresholds score higher here because the synthetic targets are simple and high-contrast. Do not read that as a recommendation to lower the production threshold; real clutter, sidelobes, small vessels, and mixed sea states are not represented.

The detector returns uncalibrated relative candidate scores, not probabilities. `confidence` in a detection response is a proposal score. It is not a probability that the object is a ship and it is not calibrated by this benchmark.

## Correlation sensitivity

The backend correlation entry point, `src/backend/correlation_service.py::run_backend_correlation`, is bound to SQLite and the full analysis schema. The script therefore reimplements its matching gate exactly and reuses the real `haversine_km` and `_time_delta` primitives from `src/backend/sar_module/matching.py`.

The implemented logic is:

```text
distance_km = haversine_km(SAR candidate, AIS record)
time_minutes = abs(SAR acquisition time - AIS observation time) / 60
match when distance_km <= distance_tolerance_km
       and time_minutes <= time_tolerance_minutes
score = distance_km / max(distance_tolerance_km, 0.1)
      + time_minutes / max(time_tolerance_minutes, 1.0)
confidence = clamp(1 - 0.5 * distance_km / distance_tolerance_km
                     - 0.5 * time_minutes / time_tolerance_minutes, 0, 1)
```

The best candidate is the lowest score. This matches the backend source, including the `max(..., 0.1)` and `max(..., 1.0)` guards.

The synthetic scenario has 84 true candidate/AIS pairs and 18 negative controls:

- True pairs cross distance offsets of 1.5, 4, 7, 11, 14, 20, and 30 km with time offsets of 0, 15, 45, 90, 110, and 180 minutes, in both time directions.
- Negative controls cross distance offsets of 2, 4.8, 9, 13, 19, and 26 km with time offsets of 25, 60, and 90 minutes.
- Positive cells are isolated: one intended AIS observation per cell. A match there is the correct vessel.
- Negative cells contain a decoy AIS observation and a SAR candidate that ground truth declares is not that vessel. Any match on a negative is a false match.

The grid deliberately places pairs both inside and outside each tolerance, so the absolute rates depend on the grid. The useful signal is the direction of change, not the headline percentage.

Example result with the default seed:

| Distance tolerance | Time tolerance | Match rate | False-match rate |
| --- | --- | --- | --- |
| 5 km | +/-30 min | 0.095 | 0.111 |
| 5 km | +/-120 min | 0.238 | 0.333 |
| 10 km | +/-60 min | 0.214 | 0.333 |
| 15 km | +/-120 min (default) | 0.595 | 0.667 |
| 25 km | +/-120 min | 0.714 | 0.833 |

The default recorded in the real backend and request schema is 15.0 km and 120.0 minutes. The script reads those defaults from the actual function signature, so the JSON follows the code. The focused test asserts that the real default is still 15.0 km and 120.0 minutes, so a silent default change fails the suite.

The high false-match rate at wide tolerances is the expected cost of the gate: any SAR clutter or unrelated contact inside 15 km and 120 minutes is labelled consistent. It is not proof of identity, and the backend already says that in its explanations.

## Why this is synthetic only

These benchmarks use generated data and known ground truth. They cannot establish:

- Detection performance on real Sentinel-1 GRD or SLC products.
- Behaviour under real sea state, wind, rain, sidelobes, radio-frequency interference, or coastal clutter.
- Small-vessel recall or the effect of resolution and polarization.
- SAR geolocation error against real coastlines and projections.
- AIS completeness, latency, spoofing, or satellite coverage.
- Identity accuracy. Proximity correlation is not identity.

Do not put these numbers in an operational claim, a validation certificate, or a comparison with a published detector.

## What a real labelled evaluation requires

1. **A real, licensed, labelled dataset.** Examples include SSDD, HRSID, xView3-SAR, or an internal analyst-labelled Sentinel-1 set. Keep the licence and provenance with the evaluation.
2. **Scene-level splits.** Split by acquisition or scene group, not by random chips. Chips from one acquisition leak background, sea state, and the same vessels into train and test.
3. **Verified annotations.** Every target needs a bounding box or mask, a definition of what counts as a target, and a documented annotation protocol with inter-annotator checks.
4. **Real negative examples.** Open water, coast, islands, wind streaks, oil platforms, and other clutter, not only easy blank scenes.
5. **Multiple operating points.** Report precision, recall, F1, and a precision-recall curve across sigma thresholds. Choose an operating point from a stated cost or recall requirement, not from the test set.
6. **Stratification.** Report by polarization, product type (GRD/SLC), incidence angle, sea state, region, target size, and vessel density. Aggregate numbers hide small-vessel failures.
7. **Calibration.** If scores are presented as probabilities, calibrate them on a held-out split and report reliability or Brier score. Until then, label them as relative scores.
8. **SAR-AIS truth for correlation.** Use contemporaneous AIS with known timestamps and positions, document satellite AIS gaps and latency, and define matching by identity, not only proximity. Measure both missed correlations and false correlations against that truth.
9. **Geolocation error.** Measure the real SAR-to-WGS84 residual against surveyed points or matched AIS, and carry that uncertainty into the correlation gate.
10. **Reproducible artifacts.** Record dataset hashes, split files, code version, random seeds, and the exact command. Keep the evaluation script and outputs with the release.

Until items 1 through 9 exist, the only honest status is: deterministic synthetic check passed, field performance unknown.
