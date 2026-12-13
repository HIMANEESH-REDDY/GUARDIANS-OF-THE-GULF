"""Deterministic synthetic benchmark for the adaptive CFAR SAR detector.

This script does not claim a real Sentinel-1 evaluation. It builds synthetic
intensity scenes with known bright-target boxes, applies the production CFAR
candidate detector unchanged, matches detections to ground truth by IoU, and
reports precision/recall/F1 across the configured sigma sweep.

Run from the app root:
    .venv313\\Scripts\\python.exe scripts\\evaluate_cfar.py
"""

from __future__ import annotations

import argparse
import inspect
import json
import sys
from pathlib import Path
from typing import Any, Iterable

import numpy as np

PROJECT_ROOT = Path(__file__).resolve().parents[1]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from src.backend.sar_detector import SarCfarInferenceService  # noqa: E402
from src.backend.sar_module.imaging import cfar_candidates  # noqa: E402

SEED = 20261212
DEFAULT_SCENE_COUNT = 12
SCENE_SHAPE = (256, 256)
DEFAULT_THRESHOLDS = (2.5, 3.0, 3.4, 3.8, 4.2, 4.6, 5.0)
IOU_THRESHOLD = 0.3
BACKGROUND_MEAN = 80.0

# Target cells are spaced well beyond the detector's 24 px background ring so
# each target is measured against local sea clutter, not a neighbouring ship.
_TARGET_CELLS = (
    (34, 38, 7, 16),
    (132, 36, 6, 14),
    (214, 42, 8, 18),
    (46, 146, 7, 15),
    (142, 140, 6, 12),
    (216, 152, 8, 16),
)
_TARGET_CONTRASTS = (8.0, 10.0, 18.0, 30.0, 50.0, 80.0)
_CLUTTER_CELLS = (
    (86, 82, 4, 4, 2.2),
    (176, 96, 3, 3, 2.4),
    (92, 194, 4, 4, 2.0),
    (188, 202, 3, 4, 2.3),
)
_TARGET_SPECKLE_SHAPE = 16.0


def detector_default_threshold() -> float:
    """Read the production default instead of duplicating a magic number."""
    signature = inspect.signature(SarCfarInferenceService.predict_image)
    return float(signature.parameters["sigma_threshold"].default)


