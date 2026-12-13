"""Fixed-seed checks for the synthetic CFAR benchmark script."""

from __future__ import annotations

import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
if str(PROJECT_ROOT / "scripts") not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT / "scripts"))

import evaluate_cfar  # noqa: E402


def test_default_threshold_meets_synthetic_precision_and_recall_floors() -> None:
    default_threshold = evaluate_cfar.detector_default_threshold()
    result = evaluate_cfar.run_evaluation(
        seed=evaluate_cfar.SEED,
        scene_count=8,
        thresholds=(default_threshold,),
    )
    metrics = result["per_threshold"][f"{default_threshold:.2f}"]

    assert metrics["recall"] >= 0.8, metrics
    assert metrics["precision"] >= 0.5, metrics
    assert metrics["f1"] > 0.0
    assert result["chosen_threshold"] == default_threshold
    assert result["validation_status"] == "synthetic_only"
    assert result["seed"] == evaluate_cfar.SEED
    assert result["scene_count"] == 8


def test_json_output_is_byte_for_byte_deterministic(tmp_path: Path) -> None:
    first_path = tmp_path / "first.json"
    second_path = tmp_path / "second.json"
    first = evaluate_cfar.run_evaluation(
        seed=evaluate_cfar.SEED,
        scene_count=4,
        thresholds=(evaluate_cfar.detector_default_threshold(),),
        output_path=first_path,
    )
    second = evaluate_cfar.run_evaluation(
        seed=evaluate_cfar.SEED,
        scene_count=4,
        thresholds=(evaluate_cfar.detector_default_threshold(),),
        output_path=second_path,
    )

    assert evaluate_cfar.dump_json(first) == evaluate_cfar.dump_json(second)
    assert first_path.read_bytes() == second_path.read_bytes()
    assert b'"caveat"' in first_path.read_bytes()
