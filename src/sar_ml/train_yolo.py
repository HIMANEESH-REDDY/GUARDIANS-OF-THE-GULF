"""Train and evaluate a YOLOv8 SAR ship detection model on the Official SSDD dataset."""

from __future__ import annotations

import argparse
import csv
import json
import shutil
from pathlib import Path
from typing import Any

import torch
from ultralytics import YOLO

DEFAULT_DATASET_YAML = Path("data/ssdd_yolo/dataset.yaml")
DEFAULT_INSHORE_YAML = Path("data/ssdd_yolo/test_inshore.yaml")
DEFAULT_OFFSHORE_YAML = Path("data/ssdd_yolo/test_offshore.yaml")
DEFAULT_RUNS_DIR = Path("runs/sar_ssdd")
DEFAULT_MODEL_OUT = Path("models/sar_ship_yolov8n.pt")
DEFAULT_METRICS_OUT = Path("models/sar_metrics.json")
DEFAULT_EVAL_DIR = Path("reports/sar_evaluation")


def select_device() -> str:
    if torch.backends.mps.is_available():
        return "mps"
    if torch.cuda.is_available():
        return "cuda"
    return "cpu"


def _extract_loss_history(results_csv: Path) -> list[dict[str, float]]:
    if not results_csv.exists():
        return []
    rows: list[dict[str, float]] = []
    with results_csv.open("r", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for raw in reader:
            cleaned = {k.strip(): v.strip() for k, v in raw.items() if k}
            entry: dict[str, float] = {}
            for key in (
                "epoch",
                "train/box_loss",
                "train/cls_loss",
                "train/dfl_loss",
                "val/box_loss",
                "val/cls_loss",
                "val/dfl_loss",
                "metrics/precision(B)",
                "metrics/recall(B)",
                "metrics/mAP50(B)",
                "metrics/mAP50-95(B)",
            ):
                if key in cleaned and cleaned[key] != "":
                    entry[key] = round(float(cleaned[key]), 5)
            rows.append(entry)
    return rows


def _eval_split(model: YOLO, data_yaml: Path, split: str, device: str, save_dir: Path) -> dict[str, Any]:
    metrics = model.val(
        data=str(data_yaml),
        split=split,
        imgsz=640,
        batch=16,
        device=device,
        project=str(save_dir),
        name=f"val_{split}_{data_yaml.stem}",
        exist_ok=True,
        plots=True,
        verbose=False,
    )
    box = metrics.box
    out: dict[str, Any] = {
        "precision": round(float(box.mp), 4),
        "recall": round(float(box.mr), 4),
        "map50": round(float(box.map50), 4),
        "map50_95": round(float(box.map), 4),
    }
    if hasattr(metrics, "confusion_matrix") and metrics.confusion_matrix is not None:
        cm = metrics.confusion_matrix.matrix
        out["confusion_matrix"] = [[int(round(x)) for x in row] for row in cm.tolist()]
        out["confusion_matrix_labels"] = ["ship", "background"]
    if hasattr(metrics, "speed") and isinstance(metrics.speed, dict):
        out["speed_ms_per_image"] = {k: round(float(v), 2) for k, v in metrics.speed.items()}
    return out


def run_training(
    dataset_yaml: Path = DEFAULT_DATASET_YAML,
    base_weights: str = "yolov8n.pt",
    epochs: int = 50,
    batch: int = 16,
    imgsz: int = 640,
    patience: int = 15,
    device: str | None = None,
    model_out: Path = DEFAULT_MODEL_OUT,
    metrics_out: Path = DEFAULT_METRICS_OUT,
    eval_dir: Path = DEFAULT_EVAL_DIR,
) -> dict[str, Any]:
    """Train YOLOv8 on SSDD, evaluate on unseen test splits, and export weights & metrics."""
    if not dataset_yaml.exists():
        raise FileNotFoundError(f"YOLO dataset.yaml not found at {dataset_yaml}")

    chosen_device = device or select_device()
    print(f"Training YOLOv8 ({base_weights}) on device={chosen_device}, epochs={epochs}, imgsz={imgsz}")

    model = YOLO(base_weights)
    train_results = model.train(
        data=str(dataset_yaml),
        epochs=epochs,
        imgsz=imgsz,
        batch=batch,
        patience=patience,
        device=chosen_device,
        project=str(DEFAULT_RUNS_DIR),
        name="train",
        exist_ok=True,
        seed=42,
        workers=4,
        # SAR-appropriate geometric augmentations; disable hue/saturation shifts on grayscale SAR
        hsv_h=0.0,
        hsv_s=0.0,
        hsv_v=0.2,
        degrees=15.0,
        fliplr=0.5,
        flipud=0.3,
        mosaic=0.8,
        mixup=0.0,
    )

    save_dir = Path(train_results.save_dir)
    best_pt = save_dir / "weights" / "best.pt"
    if not best_pt.exists():
        raise RuntimeError(f"Training completed without producing best weights at {best_pt}")

    model_out.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(best_pt, model_out)

    eval_dir.mkdir(parents=True, exist_ok=True)
    best_model = YOLO(str(model_out))

    print("Evaluating best weights on unseen official test split...")
    test_metrics = _eval_split(best_model, dataset_yaml, "test", chosen_device, eval_dir)

    extra_splits: dict[str, Any] = {}
    if DEFAULT_INSHORE_YAML.exists():
        extra_splits["test_inshore"] = _eval_split(
            best_model, DEFAULT_INSHORE_YAML, "test", chosen_device, eval_dir
        )
    if DEFAULT_OFFSHORE_YAML.exists():
        extra_splits["test_offshore"] = _eval_split(
            best_model, DEFAULT_OFFSHORE_YAML, "test", chosen_device, eval_dir
        )

    # Save sample qualitative predictions on 8 unseen test images
    test_images_dir = dataset_yaml.parent / "images" / "test"
    sample_imgs = sorted(test_images_dir.glob("*.jpg"))[:8]
    sample_preds: list[dict[str, Any]] = []
    if sample_imgs:
        pred_out = eval_dir / "sample_predictions"
        if pred_out.exists():
            shutil.rmtree(pred_out)
        preds = best_model.predict(
            source=[str(p) for p in sample_imgs],
            imgsz=imgsz,
            conf=0.25,
            device=chosen_device,
            save=True,
            project=str(eval_dir),
            name="sample_predictions",
            exist_ok=True,
            verbose=False,
        )
        for p, res in zip(sample_imgs, preds):
            boxes = []
            if res.boxes is not None:
                for b in res.boxes:
                    xyxy = [round(float(v), 2) for v in b.xyxy[0].tolist()]
                    boxes.append({"bbox_xyxy": xyxy, "confidence": round(float(b.conf[0]), 4)})
            sample_preds.append({"image": p.name, "detections": len(boxes), "boxes": boxes})

    summary_path = dataset_yaml.parent / "dataset_summary.json"
    dataset_summary = (
        json.loads(summary_path.read_text(encoding="utf-8")) if summary_path.exists() else {}
    )
    loss_history = _extract_loss_history(save_dir / "results.csv")

    report = {
        "model_architecture": "YOLOv8n (Ultralytics)",
        "base_weights": base_weights,
        "trained_weights_path": str(model_out),
        "classes": ["ship"],
        "device_used": chosen_device,
        "training_config": {
            "epochs_requested": epochs,
            "epochs_completed": len(loss_history),
            "batch": batch,
            "imgsz": imgsz,
            "patience": patience,
            "seed": 42,
            "augmentation": {
                "hsv_h": 0.0,
                "hsv_s": 0.0,
                "hsv_v": 0.2,
                "degrees": 15.0,
                "fliplr": 0.5,
                "flipud": 0.3,
                "mosaic": 0.8,
            },
        },
        "dataset": dataset_summary,
        "test_metrics": test_metrics,
        "subsplit_metrics": extra_splits,
        "final_epoch_losses": loss_history[-1] if loss_history else {},
        "loss_history": loss_history,
        "sample_test_predictions": sample_preds,
    }

    metrics_out.parent.mkdir(parents=True, exist_ok=True)
    metrics_out.write_text(json.dumps(report, indent=2), encoding="utf-8")
    (eval_dir / "evaluation_report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")

    # Copy key training curve & confusion matrix artifacts if generated
    for fname in ("results.csv", "results.png", "args.yaml"):
        src = save_dir / fname
        if src.exists():
            shutil.copy2(src, eval_dir / fname)

    print("Saved best weights ->", model_out)
    print("Test metrics:", json.dumps(test_metrics, indent=2))
    return report


def main() -> None:
    parser = argparse.ArgumentParser(description="Train YOLOv8 SAR ship detector on SSDD.")
    parser.add_argument("--data", type=Path, default=DEFAULT_DATASET_YAML)
    parser.add_argument("--weights", type=str, default="yolov8n.pt")
    parser.add_argument("--epochs", type=int, default=50)
    parser.add_argument("--batch", type=int, default=16)
    parser.add_argument("--imgsz", type=int, default=640)
    parser.add_argument("--patience", type=int, default=15)
    parser.add_argument("--device", type=str, default=None)
    parser.add_argument("--model-out", type=Path, default=DEFAULT_MODEL_OUT)
    parser.add_argument("--metrics-out", type=Path, default=DEFAULT_METRICS_OUT)
    args = parser.parse_args()
    run_training(
        dataset_yaml=args.data,
        base_weights=args.weights,
        epochs=args.epochs,
        batch=args.batch,
        imgsz=args.imgsz,
        patience=args.patience,
        device=args.device,
        model_out=args.model_out,
        metrics_out=args.metrics_out,
    )


if __name__ == "__main__":
    main()
