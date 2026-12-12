# STARFORGE model components

This directory documents the three components of the offline historical research workflow. It contains aggregate evaluation evidence and research code only.

| Component | Architecture | Status |
| --- | --- | --- |
| Model 1 | MobileNetV3 | Existing archived optical classifier; recorded benchmark in [historical-optical](../historical-optical/README.md) |
| Model 2 | HistGradientBoostingClassifier | Existing apparent-fishing classifier; saved aggregate results in model2-archived-metrics.json |
| Model 3 | XGBClassifier | Aggregate benchmark-audit evaluator implementation in model3_xgboost.py; genuine fit not performed |

Model 3 evaluates audit outcomes for aggregate benchmark batches, not individual vessel observations. The separate beta-binomial fit in benchmark_uncertainty_weights.json is not an XGBoost checkpoint. No paired fusion model is claimed. The two source benchmarks have distinct targets and evaluation units; neither establishes a violation. No new inference or source model training occurred.

The original binary weights and raw observation records remain local because downstream redistribution permission has not been established. The public archive does not contain the executable checkpoints for Models 1 and 2. No trained XGBoost weights exist. The existing source benchmark provenance and external-validation limitations remain applicable.

The XGBoost dependency specification is included; the current Windows Python environment lacks XGBoost and scikit-learn. Validation checks for aggregate input rejection can run without those dependencies; a fit test requires them. No live integration is included.
