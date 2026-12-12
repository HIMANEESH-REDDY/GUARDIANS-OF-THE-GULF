# Reproduce the fixed historical optical benchmark

The verifier requires the original locally retained STARFORGE(1).zip and holdout.jsonl. Neither is committed to this public repository. It verifies SHA-256 for the ZIP, holdout, frozen TorchScript export and checkpoint before loading the export. It checks all 804 reference rows, decisions and scores, fails on a score difference above 1e-5, and emits aggregate metrics only.

From this directory, in an isolated Python 3.13 environment:

```
python -m pip install -r requirements-replay.txt
python verify_frozen.py --bundle "/path/to/STARFORGE(1).zip" --holdout "/path/to/holdout.jsonl"
```

Tested on Linux, Python 3.13.5 with torch 2.10.0+cpu, NumPy 2.3.5 and Pillow 12.3.0 already installed. All 804 predictions and review decisions matched, maximum score error 1.1622905731201172e-06. A mismatched holdout digest was rejected. Fresh dependency installation, Windows execution, and a clean Git checkout were not tested.

The original archive also contains the training source, original requirements, logs, and weights. Retraining was not performed in this iteration. Training needs the separate train.jsonl and original pretrained backbone; the exact training environment is not established. The original requirements file lists different PyTorch/Pillow versions from this replay environment. Replay success is not proof of reproducible training. Do not treat this as a new external test.

This benchmark is restricted to archived image classification. It does not establish AIS status, live detection, geographic transfer, or legality. One incorrect classification was not caught by abstention. The public repository intentionally excludes imagery, model binaries and per-image records pending redistribution review.