def _smooth_field(rng: np.random.Generator, shape: tuple[int, int], block: int = 8) -> np.ndarray:
    """Coarse correlated clutter field, deterministic and dependency-free."""
    height, width = shape
    coarse = rng.normal(0.0, 1.0, (height // block + 1, width // block + 1))
    field = np.repeat(np.repeat(coarse, block, axis=0), block, axis=1)[:height, :width]
    for _ in range(2):
        field = sum(
            np.roll(np.roll(field, dy, axis=0), dx, axis=1)
            for dy in (-1, 0, 1)
            for dx in (-1, 0, 1)
        ) / 9.0
    return field


def _render_scene(index: int, seed: int) -> dict[str, Any]:
    """Render one deterministic scene with speckle, clutter and known targets."""
    rng = np.random.default_rng(seed * 1000 + index)
    shape = SCENE_SHAPE

    # Gamma speckle with unity mean plus a correlated clutter modulation.
    speckle = rng.gamma(shape=4.0, scale=0.25, size=shape)
    modulation = np.exp(0.20 * _smooth_field(rng, shape))
    linear = BACKGROUND_MEAN * speckle * modulation + 1.0

    # Low-contrast clutter patches; most are below the default CFAR threshold
    # but they keep low-threshold precision honest.
    for y, x, height, width, gain in _CLUTTER_CELLS:
        linear[y : y + height, x : x + width] *= gain

    contrasts = rng.permutation(np.asarray(_TARGET_CONTRASTS, dtype=np.float64))
    target_cells = list(_TARGET_CELLS)
    rng.shuffle(target_cells)
    boxes: list[list[int]] = []
    contrasts_used: list[float] = []
    for (y, x, height, width), contrast in zip(target_cells, contrasts):
        target_speckle = rng.gamma(
            shape=_TARGET_SPECKLE_SHAPE,
            scale=1.0 / _TARGET_SPECKLE_SHAPE,
            size=(height, width),
        )
        # Coherent target echo over the local clutter modulation, with weak
        # target speckle. Using the modulation field rather than the pixel
        # speckle avoids splitting one physical target into many fragments.
        target_base = BACKGROUND_MEAN * modulation[y : y + height, x : x + width] * contrast
        linear[y : y + height, x : x + width] = np.maximum(target_base, 1.0) * target_speckle
        boxes.append([x, y, x + width, y + height])
        contrasts_used.append(round(float(contrast), 1))

    return {
        "index": index,
        "image": linear.astype(np.float32),
        "ground_truth": boxes,
        "contrasts": contrasts_used,
    }


def build_benchmark(seed: int = SEED, scene_count: int = DEFAULT_SCENE_COUNT) -> list[dict[str, Any]]:
    """Build the deterministic synthetic benchmark set."""
    if scene_count < 1:
        raise ValueError("scene_count must be at least 1.")
    return [_render_scene(index, seed) for index in range(scene_count)]


def _bbox_iou(first: Iterable[float], second: Iterable[float]) -> float:
    ax1, ay1, ax2, ay2 = [float(v) for v in first]
    bx1, by1, bx2, by2 = [float(v) for v in second]
    inter_x1 = max(ax1, bx1)
    inter_y1 = max(ay1, by1)
    inter_x2 = min(ax2, bx2)
    inter_y2 = min(ay2, by2)
    intersection = max(0.0, inter_x2 - inter_x1) * max(0.0, inter_y2 - inter_y1)
    union = (ax2 - ax1) * (ay2 - ay1) + (bx2 - bx1) * (by2 - by1) - intersection
    return intersection / union if union > 0 else 0.0


def _match(
    ground_truth: list[list[int]], detections: list[dict[str, Any]], iou_threshold: float
) -> tuple[int, int, int, list[float]]:
    """One-to-one greedy IoU matching, highest-score detections first."""
    matched: set[int] = set()
    true_positives = 0
    ious: list[float] = []
    for detection in detections:
        x1, y1, x2, y2 = [int(v) for v in detection["bbox"]]
        detection_box = (x1, y1, x2 + 1, y2 + 1)
        best_iou = 0.0
        best_index = -1
        for index, truth in enumerate(ground_truth):
            if index in matched:
                continue
            iou = _bbox_iou(detection_box, truth)
            if iou > best_iou:
                best_iou = iou
                best_index = index
        if best_index >= 0 and best_iou >= iou_threshold:
            matched.add(best_index)
            true_positives += 1
            ious.append(best_iou)
    false_positives = len(detections) - true_positives
    false_negatives = len(ground_truth) - true_positives
    return true_positives, false_positives, false_negatives, ious


def _ratio(numerator: float, denominator: float) -> float:
    return round(numerator / denominator, 6) if denominator else 0.0


def evaluate_thresholds(
    scenes: list[dict[str, Any]],
    thresholds: Iterable[float],
    iou_threshold: float = IOU_THRESHOLD,
) -> dict[str, Any]:
    """Run the production CFAR detector at each sigma threshold and score it."""
    threshold_values = sorted({round(float(value), 2) for value in thresholds})
    per_threshold: dict[str, dict[str, Any]] = {}
    total_targets = sum(len(scene["ground_truth"]) for scene in scenes)

    for threshold in threshold_values:
        tp = fp = fn = 0
        matched_ious: list[float] = []
        detection_count = 0
        for scene in scenes:
            detections = cfar_candidates(
                scene["image"],
                sigma_threshold=threshold,
                guard_radius=5,
                background_radius=24,
                min_area_px=3,
                max_area_px=2000,
                max_candidates=500,
            )
            scene_tp, scene_fp, scene_fn, scene_ious = _match(
                scene["ground_truth"], detections, iou_threshold
            )
            tp += scene_tp
            fp += scene_fp
            fn += scene_fn
            detection_count += len(detections)
            matched_ious.extend(scene_ious)

        precision = _ratio(tp, tp + fp)
        recall = _ratio(tp, tp + fn)
        f1 = _ratio(2.0 * precision * recall, precision + recall) if (precision + recall) else 0.0
        per_threshold[f"{threshold:.2f}"] = {
            "sigma_threshold": threshold,
            "true_positives": tp,
            "false_positives": fp,
            "false_negatives": fn,
            "detections": detection_count,
            "precision": precision,
            "recall": recall,
            "f1": f1,
            "mean_matched_iou": round(sum(matched_ious) / len(matched_ious), 6)
            if matched_ious
            else 0.0,
        }

    best_f1 = max(
        threshold_values,
        key=lambda value: (per_threshold[f"{value:.2f}"]["f1"], -value),
    )
    return {
        "thresholds": threshold_values,
        "total_ground_truth_targets": total_targets,
        "per_threshold": per_threshold,
        "best_f1_threshold": best_f1,
    }


def run_evaluation(
    seed: int = SEED,
    scene_count: int = DEFAULT_SCENE_COUNT,
    thresholds: Iterable[float] = DEFAULT_THRESHOLDS,
    iou_threshold: float = IOU_THRESHOLD,
    output_path: Path | None = None,
) -> dict[str, Any]:
    """Build scenes, score the sweep, and optionally write deterministic JSON."""
    default_threshold = detector_default_threshold()
    threshold_values = sorted({round(float(value), 2) for value in thresholds} | {default_threshold})
    scenes = build_benchmark(seed=seed, scene_count=scene_count)
    evaluation = evaluate_thresholds(scenes, threshold_values, iou_threshold)
    chosen = evaluation["per_threshold"][f"{default_threshold:.2f}"]

    result: dict[str, Any] = {
        "method": {
            "detector": "adaptive local-background CFAR candidate detector",
            "source": "src/backend/sar_module/imaging.py::cfar_candidates",
            "window": {
                "guard_radius_px": 5,
                "background_radius_px": 24,
                "min_area_px": 3,
                "max_area_px": 2000,
                "max_candidates": 500,
            },
            "scene_generation": (
                "Gamma-distributed speckle with correlated clutter modulation, "
                "deterministic bright rectangular targets at varied contrast, and "
                "low-contrast clutter patches. Ground-truth boxes are the rendered targets."
            ),
            "matching": (
                "Greedy one-to-one matching of detections to ground truth by bounding-box "
                f"IoU >= {iou_threshold:g}; detections are visited in relative-score order."
            ),
            "metrics": "precision = TP/(TP+FP), recall = TP/(TP+FN), F1 = harmonic mean.",
        },
        "seed": seed,
        "scene_count": len(scenes),
        "scene_shape": list(SCENE_SHAPE),
        "target_count": evaluation["total_ground_truth_targets"],
        "iou_threshold": iou_threshold,
        "thresholds": evaluation["thresholds"],
        "chosen_threshold": default_threshold,
        "chosen_threshold_source": (
            "SarCfarInferenceService.predict_image default sigma_threshold; "
            "not tuned on this synthetic benchmark"
        ),
        "chosen_threshold_metrics": chosen,
        "best_f1_threshold": evaluation["best_f1_threshold"],
        "per_threshold": evaluation["per_threshold"],
        "validation_status": "synthetic_only",
        "caveat": (
            "Synthetic benchmark only. Targets are simple bright rectangles rendered over "
            "simulated speckle and clutter, not real labelled Sentinel-1 chips. Scores are "
            "uncalibrated relative candidate scores, not probabilities. These numbers must not "
            "be presented as field performance, and a real labelled SAR benchmark is required "
            "before operational claims."
        ),
    }
    if output_path is not None:
        output_path = Path(output_path)
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_text(dump_json(result), encoding="utf-8")
    return result


def dump_json(result: dict[str, Any]) -> str:
    """Stable serialization: sorted keys, fixed indentation, trailing newline."""
    return json.dumps(result, indent=2, sort_keys=True) + "\n"


def _print_table(result: dict[str, Any]) -> None:
    print(
        f"{'sigma':>6} | {'precision':>9} | {'recall':>7} | {'F1':>7} | "
        f"{'TP':>4} {'FP':>4} {'FN':>4}"
    )
    print("-" * 56)
    for label, metrics in result["per_threshold"].items():
        marker = "*" if abs(metrics["sigma_threshold"] - result["chosen_threshold"]) < 1e-9 else " "
        print(
            f"{label:>6}{marker}| {metrics['precision']:>9.3f} | {metrics['recall']:>7.3f} | "
            f"{metrics['f1']:>7.3f} | {metrics['true_positives']:>4} "
            f"{metrics['false_positives']:>4} {metrics['false_negatives']:>4}"
        )
    chosen = result["chosen_threshold_metrics"]
    print(
        f"\n* detector default: sigma={result['chosen_threshold']:.2f}  "
        f"precision={chosen['precision']:.3f}  recall={chosen['recall']:.3f}  "
        f"F1={chosen['f1']:.3f}"
    )
    print(f"Synthetic-only caveat: {result['caveat']}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seed", type=int, default=SEED)
    parser.add_argument("--scenes", type=int, default=DEFAULT_SCENE_COUNT)
    parser.add_argument(
        "--thresholds",
        type=float,
        nargs="+",
        default=list(DEFAULT_THRESHOLDS),
        help="Sigma thresholds to sweep (default: 2.5 3.0 3.4 3.8 4.2 4.6 5.0).",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=PROJECT_ROOT / "models" / "cfar_evaluation.json",
    )
    args = parser.parse_args(argv)

    result = run_evaluation(
        seed=args.seed,
        scene_count=args.scenes,
        thresholds=args.thresholds,
        output_path=args.output,
    )
    _print_table(result)
    print(f"\nWrote {args.output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
