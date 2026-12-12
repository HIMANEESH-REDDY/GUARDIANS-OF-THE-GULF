# STARFORGE historical optical benchmark

This directory records the archived 80×80 optical image-chip classification experiment and its independent verification. It does not establish dark-vessel detection, AIS status, illegal activity, or live performance.

Dataset: [Ships in Satellite Imagery](https://www.kaggle.com/datasets/rhammell/ships-in-satellite-imagery), original archive retained separately. 3,196 training samples from 347 source scene IDs; 804 holdout samples from 87 source scene IDs. No shared scene IDs or exact decoded-pixel duplicates. Geographic independence, near-duplicates, external generalization and potential holdout selection exposure are not ruled out.

The supplied MobileNetV3-based checkpoint and TorchScript export independently reproduced all 804 reported predictions. 803 correct, one false negative. Accuracy 99.8756%, precision 100%, recall 99.5349%, F1 99.7669%, false-positive rate 0%. One misclassification escaped abstention; scores are not calibrated. Median CPU latency in independent verification was 3.81 ms (hardware-specific).

See verification.json and scene_audit.json for the recorded audits. The original checkpoint binaries, raw imagery, JSONL datasets and per-image predictions are not included in this public commit. The hashes identify the original artifacts; they do not imply the binaries are available in this repository. Source data access must comply with its license. External validation and paper reproduction remain pending.
